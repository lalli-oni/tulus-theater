import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { MediaKind } from '@tulu/shared';
import { api, ApiRequestError } from '../api/client';
import { useBrowse } from '../lib/useBrowse';
import { AddTitleModal } from './AddTitleModal';
import { BrowseBar, BrowseResults, BrowseToolbar, statusOptions } from './Browse';
import type { Entry } from './entries';
import { PageHeader } from './PageHeader';
import { TitleEditor } from './TitleEditor';
import { useToast } from './ToastHost';
import { Banner, Button } from './ui';

export function Library({ kind }: { kind: MediaKind }) {
  const noun = kind === 'tv' ? 'series' : 'movie';
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Entry | null>(null);
  const toast = useToast();

  // The whole library is loaded once and filtered here: it is small, and the panel needs every title for its counts and sliders.
  const list = useQuery({
    queryKey: [kind === 'tv' ? 'series' : 'movies'],
    queryFn: async (): Promise<Entry[]> =>
      kind === 'tv'
        ? (await api.series.list()).map((item) => ({ kind: 'series' as const, item }))
        : (await api.movies.list()).map((item) => ({ kind: 'movie' as const, item })),
  });
  const b = useBrowse(list.data, 'watched');
  const statuses = useMemo(() => statusOptions(kind === 'tv' ? 'series' : 'movie'), [kind]);
  const err = list.error as ApiRequestError | null;
  const plural = noun === 'series' ? 'series' : 'movies';

  return (
    <section>
      <PageHeader
        eyebrow="The archive"
        title={kind === 'tv' ? 'TV Series' : 'Movies'}
        actions={<Button icon="plus" onClick={() => setAdding(true)}>Add {noun}</Button>}
      />

      {err && <Banner tone="error" title="Could not load your library." action={{ label: 'Retry', onClick: () => void list.refetch() }}>{err.message}</Banner>}

      {list.data && !err && (
        <div className="flex flex-col gap-6">
          <BrowseBar b={b} noun={plural} statuses={statuses} />
          <BrowseToolbar b={b} noun={plural} />
          <BrowseResults
            b={b}
            emptyTitle="The stage is empty"
            emptyText={`Add your first ${noun} to start building the archive.`}
            emptyActions={<Button icon="plus" onClick={() => setAdding(true)}>Add {noun}</Button>}
            onOpen={setEditing}
          />
        </div>
      )}

      <AddTitleModal kind={kind} open={adding} onClose={() => setAdding(false)} onAdded={(t) => toast({ title: `${t} added to the archive` })} />
      <TitleEditor entry={editing} onClose={() => setEditing(null)} />
    </section>
  );
}
