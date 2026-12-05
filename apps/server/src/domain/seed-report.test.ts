import { describe, expect, it } from 'vitest';
import type { ImportPreviewRow } from '@tulu/shared';
import { renderSeedReport } from './seed-report.js';

const row = (key: string, title: string, confidence: ImportPreviewRow['confidence'], selected: number | null, candidates: ImportPreviewRow['candidates'] = []): ImportPreviewRow => ({
  key, title, year: null, kind: 'tv', status: 'WISHLIST', addedBy: 'UNKNOWN', suggestedBy: null, rating: null, dateAdded: null, dateWatched: null, notes: null, watchedThrough: null, sources: ['Form'], confidence, candidates, selected,
});
const c = (tmdbId: number, title: string) => ({ tmdbId, kind: 'tv' as const, title, year: 2020, posterUrl: null, inLibrary: false });

describe('renderSeedReport', () => {
  const rows = [
    row('r0', 'Fringe', 'exact', 0, [c(1, 'Fringe')]),
    row('r1', 'Dark', 'ambiguous', 0, [c(2, 'Dark'), c(3, 'Dark')]),
    row('r2', 'Babylon 5', 'no-type', null, [c(4, 'Babylon 5')]),
    row('r3', 'junk %top', 'none', null),
    row('r4', 'Legion', 'in-library', 0, [c(5, 'Legion')]),
  ];
  const md = renderSeedReport({
    rows, layouts: [{ name: 'Form', layout: 'x', rows: 5 }], ignored: 2, now: new Date('2026-12-05T10:00:00Z'), willImport: new Set(['r0', 'r1']),
    result: { batchId: 'b', created: [{ kind: 'tv', id: 1, title: 'Fringe' }, { kind: 'tv', id: 2, title: 'Dark' }], skipped: [], failed: [{ title: 'X', message: 'boom' }], backup: 'theater-1-pre-import.db' },
  });
  it('lists only what needs attention, with links', () => {
    expect(md).toContain('Imported, please check the match (1)');
    expect(md).toContain('"Dark" → [Dark (2020), series](https://www.themoviedb.org/tv/2)');
    expect(md).not.toContain('"Fringe" →');
    expect(md).toContain('Needs a type (1)');
    expect(md).toContain('No match on TMDB (1)');
    expect(md).toContain('Already in the library (1)');
    expect(md).toContain('Failed "X": boom');
    expect(md).toContain('npm run seed -- --undo');
  });
  it('labels a dry run', () => {
    expect(renderSeedReport({ rows, layouts: [], ignored: 0, now: new Date(), willImport: new Set(['r0']), result: null })).toContain('dry run, nothing was written');
  });
});
