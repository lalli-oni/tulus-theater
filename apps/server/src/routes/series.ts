import { Router } from 'express';
import { CreateSeriesSchema, ListQuerySchema, UpdateSeasonSchema, UpdateSeriesSchema, WatchedThroughSchema, advanceOne, makeIsAired, validateCurrent, watchedThrough } from '@tulu/shared';
import type { ProgressResult } from '@tulu/shared';
import type { Prisma } from '@prisma/client';
import { prisma } from '../db.js';
import { HttpError, handler, idParam, parse } from '../http.js';
import { seriesInclude, toSeriesDTO } from '../services/dto.js';
import { runProgressAction } from '../services/progress.js';
import { createSeriesFromTmdb } from '../services/library.js';
import { refreshSeries } from '../services/refresh.js';

export const seriesRouter = Router();

seriesRouter.get(
  '/',
  handler(async (req, res) => {
    const { q, status, genre, addedBy } = parse(ListQuerySchema, req.query);
    const where: Prisma.SeriesWhereInput = {};
    if (q) where.title = { contains: q };
    if (status) where.status = { in: status.split(',') };
    if (genre) where.genres = { some: { genreId: genre } };
    if (addedBy) where.addedBy = addedBy;
    const rows = await prisma.series.findMany({ where, include: seriesInclude, orderBy: { title: 'asc' } });
    res.json(rows.map((r) => toSeriesDTO(r)));
  }),
);

seriesRouter.get(
  '/:id',
  handler(async (req, res) => {
    const row = await prisma.series.findUnique({ where: { id: idParam(req) }, include: seriesInclude });
    if (!row) throw new HttpError(404, 'Series not found');
    res.json(toSeriesDTO(row));
  }),
);

seriesRouter.post(
  '/',
  handler(async (req, res) => {
    const row = await createSeriesFromTmdb(parse(CreateSeriesSchema, req.body));
    res.status(201).json(toSeriesDTO(row));
  }),
);

const load = (id: number) => prisma.series.findUniqueOrThrow({ where: { id }, include: seriesInclude });
const asResult = async (id: number, change: ProgressResult['change']): Promise<ProgressResult> => ({ series: toSeriesDTO(await load(id)), change });

seriesRouter.patch(
  '/:id',
  handler(async (req, res) => {
    const id = idParam(req);
    const input = parse(UpdateSeriesSchema, req.body);
    const { dateWatched, ...rest } = input;
    const existing = await prisma.series.findUnique({ where: { id }, include: { seasons: true } });
    if (!existing) throw new HttpError(404, 'Series not found');

    // Validate the current season/episode pair against what we will store.
    const touchesCurrent = 'currentSeason' in input || 'currentEpisode' in input;
    if (touchesCurrent) {
      const season = 'currentSeason' in input ? (input.currentSeason ?? null) : existing.currentSeason;
      let episode = 'currentEpisode' in input ? (input.currentEpisode ?? null) : existing.currentEpisode;
      if (season === null) episode = null; // clearing the season clears the episode too
      const problem = validateCurrent(existing.seasons, season, episode);
      if (problem) throw new HttpError(400, problem);
      rest.currentSeason = season;
      rest.currentEpisode = episode;
    }

    // Progress and status edits are logged so they can be undone. An explicit status choice is never second-guessed.
    const statusChanged = rest.status !== undefined && rest.status !== existing.status;
    await runProgressAction(id, {
      action: touchesCurrent ? 'position' : 'status',
      automate: touchesCurrent && rest.status === undefined,
      apply: async (tx) => {
        await tx.series.update({ where: { id }, data: { ...rest, ...(dateWatched !== undefined && { dateWatched: dateWatched ? new Date(dateWatched) : null }) } });
        if (touchesCurrent) return rest.currentSeason ? `Position set to S${String(rest.currentSeason).padStart(2, '0')}${rest.currentEpisode ? `E${String(rest.currentEpisode).padStart(2, '0')}` : ''}` : 'Position cleared';
        return statusChanged ? `Status changed to ${String(rest.status).toLowerCase().replace(/_/g, ' ')}` : 'Details edited';
      },
    });
    res.json(toSeriesDTO(await load(id)));
  }),
);

/** Mark one season watched/unwatched, or tracked/untracked. */
seriesRouter.patch(
  '/:id/seasons/:season',
  handler(async (req, res) => {
    const id = idParam(req);
    const seasonNumber = Number(req.params.season);
    if (!Number.isInteger(seasonNumber) || seasonNumber < 0) throw new HttpError(400, 'Invalid season');
    const input = parse(UpdateSeasonSchema, req.body);
    const series = await prisma.series.findUnique({ where: { id } });
    if (!series) throw new HttpError(404, 'Series not found');
    const season = await prisma.season.findUnique({ where: { seriesId_seasonNumber: { seriesId: id, seasonNumber } } });
    if (!season) throw new HttpError(404, 'Season not found');

    const label = seasonNumber === 0 ? 'Specials' : `Season ${seasonNumber}`;
    const change = await runProgressAction(id, {
      action: 'season',
      automate: true,
      apply: async (tx) => {
        await tx.season.update({ where: { id: season.id }, data: input });
        // A fully watched or untracked season no longer needs a partial-progress pointer.
        if ((input.watched === true || input.tracked === false) && series.currentSeason === seasonNumber) {
          await tx.series.update({ where: { id }, data: { currentSeason: null, currentEpisode: null } });
        }
        if (input.tracked !== undefined) return `${label} ${input.tracked ? 'tracked' : 'no longer tracked'}`;
        return `${label} marked ${input.watched ? 'watched' : 'not watched'}`;
      },
    });
    res.json(await asResult(id, change));
  }),
);

/** "We have watched through season N": one click instead of ticking every season. */
seriesRouter.post(
  '/:id/watched-through',
  handler(async (req, res) => {
    const id = idParam(req);
    const { season } = parse(WatchedThroughSchema, req.body);
    const series = await prisma.series.findUnique({ where: { id }, include: { seasons: true } });
    if (!series) throw new HttpError(404, 'Series not found');
    const change = await runProgressAction(id, {
      action: 'watched-through',
      automate: true,
      apply: async (tx) => {
        for (const u of watchedThrough(series.seasons, season)) {
          await tx.season.update({ where: { seriesId_seasonNumber: { seriesId: id, seasonNumber: u.seasonNumber } }, data: { watched: u.watched } });
        }
        // Season-level progress replaces any partial pointer.
        await tx.series.update({ where: { id }, data: { currentSeason: null, currentEpisode: null } });
        return season === null ? 'All season progress cleared' : `Marked watched through season ${season}`;
      },
    });
    res.json(await asResult(id, change));
  }),
);

/** The quick "I watched the next episode" button. */
seriesRouter.post(
  '/:id/watched-next',
  handler(async (req, res) => {
    const id = idParam(req);
    const series = await prisma.series.findUnique({ where: { id }, include: seriesInclude });
    if (!series) throw new HttpError(404, 'Series not found');
    // Real air dates: an episode that has not aired yet cannot be the next one.
    const dto = toSeriesDTO(series);
    const step = advanceOne(dto, makeIsAired(dto.seasons));
    if (!step) throw new HttpError(409, 'There is no aired episode left to mark watched');
    const code = `S${String(step.episode.season).padStart(2, '0')}E${String(step.episode.episode).padStart(2, '0')}`;
    const change = await runProgressAction(id, {
      action: 'watched-next',
      automate: true,
      apply: async (tx) => {
        for (const n of step.watchedSeasons) {
          await tx.season.update({ where: { seriesId_seasonNumber: { seriesId: id, seasonNumber: n } }, data: { watched: true } });
        }
        await tx.series.update({ where: { id }, data: { currentSeason: step.currentSeason, currentEpisode: step.currentEpisode } });
        return `Watched ${code}`;
      },
    });
    res.json(await asResult(id, change));
  }),
);

/** Refresh one series from TMDB right now. Personal data is untouched. */
seriesRouter.post(
  '/:id/refresh',
  handler(async (req, res) => {
    const id = idParam(req);
    if (!(await prisma.series.findUnique({ where: { id }, select: { id: true } }))) throw new HttpError(404, 'Series not found');
    await refreshSeries(id, { force: true });
    res.json(toSeriesDTO(await load(id)));
  }),
);

seriesRouter.delete(
  '/:id',
  handler(async (req, res) => {
    try {
      await prisma.series.delete({ where: { id: idParam(req) } });
      res.status(204).end();
    } catch (e) {
      if ((e as { code?: string }).code === 'P2025') throw new HttpError(404, 'Series not found');
      throw e;
    }
  }),
);
