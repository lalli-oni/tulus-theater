/**
 * One-off seed: `npm run seed -- <folder with exported CSVs> [--dry-run] [--added-by ALECHA|LALLI|UNKNOWN] [--report file.md]`
 * `npm run seed -- --undo` removes what the last seed added.
 *
 * Export each tab of the sheet as CSV into one folder (File > Download > CSV, once per tab).
 * Reads the tabs, merges duplicates, maps statuses, matches titles on TMDB, writes the confident ones and
 * leaves the rest in a report for manual adding.
 */
import fs from 'node:fs';
import path from 'node:path';
import { AddedBySchema } from '@tulu/shared';
import type { AddedBy, ImportItem } from '@tulu/shared';
import { config } from '../config.js';
import { prisma } from '../db.js';
import { isRedundantTable } from '../domain/import-rows.js';
import { renderSeedReport } from '../domain/seed-report.js';
import { AUTO_IMPORT, buildPreview, commitImport, undoLastImport } from '../services/import.js';

// npm runs workspace scripts from the package folder; INIT_CWD is where the person typed the command.
const cwd = process.env.INIT_CWD ?? process.cwd();
const dataDir = path.dirname(config.databaseFile);

function parseArgs(argv: string[]) {
  const args = { dir: null as string | null, dryRun: false, undo: false, addedBy: 'UNKNOWN' as AddedBy, report: path.join(dataDir, 'seed-report.md') };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--dry-run') args.dryRun = true;
    else if (a === '--undo') args.undo = true;
    else if (a === '--added-by') args.addedBy = AddedBySchema.parse(String(argv[++i]).toUpperCase());
    else if (a === '--report') args.report = path.resolve(cwd, String(argv[++i]));
    else if (a.startsWith('--')) throw new Error(`Unknown option ${a}`);
    else args.dir = path.resolve(cwd, a);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.undo) {
    const r = await undoLastImport();
    console.log(`Removed ${r.series} series and ${r.movies} movies added by the last seed.`);
    return;
  }

  const dir = args.dir ?? path.join(dataDir, 'seed');
  if (!fs.existsSync(dir)) throw new Error(`Folder not found: ${dir}\nExport the sheet tabs as CSV into it, or pass another folder: npm run seed -- <folder>`);
  const files = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.csv')).sort();
  const tables = files.filter((f) => !isRedundantTable(f)).map((f) => ({ name: f.replace(/\.csv$/i, ''), text: fs.readFileSync(path.join(dir, f), 'utf8') }));
  const skipped = files.filter((f) => isRedundantTable(f));
  if (tables.length === 0) throw new Error(`No CSV files in ${dir}`);
  console.log(`Reading ${tables.length} file(s) from ${dir}${skipped.length ? ` (skipping ${skipped.join(', ')}: it only repeats other tabs)` : ''}`);

  if (!config.tmdbApiKey) throw new Error('TMDB_API_KEY is not set in .env');
  console.log('Matching titles on TMDB. This takes a minute or two...');
  const preview = await buildPreview(tables, { defaultKind: 'auto', defaultAddedBy: args.addedBy });

  const importable = preview.rows.filter((r) => AUTO_IMPORT.has(r.confidence) && r.selected !== null);
  const items: ImportItem[] = importable.map((r) => {
    const c = r.candidates[r.selected!]!;
    return {
      kind: c.kind, tmdbId: c.tmdbId, status: r.status, addedBy: r.addedBy, suggestedBy: r.suggestedBy, rating: r.rating,
      dateAdded: r.dateAdded, dateWatched: r.dateWatched, notes: r.notes, watchedThrough: r.watchedThrough, title: r.title,
    };
  });

  const result = args.dryRun || items.length === 0 ? null : await commitImport({ items, label: 'Seed from sheet' });
  const willImport = new Set(importable.map((r) => r.key));
  const report = renderSeedReport({ rows: preview.rows, layouts: preview.layouts, ignored: preview.ignored, result, now: new Date(), willImport });
  fs.mkdirSync(path.dirname(args.report), { recursive: true });
  fs.writeFileSync(args.report, report);

  console.log(args.dryRun ? `Dry run: ${items.length} titles would be imported.` : `Imported ${result?.created.length ?? 0} titles.`);
  console.log(`Report: ${args.report}`);
}

main()
  .catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
