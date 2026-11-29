import { describe, expect, it } from 'vitest';
import { advanceOne } from './progress';
import { airedCountForSeason, computeAvailability, makeIsAired, upcomingFor } from './availability';
import type { AvailabilitySeason } from './availability';
import { compareUpcoming, dashboardSection } from './dashboard';

const today = new Date('2026-06-10T12:00:00Z');
const d = (s: string) => new Date(`${s}T00:00:00Z`);
const season = (n: number, episodeCount: number, airedCount: number | null, extra: Partial<AvailabilitySeason> = {}): AvailabilitySeason => ({
  seasonNumber: n, episodeCount, airedCount, watched: false, tracked: true, ...extra,
});

describe('airedCountForSeason', () => {
  const base = { episodeCount: 6, seasonAirDate: d('2026-05-01'), seasonNumber: 2, next: null, tmdbEnded: false };
  const ep = (n: number, date: string | null) => ({ episodeNumber: n, airDate: date ? d(date) : null });

  it('counts cached episodes with a real past date', () => {
    expect(airedCountForSeason({ ...base, episodes: [ep(1, '2026-05-01'), ep(2, '2026-05-08'), ep(3, '2026-06-10'), ep(4, '2026-06-17'), ep(5, null)] }, today)).toBe(3);
  });
  it('stops at the first unaired episode even if a later one has an earlier date', () => {
    expect(airedCountForSeason({ ...base, episodes: [ep(1, '2026-05-01'), ep(2, '2026-07-01'), ep(3, '2026-05-02')] }, today)).toBe(1);
  });
  it('without cached episodes uses the next-episode pointer for an ongoing season', () => {
    expect(airedCountForSeason({ ...base, episodes: [], next: { season: 2, episode: 4 } }, today)).toBe(3);
  });
  it('without cached episodes treats a past season date as fully aired and a future one as not aired', () => {
    expect(airedCountForSeason({ ...base, episodes: [] }, today)).toBe(6);
    expect(airedCountForSeason({ ...base, episodes: [], seasonAirDate: d('2026-09-01') }, today)).toBe(0);
  });
  it('without any dates only an ended series counts as aired', () => {
    expect(airedCountForSeason({ ...base, episodes: [], seasonAirDate: null }, today)).toBe(0);
    expect(airedCountForSeason({ ...base, episodes: [], seasonAirDate: null, tmdbEnded: true }, today)).toBe(6);
  });
});

describe('computeAvailability', () => {
  it('counts aired episodes after the watched position', () => {
    const a = computeAvailability({ seasons: [season(1, 10, 10, { watched: true }), season(2, 10, 8)], currentSeason: 2, currentEpisode: 5 });
    expect(a).toEqual({ unwatchedAired: 3, first: { season: 2, episode: 6 }, specialsUnwatched: 0 });
  });
  it('reports nothing when everything aired is watched, even if more episodes are scheduled', () => {
    const a = computeAvailability({ seasons: [season(1, 10, 10, { watched: true }), season(2, 10, 4)], currentSeason: 2, currentEpisode: 4 });
    expect(a.unwatchedAired).toBe(0);
    expect(a.first).toBeNull();
  });
  it('spans seasons and reports the first unwatched episode', () => {
    const a = computeAvailability({ seasons: [season(1, 8, 8, { watched: true }), season(2, 8, 8), season(3, 8, 2)], currentSeason: null, currentEpisode: null });
    expect(a).toMatchObject({ unwatchedAired: 10, first: { season: 2, episode: 1 } });
  });
  it('treats seasons before an explicit current season as covered', () => {
    const a = computeAvailability({ seasons: [season(1, 8, 8), season(2, 8, 8), season(3, 8, 8)], currentSeason: 3, currentEpisode: 8 });
    expect(a.unwatchedAired).toBe(0);
  });
  it('keeps specials apart and ignores untracked seasons', () => {
    const a = computeAvailability({ seasons: [season(0, 3, 3), season(1, 8, 8, { watched: true }), season(2, 8, 8, { tracked: false })], currentSeason: null, currentEpisode: null });
    expect(a).toEqual({ unwatchedAired: 0, first: null, specialsUnwatched: 3 });
  });
  it('falls back to the episode count when aired counts are unknown', () => {
    expect(computeAvailability({ seasons: [season(1, 5, null)], currentSeason: null, currentEpisode: null }).unwatchedAired).toBe(5);
  });
});

describe('isAired in nextEpisode', () => {
  it('does not offer an unaired episode as the next one', () => {
    const seasons = [season(1, 10, 10, { watched: true }), season(2, 10, 3)];
    const p = { seasons, currentSeason: 2, currentEpisode: 3 };
    expect(advanceOne(p, makeIsAired(seasons))).toBeNull();
    expect(advanceOne({ ...p, currentEpisode: 2 }, makeIsAired(seasons))?.episode).toEqual({ season: 2, episode: 3 });
  });
});

describe('upcomingFor', () => {
  const base = { tmdbStatus: 'Returning Series', nextEpisodeAirDate: null, nextEpisodeSeason: null, nextEpisodeNumber: null, futureEpisodeDate: null, seasonAirDates: [] };
  it('prefers the next-episode date', () => {
    expect(upcomingFor({ ...base, nextEpisodeAirDate: d('2026-06-20'), nextEpisodeSeason: 2, nextEpisodeNumber: 5 }, today)).toEqual({ kind: 'date', date: d('2026-06-20').toISOString(), label: 'S02E05' });
  });
  it('uses a future season date, then "not announced" for returning series, else nothing', () => {
    expect(upcomingFor({ ...base, seasonAirDates: [{ seasonNumber: 3, airDate: d('2026-10-01') }] }, today)).toMatchObject({ kind: 'date', label: 'Season 3' });
    expect(upcomingFor(base, today)).toEqual({ kind: 'unannounced' });
    expect(upcomingFor({ ...base, tmdbStatus: 'Ended' }, today)).toBeNull();
  });
  it('ignores a next-episode date in the past', () => {
    expect(upcomingFor({ ...base, nextEpisodeAirDate: d('2026-06-01') }, today)).toEqual({ kind: 'unannounced' });
  });
});

describe('dashboardSection', () => {
  const none = { unwatchedAired: 0, first: null, specialsUnwatched: 0 };
  const some = { unwatchedAired: 2, first: { season: 1, episode: 1 }, specialsUnwatched: 0 };
  it('sorts by the chosen status and never changes it', () => {
    expect(dashboardSection('WATCHING', some, 5)).toBe('watching');
    expect(dashboardSection('UP_TO_DATE', some, 5)).toBe('newEpisodes');
    expect(dashboardSection('UP_TO_DATE', none, 5)).toBe('upToDate');
    expect(dashboardSection('WISHLIST', none, 0)).toBe('upcoming');
    expect(dashboardSection('WISHLIST', some, 5)).toBeNull();
    expect(dashboardSection('COMPLETED', some, 5)).toBeNull();
    expect(dashboardSection('DROPPED', none, 0)).toBeNull();
  });
  it('orders dates before "not announced"', () => {
    const list = [{ kind: 'unannounced' as const }, { kind: 'date' as const, date: '2026-08-01T00:00:00.000Z', label: null }, { kind: 'date' as const, date: '2026-07-01T00:00:00.000Z', label: null }];
    expect([...list].sort(compareUpcoming).map((u) => (u.kind === 'date' ? u.date.slice(0, 7) : 'n/a'))).toEqual(['2026-07', '2026-08', 'n/a']);
  });
});
