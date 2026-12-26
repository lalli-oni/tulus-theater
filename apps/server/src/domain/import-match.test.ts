import { describe, expect, it } from 'vitest';
import { pickMatch, similarity } from './import-match.js';
import type { MatchHit } from './import-match.js';
import { progressForImport } from './import-progress.js';

const hit = (tmdbId: number, title: string, year: number | null = null, kind: 'tv' | 'movie' = 'tv'): MatchHit => ({ tmdbId, kind, title, year, posterUrl: null });

describe('pickMatch', () => {
  it('selects an exact title match ignoring case and punctuation', () => {
    expect(pickMatch({ title: 'mr.robot', year: null, kind: 'tv' }, [hit(1, 'Mr. Robot')])).toEqual({ confidence: 'exact', selected: 0 });
  });
  it('prefers the matching year, and flags several exact matches without one as ambiguous', () => {
    const hits = [hit(1, 'Dark', 2017), hit(2, 'Dark', 2008)];
    expect(pickMatch({ title: 'Dark', year: 2008, kind: 'tv' }, hits)).toEqual({ confidence: 'exact', selected: 1 });
    expect(pickMatch({ title: 'Dark', year: null, kind: 'tv' }, hits)).toEqual({ confidence: 'ambiguous', selected: 0 });
  });
  it('accepts a typo as close, but not a different title', () => {
    expect(pickMatch({ title: 'The equilizer', year: null, kind: 'movie' }, [hit(1, 'The Equalizer', 2014, 'movie')])).toEqual({ confidence: 'close', selected: 0 });
    expect(pickMatch({ title: 'martial arts %top imdb', year: null, kind: 'movie' }, [hit(1, 'Martial Law', null, 'movie')])).toEqual({ confidence: 'none', selected: null });
  });
  it('selects nothing without a type or without hits', () => {
    expect(pickMatch({ title: 'Oldboy', year: null, kind: null }, [hit(1, 'Oldboy')]).confidence).toBe('no-type');
    expect(pickMatch({ title: 'x', year: null, kind: 'tv' }, [])).toEqual({ confidence: 'none', selected: null });
  });
  it('scores similarity', () => {
    expect(similarity('Never mnd the buzzcock', 'Never Mind the Buzzcocks')).toBeGreaterThan(0.85);
    expect(similarity('abc', 'xyz')).toBe(0);
  });
});

describe('progressForImport', () => {
  const s = (n: number, count: number, aired: number | null) => ({ seasonNumber: n, episodeCount: count, airedCount: aired });
  it('marks every fully aired season watched for Completed and Up to date', () => {
    expect(progressForImport([s(0, 3, 3), s(1, 10, 10), s(2, 10, 10)], 'COMPLETED', null)).toEqual({ watchedSeasons: [1, 2], currentSeason: null, currentEpisode: null });
  });
  it('uses a position for a season that is still airing, so new episodes still show up', () => {
    expect(progressForImport([s(1, 10, 10), s(2, 10, 4)], 'UP_TO_DATE', null)).toEqual({ watchedSeasons: [1], currentSeason: 2, currentEpisode: 4 });
  });
  it('stops at a season that has not aired', () => {
    expect(progressForImport([s(1, 10, 10), s(2, 10, 0)], 'UP_TO_DATE', null)).toEqual({ watchedSeasons: [1], currentSeason: null, currentEpisode: null });
  });
  it('uses the "watched through" hint only while Watching', () => {
    expect(progressForImport([s(1, 10, 10), s(2, 10, 10), s(3, 10, 10)], 'WATCHING', 2).watchedSeasons).toEqual([1, 2]);
    expect(progressForImport([s(1, 10, 10)], 'WISHLIST', 2).watchedSeasons).toEqual([]);
    expect(progressForImport([s(1, 10, 10)], 'WATCHING', null).watchedSeasons).toEqual([]);
  });
});
