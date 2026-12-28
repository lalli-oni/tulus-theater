import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client';
import { BrowseBar, BrowseResults, BrowseToolbar } from '../components/Browse';
import type { Entry } from '../components/entries';
import { PageHeader } from '../components/PageHeader';
import { TitleEditor } from '../components/TitleEditor';
import { Banner, Tabs } from '../components/ui';
import { useBrowse } from '../lib/useBrowse';

/** A filtered view (status = Wishlist) over the same series and movie tables. */
export function Wishlist() {
  const [tab, setTab] = useState('all');
  const [editing, setEditing] = useState<Entry | null>(null);
  const params = { status: 'WISHLIST' };
  const series = useQuery({ queryKey: ['series', params], queryFn: () => api.series.list(params) });
  const movies = useQuery({ queryKey: ['movies', params], queryFn: () => api.movies.list(params) });

  const s = useMemo<Entry[]>(() => (series.data ?? []).map((item) => ({ kind: 'series', item })), [series.data]);
  const m = useMemo<Entry[]>(() => (movies.data ?? []).map((item) => ({ kind: 'movie', item })), [movies.data]);
  const shown = tab === 'tv' ? s : tab === 'movie' ? m : [...s, ...m];
  // Everything here is Wishlist by definition, so there is no status filter; what was added last sorts first.
  const b = useBrowse(shown, 'added');
  const err = (series.error ?? movies.error) as Error | null;
  const ready = !!series.data && !!movies.data;

  return (
    <section>
      <PageHeader eyebrow="The archive" title="Wishlist" />
      <Tabs
        label="Wishlist type"
        value={tab}
        onChange={setTab}
        tabs={[{ id: 'all', label: 'All', count: s.length + m.length }, { id: 'tv', label: 'Series', count: s.length }, { id: 'movie', label: 'Movies', count: m.length }]}
        className="mb-6"
      />
      {err && <Banner tone="error" title="Could not load the wishlist.">{err.message}</Banner>}
      {!err && ready && (
        <div className="flex flex-col gap-6">
          <BrowseBar b={b} noun="the wishlist" />
          <BrowseToolbar b={b} noun="on the wishlist" />
          <BrowseResults b={b} emptyTitle="Nothing waiting in the wings" emptyText="Series and movies with the Wishlist status gather here. Add them from TV Series or Movies." onOpen={setEditing} />
        </div>
      )}
      <TitleEditor entry={editing} onClose={() => setEditing(null)} />
    </section>
  );
}
