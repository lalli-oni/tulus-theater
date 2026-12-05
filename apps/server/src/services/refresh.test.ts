import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../db.js';
import { buildDashboard } from './dashboard.js';
import { refreshAll, refreshSeries, seasonNeedsRefresh } from './refresh.js';
import type { TmdbClient } from './tmdb.js';

const NOW = new Date('2026-06-10T12:00:00Z');
const d = (s: string) => new Date(`${s}T00:00:00Z`);

const show = (over: Record<string, unknown> = {}) => ({
  id: 700, name: 'Renamed Show', overview: 'New synopsis', poster_path: '/new.jpg', status: 'Returning Series',
  number_of_seasons: 2, number_of_episodes: 6, episode_run_time: [45], genres: [{ id: 18, name: 'Drama' }],
  next_episode_to_air: { air_date: '2026-06-24', season_number: 2, episode_number: 4 },
  seasons: [
    { season_number: 0, name: 'Specials', episode_count: 1 },
    { season_number: 1, name: 'Season 1', episode_count: 3, air_date: '2026-01-07' },
    { season_number: 2, name: 'Season 2', episode_count: 4, air_date: '2026-05-27' },
  ],
  ...over,
});
const seasonEps = (n: number) => ({
  1: { episodes: [{ episode_number: 1, air_date: '2026-01-07' }, { episode_number: 2, air_date: '2026-01-14' }, { episode_number: 3, air_date: '2026-01-21' }] },
  2: { episodes: [{ episode_number: 1, air_date: '2026-05-27' }, { episode_number: 2, air_date: '2026-06-03' }, { episode_number: 3, air_date: '2026-06-10' }, { episode_number: 4, air_date: '2026-06-24' }] },
  0: { episodes: [{ episode_number: 1, air_date: '2025-12-25' }] },
}[n as 0 | 1 | 2]);

function client(handlers: Record<string, () => unknown>, stale = false): TmdbClient {
  return {
    get: vi.fn(async (path: string) => {
      const h = handlers[path];
      if (!h) throw new Error(`unexpected ${path}`);
      return { data: h(), stale };
    }),
  } as unknown as TmdbClient;
}
const ok = (): Record<string, () => unknown> => ({
  '/tv/700': () => show(),
  '/tv/700/season/0': () => seasonEps(0),
  '/tv/700/season/1': () => seasonEps(1),
  '/tv/700/season/2': () => seasonEps(2),
});

async function seed(status = 'UP_TO_DATE') {
  await prisma.series.deleteMany();
  return prisma.series.create({
    data: {
      tmdbId: 700, title: 'Old title', status, addedBy: 'ALECHA', suggestedBy: 'Sam', rating: 4.5, notes: 'our notes',
      currentSeason: 2, currentEpisode: 1, dateAdded: d('2026-01-01'), tmdbStatus: 'Returning Series',
      seasons: { create: [
        { seasonNumber: 0, episodeCount: 1, tracked: false },
        { seasonNumber: 1, episodeCount: 3, watched: true },
        { seasonNumber: 2, episodeCount: 2 },
      ] },
    },
  });
}

beforeEach(async () => { await prisma.appSetting.deleteMany(); });

describe('refreshSeries keeps personal data', () => {
  it('updates TMDB fields and episodes but never touches personal fields or season flags', async () => {
    const s = await seed();
    const r = await refreshSeries(s.id, { client: client(ok()), now: NOW });
    expect(r).toEqual({ ok: true, error: null });

    const after = await prisma.series.findUniqueOrThrow({ where: { id: s.id }, include: { seasons: { include: { episodes: true }, orderBy: { seasonNumber: 'asc' } } } });
    // TMDB-owned
    expect(after).toMatchObject({ title: 'Renamed Show', synopsis: 'New synopsis', numberOfEpisodes: 6, nextEpisodeNumber: 4, lastRefreshedAt: NOW, lastRefreshError: null });
    expect(after.seasons.map((x) => [x.seasonNumber, x.episodeCount, x.episodes.length])).toEqual([[0, 1, 1], [1, 3, 3], [2, 4, 4]]);
    // Personal
    expect(after).toMatchObject({ status: 'UP_TO_DATE', addedBy: 'ALECHA', suggestedBy: 'Sam', rating: 4.5, notes: 'our notes', currentSeason: 2, currentEpisode: 1 });
    expect(after.seasons.map((x) => [x.seasonNumber, x.watched, x.tracked])).toEqual([[0, false, false], [1, true, true], [2, false, true]]);
  });

  it('does not change the status when new episodes appear', async () => {
    const s = await seed('UP_TO_DATE');
    await refreshSeries(s.id, { client: client(ok()), now: NOW });
    expect((await prisma.series.findUniqueOrThrow({ where: { id: s.id } })).status).toBe('UP_TO_DATE');
    expect(await prisma.changeLog.count({ where: { seriesId: s.id } })).toBe(0);
  });

  it('keeps cached episodes and the last good refresh when TMDB is unreachable', async () => {
    const s = await seed();
    await refreshSeries(s.id, { client: client(ok()), now: NOW });
    const later = new Date(NOW.getTime() + 3 * 86400_000);
    const r = await refreshSeries(s.id, { client: client(ok(), true), now: later });
    expect(r.ok).toBe(false);
    const after = await prisma.series.findUniqueOrThrow({ where: { id: s.id }, include: { seasons: { include: { episodes: true } } } });
    expect(after.lastRefreshedAt).toEqual(NOW);
    expect(after.lastRefreshError).toMatch(/TMDB/);
    expect(after.title).toBe('Renamed Show');
    expect(after.seasons.flatMap((x) => x.episodes)).toHaveLength(8);
    expect(after).toMatchObject({ notes: 'our notes', status: 'UP_TO_DATE' });
  });

  it('one failing season is reported but the others are still cached, and a later success clears the error', async () => {
    const s = await seed();
    const handlers = { ...ok(), '/tv/700/season/1': () => { throw new Error('boom'); } };
    const r = await refreshSeries(s.id, { client: client(handlers), now: NOW });
    expect(r.ok).toBe(false);
    expect(r.error).toContain('Season 1: boom');
    const mid = await prisma.series.findUniqueOrThrow({ where: { id: s.id }, include: { seasons: { include: { episodes: true } } } });
    expect(mid.lastRefreshedAt).toBeNull();
    expect(mid.seasons.find((x) => x.seasonNumber === 2)!.episodes).toHaveLength(4);
    expect(mid.seasons.find((x) => x.seasonNumber === 1)!.episodes).toHaveLength(0);

    expect((await refreshSeries(s.id, { client: client(ok()), now: NOW })).ok).toBe(true);
    expect(await prisma.series.findUniqueOrThrow({ where: { id: s.id } })).toMatchObject({ lastRefreshError: null, lastRefreshedAt: NOW });
  });
});

describe('seasonNeedsRefresh', () => {
  const eps = (...dates: Array<string | null>) => dates.map((x) => ({ airDate: x ? d(x) : null }));
  it('skips a finished, fully cached season and refreshes ongoing or incomplete ones', () => {
    expect(seasonNeedsRefresh({ seasonNumber: 1, episodeCount: 2, episodes: eps('2025-01-01', '2025-01-08') }, 2, NOW, false)).toBe(false);
    expect(seasonNeedsRefresh({ seasonNumber: 2, episodeCount: 2, episodes: eps('2025-01-01', '2025-01-08') }, 2, NOW, false)).toBe(true); // latest season
    expect(seasonNeedsRefresh({ seasonNumber: 1, episodeCount: 2, episodes: eps('2025-01-01', '2026-12-01') }, 2, NOW, false)).toBe(true); // future date
    expect(seasonNeedsRefresh({ seasonNumber: 1, episodeCount: 3, episodes: eps('2025-01-01') }, 2, NOW, false)).toBe(true); // count changed
    expect(seasonNeedsRefresh({ seasonNumber: 1, episodeCount: 2, episodes: [] }, 2, NOW, false)).toBe(true);
    expect(seasonNeedsRefresh({ seasonNumber: 1, episodeCount: 2, episodes: eps('2025-01-01', '2025-01-08') }, 2, NOW, true)).toBe(true);
  });
});

describe('refreshAll', () => {
  it('only refreshes stale titles unless forced, and skips dropped ones', async () => {
    const s = await seed();
    await prisma.series.update({ where: { id: s.id }, data: { lastRefreshedAt: new Date(NOW.getTime() - 3600_000) } });
    const dropped = await prisma.series.create({ data: { tmdbId: 701, title: 'Dropped', status: 'DROPPED', addedBy: 'LALLI' } });
    const c = client(ok());
    const fresh = await refreshAll({ client: c, now: NOW });
    expect(fresh).toEqual({ refreshed: 0, failed: 0, skipped: 1 });
    expect(c.get).not.toHaveBeenCalled();

    const forced = await refreshAll({ client: c, now: NOW, force: true });
    expect(forced.refreshed).toBe(1);
    expect((await prisma.series.findUniqueOrThrow({ where: { id: dropped.id } })).lastRefreshedAt).toBeNull();

    await prisma.series.update({ where: { id: s.id }, data: { lastRefreshedAt: new Date(NOW.getTime() - 25 * 3600_000) } });
    expect((await refreshAll({ client: c, now: NOW })).refreshed).toBe(1);
  });
});

describe('dashboard availability with real air dates', () => {
  it('shows an aired, unwatched episode as new but not one that airs later', async () => {
    const s = await seed('UP_TO_DATE');
    await prisma.series.update({ where: { id: s.id }, data: { currentSeason: 2, currentEpisode: 2 } });
    await refreshSeries(s.id, { client: client(ok()), now: NOW });

    // S2E3 airs today, S2E4 on 24 June.
    let dash = await buildDashboard(NOW);
    expect(dash.newEpisodes).toHaveLength(1);
    expect(dash.newEpisodes[0]).toMatchObject({ unwatchedAired: 1, firstUnwatched: { season: 2, episode: 3 } });
    expect(dash.upToDate).toHaveLength(0);

    // Caught up: moves to Up to date, with the next date.
    await prisma.series.update({ where: { id: s.id }, data: { currentEpisode: 3 } });
    dash = await buildDashboard(NOW);
    expect(dash.newEpisodes).toHaveLength(0);
    expect(dash.upToDate[0]).toMatchObject({ unwatchedAired: 0, upcoming: { kind: 'date', label: 'S02E04' } });
    expect(dash.upToDate[0]!.series.status).toBe('UP_TO_DATE');
  });

  it('lists unreleased titles as upcoming, with "not announced" when there is no date', async () => {
    await prisma.series.deleteMany();
    await prisma.movie.deleteMany();
    await prisma.series.create({ data: { tmdbId: 800, title: 'Soon', status: 'WISHLIST', addedBy: 'LALLI', tmdbStatus: 'Returning Series', seasons: { create: [{ seasonNumber: 1, episodeCount: 8 }] } } });
    await prisma.series.create({ data: { tmdbId: 801, title: 'Dated', status: 'WISHLIST', addedBy: 'LALLI', tmdbStatus: 'In Production', seasons: { create: [{ seasonNumber: 1, episodeCount: 8, airDate: d('2026-09-01') }] } } });
    await prisma.movie.create({ data: { tmdbId: 900, title: 'Film', status: 'WISHLIST', addedBy: 'ALECHA', releaseDate: d('2026-07-04') } });
    await prisma.movie.create({ data: { tmdbId: 901, title: 'Old film', status: 'WISHLIST', addedBy: 'ALECHA', releaseDate: d('2020-07-04') } });
    const dash = await buildDashboard(NOW);
    expect(dash.upcoming.map((u) => [u.title, u.when.kind])).toEqual([['Film', 'date'], ['Dated', 'date'], ['Soon', 'unannounced']]);
  });

  it('reports refresh problems for the banner', async () => {
    const s = await seed();
    await prisma.series.update({ where: { id: s.id }, data: { lastRefreshError: 'Could not reach TMDB' } });
    const dash = await buildDashboard(NOW);
    expect(dash.refresh.problems).toEqual([{ kind: 'tv', id: s.id, title: 'Old title', message: 'Could not reach TMDB' }]);
  });
});
