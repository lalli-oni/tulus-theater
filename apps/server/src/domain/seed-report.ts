import type { ImportPreviewRow, ImportResultDTO } from '@tulu/shared';

export interface ReportInput {
  rows: ImportPreviewRow[];
  layouts: Array<{ name: string; layout: string; rows: number }>;
  ignored: number;
  /** Null for a dry run. */
  result: ImportResultDTO | null;
  now: Date;
  /** Titles that would be/were imported: the rows whose selected candidate was written. */
  willImport: Set<string>;
}

const link = (kind: 'tv' | 'movie', id: number) => `https://www.themoviedb.org/${kind}/${id}`;
const esc = (s: string) => s.replace(/\|/g, '\\|');
const cand = (c: { kind: 'tv' | 'movie'; title: string; year: number | null; tmdbId: number }) =>
  `[${esc(c.title)}${c.year ? ` (${c.year})` : ''}, ${c.kind === 'tv' ? 'series' : 'movie'}](${link(c.kind, c.tmdbId)})`;

/** The markdown report listing everything a person still has to look at. Pure, so it can be tested. */
export function renderSeedReport(i: ReportInput): string {
  const sel = (r: ImportPreviewRow) => (r.selected === null ? null : r.candidates[r.selected]!);
  const imported = i.rows.filter((r) => i.willImport.has(r.key));
  const check = imported.filter((r) => r.confidence !== 'exact');
  const noType = i.rows.filter((r) => r.confidence === 'no-type');
  const none = i.rows.filter((r) => r.confidence === 'none');
  const already = i.rows.filter((r) => r.confidence === 'in-library');
  const dry = i.result === null;

  const out: string[] = [];
  out.push(`# Seed report`, '', `Generated ${i.now.toISOString().slice(0, 16).replace('T', ' ')} UTC${dry ? ' (dry run, nothing was written)' : ''}.`, '');
  out.push(`- Rows after merging duplicates across tabs: **${i.rows.length}** (${i.ignored} empty or junk rows ignored)`);
  out.push(`- ${dry ? 'Would be imported' : 'Imported'}: **${dry ? imported.length : i.result!.created.length}**`);
  if (!dry) out.push(`- Skipped: ${i.result!.skipped.length}, failed: ${i.result!.failed.length}`);
  out.push(`- Need your attention: **${check.length + noType.length + none.length}**`, '');
  if (!dry) {
    out.push('To undo the whole seed: `npm run seed -- --undo`.', i.result!.backup ? `A backup of the library from just before the seed is saved as \`${i.result!.backup}\` (Settings, Backup and restore).` : '', '');
  }

  out.push('## Tabs read', '', ...i.layouts.map((l) => `- ${l.name}: ${l.layout}, ${l.rows} rows`), '');

  const section = (title: string, intro: string, rows: ImportPreviewRow[], line: (r: ImportPreviewRow) => string) => {
    out.push(`## ${title} (${rows.length})`, '');
    if (rows.length === 0) { out.push('None.', ''); return; }
    out.push(intro, '', ...rows.map(line), '');
  };

  section('Imported, please check the match', 'These were imported, but the title was not an exact one-to-one match. Fix any wrong ones by removing the title in the app and adding the right one.', check, (r) => {
    const c = sel(r)!;
    const others = r.candidates.filter((x) => x !== c).slice(0, 3).map(cand);
    return `- "${r.title}" → ${cand(c)} (${r.confidence})${others.length ? `. Other candidates: ${others.join(', ')}` : ''}`;
  });
  section('Needs a type', 'The sheet did not say Series or Movie, so nothing was guessed. Add these in the app, or set the type in the sheet and run the seed again.', noType, (r) => {
    const top = r.candidates.slice(0, 3).map(cand);
    return `- "${r.title}"${top.length ? `. Possible: ${top.join(', ')}` : '. No candidates found'}`;
  });
  section('No match on TMDB', 'Nothing close enough was found. Add these manually (or skip them if they are not real titles).', none, (r) => {
    const top = r.candidates.slice(0, 3).map(cand);
    return `- "${r.title}"${r.sources.length ? ` (from ${r.sources.join(', ')})` : ''}${top.length ? `. Closest: ${top.join(', ')}` : ''}`;
  });
  section('Already in the library', 'Left untouched.', already, (r) => `- "${r.title}"`);

  if (!dry && (i.result!.failed.length || i.result!.skipped.length)) {
    out.push('## Skipped and failed', '', ...i.result!.skipped.map((s) => `- Skipped "${s.title}": ${s.reason}`), ...i.result!.failed.map((f) => `- Failed "${f.title}": ${f.message}`), '');
  }
  return out.filter((l, idx, a) => !(l === '' && a[idx - 1] === '')).join('\n') + '\n';
}
