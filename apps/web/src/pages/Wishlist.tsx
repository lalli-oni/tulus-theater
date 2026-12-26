import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client';
import { EntryCard } from '../components/entries';
import type { Entry } from '../components/entries';
import { PageHeader } from '../components/PageHeader';
import { TitleEditor } from '../components/TitleEditor';
import { useDebounced } from '../lib/useDebounced';
import { Banner, Button, EmptyState, SearchBar, Select, Tabs } from '../components/ui';

/** A filtered view (status = Wishlist) over the same series and movie tables. */
export function Wishlist() {
  const [tab, setTab] = useState('all');
  const [editing, setEditing] = useState<Entry | null>(null);
  // Same search and genre filters as the library; the status is always Wishlist.
  const [text, setText] = useState('');
  const [genre, setGenre] = useState('');
  const q = useDebounced(text.trim(), 250);
  const params = { status: 'WISHLIST', q: q || undefined, genre: genre ? Number(genre) : undefined };
  const filtered = !!(q || genre);
  const genres = useQuery({ queryKey: ['genres'], queryFn: api.genres });
  const series = useQuery({ queryKey: ['series', params], queryFn: () => api.series.list(params) });
  const movies = useQuery({ queryKey: ['movies', params], queryFn: () => api.movies.list(params) });

  const s: Entry[] = (series.data ?? []).map((item) => ({ kind: 'series', item }));
  const m: Entry[] = (movies.data ?? []).map((item) => ({ kind: 'movie', item }));
  const shown = tab === 'tv' ? s : tab === 'movie' ? m : [...s, ...m].sort((a, b) => a.item.title.localeCompare(b.item.title));
  const err = (series.error ?? movies.error) as Error | null;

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
      <div className="mb-6 flex flex-wrap items-end gap-3">
        <SearchBar value={text} onChange={setText} shortcut label="Search the wishlist" className="min-w-60 flex-1" />
        <Select
          label="Genre"
          value={genre}
          onChange={(e) => setGenre(e.target.value)}
          options={[{ value: '', label: 'All genres' }, ...(genres.data ?? []).map((g) => ({ value: String(g.id), label: g.name }))]}
          className="w-44"
        />
      </div>
      {err && <Banner tone="error" title="Could not load the wishlist.">{err.message}</Banner>}
      {!err && series.data && movies.data && shown.length === 0 && (
        filtered ? (
          <EmptyState title="Nothing matches" actions={<Button variant="outline" onClick={() => { setText(''); setGenre(''); }}>Clear filters</Button>}>Nothing on the wishlist fits those filters.</EmptyState>
        ) : (
          <EmptyState title="Nothing waiting in the wings">Series and movies with the Wishlist status gather here. Add them from TV Series or Movies.</EmptyState>
        )
      )}
      {shown.length > 0 && (
        <div className="grid gap-6" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(168px, 1fr))' }}>
          {shown.map((e) => <EntryCard key={`${e.kind}-${e.item.id}`} entry={e} variant="grid" onOpen={setEditing} />)}
        </div>
      )}
      <TitleEditor entry={editing} onClose={() => setEditing(null)} />
    </section>
  );
}
