import { Router } from 'express';
import { CreateMovieSchema, ListQuerySchema, SetTriviaRatingSchema, UpdateMovieSchema } from '@tulu/shared';
import type { Prisma } from '@prisma/client';
import { prisma } from '../db.js';
import { HttpError, handler, idParam, parse } from '../http.js';
import { movieInclude, toMovieDTO } from '../services/dto.js';
import { createMovieFromTmdb } from '../services/library.js';
import { generateTrivia, getTrivia, setFactRating } from '../services/trivia/index.js';

export const moviesRouter = Router();

moviesRouter.get(
  '/',
  handler(async (req, res) => {
    const { q, status, genre, addedBy } = parse(ListQuerySchema, req.query);
    const where: Prisma.MovieWhereInput = {};
    if (q) where.title = { contains: q };
    if (status) where.status = { in: status.split(',') };
    if (genre) where.genres = { some: { genreId: genre } };
    if (addedBy) where.addedBy = addedBy;
    const rows = await prisma.movie.findMany({ where, include: movieInclude, orderBy: { title: 'asc' } });
    res.json(rows.map(toMovieDTO));
  }),
);

moviesRouter.get(
  '/:id',
  handler(async (req, res) => {
    const row = await prisma.movie.findUnique({ where: { id: idParam(req) }, include: movieInclude });
    if (!row) throw new HttpError(404, 'Movie not found');
    res.json(toMovieDTO(row));
  }),
);

moviesRouter.get(
  '/:id/trivia',
  handler(async (req, res) => {
    res.json(await getTrivia(idParam(req)));
  }),
);

moviesRouter.post(
  '/:id/trivia/generate',
  handler(async (req, res) => {
    res.json(await generateTrivia(idParam(req), req.query.force === '1'));
  }),
);

moviesRouter.put(
  '/:id/trivia/:factId/rating',
  handler(async (req, res) => {
    const { rating } = parse(SetTriviaRatingSchema, req.body);
    await setFactRating(idParam(req), String(req.params.factId), rating);
    res.status(204).end();
  }),
);

moviesRouter.post(
  '/',
  handler(async (req, res) => {
    const row = await createMovieFromTmdb(parse(CreateMovieSchema, req.body));
    res.status(201).json(toMovieDTO(row));
  }),
);

moviesRouter.patch(
  '/:id',
  handler(async (req, res) => {
    const id = idParam(req);
    const { tags, dateWatched, ...rest } = parse(UpdateMovieSchema, req.body);
    try {
      const row = await prisma.$transaction(async (tx) => {
        if (tags) {
          const unique = [...new Set(tags)];
          const tagRows = await Promise.all(unique.map((name) => tx.tag.upsert({ where: { name }, create: { name }, update: {} })));
          await tx.movieTag.deleteMany({ where: { movieId: id } });
          await tx.movieTag.createMany({ data: tagRows.map((t) => ({ movieId: id, tagId: t.id })) });
        }
        return tx.movie.update({
          where: { id },
          data: { ...rest, ...(dateWatched !== undefined && { dateWatched: dateWatched ? new Date(dateWatched) : null }) },
          include: movieInclude,
        });
      });
      res.json(toMovieDTO(row));
    } catch (e) {
      if ((e as { code?: string }).code === 'P2025') throw new HttpError(404, 'Movie not found');
      throw e;
    }
  }),
);

moviesRouter.delete(
  '/:id',
  handler(async (req, res) => {
    try {
      await prisma.movie.delete({ where: { id: idParam(req) } });
      res.status(204).end();
    } catch (e) {
      if ((e as { code?: string }).code === 'P2025') throw new HttpError(404, 'Movie not found');
      throw e;
    }
  }),
);
