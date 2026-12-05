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
});
