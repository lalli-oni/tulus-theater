import type { MediaKind } from '@tulu/shared';

export interface TitleLink { provider: 'tmdb' | 'imdb' | 'rt' | 'letterboxd' | 'justwatch' | 'similar'; label: string; href: string }

/**
 * Outside pages for a title. TMDB, Letterboxd and the TMDB recommendations page are direct links. IMDb and Rotten Tomatoes open their search for
 * the title, because we do not store their ids (a v2 idea: fetch them with the OMDb or TMDB external ids).
 */
export function titleLinks(kind: MediaKind, tmdbId: number, title: string): TitleLink[] {
  const q = encodeURIComponent(title);
  const links: TitleLink[] = [
    { provider: 'tmdb', label: 'TMDB', href: `https://www.themoviedb.org/${kind}/${tmdbId}` },
    { provider: 'imdb', label: 'IMDb', href: `https://www.imdb.com/find/?q=${q}&s=tt&ttype=${kind === 'tv' ? 'tv' : 'ft'}` },
    { provider: 'rt', label: 'Rotten Tomatoes', href: `https://www.rottentomatoes.com/search?search=${q}` },
    { provider: 'justwatch', label: 'JustWatch (where to watch)', href: `https://www.justwatch.com/us/search?q=${q}` },
    { provider: 'similar', label: 'Similar titles (TMDB)', href: `https://www.themoviedb.org/${kind}/${tmdbId}/recommendations` },
  ];
  // Letterboxd only has films, and redirects from the TMDB id.
  if (kind === 'movie') links.splice(3, 0, { provider: 'letterboxd', label: 'Letterboxd', href: `https://letterboxd.com/tmdb/${tmdbId}/` });
  return links;
}
