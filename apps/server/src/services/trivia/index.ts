import type { TriviaDTO, TriviaFile, TriviaGenerateResult, TriviaRating } from '@tulu/shared';
import { prisma } from '../../db.js';
import { HttpError } from '../../http.js';
import { claudeAvailable, generateFacts, TriviaError } from './claude.js';
import type { Runner } from './claude.js';
import { factId, readTrivia, writeTrivia } from './store.js';
import { findArticle } from './wikipedia.js';
import type { Article } from './wikipedia.js';

/** Below this the article has nothing worth mining. */
export const MIN_ARTICLE_CHARS = 1500;
/** Keeps the prompt well inside the model's context. */
const MAX_ARTICLE_CHARS = 80_000;

export interface TriviaDeps {
  run?: Runner;
  findArticle?: (m: { tmdbId: number; title: string; year: number | null }) => Promise<Article | null>;
  now?: () => Date;
}

async function loadMovie(movieId: number) {
  const m = await prisma.movie.findUnique({ where: { id: movieId } });
  if (!m) throw new HttpError(404, 'Movie not found');
  return m;
}

const withRating = <T extends { id: string }>(f: T, byFact: Map<string, TriviaRating>) => ({ ...f, rating: byFact.get(f.id) ?? null });

async function toDTO(tmdbId: number, file: TriviaFile | null, run?: Runner): Promise<TriviaDTO> {
  const ratings = await prisma.triviaRating.findMany({ where: { tmdbId } });
  const byFact = new Map(ratings.map((r) => [r.factId, r.rating as TriviaRating]));
  const can = await claudeAvailable(run);
  return {
    status: file ? 'ready' : 'none',
    facts: (file?.facts ?? []).map((f) => withRating(f, byFact)),
    article: file?.article ?? null,
    accuracy: file?.accuracy ? withRating(file.accuracy, byFact) : null,
    generatedAt: file?.generatedAt ?? null,
    canGenerate: can,
    generateHint: can ? null : 'Claude Code is not installed or not on the PATH here, so new trivia cannot be written. Saved trivia still shows.',
  };
}

export async function getTrivia(movieId: number, deps: TriviaDeps = {}): Promise<TriviaDTO> {
  const m = await loadMovie(movieId);
  return toDTO(m.tmdbId, readTrivia(m.tmdbId), deps.run);
}

const yearOf = (d: Date | null) => (d ? d.getUTCFullYear() : null);

/**
 * Fetches the Wikipedia article and has Claude Code pick facts from it. Saves them next to the others.
 * `force` replaces earlier AI facts (manual ones are kept). Without structured output nothing is saved and the plain text is returned.
 */
export async function generateTrivia(movieId: number, force: boolean, deps: TriviaDeps = {}): Promise<TriviaGenerateResult> {
  const m = await loadMovie(movieId);
  const existing = readTrivia(m.tmdbId);
  if (existing && !force) return { ...(await toDTO(m.tmdbId, existing, deps.run)), rawText: null, thin: false };

  const movie = { tmdbId: m.tmdbId, title: m.title, year: yearOf(m.releaseDate) };
  let article: Article | null;
  try {
    article = await (deps.findArticle ?? findArticle)(movie);
  } catch (e) {
    throw new TriviaError('wikipedia_unavailable', `Could not reach Wikipedia (${(e as Error).message}).`);
  }
  if (!article || article.text.length < MIN_ARTICLE_CHARS) {
    return { ...(await toDTO(m.tmdbId, existing, deps.run)), rawText: null, thin: true };
  }

  const out = await generateFacts(movie, article.text.slice(0, MAX_ARTICLE_CHARS), deps.run);
  if (out.kind === 'text') return { ...(await toDTO(m.tmdbId, existing, deps.run)), rawText: out.text, thin: false };

  const sourceFor = (section?: string) => (section ? `${article.url}#${encodeURIComponent(section.replace(/ /g, '_'))}` : article.url);
  const seen = new Set<string>();
  const kept = (existing?.facts ?? []).filter((f) => f.addedBy === 'manual');
  kept.forEach((f) => seen.add(f.id));
  for (const f of out.facts) {
    const id = factId(f.text);
    if (seen.has(id)) continue;
    seen.add(id);
    kept.push({
      id,
      text: f.text,
      spoiler: f.spoiler,
      sourceUrl: sourceFor(f.section),
      addedBy: 'ai',
    });
  }
  const accuracy = out.accuracy
    ? { id: factId(out.accuracy.text), text: out.accuracy.text, spoiler: out.accuracy.spoiler, sourceUrl: sourceFor(out.accuracy.section), addedBy: 'ai' as const }
    : null;
  const file: TriviaFile = {
    tmdbId: m.tmdbId,
    title: m.title,
    year: movie.year,
    article: { title: article.title, url: article.url, revisionId: article.revisionId },
    generatedAt: (deps.now ?? (() => new Date()))().toISOString(),
    facts: kept,
    ...(accuracy && { accuracy }),
  };
  writeTrivia(file);
  return { ...(await toDTO(m.tmdbId, file, deps.run)), rawText: null, thin: false };
}

export async function setFactRating(movieId: number, id: string, rating: TriviaRating | null): Promise<void> {
  const m = await loadMovie(movieId);
  const file = readTrivia(m.tmdbId);
  if (!file || ![...file.facts, ...(file.accuracy ? [file.accuracy] : [])].some((f) => f.id === id)) throw new HttpError(404, 'Trivia fact not found');
  if (rating === null) await prisma.triviaRating.deleteMany({ where: { tmdbId: m.tmdbId, factId: id } });
  else {
    await prisma.triviaRating.upsert({
      where: { tmdbId_factId: { tmdbId: m.tmdbId, factId: id } },
      create: { tmdbId: m.tmdbId, factId: id, rating },
      update: { rating },
    });
  }
}
