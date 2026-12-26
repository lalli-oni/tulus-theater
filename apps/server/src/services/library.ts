import type { CreateMovieInput, CreateSeriesInput } from '@tulu/shared';
import { prisma } from '../db.js';
import { HttpError } from '../http.js';
import { mapMovieDetails, mapTvDetails } from '../domain/tmdb-mapping.js';
import { movieInclude, seriesInclude } from './dto.js';
import { ensureGenres } from './genres.js';
import { refreshEpisodes } from './refresh.js';
import { tmdb } from './tmdb.js';

/** Shared by the add flow, the CSV import and the seed script, so they all create titles the same way. */

export async function createSeriesFromTmdb(input: CreateSeriesInput) {
  if (await prisma.series.findUnique({ where: { tmdbId: input.tmdbId } })) {
    throw new HttpError(409, 'This series is already in the library');
  }
  const { data } = await tmdb().get(`/tv/${input.tmdbId}`, {}, 24 * 60 * 60 * 1000);
  const meta = mapTvDetails(data as Record<string, unknown>);
  const genreIds = await ensureGenres(meta.genres);
  const row = await prisma.series.create({
    data: {
      tmdbId: meta.tmdbId,
      title: meta.title,
      posterUrl: meta.posterUrl,
      synopsis: meta.synopsis,
      tmdbStatus: meta.tmdbStatus,
      numberOfSeasons: meta.numberOfSeasons,
      numberOfEpisodes: meta.numberOfEpisodes,
      episodeRuntime: meta.episodeRuntime,
      nextEpisodeAirDate: meta.nextEpisodeAirDate,
      nextEpisodeSeason: meta.nextEpisodeSeason,
      nextEpisodeNumber: meta.nextEpisodeNumber,
      lastRefreshedAt: new Date(),
      status: input.status,
      addedBy: input.addedBy,
      suggestedBy: input.suggestedBy ?? null,
      genres: { create: genreIds.map((genreId) => ({ genreId })) },
      // Specials (season 0) are tracked by default; they never hold back Up to date or Completed.
      seasons: {
        create: meta.seasons.map((s) => ({
          seasonNumber: s.seasonNumber,
          name: s.name,
          episodeCount: s.episodeCount,
          airDate: s.airDate,
          tracked: true,
        })),
      },
    },
    include: seriesInclude,
  });
  // Cache episode air dates right away so availability works from the first view. Best effort:
  // a failure is recorded on the series and shown as a banner, and does not block adding it.
  const errors = await refreshEpisodes(row.id, row.tmdbId, tmdb(), new Date(), false).catch((e: unknown) => [e instanceof Error ? e.message : 'Could not cache episodes']);
  if (errors.length) await prisma.series.update({ where: { id: row.id }, data: { lastRefreshError: errors.join('; ') } });
  return prisma.series.findUniqueOrThrow({ where: { id: row.id }, include: seriesInclude });
}

export async function createMovieFromTmdb(input: CreateMovieInput) {
  if (await prisma.movie.findUnique({ where: { tmdbId: input.tmdbId } })) {
    throw new HttpError(409, 'This movie is already in the library');
  }
  const { data } = await tmdb().get(`/movie/${input.tmdbId}`, {}, 24 * 60 * 60 * 1000);
  const meta = mapMovieDetails(data as Record<string, unknown>);
  const genreIds = await ensureGenres(meta.genres);
  return prisma.movie.create({
    data: {
      tmdbId: meta.tmdbId,
      title: meta.title,
      posterUrl: meta.posterUrl,
      synopsis: meta.synopsis,
      releaseDate: meta.releaseDate,
      runtime: meta.runtime,
      lastRefreshedAt: new Date(),
      status: input.status,
      addedBy: input.addedBy,
      suggestedBy: input.suggestedBy ?? null,
      genres: { create: genreIds.map((genreId) => ({ genreId })) },
    },
    include: movieInclude,
  });
}
