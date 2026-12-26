import type { MediaKind } from '@tulu/shared';

export interface TitleLink { provider: 'tmdb' | 'imdb' | 'rt'; label: string; href: string }

/**
 * Outside pages for a title. TMDB is a direct link. IMDb and Rotten Tomatoes open their search for
 * the title, because we do not store their ids (a v2 idea: fetch them with the OMDb or TMDB external ids).
 */
export function titleLinks(kind: MediaKind, tmdbId: number, title: string): TitleLink[] {
  const q = encodeURIComponent(title);
  return [
    { provider: 'tmdb', label: 'TMDB', href: `https://www.themoviedb.org/${kind}/${tmdbId}` },
    { provider: 'imdb', label: 'IMDb', href: `https://www.imdb.com/find/?q=${q}&s=tt&ttype=${kind === 'tv' ? 'tv' : 'ft'}` },
    { provider: 'rt', label: 'Rotten Tomatoes', href: `https://www.rottentomatoes.com/search?search=${q}` },
  ];
}
