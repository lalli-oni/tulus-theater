import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { TriviaFileSchema } from '@tulu/shared';
import type { TriviaFile } from '@tulu/shared';
import { config } from '../../config.js';

export const factId = (text: string): string =>
  crypto.createHash('sha1').update(text.toLowerCase().replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 10);

const fileFor = (tmdbId: number) => path.join(config.triviaDir, `${tmdbId}.json`);

export function readTrivia(tmdbId: number): TriviaFile | null {
  let raw: string;
  try {
    raw = fs.readFileSync(fileFor(tmdbId), 'utf8');
  } catch {
    return null;
  }
  // A hand-edited file that no longer fits the format is ignored rather than crashing the page.
  const parsed = TriviaFileSchema.safeParse(JSON.parse(raw));
  return parsed.success ? parsed.data : null;
}

/** Pretty-printed with a trailing newline so edits show up as small git diffs. */
export function writeTrivia(file: TriviaFile): void {
  fs.mkdirSync(config.triviaDir, { recursive: true });
  const target = fileFor(file.tmdbId);
  const tmp = `${target}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(file, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, target);
}
