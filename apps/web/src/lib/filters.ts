import type { Entry } from '../components/entries';

/**
 * Pure filtering, sorting and "why is this empty" logic shared by the library and the wishlist.
 * Everything is derived from the loaded titles, so the same code serves series, movies and a mix of both.
 * Values inside one group widen the result (any of); different groups narrow each other (all of).
 */

export type RangeKey = 'year' | 'length' | 'rating';
export type SortKey = 'random' | 'watched' | 'added' | 'title' | 'year' | 'length' | 'rating';

/** A title flattened to just the things we filter and sort on. */
export interface Facets {
  entry: Entry;
  key: string;
  title: string;
  status: string;
  genres: string[];
  year: number | null;
  /** Minutes: episode length for a series, runtime for a movie. */
  length: number | null;
  rating: number | null;
  added: number;
  watched: number | null;
}

export function facetsOf(entry: Entry): Facets {
  const t = entry.item;
  const base = {
    entry,
    key: `${entry.kind}-${t.id}`,
    title: t.title,
    status: t.status,
    genres: t.genres.map((g) => g.name),
    rating: t.rating,
    added: Date.parse(t.dateAdded),
    watched: t.dateWatched ? Date.parse(t.dateWatched) : null,
  };
  if (entry.kind === 'movie') {
    const m = entry.item;
    return { ...base, year: m.releaseDate ? new Date(m.releaseDate).getUTCFullYear() : null, length: m.runtime || null };
  }
  // A series has no release year of its own: use the first real season's air date.
  const s = entry.item;
  const dates = s.seasons.filter((x) => x.seasonNumber > 0 && x.airDate).map((x) => Date.parse(x.airDate!));
  return { ...base, year: dates.length ? new Date(Math.min(...dates)).getUTCFullYear() : null, length: s.episodeRuntime || null };
}

export interface FilterState {
  q: string;
  status: string[];
  include: string[];
  exclude: string[];
  matchAll: boolean;
  ranges: Partial<Record<RangeKey, [number, number]>>;
  keepUnrated: boolean;
}

export const NO_FILTERS: FilterState = { q: '', status: [], include: [], exclude: [], matchAll: false, ranges: {}, keepUnrated: false };

export const toggled = (list: string[], v: string): string[] => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

export function withoutRange(ranges: FilterState['ranges'], key: RangeKey): FilterState['ranges'] {
  const rest = { ...ranges };
  delete rest[key];
  return rest;
}

export interface RangeDef {
  key: RangeKey;
  label: string;
  min: number;
  max: number;
  step: number;
  format: (n: number) => string;
}

const fmtMinutes = (m: number) => (m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`);

/** Sliders that make sense for this set of titles. A range with nothing to choose between is left out. */
export function rangeDefs(pool: Facets[]): RangeDef[] {
  const defs: RangeDef[] = [];
  const years = pool.map((f) => f.year).filter((n): n is number => n != null);
  if (years.length && Math.min(...years) < Math.max(...years)) defs.push({ key: 'year', label: 'Release year', min: Math.min(...years), max: Math.max(...years), step: 1, format: String });

  const lengths = pool.map((f) => f.length).filter((n): n is number => n != null);
  if (lengths.length) {
    const hasSeries = pool.some((f) => f.entry.kind === 'series' && f.length != null);
    const hasMovies = pool.some((f) => f.entry.kind === 'movie' && f.length != null);
    const step = hasSeries ? 5 : 10;
    const min = Math.floor(Math.min(...lengths) / step) * step;
    const max = Math.ceil(Math.max(...lengths) / step) * step;
    if (min < max) defs.push({ key: 'length', label: hasSeries && hasMovies ? 'Length' : hasMovies ? 'Runtime' : 'Episode length', min, max, step, format: fmtMinutes });
  }

  if (pool.some((f) => f.rating != null)) defs.push({ key: 'rating', label: 'Our rating', min: 0, max: 5, step: 0.5, format: (n) => n.toFixed(1) });
  return defs;
}

/** `skip` leaves one group out, so a slider's histogram shows what its own range would add or remove. */
export function passes(f: Facets, s: FilterState, skip?: 'status' | 'genre' | RangeKey): boolean {
  if (s.q && !f.title.toLowerCase().includes(s.q.toLowerCase())) return false;
  if (skip !== 'status' && s.status.length && !s.status.includes(f.status)) return false;
  if (skip !== 'genre') {
    if (s.exclude.some((g) => f.genres.includes(g))) return false;
    if (s.include.length && !(s.matchAll ? s.include.every((g) => f.genres.includes(g)) : s.include.some((g) => f.genres.includes(g)))) return false;
  }
  for (const k of ['year', 'length', 'rating'] as const) {
    const r = s.ranges[k];
    if (!r || skip === k) continue;
    const v = f[k];
    if (v == null) {
      if (k === 'rating' && s.keepUnrated) continue;
      return false;
    }
    if (v < r[0] || v > r[1]) return false;
  }
  return true;
}

export function histogram(pool: Facets[], s: FilterState, def: RangeDef): number[] {
  const n = Math.round((def.max - def.min) / def.step) + 1;
  const bins = Array<number>(n).fill(0);
  for (const f of pool) {
    const v = f[def.key];
    if (v == null || !passes(f, s, def.key)) continue;
    bins[Math.max(0, Math.min(n - 1, Math.round((v - def.min) / def.step)))]!++;
  }
  return bins;
}

export function rangeText(def: RangeDef, r: [number, number] | undefined): string {
  if (!r) return 'Any';
  const [lo, hi] = r;
  if (lo === hi) return def.format(lo);
  if (hi >= def.max) return def.key === 'year' ? `from ${lo}` : def.key === 'rating' ? `${def.format(lo)}+` : `${def.format(lo)} or more`;
  if (lo <= def.min) return def.key === 'year' ? `to ${hi}` : `${def.format(hi)} or less`;
  return `${def.format(lo)}–${def.format(hi)}`;
}

/** Genres present in the pool, most common first. */
export function genreList(pool: Facets[]): string[] {
  const total = new Map<string, number>();
  for (const f of pool) for (const g of f.genres) total.set(g, (total.get(g) ?? 0) + 1);
  return [...total.keys()].sort((a, b) => total.get(b)! - total.get(a)! || a.localeCompare(b));
}

/** How many filter groups are on (the search box is counted separately). */
export function appliedCount(s: FilterState): number {
  return s.status.length + s.include.length + s.exclude.length + Object.keys(s.ranges).length;
}

export const isFiltered = (s: FilterState): boolean => !!s.q || appliedCount(s) > 0;

// ---------- Sorting ----------
const DAY = 86_400_000;
export function ago(ms: number, now = Date.now()): string {
  const d = Math.max(0, Math.floor((now - ms) / DAY));
  if (d === 0) return 'today';
  if (d === 1) return 'yesterday';
  if (d < 60) return `${d} days ago`;
  if (d < 365) return `${Math.round(d / 30)} months ago`;
  return 'over a year ago';
}

interface SortDef {
  label: string;
  /** Labels for the two directions: first is the natural one. */
  dir: [string, string];
  text?: boolean;
  /** Shuffled: the order comes from a seed, so it holds still until the seed changes. */
  shuffle?: boolean;
  /** Bigger sorts first. A missing value always sorts last. */
  value?: (f: Facets) => number | null;
  /** A line under each card that explains the order. */
  note?: (f: Facets) => string;
}

export const SORTS: Record<SortKey, SortDef> = {
  random: { label: 'Random', dir: ['Reshuffle', 'Reshuffle'], shuffle: true },
  watched: { label: 'Last watched', dir: ['Latest first', 'Oldest first'], value: (f) => f.watched, note: (f) => (f.watched == null ? 'Not watched yet' : `Watched ${ago(f.watched)}`) },
  added: { label: 'Date added', dir: ['Latest first', 'Oldest first'], value: (f) => f.added, note: (f) => `Added ${ago(f.added)}` },
  title: { label: 'Title', dir: ['A to Z', 'Z to A'], text: true },
  year: { label: 'Release year', dir: ['Newest first', 'Oldest first'], value: (f) => f.year, note: (f) => (f.year == null ? 'Year unknown' : String(f.year)) },
  length: { label: 'Length', dir: ['Longest first', 'Shortest first'], value: (f) => f.length, note: (f) => (f.length == null ? 'Length unknown' : f.entry.kind === 'movie' ? fmtMinutes(f.length) : `${fmtMinutes(f.length)} episodes`) },
  rating: { label: 'Our rating', dir: ['Highest first', 'Lowest first'], value: (f) => f.rating, note: (f) => (f.rating == null ? 'Not rated yet' : `Ours ${f.rating.toFixed(1)}`) },
};

const bare = (t: string) => t.replace(/^(the|a|an) /i, '');
const byTitle = (a: Facets, b: Facets) => bare(a.title).localeCompare(bare(b.title));

/** Small string hash mixed with a seed: the same title always lands in the same place for one seed. */
export function shuffleRank(key: string, seed: number): number {
  let h = seed | 0;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 2654435761);
  h ^= h >>> 15;
  return Math.imul(h, 2246822519) >>> 0;
}

export function sortFacets(list: Facets[], sort: SortKey, flip: boolean, seed = 0): Facets[] {
  const def = SORTS[sort];
  if (def.shuffle) return [...list].sort((a, b) => shuffleRank(a.key, seed) - shuffleRank(b.key, seed));
  const sign = flip ? -1 : 1;
  return [...list].sort((a, b) => {
    if (def.text) return sign * byTitle(a, b);
    const x = def.value!(a);
    const y = def.value!(b);
    if (x == null || y == null) return Number(x == null) - Number(y == null) || byTitle(a, b);
    return sign * (y - x) || byTitle(a, b);
  });
}

// ---------- Empty results ----------
export interface Rescue { text: string; patch: Partial<FilterState> }

/** For an empty result: the few single filters whose removal brings back the most titles. */
export function rescues(pool: Facets[], s: FilterState, defs: RangeDef[]): Rescue[] {
  const label = (k: RangeKey) => (k === 'year' ? 'release year' : k === 'rating' ? 'our rating' : (defs.find((d) => d.key === k)?.label ?? 'length').toLowerCase());
  const drops: Array<{ on: boolean; say: string; patch: Partial<FilterState> }> = [
    { on: !!s.q, say: 'Drop the search', patch: { q: '' } },
    { on: s.status.length > 0, say: 'Drop status', patch: { status: [] } },
    { on: s.matchAll && s.include.length > 1, say: 'Match any genre', patch: { matchAll: false } },
    { on: s.include.length + s.exclude.length > 0, say: 'Drop genre', patch: { include: [], exclude: [] } },
    ...(['year', 'length', 'rating'] as const).map((k) => ({ on: !!s.ranges[k], say: `Drop ${label(k)}`, patch: { ranges: withoutRange(s.ranges, k) } as Partial<FilterState> })),
  ];
  return drops
    .filter((d) => d.on)
    .map((d) => ({ n: pool.filter((f) => passes(f, { ...s, ...d.patch })).length, ...d }))
    .filter((d) => d.n > 0)
    .sort((a, b) => b.n - a.n)
    .slice(0, 3)
    .map((d) => ({ text: `${d.say}, show ${d.n}`, patch: d.patch }));
}
