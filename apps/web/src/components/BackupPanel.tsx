import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BackupDTO, BackupKind } from '@tulu/shared';
import { api } from '../api/client';
import { useToast } from './ToastHost';
import { Banner, Button, Dialog } from './ui';

const KIND_LABEL: Record<BackupKind, string> = {
  manual: 'Manual',
  auto: 'Daily',
  'pre-restore': 'Before a restore',
  'pre-import': 'Before a seed or import',
};

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const size = (b: number) => (b > 1_000_000 ? `${(b / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1000))} KB`);

/** Backup now, the list of saved copies, and restore. Restoring always keeps a copy of what it replaces. */
export function BackupPanel() {
  const qc = useQueryClient();
  const toast = useToast();
  const list = useQuery({ queryKey: ['backups'], queryFn: api.backups.list });
  const [pending, setPending] = useState<BackupDTO | null>(null);

  const create = useMutation({
    mutationFn: api.backups.create,
    onSuccess: (r) => {
      qc.setQueryData(['backups'], { backups: r.backups, directory: r.directory });
      toast({ title: 'Backup saved', body: r.created.name, tone: 'success' });
    },
  });
  const restore = useMutation({
    mutationFn: (name: string) => api.backups.restore(name),
    onSuccess: async (r) => {
      setPending(null);
      qc.setQueryData(['backups'], { backups: r.backups, directory: r.directory });
      // Everything on screen came from the old database.
      await qc.invalidateQueries();
      toast({ title: 'Library restored', body: `A copy of what you had before is saved as "${KIND_LABEL['pre-restore']}".`, tone: 'success' });
    },
    onError: (e) => {
      setPending(null);
      toast({ title: 'Could not restore', body: (e as Error).message, tone: 'error' });
    },
  });

  const backups = list.data?.backups ?? [];
  return (
    <div className="mt-10 flex max-w-2xl flex-col gap-3">
      <h2 className="font-display text-heading-lg">Backup and restore</h2>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border-subtle bg-surface-raised p-4">
        <span className="text-body-sm text-text-secondary">
          A copy of your library is saved automatically once a day when the app starts (the newest 14 are kept). Manual backups are never deleted by the app.
          {list.data && <> Saved in <span className="tt-mono">{list.data.directory}</span>.</>}
        </span>
        <Button variant="outline" disabled={create.isPending} onClick={() => create.mutate()}>{create.isPending ? 'Saving…' : 'Back up now'}</Button>
      </div>
      {create.error && <Banner tone="error" title="Could not back up.">{(create.error as Error).message}</Banner>}
      {list.isError && <Banner tone="error" title="Could not read the backup list.">{(list.error as Error).message}</Banner>}

      {backups.length === 0 && list.data && <p className="text-body-sm text-text-muted">No backups yet.</p>}
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {backups.slice(0, 20).map((b) => (
          <li key={b.name} className="flex items-center gap-3 rounded-md border border-border-subtle bg-surface-sunken px-3 py-2">
            <div className="min-w-0 flex-1">
              <div className="text-body-sm text-text-primary">{when(b.createdAt)}</div>
              <div className="tt-mono text-text-muted">{KIND_LABEL[b.kind]} · {size(b.bytes)}</div>
            </div>
            <Button variant="outline" size="sm" disabled={restore.isPending} onClick={() => setPending(b)}>Restore</Button>
          </li>
        ))}
      </ul>

      <Dialog
        open={pending !== null}
        title="Restore this backup?"
        tone="danger"
        confirmLabel={restore.isPending ? 'Restoring…' : 'Restore'}
        onCancel={() => setPending(null)}
        onConfirm={() => pending && restore.mutate(pending.name)}
      >
        {pending && (
          <p className="text-body-sm text-text-secondary">
            Your library goes back to how it was on {when(pending.createdAt)}. Anything you changed since then is replaced, but a copy of the current library is saved first, so you can undo this by restoring that copy.
          </p>
        )}
      </Dialog>
    </div>
  );
}
