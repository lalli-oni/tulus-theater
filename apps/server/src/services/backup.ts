import fs from 'node:fs';
import path from 'node:path';
import type { BackupDTO, BackupKind } from '@tulu/shared';
import { config } from '../config.js';
import { prisma } from '../db.js';
import { HttpError } from '../http.js';

/**
 * Backups are plain copies of the SQLite file, made with `VACUUM INTO` so they are consistent even while the
 * app is running. File name: theater-YYYYMMDD-HHMMSS-<kind>.db (UTC). Only "auto" backups are pruned.
 */

const KINDS: BackupKind[] = ['manual', 'auto', 'pre-restore', 'pre-import'];
const NAME_RE = /^theater-(\d{8})-(\d{6})-(manual|auto|pre-restore|pre-import)\.db$/;

/** How many of each kind to keep. Manual backups are the user's and are never removed automatically. */
export const KEEP: Partial<Record<BackupKind, number>> = { auto: 14, 'pre-restore': 5, 'pre-import': 5 };

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

export function backupFileName(kind: BackupKind, now: Date): string {
  const d = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}`;
  const t = `${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}`;
  return `theater-${d}-${t}-${kind}.db`;
}

export function parseBackupName(name: string): { kind: BackupKind; createdAt: Date } | null {
  const m = NAME_RE.exec(name);
  if (!m) return null;
  const [, d, t, kind] = m;
  const createdAt = new Date(Date.UTC(+d!.slice(0, 4), +d!.slice(4, 6) - 1, +d!.slice(6, 8), +t!.slice(0, 2), +t!.slice(2, 4), +t!.slice(4, 6)));
  return { kind: kind as BackupKind, createdAt };
}

/** Names to delete so that at most `keep` remain, oldest first. Pure, for tests. */
export function namesToPrune(names: string[], kind: BackupKind, keep: number): string[] {
  return names
    .map((n) => ({ n, p: parseBackupName(n) }))
    .filter((x) => x.p?.kind === kind)
    .sort((a, b) => b.p!.createdAt.getTime() - a.p!.createdAt.getTime() || b.n.localeCompare(a.n))
    .slice(keep)
    .map((x) => x.n);
}

export function listBackups(dir = config.backupDir): BackupDTO[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .flatMap((name) => {
      const p = parseBackupName(name);
      if (!p) return [];
      return [{ name, kind: p.kind, createdAt: p.createdAt.toISOString(), bytes: fs.statSync(path.join(dir, name)).size }];
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.name.localeCompare(a.name));
}

function prune(dir: string) {
  const names = fs.readdirSync(dir);
  for (const kind of KINDS) {
    const keep = KEEP[kind];
    if (keep === undefined) continue;
    for (const n of namesToPrune(names, kind, keep)) fs.rmSync(path.join(dir, n), { force: true });
  }
}

export async function createBackup(kind: BackupKind, now: Date = new Date()): Promise<BackupDTO> {
  fs.mkdirSync(config.backupDir, { recursive: true });
  let name = backupFileName(kind, now);
  // Two backups in the same second (a restore right after a backup) must not collide.
  for (let i = 1; fs.existsSync(path.join(config.backupDir, name)); i++) name = backupFileName(kind, new Date(now.getTime() + i * 1000));
  const target = path.join(config.backupDir, name);
  await prisma.$executeRawUnsafe(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
  prune(config.backupDir);
  const stat = fs.statSync(target);
  return { name, kind, createdAt: parseBackupName(name)!.createdAt.toISOString(), bytes: stat.size };
}

/** Once per local calendar day, on launch. Keeps the newest 14. */
export async function backupOnLaunch(now: Date = new Date()): Promise<BackupDTO | null> {
  const today = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  const last = listBackups().find((b) => b.kind === 'auto');
  if (last && today(new Date(last.createdAt)) === today(now)) return null;
  // The library may be brand new (no tables yet before the first migration). Nothing to save then.
  if (!fs.existsSync(config.databaseFile)) return null;
  return createBackup('auto', now);
}

const SQLITE_MAGIC = 'SQLite format 3\0';

function isSqliteFile(file: string): boolean {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(16);
    fs.readSync(fd, buf, 0, 16, 0);
    return buf.toString('latin1') === SQLITE_MAGIC;
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Replace the live database with a backup. A safety backup of the current state is taken first, so a restore
 * can itself be undone by restoring the "pre-restore" file.
 */
export async function restoreBackup(name: string): Promise<{ restored: string; safety: BackupDTO }> {
  if (!parseBackupName(name)) throw new HttpError(400, 'Not a backup file name');
  const source = path.join(config.backupDir, name);
  if (!fs.existsSync(source)) throw new HttpError(404, 'Backup not found');
  if (!isSqliteFile(source)) throw new HttpError(400, 'That file is not a SQLite database, so it was not restored');

  const safety = await createBackup('pre-restore');
  await prisma.$disconnect();
  try {
    // Leftovers from the old database must not be replayed on top of the restored one.
    for (const ext of ['-journal', '-wal', '-shm']) fs.rmSync(config.databaseFile + ext, { force: true });
    fs.copyFileSync(source, config.databaseFile);
  } finally {
    await prisma.$connect();
  }
  return { restored: name, safety };
}
