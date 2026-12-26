import { z } from 'zod';
import type { AddedBy, MediaKind } from './index';

// Declared here, not imported, so the module graph stays free of runtime cycles with index.ts.
const AddedBySchema = z.enum(['ALECHA', 'LALLI', 'UNKNOWN']);

/**
 * Types for the seed/import pipeline (used by the seed script today; an in-app CSV import, issue #18, is deferred).
 * Preview = parse + match on TMDB, nothing is written. Commit = write what was confirmed.
 */

export type MatchConfidence =
  /** Title matches a TMDB result exactly. */
  | 'exact'
  /** Several exact title matches and nothing to tell them apart. The first one is selected. */
  | 'ambiguous'
  /** Spelling is close but not identical. Selected, worth a look. */
  | 'close'
  /** Nothing usable found. */
  | 'none'
  /** The sheet did not say Series or Movie. Candidates from both are listed, none selected. */
  | 'no-type'
  /** The selected match is already in the library. */
  | 'in-library';

export interface ImportCandidate {
  tmdbId: number;
  kind: MediaKind;
  title: string;
  year: number | null;
  posterUrl: string | null;
  inLibrary: boolean;
}

export interface ImportPreviewRow {
  key: string;
  title: string;
  year: number | null;
  kind: MediaKind | null;
  /** Proposed status for the selected kind. */
  status: string;
  addedBy: AddedBy;
  suggestedBy: string | null;
  rating: number | null;
  dateAdded: string | null;
  dateWatched: string | null;
  notes: string | null;
  /** Series only: seasons known to be watched, from the source (e.g. "haven't watched number 21"). */
  watchedThrough: number | null;
  sources: string[];
  confidence: MatchConfidence;
  candidates: ImportCandidate[];
  /** Index into `candidates`, or null when nothing is selected. */
  selected: number | null;
}

export const ImportItemSchema = z.object({
  kind: z.enum(['tv', 'movie']),
  tmdbId: z.number().int().positive(),
  status: z.string().min(1).max(40),
  addedBy: AddedBySchema,
  suggestedBy: z.string().trim().max(200).nullable().optional(),
  rating: z.number().min(0).max(5).nullable().optional(),
  dateAdded: z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).nullable().optional(),
  dateWatched: z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
  watchedThrough: z.number().int().min(0).nullable().optional(),
  /** Display only, used in results and errors. */
  title: z.string().max(300).optional(),
});
export type ImportItem = z.infer<typeof ImportItemSchema>;

export const ImportCommitSchema = z.object({
  items: z.array(ImportItemSchema).min(1).max(1000),
  label: z.string().trim().max(200).optional(),
});
export type ImportCommitRequest = z.infer<typeof ImportCommitSchema>;

export interface ImportResultDTO {
  batchId: string;
  created: Array<{ kind: MediaKind; id: number; title: string }>;
  skipped: Array<{ title: string; reason: string }>;
  failed: Array<{ title: string; message: string }>;
  /** Name of the backup taken just before importing, if it worked. */
  backup: string | null;
}

export interface LastImportDTO {
  batchId: string;
  at: string;
  label: string;
  series: number;
  movies: number;
}

// ---------- Backups ----------
export type BackupKind = 'manual' | 'auto' | 'pre-restore' | 'pre-import';

export interface BackupDTO {
  name: string;
  kind: BackupKind;
  createdAt: string;
  bytes: number;
}

export interface BackupListDTO {
  backups: BackupDTO[];
  /** Folder on this computer, for the "where are my backups" question. */
  directory: string;
}

// ---------- Status helpers ----------
const MOVIE_ONLY_OK = new Set(['WISHLIST', 'WATCHED', 'DROPPED']);
const SERIES_OK = new Set(['WISHLIST', 'WATCHING', 'UP_TO_DATE', 'ON_HOLD', 'COMPLETED', 'DROPPED']);

/** Make a status valid for a kind: a movie cannot be "Watching" or "Completed", and a series cannot be "Watched". */
export function coerceStatus(kind: MediaKind, status: string): string {
  const s = status.toUpperCase();
  if (kind === 'movie') {
    if (MOVIE_ONLY_OK.has(s)) return s;
    return s === 'COMPLETED' || s === 'UP_TO_DATE' ? 'WATCHED' : 'WISHLIST';
  }
  if (SERIES_OK.has(s)) return s;
  return s === 'WATCHED' ? 'COMPLETED' : 'WISHLIST';
}
