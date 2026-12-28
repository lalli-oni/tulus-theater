import { useCallback, useMemo, useState } from 'react';
import type { Entry } from '../components/entries';
import { NO_FILTERS, appliedCount, facetsOf, genreList, histogram, isFiltered, passes, rangeDefs, rescues, sortFacets, toggled, withoutRange } from './filters';
import { SORTS } from './filters';
import type { FilterState, RangeDef, RangeKey, SortKey } from './filters';

const VIEW_KEY = 'tt-view';
const readView = (): 'grid' | 'list' => {
  try { return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid'; } catch { return 'grid'; }
};

/** Filter, sort and view state for one list of titles, plus everything derived from it. */
export function useBrowse(entries: Entry[] | undefined, defaultSort: SortKey) {
  const [filters, setFilters] = useState<FilterState>(NO_FILTERS);
  const [sort, setSortKey] = useState<SortKey>(defaultSort);
  const [flip, setFlip] = useState(false);
  // Picked once per visit, so the shuffled order stays put while filtering or changing a status.
  const [seed, setSeed] = useState(() => Math.floor(Math.random() * 2 ** 31));
  const [view, setViewState] = useState<'grid' | 'list'>(readView);

  const pool = useMemo(() => (entries ?? []).map(facetsOf), [entries]);
  const defs = useMemo(() => rangeDefs(pool), [pool]);
  const genres = useMemo(() => genreList(pool), [pool]);
  const hits = useMemo(() => sortFacets(pool.filter((f) => passes(f, filters)), sort, flip, seed), [pool, filters, sort, flip, seed]);
  const rescue = useMemo(() => (hits.length || !pool.length ? [] : rescues(pool, filters, defs)), [hits.length, pool, filters, defs]);

  const patch = useCallback((p: Partial<FilterState>) => setFilters((s) => ({ ...s, ...p })), []);
  const setRange = useCallback((key: RangeKey, lo: number, hi: number, min: number, max: number) => {
    setFilters((s) => ({ ...s, ranges: lo <= min && hi >= max ? withoutRange(s.ranges, key) : { ...s.ranges, [key]: [lo, hi] } }));
  }, []);
  const clearRange = useCallback((key: RangeKey) => setFilters((s) => ({ ...s, ranges: withoutRange(s.ranges, key) })), []);
  const toggleGenre = useCallback((g: string) => setFilters((s) => ({ ...s, include: toggled(s.include, g), exclude: s.exclude.filter((x) => x !== g) })), []);
  const excludeGenre = useCallback((g: string) => setFilters((s) => ({ ...s, exclude: toggled(s.exclude, g), include: s.include.filter((x) => x !== g) })), []);
  const setView = useCallback((v: 'grid' | 'list') => {
    setViewState(v);
    try { localStorage.setItem(VIEW_KEY, v); } catch { /* storage unavailable */ }
  }, []);

  return {
    filters, patch, setRange, clearRange, toggleGenre, excludeGenre,
    clearAll: () => setFilters(NO_FILTERS),
    sort, flip, setSort: (k: SortKey) => { setSortKey(k); setFlip(false); }, toggleFlip: () => (SORTS[sort].shuffle ? setSeed(Math.floor(Math.random() * 2 ** 31)) : setFlip((f) => !f)),
    view, setView,
    pool, defs, genres, hits, rescue,
    hist: (d: RangeDef) => histogram(pool, filters, d),
    total: pool.length,
    filtered: isFiltered(filters),
    applied: appliedCount(filters) + (filters.q ? 1 : 0),
  };
}

export type Browse = ReturnType<typeof useBrowse>;
