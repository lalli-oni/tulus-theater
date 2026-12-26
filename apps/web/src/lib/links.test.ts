import { describe, expect, it } from 'vitest';
import { titleLinks } from './links';

describe('titleLinks', () => {
  it('links TMDB directly and searches IMDb and Rotten Tomatoes', () => {
    const l = titleLinks('tv', 94605, 'Arcane & Co');
    expect(l[0]!.href).toBe('https://www.themoviedb.org/tv/94605');
    expect(l[1]!.href).toContain('q=Arcane%20%26%20Co');
    expect(l[2]!.href).toContain('search=Arcane%20%26%20Co');
  });
  it('uses the movie path for movies', () => {
    expect(titleLinks('movie', 603, 'The Matrix')[0]!.href).toBe('https://www.themoviedb.org/movie/603');
  });
  it('adds Letterboxd for movies only, and a TMDB recommendations link for both', () => {
    expect(titleLinks('movie', 603, 'The Matrix').find((l) => l.provider === 'letterboxd')!.href).toBe('https://letterboxd.com/tmdb/603/');
    expect(titleLinks('tv', 1, 'X').some((l) => l.provider === 'letterboxd')).toBe(false);
    expect(titleLinks('tv', 1, 'X').find((l) => l.provider === 'similar')!.href).toBe('https://www.themoviedb.org/tv/1/recommendations');
  });
});
