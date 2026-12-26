import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, '../../../.env') });

const prismaDir = path.resolve(here, '../prisma');

/** Where Prisma keeps the SQLite file. A relative `file:` URL is relative to the prisma folder. */
export function resolveDatabaseFile(url: string | undefined): string {
  const raw = (url ?? 'file:../data/theater.db').replace(/^file:/, '').replace(/\?.*$/, '');
  return path.isAbsolute(raw) ? raw : path.resolve(prismaDir, raw);
}

const databaseFile = resolveDatabaseFile(process.env.DATABASE_URL);

export const config = {
  /** One JSON file per movie lives here (see @tulu/shared TriviaFile). Meant to be committed. */
  triviaDir: path.resolve(here, '../../..', process.env.TRIVIA_DIR ?? 'data/trivia'),
  /** Claude Code executable used to write trivia. On Windows set this to the full path of claude.exe if "claude" is not found. */
  claudeBin: process.env.CLAUDE_BIN ?? 'claude',
  claudeModel: process.env.CLAUDE_MODEL ?? 'haiku',
  databaseFile,
  /** Backups live next to the database unless BACKUP_DIR says otherwise (relative paths are relative to the data folder). */
  backupDir: path.resolve(path.dirname(databaseFile), process.env.BACKUP_DIR ?? 'backups'),
  port: Number(process.env.PORT ?? 3000),
  host: process.env.HOST ?? '127.0.0.1',
  tmdbApiKey: process.env.TMDB_API_KEY ?? '',
  isProd: process.env.NODE_ENV === 'production',
  webDist: path.resolve(here, '../../web/dist'),
};
