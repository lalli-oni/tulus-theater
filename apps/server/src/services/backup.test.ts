import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../config.js';
import { prisma } from '../db.js';
import { HttpError } from '../http.js';
import { backupFileName, backupOnLaunch, createBackup, listBackups, namesToPrune, parseBackupName, restoreBackup } from './backup.js';

beforeEach(async () => {
  fs.rmSync(config.backupDir, { recursive: true, force: true });
  await prisma.series.deleteMany();
  await prisma.movie.deleteMany();
});
afterAll(() => fs.rmSync(config.backupDir, { recursive: true, force: true }));

const addMovie = (tmdbId: number, title: string) => prisma.movie.create({ data: { tmdbId, title, addedBy: 'LALLI' } });

describe('backup names and pruning', () => {
  it('round-trips a name', () => {
    const d = new Date('2026-12-05T09:08:07Z');
    const n = backupFileName('auto', d);
    expect(n).toBe('theater-20261205-090807-auto.db');
    expect(parseBackupName(n)).toEqual({ kind: 'auto', createdAt: d });
    expect(parseBackupName('../evil.db')).toBeNull();
    expect(parseBackupName('theater-20261205-090807-other.db')).toBeNull();
  });
  it('prunes only the given kind, oldest first', () => {
    const names = [1, 2, 3, 4].map((d) => backupFileName('auto', new Date(Date.UTC(2026, 0, d)))).concat(backupFileName('manual', new Date(Date.UTC(2025, 0, 1))));
    expect(namesToPrune(names, 'auto', 2)).toEqual([names[1], names[0]]);
    expect(namesToPrune(names, 'manual', 0)).toEqual([names[4]]);
  });
});

describe('backup files', () => {
  it('creates a consistent copy that lists newest first', async () => {
    await addMovie(1, 'A');
    const first = await createBackup('manual', new Date('2026-01-01T00:00:00Z'));
    const second = await createBackup('manual', new Date('2026-01-02T00:00:00Z'));
    expect(first.bytes).toBeGreaterThan(0);
    expect(listBackups().map((b) => b.name)).toEqual([second.name, first.name]);
  });
  it('does not overwrite a backup made in the same second', async () => {
    const at = new Date('2026-01-01T00:00:00Z');
    const a = await createBackup('manual', at);
    const b = await createBackup('manual', at);
    expect(a.name).not.toBe(b.name);
  });
  it('keeps the newest 14 automatic backups and leaves manual ones', async () => {
    await createBackup('manual', new Date('2020-01-01T00:00:00Z'));
    for (let d = 1; d <= 16; d++) await createBackup('auto', new Date(Date.UTC(2026, 0, d)));
    const all = listBackups();
    expect(all.filter((b) => b.kind === 'auto')).toHaveLength(14);
    expect(all.filter((b) => b.kind === 'manual')).toHaveLength(1);
    expect(all.some((b) => b.name.includes('20260101'))).toBe(false);
  });
  it('backs up on launch once per day', async () => {
    const now = new Date(2026, 5, 10, 12, 0, 0);
    expect(await backupOnLaunch(now)).not.toBeNull();
    expect(await backupOnLaunch(new Date(2026, 5, 10, 18, 0, 0))).toBeNull();
    expect(await backupOnLaunch(new Date(2026, 5, 11, 8, 0, 0))).not.toBeNull();
  });
});

describe('restore', () => {
  it('brings back the saved library and keeps a safety copy of what was replaced', async () => {
    await addMovie(1, 'Before');
    const saved = await createBackup('manual', new Date('2026-01-01T00:00:00Z'));
    await prisma.movie.deleteMany();
    await addMovie(2, 'After');

    const r = await restoreBackup(saved.name);
    expect((await prisma.movie.findMany()).map((m) => m.title)).toEqual(['Before']);
    expect(r.safety.kind).toBe('pre-restore');

    // ...and the restore itself can be reversed.
    await restoreBackup(r.safety.name);
    expect((await prisma.movie.findMany()).map((m) => m.title)).toEqual(['After']);
  });
  it('rejects odd names, missing files and files that are not databases', async () => {
    await expect(restoreBackup('../../etc/passwd')).rejects.toMatchObject({ status: 400 });
    await expect(restoreBackup('theater-20260101-000000-manual.db')).rejects.toMatchObject({ status: 404 });
    fs.mkdirSync(config.backupDir, { recursive: true });
    fs.writeFileSync(path.join(config.backupDir, 'theater-20260101-000000-manual.db'), 'not a database at all');
    const err = await restoreBackup('theater-20260101-000000-manual.db').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).status).toBe(400);
    // The live database was not touched.
    await addMovie(9, 'Still here');
    expect(await prisma.movie.count()).toBe(1);
  });
});
