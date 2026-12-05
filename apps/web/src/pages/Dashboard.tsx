import { useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { DashboardSeriesItem, DashboardUpcomingItem, SeriesStatus, Upcoming } from '@tulu/shared';
import { api, ApiRequestError } from '../api/client';
import { EntryCard } from '../components/entries';
import type { Entry } from '../components/entries';
import { PageHeader } from '../components/PageHeader';
import { TitleEditor } from '../components/TitleEditor';
import { Banner, Button, EmptyState, PosterCard } from '../components/ui';
import { seriesStatusKey } from '../lib/ui-mapping';

export const DASHBOARD_KEY = ['series', 'dashboard'];

const pad = (n: number) => String(n).padStart(2, '0');
const code = (e: { season: number; episode: number }) => `S${pad(e.season)}E${pad(e.episode)}`;
const longDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export function upcomingText(u: Upcoming | null): string | null {
  if (!u) return null;
  if (u.kind === 'unannounced') return 'Date not announced';
  return `${u.label ? `${u.label} · ` : ''}${longDate(u.date)}`;
}

function Section({ title, count, hint, children }: { title: string; count: number; hint?: string; children: ReactNode }) {
  return (
    <section className="mb-10" aria-label={title}>
      <div className="mb-4 flex items-baseline gap-3">
        <h2 className="font-display text-heading-lg">{title}</h2>
        <span className="tt-mono text-text-muted">{count}</span>
      </div>
      {hint && <p className="mb-4 text-body-sm text-text-secondary">{hint}</p>}
      <div className="grid gap-6" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(168px, 1fr))' }}>{children}</div>
    </section>
  );
}

function SeriesTile({ item, caption, onOpen }: { item: DashboardSeriesItem; caption: string | null; onOpen: (e: Entry) => void }) {
  return (
    <div>
      <EntryCard entry={{ kind: 'series', item: item.series }} variant="grid" onOpen={onOpen} />
      {caption && <p className="mt-2 text-body-sm text-text-secondary">{caption}</p>}
    </div>
  );
}

function UpcomingTile({ item }: { item: DashboardUpcomingItem }) {
  return (
    <div>
      <PosterCard
        kind={item.kind === 'tv' ? 'series' : 'movie'}
        className="w-full"
        title={item.title}
        posterUrl={item.posterUrl ?? undefined}
        status={item.kind === 'tv' ? seriesStatusKey(item.status as SeriesStatus) : undefined}
      />
      <p className="mt-2 text-body-sm text-text-secondary">{upcomingText(item.when)}</p>
    </div>
  );
}

export function Dashboard() {
  const qc = useQueryClient();
  const [editing, setEditing] = useState<Entry | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const dash = useQuery({ queryKey: DASHBOARD_KEY, queryFn: api.dashboard });
  const refresh = useMutation({
    mutationFn: api.refresh.all,
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: ['series'] }), qc.invalidateQueries({ queryKey: ['movies'] })]),
  });
  const err = dash.error as ApiRequestError | null;
  const d = dash.data;
  const problems = d?.refresh.problems ?? [];
  const empty = d && !d.watching.length && !d.newEpisodes.length && !d.upToDate.length && !d.upcoming.length;

  return (
    <section>
      <PageHeader
        eyebrow="The archive"
        title="Dashboard"
        actions={d?.refresh.tmdbConfigured ? <Button variant="outline" disabled={refresh.isPending || d.refresh.running} onClick={() => refresh.mutate()}>{refresh.isPending || d.refresh.running ? 'Refreshing…' : 'Refresh now'}</Button> : undefined}
      />

      <div className="mb-6 flex flex-col gap-3">
        {err && <Banner tone="error" title="Could not load the dashboard." action={{ label: 'Retry', onClick: () => void dash.refetch() }}>{err.message}</Banner>}
        {d && !d.refresh.tmdbConfigured && (
          <Banner tone="warning" title="TMDB key not set.">New episodes and release dates cannot be refreshed. Add <span className="tt-mono">TMDB_API_KEY</span> to <span className="tt-mono">.env</span> and restart.</Banner>
        )}
        {refresh.isError && <Banner tone="error" title="Refresh failed.">{(refresh.error as Error).message}</Banner>}
        {!dismissed && problems.length > 0 && (
          <Banner tone="warning" title={`Could not refresh ${problems.length} ${problems.length === 1 ? 'title' : 'titles'}.`} onDismiss={() => setDismissed(true)} action={d?.refresh.tmdbConfigured ? { label: 'Try again', onClick: () => refresh.mutate() } : undefined}>
            Showing the last known details. {problems.slice(0, 3).map((p) => `${p.title}: ${p.message}`).join(' · ')}{problems.length > 3 ? ` · and ${problems.length - 3} more` : ''}
          </Banner>
        )}
      </div>

      {dash.isPending && <p className="text-text-secondary">Opening the archive…</p>}

      {empty && (
        <EmptyState title="The stage is empty" actions={<Link to="/series" className="tt-btn tt-btn-primary">Browse TV series</Link>}>
          Mark a series as Watching or Up to date and it will show up here.
        </EmptyState>
      )}

      {d && d.newEpisodes.length > 0 && (
        <Section title="New episodes available" count={d.newEpisodes.length} hint="Up to date, but something new has aired. Your status stays as it is until you change it.">
          {d.newEpisodes.map((i) => (
            <SeriesTile key={i.series.id} item={i} onOpen={setEditing}
              caption={`${i.firstUnwatched ? code(i.firstUnwatched) : ''}${i.unwatchedAired > 1 ? ` + ${i.unwatchedAired - 1} more` : ''}`} />
          ))}
        </Section>
      )}
      {d && d.watching.length > 0 && (
        <Section title="Currently watching" count={d.watching.length}>
          {d.watching.map((i) => (
            <SeriesTile key={i.series.id} item={i} onOpen={setEditing}
              caption={i.unwatchedAired > 0 ? `${i.unwatchedAired} aired to watch` : (upcomingText(i.upcoming) ? `Next: ${upcomingText(i.upcoming)}` : 'Nothing aired to watch')} />
          ))}
        </Section>
      )}
      {d && d.upToDate.length > 0 && (
        <Section title="Up to date" count={d.upToDate.length}>
          {d.upToDate.map((i) => <SeriesTile key={i.series.id} item={i} onOpen={setEditing} caption={upcomingText(i.upcoming) ?? 'Nothing scheduled'} />)}
        </Section>
      )}
      {d && d.upcoming.length > 0 && (
        <Section title="Upcoming releases" count={d.upcoming.length}>
          {d.upcoming.map((i) => <UpcomingTile key={`${i.kind}-${i.id}`} item={i} />)}
        </Section>
      )}

      <TitleEditor entry={editing} onClose={() => setEditing(null)} />
    </section>
  );
}
