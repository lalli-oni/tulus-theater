import type { Episode, Genre, Movie, MovieGenre, MovieTag, Season, Series, SeriesGenre, Tag } from '@prisma/client';
import { airedCountForSeason } from '@tulu/shared';
import type { AddedBy, MovieDTO, MovieStatus, SeriesDTO, SeriesStatus } from '@tulu/shared';

export type SeriesRow = Series & { genres: Array<SeriesGenre & { genre: Genre }>; seasons: Array<Season & { episodes: Array<Pick<Episode, 'episodeNumber' | 'airDate'>> }> };
export type MovieRow = Movie & { genres: Array<MovieGenre & { genre: Genre }>; tags: Array<MovieTag & { tag: Tag }> };

export const seriesInclude = { genres: { include: { genre: true } }, seasons: { orderBy: { seasonNumber: 'asc' as const }, include: { episodes: { select: { episodeNumber: true, airDate: true } } } } };
export const movieInclude = { genres: { include: { genre: true } }, tags: { include: { tag: true } } };

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

/** `today` is a parameter so availability can be tested against fixed dates. */
export function toSeriesDTO(s: SeriesRow, today: Date = new Date()): SeriesDTO {
  const tmdbEnded = s.tmdbStatus === 'Ended' || s.tmdbStatus === 'Canceled';
  return {
    id: s.id,
    tmdbId: s.tmdbId,
    title: s.title,
    posterUrl: s.posterUrl,
    synopsis: s.synopsis,
    genres: s.genres.map((g) => ({ id: g.genre.id, name: g.genre.name })).sort((a, b) => a.name.localeCompare(b.name)),
    tmdbStatus: s.tmdbStatus,
    numberOfSeasons: s.numberOfSeasons,
    numberOfEpisodes: s.numberOfEpisodes,
    episodeRuntime: s.episodeRuntime,
    status: s.status as SeriesStatus,
    addedBy: s.addedBy as AddedBy,
    suggestedBy: s.suggestedBy,
    rating: s.rating,
    notes: s.notes,
    currentSeason: s.currentSeason,
    currentEpisode: s.currentEpisode,
    dateAdded: s.dateAdded.toISOString(),
    dateWatched: iso(s.dateWatched),
    lastRefreshedAt: iso(s.lastRefreshedAt),
    lastRefreshError: s.lastRefreshError,
    nextEpisodeAirDate: iso(s.nextEpisodeAirDate),
    seasons: s.seasons.map((x) => ({
      seasonNumber: x.seasonNumber,
      name: x.name,
      episodeCount: x.episodeCount,
      airDate: iso(x.airDate),
      watched: x.watched,
      tracked: x.tracked,
      airedCount: airedCountForSeason(
        { episodes: x.episodes, episodeCount: x.episodeCount, seasonAirDate: x.airDate, seasonNumber: x.seasonNumber, next: { season: s.nextEpisodeSeason, episode: s.nextEpisodeNumber }, tmdbEnded },
        today,
      ),
    })),
  };
}

export function toMovieDTO(m: MovieRow): MovieDTO {
  return {
    id: m.id,
    tmdbId: m.tmdbId,
    title: m.title,
    posterUrl: m.posterUrl,
    synopsis: m.synopsis,
    genres: m.genres.map((g) => ({ id: g.genre.id, name: g.genre.name })).sort((a, b) => a.name.localeCompare(b.name)),
    tags: m.tags.map((t) => t.tag.name).sort(),
    releaseDate: iso(m.releaseDate),
    runtime: m.runtime,
    status: m.status as MovieStatus,
    addedBy: m.addedBy as AddedBy,
    suggestedBy: m.suggestedBy,
    rating: m.rating,
    notes: m.notes,
    dateAdded: m.dateAdded.toISOString(),
    dateWatched: iso(m.dateWatched),
    lastRefreshedAt: iso(m.lastRefreshedAt),
    lastRefreshError: m.lastRefreshError,
  };
}
