import { describe, expect, it } from 'vitest';
import type { MovieDTO, SeriesDTO } from '@tulu/shared';
import type { Entry } from '../components/entries';
import { NO_FILTERS, facetsOf, genreList, histogram, passes, rangeDefs, rangeText, rescues, sortFacets } from './filters';

const g = (...names: string[]) => names.map((name, id) => ({ id, name }));
const movie = (id: number, title: string, o: Partial<MovieDTO> = {}): Entry => ({
  kind: 'movie',
  item: { id, tmdbId: id, title, posterUrl: null, synopsis: null, genres: [], tags: [], releaseDate: '2020-05-01T00:00:00.000Z', runtime: 100, status: 'WATCHED', addedBy: 'LALLI', suggestedBy: null, rating: null, notes: null, dateAdded: '2026-01-01T00:00:00.000Z', dateWatched: null, lastRefreshedAt: null, lastRefreshError: null, ...o },
});
const series = (id: number, title: string, o: Partial<SeriesDTO> = {}): Entry => ({
  kind: 'series',
  item: { id, tmdbId: id, title, posterUrl: null, synopsis: null, genres: [], tmdbStatus: null, numberOfSeasons: 2, numberOfEpisodes: 20, episodeRuntime: 45, status: 'WATCHING', addedBy: 'ALECHA', suggestedBy: null, rating: null, notes: null, currentSeason: null, currentEpisode: null, dateAdded: '2026-01-01T00:00:00.000Z', dateWatched: null, lastRefreshedAt: null, lastRefreshError: null, nextEpisodeAirDate: null, seasons: [], ...o },
});

const pool = [
  movie(1, 'The Alpha', { genres: g('Horror', 'Thriller'), rating: 4, releaseDate: '2010-01-01T00:00:00.000Z', runtime: 90, dateWatched: '2026-03-01T00:00:00.000Z' }),
  movie(2, 'Beta', { genres: g('Horror'), rating: 2, releaseDate: '2020-01-01T00:00:00.000Z', runtime: 120 }),
  movie(3, 'Gamma', { genres: g('Comedy'), releaseDate: '2024-01-01T00:00:00.000Z', runtime: 100 }),
].map(facetsOf);
const titles = (s = NO_FILTERS) => pool.filter((f) => passes(f, s)).map((f) => f.title);

describe('genre filtering', () => {
  it('matches any selected genre by default', () => {
    expect(titles({ ...NO_FILTERS, include: ['Horror', 'Comedy'] })).toEqual(['The Alpha', 'Beta', 'Gamma']);
  });
  it('requires every selected genre when matching all', () => {
    expect(titles({ ...NO_FILTERS, include: ['Horror', 'Thriller'], matchAll: true })).toEqual(['The Alpha']);
  });
  it('excludes genres', () => {
    expect(titles({ ...NO_FILTERS, exclude: ['Thriller'] })).toEqual(['Beta', 'Gamma']);
  });
  it('lists genres by how common they are', () => {
    expect(genreList(pool)).toEqual(['Horror', 'Comedy', 'Thriller']);
  });
});

describe('ranges', () => {
  it('drops titles outside the range and titles missing the value', () => {
    expect(titles({ ...NO_FILTERS, ranges: { rating: [3, 5] } })).toEqual(['The Alpha']);
    expect(titles({ ...NO_FILTERS, ranges: { year: [2015, 2026] } })).toEqual(['Beta', 'Gamma']);
  });
  it('keeps unrated titles only when asked', () => {
    expect(titles({ ...NO_FILTERS, ranges: { rating: [3, 5] }, keepUnrated: true })).toEqual(['The Alpha', 'Gamma']);
  });
  it('only offers sliders with something to choose between', () => {
    expect(rangeDefs(pool).map((d) => d.key)).toEqual(['year', 'length', 'rating']);
    expect(rangeDefs([facetsOf(movie(9, 'Solo'))]).map((d) => d.key)).toEqual([]);
  });
  it('labels length by what is on the page', () => {
    expect(rangeDefs(pool).find((d) => d.key === 'length')?.label).toBe('Runtime');
    const mixed = [...pool, facetsOf(series(5, 'Show', { episodeRuntime: 30 }))];
    expect(rangeDefs(mixed).find((d) => d.key === 'length')?.label).toBe('Length');
  });
  it('counts a histogram without the range itself', () => {
    const [year] = rangeDefs(pool);
    const s = { ...NO_FILTERS, ranges: { year: [2020, 2024] as [number, number] }, include: ['Horror'] };
    const bins = histogram(pool, s, year!);
    expect(bins.reduce((a, n) => a + n, 0)).toBe(2);
  });
  it('describes a range in words', () => {
    const [year, length, rating] = rangeDefs(pool);
    expect(rangeText(year!, undefined)).toBe('Any');
    expect(rangeText(year!, [2015, 2024])).toBe('from 2015');
    expect(rangeText(length!, [100, 110])).toBe('1h 40m–1h 50m');
    expect(rangeText(rating!, [3.5, 5])).toBe('3.5+');
  });
});

describe('series facets', () => {
  it('takes the year from the first real season, not specials', () => {
    const f = facetsOf(series(1, 'S', { seasons: [
      { seasonNumber: 0, name: null, episodeCount: 1, airDate: '2015-01-01T00:00:00.000Z', watched: false, tracked: true, airedCount: 1 },
      { seasonNumber: 1, name: null, episodeCount: 1, airDate: '2019-06-01T00:00:00.000Z', watched: false, tracked: true, airedCount: 1 },
    ] }));
    expect(f.year).toBe(2019);
    expect(f.length).toBe(45);
  });
});

describe('sorting', () => {
  it('puts missing values last in either direction', () => {
    expect(sortFacets(pool, 'rating', false).map((f) => f.title)).toEqual(['The Alpha', 'Beta', 'Gamma']);
    expect(sortFacets(pool, 'rating', true).map((f) => f.title)).toEqual(['Beta', 'The Alpha', 'Gamma']);
  });
  it('ignores a leading article in titles', () => {
    expect(sortFacets(pool, 'title', false).map((f) => f.title)).toEqual(['The Alpha', 'Beta', 'Gamma']);
  });
  it('sorts by last watched, unwatched last', () => {
    expect(sortFacets(pool, 'watched', false)[0]!.title).toBe('The Alpha');
  });
});

describe('empty results', () => {
  it('offers the single drop that brings back the most titles', () => {
    const s = { ...NO_FILTERS, q: 'zzz', include: ['Comedy'], exclude: ['Horror'] };
    const r = rescues(pool, s, rangeDefs(pool));
    expect(r.map((x) => x.text)).toEqual(['Drop the search, show 1']);
    const s2 = { ...NO_FILTERS, include: ['Horror', 'Comedy'], matchAll: true };
    expect(rescues(pool, s2, []).map((x) => x.text)[0]).toBe('Match any genre, show 3');
  });
});

describe('random order', () => {
  it('holds still for one seed, changes with another, and keeps every title', () => {
    const a = sortFacets(pool, 'random', false, 1).map((f) => f.key);
    expect(sortFacets(pool, 'random', false, 1).map((f) => f.key)).toEqual(a);
    expect([...a].sort()).toEqual(pool.map((f) => f.key).sort());
    const orders = new Set([1, 2, 3, 4, 5, 6].map((s) => sortFacets(pool, 'random', false, s).map((f) => f.key).join()));
    expect(orders.size).toBeGreaterThan(1);
  });
});
