import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { SERIES_STATUS } from './ui/Badges';
import { EntryCard } from './entries';
import type { Entry } from './entries';
import { Button, EmptyState, Icon, IconButton, Moon, SearchBar, Select } from './ui';
import type { MovieStatusKey, SeriesStatusKey } from './ui';
import { MOVIE_STATUS_OPTIONS, SERIES_STATUS_OPTIONS, movieStatusKey, seriesStatusKey } from '../lib/ui-mapping';
import { SORTS, rangeText } from '../lib/filters';
import type { SortKey } from '../lib/filters';
import type { Browse } from '../lib/useBrowse';

export interface StatusOption { value: string; label: string; moon: React.ComponentProps<typeof Moon>['phase'] }

/** Status choices with their moon, in the order the library lists them. */
export function statusOptions(kind: 'series' | 'movie'): StatusOption[] {
  return kind === 'series'
    ? SERIES_STATUS_OPTIONS.map((o) => ({ ...o, moon: SERIES_STATUS[seriesStatusKey(o.value) as SeriesStatusKey].moon }))
    : MOVIE_STATUS_OPTIONS.map((o) => ({ ...o, moon: movieStatusKeyMoon(movieStatusKey(o.value)) }));
}
const movieStatusKeyMoon = (k: MovieStatusKey) => ({ wishlist: 'new', watched: 'full', dropped: 'waning-crescent' } as const)[k];

/** The one "clear" mark, used for clear-all, each group and each slider. */
function ClearButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="fx-clear" aria-label={label} title={label} onClick={onClick}>
      <Icon name="clear" size={18} />
    </button>
  );
}

/** Search box, funnel button and the floating filter panel. */
export function BrowseBar({ b, noun, statuses }: { b: Browse; noun: string; statuses?: StatusOption[] }) {
  const [open, setOpen] = useState(false);
  const [lifted, setLifted] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const funnelRef = useRef<HTMLDivElement>(null);
  const f = b.filters;

  // Close when anything outside the panel and the funnel is pressed.
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!panelRef.current?.contains(t) && !funnelRef.current?.contains(t)) setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  // The row gets a backdrop once it sticks to the top of the page.
  useEffect(() => {
    const check = () => setLifted((rowRef.current?.getBoundingClientRect().top ?? 1) <= 0.5);
    check();
    window.addEventListener('scroll', check, { passive: true });
    window.addEventListener('resize', check);
    return () => { window.removeEventListener('scroll', check); window.removeEventListener('resize', check); };
  }, []);

  const rowClass = `fx-row-bar${lifted ? ' fx-lifted' : ''}`;
  const funnelLabel = open ? 'Hide filters' : 'Show filters';
  const group = (title: string, on: boolean, clear: () => void, extra?: ReactNode) => (
    <div className="fx-group-head">
      <span className="fx-group-title">{title}</span>
      {extra}
      {on && <ClearButton label={`Clear ${title.toLowerCase()}`} onClick={clear} />}
    </div>
  );

  return (
    <div
      ref={rowRef}
      className={rowClass}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open && (e.target as HTMLInputElement).type !== 'search') {
          setOpen(false);
          funnelRef.current?.querySelector('button')?.focus();
        }
      }}
    >
      <SearchBar value={f.q} onChange={(q) => b.patch({ q })} shortcut label={`Search ${noun}`} className="min-w-0 flex-1" />
      <div ref={funnelRef} className={`fx-funnel${b.applied ? ' fx-active' : ''}`}>
        <Button variant="outline" aria-label={funnelLabel} title={funnelLabel} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <Icon name="filter" size={18} />
          {b.applied > 0 && <span className="tt-mono">{b.applied}</span>}
        </Button>
      </div>
      <div className="fx-clear-slot" data-show={b.filtered}>
        <IconButton icon="clear" variant="outline" label="Clear all filters" tabIndex={b.filtered ? 0 : -1} onClick={b.clearAll} />
      </div>

      {open && (
        <section ref={panelRef} aria-label="Filters" className="fx-panel">
          <div className="fx-panel-head">
            <span className="fx-panel-title">Filters</span>
            {b.filtered && <ClearButton label="Clear all filters" onClick={b.clearAll} />}
          </div>
          <div className="fx-panel-body">
            {statuses && (
              <div role="group" aria-label="Status" className="fx-group">
                {group('Status', f.status.length > 0, () => b.patch({ status: [] }))}
                {statuses.map((s) => (
                  <div key={s.value} className="fx-opt">
                    <label>
                      <input type="checkbox" checked={f.status.includes(s.value)} onChange={() => b.patch({ status: f.status.includes(s.value) ? f.status.filter((x) => x !== s.value) : [...f.status, s.value] })} />
                      <Moon phase={s.moon} size={14} />
                      <span style={{ flex: 1 }}>{s.label}</span>
                    </label>
                  </div>
                ))}
              </div>
            )}

            {b.genres.length > 0 && (
              <div role="group" aria-label="Genre" className="fx-group">
                {group(
                  'Genre',
                  f.include.length + f.exclude.length > 0,
                  () => b.patch({ include: [], exclude: [] }),
                  <div className="fx-seg" role="group" aria-label="Match any or all selected genres">
                    <button type="button" aria-pressed={!f.matchAll} title="Has at least one selected genre" onClick={() => b.patch({ matchAll: false })}>Any</button>
                    <button type="button" aria-pressed={f.matchAll} title="Has every selected genre" onClick={() => b.patch({ matchAll: true })}>All</button>
                  </div>,
                )}
                {b.genres.map((g) => (
                  <div key={g} className="fx-opt">
                    <label>
                      <input type="checkbox" checked={f.include.includes(g)} onChange={() => b.toggleGenre(g)} />
                      <span style={{ flex: 1 }}>{g}</span>
                    </label>
                    <button type="button" className="fx-not" aria-label={`Exclude ${g}`} aria-pressed={f.exclude.includes(g)} onClick={() => b.excludeGenre(g)}>Exclude</button>
                  </div>
                ))}
              </div>
            )}

            {b.defs.map((d) => {
              const r = f.ranges[d.key];
              const lo = r ? r[0] : d.min;
              const hi = r ? r[1] : d.max;
              const bins = b.hist(d);
              const top = Math.max(1, ...bins);
              const pc = (v: number) => (100 * (v - d.min)) / (d.max - d.min);
              return (
                <div key={d.key} className="fx-group" style={{ gap: 8 }}>
                  <div className="fx-group-head">
                    <span className="fx-group-title">{d.label}</span>
                    <span className="tt-mono" style={{ color: 'var(--text-primary)' }}>{rangeText(d, r)}</span>
                    {r && <ClearButton label={`Clear ${d.label.toLowerCase()}`} onClick={() => b.clearRange(d.key)} />}
                  </div>
                  <div aria-hidden="true" style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 40, padding: '0 2px' }}>
                    {bins.map((n, i) => {
                      const v = d.min + i * d.step;
                      return <div key={i} style={{ flex: 1, borderRadius: '2px 2px 0 0', height: n ? `${12 + 88 * (n / top)}%` : 2, background: !n ? 'var(--border-default)' : !r ? 'var(--border-strong)' : v >= lo && v <= hi ? 'var(--violet-500)' : 'var(--border-default)' }} />;
                    })}
                  </div>
                  <div className="fx-range">
                    <div aria-hidden="true" style={{ position: 'absolute', left: 9, right: 9, top: 10, height: 4, borderRadius: 2, background: 'var(--border-default)' }}>
                      <div style={{ position: 'absolute', top: 0, bottom: 0, borderRadius: 2, background: r ? 'var(--violet-500)' : 'var(--border-strong)', left: `${pc(lo)}%`, right: `${100 - pc(hi)}%` }} />
                    </div>
                    <input type="range" aria-label={`${d.label}, lowest`} aria-valuetext={d.format(lo)} min={d.min} max={d.max} step={d.step} value={lo} onChange={(e) => b.setRange(d.key, Math.min(+e.target.value, hi), hi, d.min, d.max)} />
                    <input type="range" aria-label={`${d.label}, highest`} aria-valuetext={d.format(hi)} min={d.min} max={d.max} step={d.step} value={hi} onChange={(e) => b.setRange(d.key, lo, Math.max(+e.target.value, lo), d.min, d.max)} />
                  </div>
                  <div className="tt-mono" aria-hidden="true" style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-muted)' }}>
                    <span>{d.format(d.min)}</span>
                    <span>{d.format(d.max)}</span>
                  </div>
                  {d.key === 'rating' && r && (
                    <div className="fx-opt" style={{ padding: 0 }}>
                      <label><input type="checkbox" checked={f.keepUnrated} onChange={() => b.patch({ keepUnrated: !f.keepUnrated })} /><span>Keep titles we haven’t rated</span></label>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}

/** Count, sort, direction and view, under the search row. */
export function BrowseToolbar({ b, noun, showView = true }: { b: Browse; noun: string; showView?: boolean }) {
  const def = SORTS[b.sort];
  return (
    <div className="fx-results-bar">
      <div role="status" style={{ marginRight: 12, color: 'var(--text-secondary)' }}>
        <strong style={{ color: 'var(--text-primary)', fontWeight: 600 }}>{b.hits.length} of {b.total}</strong> {noun}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Select aria-label="Sort by" value={b.sort} onChange={(e) => b.setSort(e.target.value as SortKey)} options={(Object.keys(SORTS) as SortKey[]).map((k) => ({ value: k, label: SORTS[k].label }))} className="w-44" />
        <Button variant="outline" icon="sort" onClick={b.toggleFlip} title={def.shuffle ? 'Shuffle again' : 'Reverse the order'}>{def.dir[b.flip ? 1 : 0]}</Button>
        {showView && (
          <div className="tt-segment" role="group" aria-label="View">
            <IconButton icon="grid" label="Grid view" aria-pressed={b.view === 'grid'} onClick={() => b.setView('grid')} />
            <IconButton icon="list" label="List view" aria-pressed={b.view === 'list'} onClick={() => b.setView('list')} />
          </div>
        )}
      </div>
    </div>
  );
}

/** The results themselves, or the right kind of empty state. */
export function BrowseResults({ b, emptyTitle, emptyText, emptyActions, onOpen }: { b: Browse; emptyTitle: string; emptyText: string; emptyActions?: ReactNode; onOpen: (e: Entry) => void }) {
  const note = SORTS[b.sort].note;
  if (b.hits.length === 0) {
    if (b.total === 0) return <EmptyState title={emptyTitle} actions={emptyActions}>{emptyText}</EmptyState>;
    return (
      <div className="flex flex-col gap-4">
        <EmptyState title="Nothing matches">Nothing here fits every filter. Drop one to bring titles back.</EmptyState>
        <div className="flex flex-wrap justify-center gap-3">
          {b.rescue.map((r) => <Button key={r.text} variant="outline" onClick={() => b.patch(r.patch)}>{r.text}</Button>)}
          <Button variant="ghost" onClick={b.clearAll}>Clear all filters</Button>
        </div>
      </div>
    );
  }
  const grid = b.view === 'grid';
  return (
    <section aria-label="Results" className={grid ? 'grid gap-6' : 'flex flex-col gap-3'} style={grid ? { gridTemplateColumns: 'repeat(auto-fill, minmax(168px, 1fr))' } : undefined}>
      {b.hits.map((h) => (
        <div key={h.key} className="flex min-w-0 flex-col gap-1.5">
          <EntryCard entry={h.entry} variant={b.view} onOpen={onOpen} />
          {note && <div className="fx-note">{note(h)}</div>}
        </div>
      ))}
    </section>
  );
}
