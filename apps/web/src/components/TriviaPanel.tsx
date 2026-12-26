import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { TriviaDTO, TriviaFactDTO, TriviaRating } from '@tulu/shared';
import { api } from '../api/client';
import { Banner, Button } from './ui';

const RATINGS: Array<{ value: TriviaRating; emoji: string; label: string }> = [
  { value: 'UP', emoji: '👍', label: 'Good one' },
  { value: 'MEH', emoji: '😐', label: 'Meh' },
  { value: 'DOWN', emoji: '👎', label: 'Not good' },
];

/**
 * Spoiler-free facts always show. Spoilers show by default once the movie is marked watched, and stay behind a tap before that.
 * The button overrides the default either way, so a mistake can be fixed without changing the status.
 */
export function TriviaPanel({ movieId, watched }: { movieId: number; watched: boolean }) {
  const qc = useQueryClient();
  const key = ['trivia', movieId];
  const [open, setOpen] = useState(false);
  const [rawText, setRawText] = useState<string | null>(null);
  const [thin, setThin] = useState(false);
  const [override, setOverride] = useState<boolean | null>(null);
  const showSpoilers = override ?? watched;

  const trivia = useQuery({ queryKey: key, queryFn: () => api.movies.trivia(movieId), enabled: open });

  const generate = useMutation({
    mutationFn: (force: boolean) => api.movies.generateTrivia(movieId, force),
    onSuccess: (res) => {
      setRawText(res.rawText);
      setThin(res.thin);
      qc.setQueryData<TriviaDTO>(key, res);
    },
  });

  const rate = useMutation({
    mutationFn: ({ id, rating }: { id: string; rating: TriviaRating | null }) => api.movies.rateTrivia(movieId, id, rating),
    onMutate: ({ id, rating }) => {
      qc.setQueryData<TriviaDTO>(key, (d) => d && { ...d, facts: d.facts.map((f) => (f.id === id ? { ...f, rating } : f)) });
    },
    onError: () => qc.invalidateQueries({ queryKey: key }),
  });

  if (!open) {
    return <div><Button variant="outline" size="sm" icon="star" onClick={() => setOpen(true)}>Trivia</Button></div>;
  }

  const data = trivia.data;
  const plain = data?.facts.filter((f) => !f.spoiler) ?? [];
  const hiddenAccuracy = data?.accuracy?.spoiler ? [data.accuracy] : [];
  const spoilers = data?.facts.filter((f) => f.spoiler) ?? [];
  const spoilerCount = spoilers.length + hiddenAccuracy.length;

  return (
    <section aria-label="Trivia" className="flex flex-col gap-3 rounded-md border border-border-subtle p-3">
      <div className="flex items-center gap-2">
        <strong className="mr-auto">Trivia</strong>
        {data?.status === 'ready' && (
          <Button variant="ghost" size="sm" disabled={generate.isPending || !data.canGenerate} onClick={() => generate.mutate(true)}>
            {generate.isPending ? 'Writing…' : 'Redo'}
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>Hide</Button>
      </div>

      {trivia.isPending && <p className="text-text-muted">Loading…</p>}
      {trivia.error && <Banner tone="error" title="Could not load trivia.">{(trivia.error as Error).message}</Banner>}

      {data?.status === 'none' && !rawText && (
        <div className="flex flex-col items-start gap-2">
          {thin ? (
            <Banner tone="info">Wikipedia has too little about this one to write trivia from. Try the IMDb trivia page instead.</Banner>
          ) : (
            <p className="text-text-secondary">No trivia saved for this movie yet. Facts are picked from its Wikipedia article.</p>
          )}
          {data.generateHint && <Banner tone="warning">{data.generateHint}</Banner>}
          <Button size="sm" disabled={generate.isPending || !data.canGenerate} onClick={() => generate.mutate(false)}>
            {generate.isPending ? 'Writing trivia… this can take a minute' : 'Find trivia'}
          </Button>
        </div>
      )}

      {generate.error && <Banner tone="error" title="Could not write trivia.">{(generate.error as Error).message}</Banner>}

      {/* Fallback: the answer came back as plain text, so show it as it is. */}
      {rawText && (
        <>
          <Banner tone="info">The answer came back in an unexpected shape, so it is shown as plain text and not saved.</Banner>
          <div className="whitespace-pre-wrap text-text-secondary">{rawText}</div>
        </>
      )}

      {data?.accuracy && (!data.accuracy.spoiler || showSpoilers) && (
        <div className="flex flex-col gap-1 rounded-md bg-surface-raised p-3">
          <strong>How true is it?</strong>
          <FactList facts={[data.accuracy]} onRate={(id, rating) => rate.mutate({ id, rating })} />
        </div>
      )}

      {plain.length > 0 && <FactList facts={plain} onRate={(id, rating) => rate.mutate({ id, rating })} />}

      {spoilerCount > 0 && (
        <div className="flex flex-col gap-2">
          <Button variant="ghost" size="sm" className="self-start" onClick={() => setOverride(!showSpoilers)} aria-expanded={showSpoilers}>
            {showSpoilers ? 'Hide spoilers' : `Show ${spoilerCount} spoiler${spoilerCount === 1 ? '' : 's'}`}
          </Button>
          {showSpoilers && spoilers.length > 0 && <FactList facts={spoilers} onRate={(id, rating) => rate.mutate({ id, rating })} />}
        </div>
      )}

      {data?.status === 'ready' && data.article && (
        <p className="text-text-muted">
          From <a href={data.article.url} target="_blank" rel="noreferrer" className="underline">{data.article.title} on Wikipedia</a> (CC BY-SA 4.0).
        </p>
      )}
    </section>
  );
}

function FactList({ facts, onRate }: { facts: TriviaFactDTO[]; onRate: (id: string, rating: TriviaRating | null) => void }) {
  return (
    <ul className="m-0 flex list-none flex-col gap-3 p-0">
      {facts.map((f) => (
        <li key={f.id} className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="m-0 text-text-primary">{f.text}</p>
            {f.sourceUrl && <a href={f.sourceUrl} target="_blank" rel="noreferrer" className="text-text-muted underline">Source</a>}
          </div>
          <div role="group" aria-label="Rate this fact" className="flex shrink-0 gap-1">
            {RATINGS.map((r) => (
              <button
                key={r.value}
                type="button"
                title={r.label}
                aria-label={r.label}
                aria-pressed={f.rating === r.value}
                onClick={() => onRate(f.id, f.rating === r.value ? null : r.value)}
                className={`grid size-8 place-items-center rounded-md border text-base ${f.rating === r.value ? 'border-text-primary bg-surface-raised' : 'border-border-subtle opacity-60 hover:opacity-100'}`}
              >
                {r.emoji}
              </button>
            ))}
          </div>
        </li>
      ))}
    </ul>
  );
}
