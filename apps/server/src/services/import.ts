import type { ImportCandidate, ImportCommitRequest, ImportPreviewRow, ImportResultDTO, LastImportDTO, MediaKind } from '@tulu/shared';
import { MovieStatusSchema, SeriesStatusSchema, coerceStatus } from '@tulu/shared';
import { randomUUID } from 'node:crypto';
import { prisma } from '../db.js';
import { HttpError } from '../http.js';
import { pickMatch } from '../domain/import-match.js';
import type { MatchHit } from '../domain/import-match.js';
import { progressForImport } from '../domain/import-progress.js';
import { parseTables, resolveStatus, titleVariants } from '../domain/import-rows.js';
import type { ParseOptions, ParsedRow, Table } from '../domain/import-rows.js';
import { mapSearchResults } from '../domain/tmdb-mapping.js';
import { createBackup } from './backup.js';
import { toSeriesDTO } from './dto.js';
import { createMovieFromTmdb, createSeriesFromTmdb } from './library.js';
import { tmdb } from './tmdb.js';

export type SearchFn = (kind: MediaKind, query: string) => Promise<MatchHit[]>;

export const tmdbSearch: SearchFn = async (kind, query) => {
  const { data } = await tmdb().get(`/search/${kind}`, { query, include_adult: 'false' }, 6 * 60 * 60 * 1000);
  return mapSearchResults(data as Record<string, unknown>, kind).map((h) => ({ ...h, kind }));
};

/** Small worker pool: TMDB allows plenty of requests, but there is no need to open hundreds at once. */
async function mapPool<T, R>(items: T[], size: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!, i);
      }
    }),
  );
  return out;
}

const keyOf = (r: ParsedRow, i: number) => `r${i}`;

export interface ImportPreview { layouts: Array<{ name: string; layout: string; rows: number }>; rows: ImportPreviewRow[]; ignored: number }

export interface PreviewOptions extends ParseOptions { search?: SearchFn }

/** Parse, then look every row up on TMDB. Nothing is written. */
export async function buildPreview(tables: Table[], opts: PreviewOptions): Promise<ImportPreview> {
  const search = opts.search ?? tmdbSearch;
  const parsed = parseTables(tables, opts);

  const hitsPerRow = await mapPool(parsed.rows, 4, async (row) => {
    const kinds: MediaKind[] = row.kind ? [row.kind] : ['tv', 'movie'];
    // Also try "Rocky 2" as "Rocky II" and the reverse; TMDB titles use either.
    const queries = titleVariants(row.title);
    const lists = await Promise.all(kinds.flatMap((k) => queries.map((q) => search(k, q))));
    const perList = row.kind ? 8 : 4;
    const seen = new Set<string>();
    return lists.flatMap((l) => l.slice(0, perList)).filter((h) => !seen.has(`${h.kind}:${h.tmdbId}`) && seen.add(`${h.kind}:${h.tmdbId}`));
  });

  const ids = (kind: MediaKind) => [...new Set(hitsPerRow.flat().filter((h) => h.kind === kind).map((h) => h.tmdbId))];
  const [seriesIn, moviesIn] = await Promise.all([
    prisma.series.findMany({ where: { tmdbId: { in: ids('tv') } }, select: { tmdbId: true } }),
    prisma.movie.findMany({ where: { tmdbId: { in: ids('movie') } }, select: { tmdbId: true } }),
  ]);
  const inLibrary = { tv: new Set(seriesIn.map((r) => r.tmdbId)), movie: new Set(moviesIn.map((r) => r.tmdbId)) };

  const rows = parsed.rows.map((row, i): ImportPreviewRow => {
    const hits = hitsPerRow[i]!;
    const candidates: ImportCandidate[] = hits.map((h) => ({ ...h, inLibrary: inLibrary[h.kind].has(h.tmdbId) }));
    const match = pickMatch(row, hits);
    const selectedCandidate = match.selected === null ? null : candidates[match.selected]!;
    // The selected candidate decides the kind for rows that did not say; for those, nothing is selected yet.
    const kind = row.kind ?? selectedCandidate?.kind ?? null;
    return {
      key: keyOf(row, i),
      title: row.title,
      year: row.year,
      kind,
      status: resolveStatus(kind, row.intent),
      addedBy: row.addedBy,
      suggestedBy: row.suggestedBy,
      rating: row.rating,
      dateAdded: row.dateAdded,
      dateWatched: row.dateWatched,
      notes: row.notes.length ? row.notes.join(' · ') : null,
      watchedThrough: row.watchedThrough,
      sources: row.sources,
      confidence: selectedCandidate?.inLibrary ? 'in-library' : match.confidence,
      candidates,
      selected: match.selected,
    };
  });
  return { layouts: parsed.layouts, rows, ignored: parsed.ignored };
}

/** Rows the seed script (and the review screen's default) may import without a person looking first. */
export const AUTO_IMPORT = new Set(['exact', 'ambiguous', 'close']);

// ---------- Commit and undo ----------

const KEY_LAST_BATCH = 'import.lastBatch';

interface StoredBatch { batchId: string; at: string; label: string; series: number[]; movies: number[] }

const toDate = (v: string | null | undefined): Date | undefined => (v ? new Date(v.length === 10 ? `${v}T00:00:00.000Z` : v) : undefined);

export async function commitImport(req: ImportCommitRequest): Promise<ImportResultDTO> {
  const result: ImportResultDTO = { batchId: randomUUID(), created: [], skipped: [], failed: [], backup: null };

  // A copy of the library right before anything changes, in case "undo import" is not enough.
  try {
    result.backup = (await createBackup('pre-import')).name;
  } catch {
    result.backup = null;
  }

  const seen = new Set<string>();
  const batch: StoredBatch = { batchId: result.batchId, at: new Date().toISOString(), label: req.label ?? 'Import', series: [], movies: [] };

  for (const item of req.items) {
    const title = item.title ?? `TMDB ${item.tmdbId}`;
    const dedupe = `${item.kind}:${item.tmdbId}`;
    if (seen.has(dedupe)) { result.skipped.push({ title, reason: 'Listed twice, kept the first' }); continue; }
    seen.add(dedupe);
    try {
      const status = coerceStatus(item.kind, item.status);
      const common = { addedBy: item.addedBy, suggestedBy: item.suggestedBy ?? null };
      const personal = { rating: item.rating ?? null, notes: item.notes || null, ...(item.dateAdded && { dateAdded: toDate(item.dateAdded) }), dateWatched: toDate(item.dateWatched) ?? null };
      if (item.kind === 'tv') {
        const created = await createSeriesFromTmdb({ tmdbId: item.tmdbId, status: SeriesStatusSchema.parse(status), ...common });
        batch.series.push(created.id);
        const dto = toSeriesDTO(created);
        const progress = progressForImport(dto.seasons, status, item.watchedThrough ?? null);
        await prisma.$transaction(async (tx) => {
          for (const n of progress.watchedSeasons) await tx.season.update({ where: { seriesId_seasonNumber: { seriesId: created.id, seasonNumber: n } }, data: { watched: true } });
          await tx.series.update({ where: { id: created.id }, data: { ...personal, currentSeason: progress.currentSeason, currentEpisode: progress.currentEpisode } });
        });
        result.created.push({ kind: 'tv', id: created.id, title: created.title });
      } else {
        const created = await createMovieFromTmdb({ tmdbId: item.tmdbId, status: MovieStatusSchema.parse(status), ...common });
        batch.movies.push(created.id);
        await prisma.movie.update({ where: { id: created.id }, data: personal });
        result.created.push({ kind: 'movie', id: created.id, title: created.title });
      }
    } catch (e) {
      if (e instanceof HttpError && e.status === 409) result.skipped.push({ title, reason: 'Already in the library' });
      else result.failed.push({ title, message: e instanceof Error ? e.message : 'Unknown error' });
    }
  }

  if (batch.series.length + batch.movies.length > 0) {
    const value = JSON.stringify(batch);
    await prisma.appSetting.upsert({ where: { key: KEY_LAST_BATCH }, create: { key: KEY_LAST_BATCH, value }, update: { value } });
  }
  return result;
}

async function readBatch(): Promise<StoredBatch | null> {
  const row = await prisma.appSetting.findUnique({ where: { key: KEY_LAST_BATCH } });
  if (!row) return null;
  try { return JSON.parse(row.value) as StoredBatch; } catch { return null; }
}

export async function lastImport(): Promise<LastImportDTO | null> {
  const b = await readBatch();
  if (!b) return null;
  const [series, movies] = await Promise.all([
    prisma.series.count({ where: { id: { in: b.series } } }),
    prisma.movie.count({ where: { id: { in: b.movies } } }),
  ]);
  if (series + movies === 0) return null;
  return { batchId: b.batchId, at: b.at, label: b.label, series, movies };
}

/** Remove exactly the titles the last import added. Titles that were already there are untouched. */
export async function undoLastImport(): Promise<{ series: number; movies: number }> {
  const b = await readBatch();
  if (!b) throw new HttpError(404, 'There is no import to undo');
  const [s, m] = await prisma.$transaction([
    prisma.series.deleteMany({ where: { id: { in: b.series } } }),
    prisma.movie.deleteMany({ where: { id: { in: b.movies } } }),
    prisma.appSetting.deleteMany({ where: { key: KEY_LAST_BATCH } }),
  ]);
  return { series: s.count, movies: m.count };
}

