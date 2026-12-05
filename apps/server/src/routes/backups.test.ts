import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { config } from '../config.js';
import { prisma } from '../db.js';

let server: Server;
let base: string;
beforeAll(async () => {
  fs.rmSync(config.backupDir, { recursive: true, force: true });
  await prisma.movie.deleteMany();
  await new Promise<void>((r) => { server = createApp().listen(0, '127.0.0.1', () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); fs.rmSync(config.backupDir, { recursive: true, force: true }); });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = async (method: string, path: string): Promise<{ status: number; body: any }> => {
  const res = await fetch(base + path, { method });
  return { status: res.status, body: await res.json() };
};

describe('backups API', () => {
  it('backs up now, lists, and restores', async () => {
    await prisma.movie.create({ data: { tmdbId: 7, title: 'Kept', addedBy: 'LALLI' } });
    const made = await call('POST', '/api/backups');
    expect(made.status).toBe(201);
    expect(made.body.created.kind).toBe('manual');
    expect((await call('GET', '/api/backups')).body.backups).toHaveLength(1);

    await prisma.movie.deleteMany();
    const restored = await call('POST', `/api/backups/${made.body.created.name}/restore`);
    expect(restored.status).toBe(200);
    expect(restored.body.safety.kind).toBe('pre-restore');
    expect(await prisma.movie.count()).toBe(1);
  });
  it('refuses a name that is not a backup', async () => {
    expect((await call('POST', '/api/backups/..%2Fsecret.db/restore')).status).toBe(400);
  });
});
