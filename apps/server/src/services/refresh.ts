import type { Prisma } from '@prisma/client';
import type { RefreshProblem, RefreshStatusDTO, RefreshSummary } from '@tulu/shared';
import { prisma } from '../db.js';
import { config } from '../config.js';
import { mapMovieDetails, mapSeasonEpisodes, mapTvDetails } from '../domain/tmdb-mapping.js';
import { ensureGenres } from './genres.js';
import { TmdbError, tmdb } from './tmdb.js';
import type { TmdbClient } from './tmdb.js';

/**
 * Refresh copies TMDB-owned data only: titles, posters, counts, air dates, genres.
 * It never touches status, notes, ratings, who added or suggested a title, season `watched`/`tracked`,
 * or the current season and episode. Anything new about a title is reported, never acted on:
 * TMDB data does not change the personal status (see the `autoStatus` note in shared/progress.ts).
 */

const DAY = 24 * 60 * 60 * 1000;
const KEY_LAST_RUN = 'refresh.lastRunAt';

export interface RefreshOptions {
  client?: TmdbClient;
  now?: Date;
}

const messageOf = (e: unknown): string => (e instanceof TmdbError ? e.message : e instanceof Error ? e.message : 'Unknown error');

/** Network read that treats a stale cache fallback as a failure: a refresh must see fresh data. */
async function fetchFresh(client: TmdbClient, path: string): Promise<Record<string, unknown>> {
  const { data, stale } = await client.get(path, {}, 0);
  if (stale) throw new TmdbError('unavailable', 'Could not reach TMDB');
  return data as Record<string, unknown>;
}

/** Which seasons need their episode list fetched again. Finished, fully cached seasons are skipped. */
export function seasonNeedsRefresh(
  season: { seasonNumber: number; episodeCount: number | null; episodes: Array<{ airDate: Date | null }> },
  lastSeasonNumber: number,
  now: Date,
  force: boolean,
): boolean {
  if (force) return true;
  if (season.episodes.length === 0) return (season.episodeCount ?? 0) > 0;
  if (season.episodes.length !== (season.episodeCount ?? season.episodes.length)) return true;
  if (season.seasonNumber === lastSeasonNumber) return true;
  return season.episodes.some((e) => !e.airDate || e.airDate.getTime() > now.getTime());
}

export interface OneResult { ok: boolean; error: string | null }

/** Per-season episode refresh: one failing season does not stop the others. Returns error messages. */
export async function refreshEpisodes(seriesId: number, tmdbId: number, client: TmdbClient, now: Date, force: boolean): Promise<string[]> {
  const errors: string[] = [];
  const seasons = await prisma.season.findMany({ where: { seriesId }, include: { episodes: { select: { airDate: true } } }, orderBy: { seasonNumber: 'asc' } });
  const lastSeason = Math.max(0, ...seasons.map((s) => s.seasonNumber));
  for (const season of seasons) {
    if (!seasonNeedsRefresh(season, lastSeason, now, force)) continue;
    try {
      const episodes = mapSeasonEpisodes(await fetchFresh(client, `/tv/${tmdbId}/season/${season.seasonNumber}`));
      await prisma.$transaction(async (tx) => {
        for (const e of episodes) {
          await tx.episode.upsert({
            where: { seasonId_episodeNumber: { seasonId: season.id, episodeNumber: e.episodeNumber } },
            create: { seasonId: season.id, ...e },
            update: { airDate: e.airDate, runtime: e.runtime },
          });
        }
        await tx.episode.deleteMany({ where: { seasonId: season.id, episodeNumber: { notIn: episodes.map((e) => e.episodeNumber) } } });
      });
    } catch (e) {
      errors.push(`${season.seasonNumber === 0 ? 'Specials' : `Season ${season.seasonNumber}`}: ${messageOf(e)}`);
    }
  }
  return errors;
}

export async function refreshSeries(id: number, opts: RefreshOptions & { force?: boolean } = {}): Promise<OneResult> {
  const client = opts.client ?? tmdb();
  const now = opts.now ?? new Date();
  const existing = await prisma.series.findUniqueOrThrow({ where: { id }, });
  const errors: string[] = [];

  try {
    const meta = mapTvDetails(await fetchFresh(client, `/tv/${existing.tmdbId}`));
    const genreIds = await ensureGenres(meta.genres);
    await prisma.$transaction(async (tx) => {
      await tx.series.update({
        where: { id },
        data: {
          title: meta.title,
          posterUrl: meta.posterUrl,
          synopsis: meta.synopsis,
          tmdbStatus: meta.tmdbStatus,
          numberOfSeasons: meta.numberOfSeasons,
          numberOfEpisodes: meta.numberOfEpisodes,
          episodeRuntime: meta.episodeRuntime,
          nextEpisodeAirDate: meta.nextEpisodeAirDate,
          nextEpisodeSeason: meta.nextEpisodeSeason,
          nextEpisodeNumber: meta.nextEpisodeNumber,
        },
      });
      await tx.seriesGenre.deleteMany({ where: { seriesId: id } });
      await tx.seriesGenre.createMany({ data: genreIds.map((genreId) => ({ seriesId: id, genreId })) });
      for (const s of meta.seasons) {
        // `update` carries TMDB fields only; `watched` and `tracked` are personal and stay as they are.
        await tx.season.upsert({
          where: { seriesId_seasonNumber: { seriesId: id, seasonNumber: s.seasonNumber } },
          create: { seriesId: id, seasonNumber: s.seasonNumber, name: s.name, episodeCount: s.episodeCount, airDate: s.airDate, tracked: true },
          update: { name: s.name, episodeCount: s.episodeCount, airDate: s.airDate },
        });
      }
    });

    errors.push(...(await refreshEpisodes(id, existing.tmdbId, client, now, opts.force ?? false)));
  } catch (e) {
    errors.push(messageOf(e));
  }

  const error = errors.length ? errors.join('; ') : null;
  await prisma.series.update({ where: { id }, data: { lastRefreshError: error, ...(error === null && { lastRefreshedAt: now }) } });
  return { ok: error === null, error };
}

export async function refreshMovie(id: number, opts: RefreshOptions = {}): Promise<OneResult> {
  const client = opts.client ?? tmdb();
  const now = opts.now ?? new Date();
  const existing = await prisma.movie.findUniqueOrThrow({ where: { id } });
  try {
    const meta = mapMovieDetails(await fetchFresh(client, `/movie/${existing.tmdbId}`));
    const genreIds = await ensureGenres(meta.genres);
    await prisma.$transaction(async (tx) => {
      await tx.movie.update({
        where: { id },
        data: { title: meta.title, posterUrl: meta.posterUrl, synopsis: meta.synopsis, releaseDate: meta.releaseDate, runtime: meta.runtime, lastRefreshedAt: now, lastRefreshError: null },
      });
      await tx.movieGenre.deleteMany({ where: { movieId: id } });
      await tx.movieGenre.createMany({ data: genreIds.map((genreId) => ({ movieId: id, genreId })) });
    });
    return { ok: true, error: null };
  } catch (e) {
    const error = messageOf(e);
    await prisma.movie.update({ where: { id }, data: { lastRefreshError: error } });
    return { ok: false, error };
  }
}

let inFlight: Promise<RefreshSummary> | null = null;

/**
 * Refresh every title that is stale (older than 24h, never refreshed, or failed last time).
 * `force` refreshes everything, for the "Refresh all now" button. Only one run at a time.
 */
export function refreshAll(opts: RefreshOptions & { force?: boolean } = {}): Promise<RefreshSummary> {
  inFlight ??= run(opts).finally(() => { inFlight = null; });
  return inFlight;
}

async function run(opts: RefreshOptions & { force?: boolean }): Promise<RefreshSummary> {
  const now = opts.now ?? new Date();
  const force = opts.force ?? false;
  const staleBefore = new Date(now.getTime() - DAY);
  const stale = (): Prisma.SeriesWhereInput => (force ? {} : { OR: [{ lastRefreshedAt: null }, { lastRefreshedAt: { lt: staleBefore } }, { lastRefreshError: { not: null } }] });

  const series = await prisma.series.findMany({ where: { status: { not: 'DROPPED' }, ...stale() }, select: { id: true } });
  // Released or watched movies do not change, so only wishlisted ones are refreshed.
  const movies = await prisma.movie.findMany({
    where: { status: 'WISHLIST', ...(force ? {} : { OR: [{ lastRefreshedAt: null }, { lastRefreshedAt: { lt: staleBefore } }, { lastRefreshError: { not: null } }] }) },
    select: { id: true },
  });
  const total = (await prisma.series.count({ where: { status: { not: 'DROPPED' } } })) + (await prisma.movie.count({ where: { status: 'WISHLIST' } }));

  const summary: RefreshSummary = { refreshed: 0, failed: 0, skipped: Math.max(0, total - series.length - movies.length) };
  const tally = (r: OneResult) => { if (r.ok) summary.refreshed++; else summary.failed++; };
  // Sequential on purpose: TMDB rate limits are generous but a library is small, and this keeps load predictable.
  for (const s of series) tally(await refreshSeries(s.id, { ...opts, now, force }));
  for (const m of movies) tally(await refreshMovie(m.id, { ...opts, now }));
  await prisma.appSetting.upsert({ where: { key: KEY_LAST_RUN }, create: { key: KEY_LAST_RUN, value: now.toISOString() }, update: { value: now.toISOString() } });
  return summary;
}

export async function getRefreshStatus(): Promise<RefreshStatusDTO> {
  const [last, series, movies] = await Promise.all([
    prisma.appSetting.findUnique({ where: { key: KEY_LAST_RUN } }),
    prisma.series.findMany({ where: { lastRefreshError: { not: null } }, select: { id: true, title: true, lastRefreshError: true } }),
    prisma.movie.findMany({ where: { lastRefreshError: { not: null } }, select: { id: true, title: true, lastRefreshError: true } }),
  ]);
  const problems: RefreshProblem[] = [
    ...series.map((s) => ({ kind: 'tv' as const, id: s.id, title: s.title, message: s.lastRefreshError! })),
    ...movies.map((m) => ({ kind: 'movie' as const, id: m.id, title: m.title, message: m.lastRefreshError! })),
  ];
  return { running: inFlight !== null, lastRunAt: last?.value ?? null, problems, tmdbConfigured: config.tmdbApiKey.length > 0 };
}

/** Called once when the server starts. Never throws: a failed refresh must not stop the app. */
export function refreshOnLaunch(): void {
  if (!config.tmdbApiKey) return;
  refreshAll().then(
    (s) => console.log(`Refresh on launch: ${s.refreshed} refreshed, ${s.failed} failed, ${s.skipped} up to date`),
    (e) => console.error('Refresh on launch failed', e),
  );
}
