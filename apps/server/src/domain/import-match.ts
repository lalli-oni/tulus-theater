/**
 * Pure matching of a parsed row against TMDB search hits.
 * Only an exact (or very close) title is ever selected automatically. Everything else is left for a person.
 */
import type { ImportCandidate, MatchConfidence, MediaKind } from '@tulu/shared';
import { normalizeTitle } from './import-rows.js';

export type MatchHit = Omit<ImportCandidate, 'inLibrary'>;

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length]!;
}

/** 1 = identical after normalising, 0 = nothing in common. */
export function similarity(a: string, b: string): number {
  const x = normalizeTitle(a);
  const y = normalizeTitle(b);
  const longest = Math.max(x.length, y.length);
  return longest === 0 ? 0 : 1 - levenshtein(x, y) / longest;
}

export const CLOSE_THRESHOLD = 0.85;

export interface MatchResult {
  confidence: Exclude<MatchConfidence, 'in-library'>;
  /** Index into the hits passed in, or null. */
  selected: number | null;
}

export function pickMatch(row: { title: string; year: number | null; kind: MediaKind | null }, hits: MatchHit[]): MatchResult {
  if (row.kind === null) return { confidence: 'no-type', selected: null };
  const scored = hits.map((h, i) => ({ i, sim: similarity(row.title, h.title), year: h.year }));
  const exact = scored.filter((s) => s.sim === 1);
  if (exact.length > 0) {
    const byYear = row.year === null ? [] : exact.filter((s) => s.year === row.year);
    if (byYear.length > 0) return { confidence: byYear.length === 1 ? 'exact' : 'ambiguous', selected: byYear[0]!.i };
    return { confidence: exact.length === 1 ? 'exact' : 'ambiguous', selected: exact[0]!.i };
  }
  const best = scored.reduce<(typeof scored)[number] | null>((b, s) => (b === null || s.sim > b.sim ? s : b), null);
  if (best && best.sim >= CLOSE_THRESHOLD) return { confidence: 'close', selected: best.i };
  return { confidence: 'none', selected: null };
}
