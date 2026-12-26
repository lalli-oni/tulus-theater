import fs from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { config } from '../config.js';
import { prisma } from '../db.js';
import type { MatchHit } from '../domain/import-match.js';
import { AUTO_IMPORT, buildPreview, commitImport, lastImport, undoLastImport } from './import.js';

const past = '2020-01-01';
const tv = (id: number, name: string) => ({
  id, name, overview: '', poster_path: null, status: 'Ended', number_of_seasons: 2, number_of_episodes: 4, episode_run_time: [30], genres: [{ id: 18, name: 'Drama' }],
  seasons: [{ season_number: 1, name: 'S1', episode_count: 2, air_date: past }, { season_number: 2, name: 'S2', episode_count: 2, air_date: past }],
});
const movie = (id: number, title: string) => ({ id, title, overview: '', release_date: '2014-09-24', runtime: 120, genres: [{ id: 28, name: 'Action' }] });
const season = (n: number) => ({ episodes: [1, 2].map((e) => ({ episode_number: e, air_date: past, runtime: 30 })), season_number: n });

const tmdbGet = vi.fn();
vi.mock('./tmdb.js', async (orig) => ({ ...(await orig<typeof import('./tmdb.js')>()), tmdb: () => ({ get: tmdbGet }) }));

const hit = (tmdbId: number, kind: 'tv' | 'movie', title: string, year: number | null = null): MatchHit => ({ tmdbId, kind, title, year, posterUrl: null });
const catalog: Record<string, MatchHit[]> = {
  'tv:fringe': [hit(1, 'tv', 'Fringe', 2008)],
  'movie:the equilizer': [hit(2, 'movie', 'The Equalizer', 2014)],
  'tv:babylon 5': [hit(3, 'tv', 'Babylon 5', 1994)],
  'movie:babylon 5': [],
  'movie:rocky ii': [hit(7, 'movie', 'Rocky II', 1979)],
};
const search = async (kind: 'tv' | 'movie', q: string) => catalog[`${kind}:${q.toLowerCase()}`] ?? [];

const CSV = `Done?,Timestamp,Title,Type
Yes!,8/8/2020 11:11:49,Fringe,Series
Yes,29/11/2025,The equilizer,Movie
,,Babylon 5,
,,Junk row,Series
`;

beforeEach(async () => {
  fs.rmSync(config.backupDir, { recursive: true, force: true });
  await prisma.series.deleteMany();
  await prisma.movie.deleteMany();
  await prisma.appSetting.deleteMany();
  tmdbGet.mockReset();
  tmdbGet.mockImplementation(async (path: string) => {
    if (path === '/tv/1') return { data: tv(1, 'Fringe'), stale: false };
    if (path === '/movie/2') return { data: movie(2, 'The Equalizer'), stale: false };
    if (/^\/tv\/1\/season\/(\d)$/.test(path)) return { data: season(Number(path.slice(-1))), stale: false };
    throw new Error(`unexpected ${path}`);
  });
});

describe('buildPreview', () => {
  it('matches rows and sorts them by confidence without writing anything', async () => {
    const p = await buildPreview([{ name: 'x.csv', text: CSV }], { defaultKind: 'auto', defaultAddedBy: 'UNKNOWN', search });
    const by = Object.fromEntries(p.rows.map((r) => [r.title, r.confidence]));
    expect(by).toEqual({ Fringe: 'exact', 'The equilizer': 'close', 'Babylon 5': 'no-type', 'Junk row': 'none' });
    expect(p.rows.filter((r) => AUTO_IMPORT.has(r.confidence))).toHaveLength(2);
    expect(p.rows.find((r) => r.title === 'Babylon 5')!.candidates).toHaveLength(1);
    expect(p.rows.find((r) => r.title === 'Fringe')).toMatchObject({ status: 'COMPLETED', addedBy: 'UNKNOWN', dateAdded: '2020-08-08' });
    expect(await prisma.series.count()).toBe(0);
  });
  it('flags titles that are already in the library', async () => {
    await prisma.series.create({ data: { tmdbId: 1, title: 'Fringe', addedBy: 'LALLI' } });
    const p = await buildPreview([{ name: 'x.csv', text: CSV }], { defaultKind: 'auto', defaultAddedBy: 'UNKNOWN', search });
    expect(p.rows.find((r) => r.title === 'Fringe')!.confidence).toBe('in-library');
  });
});

describe('numerals', () => {
  it('finds "Rocky 2" through its roman numeral spelling', async () => {
    const p = await buildPreview([{ name: 'x.csv', text: 'Title,Type\nRocky 2,Movie' }], { defaultKind: 'auto', defaultAddedBy: 'UNKNOWN', search });
    expect(p.rows[0]).toMatchObject({ confidence: 'exact', selected: 0 });
    expect(p.rows[0]!.candidates).toHaveLength(1);
  });
});

describe('commitImport and undo', () => {
  const items = [
    { kind: 'tv' as const, tmdbId: 1, status: 'COMPLETED', addedBy: 'UNKNOWN' as const, rating: 4.5, notes: 'Great', dateAdded: '2020-08-08', title: 'Fringe' },
    { kind: 'movie' as const, tmdbId: 2, status: 'WATCHED', addedBy: 'ALECHA' as const, title: 'The equilizer' },
  ];

  it('writes personal data and marks a finished series watched so nothing shows as new', async () => {
    const r = await commitImport({ items });
    expect(r.created).toHaveLength(2);
    expect(r.failed).toEqual([]);
    expect(r.backup).toMatch(/pre-import/);

    const s = await prisma.series.findFirstOrThrow({ include: { seasons: true } });
    expect(s).toMatchObject({ status: 'COMPLETED', addedBy: 'UNKNOWN', rating: 4.5, notes: 'Great', currentSeason: null });
    expect(s.dateAdded.toISOString().slice(0, 10)).toBe('2020-08-08');
    expect(s.seasons.map((x) => [x.seasonNumber, x.watched])).toEqual(expect.arrayContaining([[1, true], [2, true]]));
    expect(await prisma.movie.findFirstOrThrow()).toMatchObject({ status: 'WATCHED', addedBy: 'ALECHA' });
  });

  it('coerces a status that does not fit the kind, and skips duplicates instead of failing', async () => {
    await commitImport({ items: [{ ...items[1]!, status: 'COMPLETED' }] });
    expect((await prisma.movie.findFirstOrThrow()).status).toBe('WATCHED');
    const again = await commitImport({ items: [items[1]!, items[1]!] });
    expect(again.skipped.map((s) => s.reason)).toEqual(['Already in the library', 'Listed twice, kept the first']);
    expect(again.created).toEqual([]);
  });

  it('reports a failing title and carries on with the rest', async () => {
    tmdbGet.mockImplementation(async (path: string) => {
      if (path === '/tv/1') throw new Error('TMDB down');
      if (path === '/movie/2') return { data: movie(2, 'The Equalizer'), stale: false };
      throw new Error('unexpected');
    });
    const r = await commitImport({ items });
    expect(r.failed).toEqual([{ title: 'Fringe', message: 'TMDB down' }]);
    expect(r.created).toHaveLength(1);
  });

  it('undoes exactly what the last import added', async () => {
    const existing = await prisma.movie.create({ data: { tmdbId: 99, title: 'Mine', addedBy: 'LALLI' } });
    await commitImport({ items, label: 'Seed' });
    expect(await lastImport()).toMatchObject({ label: 'Seed', series: 1, movies: 1 });
    expect(await undoLastImport()).toEqual({ series: 1, movies: 1 });
    expect(await prisma.series.count()).toBe(0);
    expect((await prisma.movie.findMany()).map((m) => m.id)).toEqual([existing.id]);
    expect(await lastImport()).toBeNull();
    await expect(undoLastImport()).rejects.toMatchObject({ status: 404 });
  });
});
