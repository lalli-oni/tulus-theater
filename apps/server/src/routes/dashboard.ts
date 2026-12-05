import { Router } from 'express';
import { prisma } from '../db.js';
import { HttpError, handler, idParam } from '../http.js';
import { buildDashboard } from '../services/dashboard.js';
import { getRefreshStatus, refreshAll, refreshMovie } from '../services/refresh.js';

export const dashboardRouter = Router();
dashboardRouter.get('/', handler(async (_req, res) => { res.json(await buildDashboard()); }));

export const refreshRouter = Router();
refreshRouter.get('/', handler(async (_req, res) => { res.json(await getRefreshStatus()); }));

/** Refresh everything now ("Refresh all now"). Waits for the run so the caller gets the summary. */
refreshRouter.post('/', handler(async (_req, res) => {
  if (!(await getRefreshStatus()).tmdbConfigured) throw new HttpError(503, 'TMDB_API_KEY is not set');
  res.json(await refreshAll({ force: true }));
}));

refreshRouter.post('/movies/:id', handler(async (req, res) => {
  const id = idParam(req);
  if (!(await prisma.movie.findUnique({ where: { id }, select: { id: true } }))) throw new HttpError(404, 'Movie not found');
  res.json(await refreshMovie(id));
}));
