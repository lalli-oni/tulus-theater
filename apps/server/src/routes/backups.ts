import { Router } from 'express';
import type { BackupListDTO } from '@tulu/shared';
import { config } from '../config.js';
import { handler } from '../http.js';
import { createBackup, listBackups, restoreBackup } from '../services/backup.js';

export const backupsRouter = Router();

const list = (): BackupListDTO => ({ backups: listBackups(), directory: config.backupDir });

backupsRouter.get('/', handler(async (_req, res) => { res.json(list()); }));

backupsRouter.post(
  '/',
  handler(async (_req, res) => {
    const created = await createBackup('manual');
    res.status(201).json({ created, ...list() });
  }),
);

backupsRouter.post(
  '/:name/restore',
  handler(async (req, res) => {
    const result = await restoreBackup(String(req.params.name));
    res.json({ ...result, ...list() });
  }),
);
