/**
 * Pure import logic: turns exported CSV tabs (or any simple CSV) into merged candidate rows.
 * No network and no database. Matching on TMDB lives in import-match.ts and services/import.ts.
 *
 * Understands the Google Sheet's tabs by their headers (Form Responses, Series Log, Movies, Panel shows)
 * and falls back to a generic layout: title, type, status, added by, suggested by, rating, notes, dates.
 */
import type { AddedBy, MediaKind } from '@tulu/shared';
import { parseCsv } from './csv.js';

export type Intent = 'done' | 'upToDate' | 'watching' | 'onHold' | 'dropped' | 'wishlist';

export interface ParsedRow {
  title: string;
  year: number | null;
  kind: MediaKind | null;
  intent: Intent | null;
  addedBy: AddedBy;
  suggestedBy: string | null;
  rating: number | null;
  dateAdded: string | null;
  dateWatched: string | null;
  notes: string[];
  watchedThrough: number | null;
  sources: string[];
}

export interface ParseOptions {
  defaultKind: 'auto' | MediaKind;
  defaultAddedBy: AddedBy;
}

export interface Table { name: string; text: string }

export interface ParseResult {
  rows: ParsedRow[];
  /** Human-readable layout per table, for the report. */
  layouts: Array<{ name: string; layout: string; rows: number }>;
  ignored: number;
}

// ---------- Small helpers ----------

const ROMAN: Record<string, number> = { ii: 2, iii: 3, iv: 4, vi: 6, vii: 7, viii: 8, ix: 9, xi: 11, xii: 12, xiii: 13, xiv: 14, xv: 15, xvi: 16, xvii: 17, xviii: 18, xix: 19, xx: 20 };
const ROMAN_OF = Object.fromEntries(Object.entries(ROMAN).map(([r, n]) => [n, r.toUpperCase()])) as Record<number, string>;

/** Words of a title: lowercase, no accents or punctuation. */
function words(t: string): string[] {
  return t
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/**
 * Merge key and comparison form of a title: no case, accents, punctuation or spaces, a leading "the" dropped,
 * roman numerals read as numbers ("Star Trek IV" = "Star Trek 4") and "Part" before a number ignored
 * ("Godfather Part II" = "Godfather 2"). Lone "i", "v" and "x" are left alone: they are usually letters.
 */
export function normalizeTitle(t: string): string {
  const w = words(t).map((x) => (ROMAN[x] !== undefined ? String(ROMAN[x]) : x));
  const kept = w.filter((x, i) => !((x === 'part' || x === 'chapter') && /^\d+$/.test(w[i + 1] ?? '')));
  const s = kept.join('');
  return s.startsWith('the') && s.length > 5 ? s.slice(3) : s;
}

/** Other spellings of the title worth searching for: numbers as roman numerals, and the reverse. */
export function titleVariants(t: string): string[] {
  const w = t.trim().split(/\s+/);
  const toRoman = w.map((x) => (/^\d+$/.test(x) && ROMAN_OF[Number(x)] ? ROMAN_OF[Number(x)]! : x));
  const toArabic = w.map((x) => (ROMAN[x.toLowerCase()] !== undefined ? String(ROMAN[x.toLowerCase()]) : x));
  return [...new Set([t.trim(), toRoman.join(' '), toArabic.join(' ')])];
}

const clean = (v: string | undefined): string => (v ?? '').replace(/\s+/g, ' ').trim();

/** Parses "8/8/2020 11:09:43", "14/09/2024", "2025", "2025-03-01". Ambiguous day/month: form timestamps are M/D, typed dates D/M. */
export function parseFlexibleDate(raw: string): { date: string | null; year: number | null } {
  const s = clean(raw);
  if (!s) return { date: null, year: null };
  if (/^\d{4}$/.test(s)) return { date: null, year: Number(s) };
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (iso) return finish(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const m = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})(\s+\d{1,2}:\d{2}(:\d{2})?)?$/.exec(s);
  if (!m) return { date: null, year: null };
  const a = Number(m[1]);
  const b = Number(m[2]);
  const hasTime = m[4] !== undefined;
  let day: number;
  let month: number;
  if (a > 12) [day, month] = [a, b];
  else if (b > 12) [month, day] = [a, b];
  else if (hasTime) [month, day] = [a, b];
  else [day, month] = [a, b];
  return finish(Number(m[3]), month, day);

  function finish(y: number, mo: number, d: number) {
    const dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return { date: null, year: null };
    return { date: dt.toISOString().slice(0, 10), year: y };
  }
}

function parseRating(raw: string): number | null {
  const n = Number(clean(raw).replace(',', '.'));
  return Number.isFinite(n) && n > 0 && n <= 5 ? n : null;
}

const DONE = /^(yes!*|done|completed?|finished|watched|seen)$/;
const ON_HOLD = /(haven'?t finish|have not finish|forgot about it|on hold|paused)/;

export function intentFromText(raw: string): Intent | null {
  const v = clean(raw).toLowerCase().replace(/[_-]/g, ' ');
  if (!v) return null;
  if (DONE.test(v)) return 'done';
  if (v === 'up to date') return 'upToDate';
  if (v === 'watching' || v === 'ongoing') return 'watching';
  if (ON_HOLD.test(v)) return 'onHold';
  if (v === 'dropped' || v === 'abandoned') return 'dropped';
  if (v === 'wishlist' || v === 'no' || v === 'to watch') return 'wishlist';
  return null;
}

/** The status to propose for a kind. Statuses that make no sense for movies fall back to the closest one. */
export function resolveStatus(kind: MediaKind | null, intent: Intent | null): string {
  if (kind === 'movie') {
    if (intent === 'done') return 'WATCHED';
    if (intent === 'dropped') return 'DROPPED';
    return 'WISHLIST';
  }
  switch (intent) {
    case 'done': return 'COMPLETED';
    case 'upToDate': return 'UP_TO_DATE';
    case 'watching': return 'WATCHING';
    case 'onHold': return 'ON_HOLD';
    case 'dropped': return 'DROPPED';
    default: return 'WISHLIST';
  }
}

const INTENT_RANK: Record<Intent, number> = { wishlist: 0, dropped: 1, onHold: 2, watching: 3, upToDate: 4, done: 5 };
const betterIntent = (a: Intent | null, b: Intent | null): Intent | null => (a === null ? b : b === null ? a : INTENT_RANK[b] > INTENT_RANK[a] ? b : a);

function kindFromText(raw: string): MediaKind | null {
  const v = clean(raw).toLowerCase();
  if (/^(series|tv|tv ?show|show|serie)s?$/.test(v)) return 'tv';
  if (/^(movie|film|movies|films)$/.test(v)) return 'movie';
  return null;
}

function ownerFromText(raw: string): AddedBy | null {
  const v = clean(raw).toLowerCase();
  if (v === 'alecha') return 'ALECHA';
  if (v === 'lalli') return 'LALLI';
  return null;
}

// ---------- Layout detection ----------

type Layout = 'form' | 'log' | 'panel' | 'generic';

const LAYOUT_LABEL: Record<Layout, string> = {
  form: 'Suggestion form (Title, Type, Done?)',
  log: 'Watch log (Name, Rating, Year watched)',
  panel: 'Panel shows (Shows, Seasons, Status)',
  generic: 'Generic CSV',
};

const h = (v: string) => clean(v).toLowerCase();

function detectLayout(headers: string[]): Layout {
  const set = new Set(headers.map(h));
  if (set.has('shows') && set.has('seasons')) return 'panel';
  if (set.has('title') && set.has('timestamp')) return 'form';
  if (set.has('name') && (set.has('year watched') || set.has('rating') || set.has('comment'))) return 'log';
  return 'generic';
}

/** First column whose header is one of `names`; later duplicates (the form has two "Genre" columns) are ignored. */
function colIndex(headers: string[], ...names: string[]): number {
  return headers.findIndex((x) => names.includes(h(x)));
}

function kindHintFromName(name: string): MediaKind | null {
  if (/movie|film/i.test(name)) return 'movie';
  if (/series|show|tv/i.test(name)) return 'tv';
  return null;
}

/** Tabs that only repeat other tabs. They are skipped when seeding from a whole sheet export. */
export function isRedundantTable(name: string): boolean {
  return /suggestion/i.test(name);
}

// ---------- Parsing one table ----------

function parseTable(table: Table, opts: ParseOptions): { rows: ParsedRow[]; layout: Layout; ignored: number } {
  const grid = parseCsv(table.text);
  const headers = grid[0] ?? [];
  const layout = detectLayout(headers);
  const col = {
    title: colIndex(headers, 'title', 'name', 'shows', 'show'),
    kind: layout === 'log' ? -1 : colIndex(headers, 'type', 'kind', 'media'),
    status: colIndex(headers, 'done?', 'done', 'status'),
    addedBy: colIndex(headers, 'added by', 'addedby'),
    suggestedBy: colIndex(headers, 'suggested by', 'suggestedby'),
    rating: colIndex(headers, 'rating'),
    notes: colIndex(headers, 'additional notes', 'notes', 'comment', 'comments'),
    dateAdded: colIndex(headers, 'date added', 'timestamp', 'added'),
    dateWatched: colIndex(headers, 'date watched', 'watched'),
    yearWatched: colIndex(headers, 'year watched'),
    year: colIndex(headers, 'year'),
  };
  const get = (r: string[], i: number) => (i >= 0 ? clean(r[i]) : '');
  const fixedKind: MediaKind | null =
    opts.defaultKind !== 'auto' ? opts.defaultKind : layout === 'panel' ? 'tv' : layout === 'log' ? kindHintFromName(table.name) : null;

  const rows: ParsedRow[] = [];
  let ignored = 0;
  for (const r of grid.slice(1)) {
    const title = get(r, col.title);
    if (!title || !/[\p{L}\p{N}]/u.test(title)) { ignored++; continue; }

    const kind = fixedKind ?? kindFromText(get(r, col.kind));
    let intent = intentFromText(get(r, col.status));
    const notes: string[] = [];
    let addedBy: AddedBy = opts.defaultAddedBy;
    const suggestedBy = get(r, col.suggestedBy) || null;

    const sheetAdded = ownerFromText(get(r, col.addedBy));
    if (sheetAdded) addedBy = sheetAdded;

    // A watch log only lists things that were watched, unless the comment says otherwise.
    if (layout === 'log') intent = 'done';

    const comment = get(r, col.notes);
    if (comment) {
      const owner = ownerFromText(comment);
      const commentIntent = layout === 'panel' ? null : intentFromText(comment);
      if (owner && !sheetAdded) addedBy = owner;
      else if (commentIntent && layout === 'log') intent = commentIntent;
      else notes.push(comment);
    }

    let watchedThrough: number | null = null;
    if (layout === 'panel') {
      // The panel tab keeps "Ongoing" shows with a hint of the first unwatched season.
      const behind = /haven'?t watched (?:number |season )?(\d+)/i.exec(comment);
      if (behind) watchedThrough = Math.max(0, Number(behind[1]) - 1);
    }

    const rating = parseRating(get(r, col.rating));
    const added = parseFlexibleDate(get(r, col.dateAdded));
    const watched = parseFlexibleDate(get(r, col.dateWatched));
    const yearWatched = col.yearWatched >= 0 ? parseFlexibleDate(get(r, col.yearWatched)).year : null;
    if (yearWatched && !watched.date) notes.push(`Watched in ${yearWatched}`);
    const year = col.year >= 0 ? parseFlexibleDate(get(r, col.year)).year : null;

    rows.push({
      title,
      year,
      kind,
      intent,
      addedBy,
      suggestedBy,
      rating,
      dateAdded: added.date,
      dateWatched: watched.date,
      notes,
      watchedThrough,
      sources: [table.name],
    });
  }
  return { rows, layout, ignored };
}

// ---------- Merging ----------

function mergeInto(a: ParsedRow, b: ParsedRow): ParsedRow {
  const notes = [...a.notes];
  for (const n of b.notes) if (!notes.includes(n)) notes.push(n);
  return {
    title: a.title,
    year: a.year ?? b.year,
    kind: a.kind ?? b.kind,
    intent: betterIntent(a.intent, b.intent),
    addedBy: a.addedBy !== 'UNKNOWN' ? a.addedBy : b.addedBy,
    suggestedBy: a.suggestedBy ?? b.suggestedBy,
    rating: a.rating ?? b.rating,
    dateAdded: a.dateAdded && b.dateAdded ? (a.dateAdded < b.dateAdded ? a.dateAdded : b.dateAdded) : (a.dateAdded ?? b.dateAdded),
    dateWatched: a.dateWatched && b.dateWatched ? (a.dateWatched > b.dateWatched ? a.dateWatched : b.dateWatched) : (a.dateWatched ?? b.dateWatched),
    notes,
    watchedThrough: a.watchedThrough === null ? b.watchedThrough : b.watchedThrough === null ? a.watchedThrough : Math.max(a.watchedThrough, b.watchedThrough),
    sources: [...new Set([...a.sources, ...b.sources])],
  };
}

/** Merge duplicate titles across tabs. A title that is both a series and a movie stays as two rows. */
export function mergeRows(rows: ParsedRow[]): ParsedRow[] {
  const out: ParsedRow[] = [];
  const byKey = new Map<string, ParsedRow[]>();
  for (const r of rows) {
    const key = normalizeTitle(r.title);
    const group = byKey.get(key) ?? [];
    const target = group.find((g) => g.kind === r.kind) ?? (r.kind === null ? group[0] : group.find((g) => g.kind === null));
    if (target) {
      const merged = mergeInto(target, r);
      // A row without a type adopts the type of the row it merges with.
      Object.assign(target, merged, { title: target.title });
    } else {
      const copy = { ...r, notes: [...r.notes] };
      group.push(copy);
      byKey.set(key, group);
      out.push(copy);
    }
  }
  return out;
}

export function parseTables(tables: Table[], opts: ParseOptions): ParseResult {
  const all: ParsedRow[] = [];
  const layouts: ParseResult['layouts'] = [];
  let ignored = 0;
  for (const t of tables) {
    const r = parseTable(t, opts);
    layouts.push({ name: t.name, layout: LAYOUT_LABEL[r.layout], rows: r.rows.length });
    ignored += r.ignored;
    all.push(...r.rows);
  }
  return { rows: mergeRows(all), layouts, ignored };
}
