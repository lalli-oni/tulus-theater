import fs from 'node:fs';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../../config.js';
import { prisma } from '../../db.js';
import { parseClaudeOutput, resetAvailabilityCache, TriviaError } from './claude.js';
import type { Runner } from './claude.js';
import { generateTrivia, getTrivia, setFactRating } from './index.js';
import { readTrivia } from './store.js';
import { trimArticle } from './wikipedia.js';

const ok = (structured: unknown, result = 'done') => JSON.stringify({ is_error: false, subtype: 'success', result, structured_output: structured });
const LONG = 'A'.repeat(2000);
const article = async () => ({ title: 'Test Film', url: 'https://en.wikipedia.org/wiki/Test_Film', revisionId: 42, text: LONG });

/** Answers `--version` with success and everything else with `stdout`. */
const runner = (stdout: string): Runner => async (args) => (args[0] === '--version' ? { stdout: '2.0.0', code: 0 } : { stdout, code: 0 });

let movieId: number;
beforeEach(async () => {
  fs.rmSync(config.triviaDir, { recursive: true, force: true });
  resetAvailabilityCache();
  await prisma.triviaRating.deleteMany();
  await prisma.movie.deleteMany();
  movieId = (await prisma.movie.create({ data: { tmdbId: 99, title: 'Test Film', addedBy: 'LALLI', releaseDate: new Date('2020-05-01') } })).id;
});
afterAll(() => fs.rmSync(config.triviaDir, { recursive: true, force: true }));

describe('parseClaudeOutput', () => {
  it('returns structured facts', () => {
    const out = parseClaudeOutput(ok({ facts: [{ text: 'Shot in twelve weeks on a tiny budget.', spoiler: false }] }));
    expect(out).toEqual({ kind: 'structured', facts: [{ text: 'Shot in twelve weeks on a tiny budget.', spoiler: false }], accuracy: null });
  });
  it('falls back to the plain text when structured output is missing or invalid', () => {
    expect(parseClaudeOutput(ok(undefined, 'Some facts as text'))).toEqual({ kind: 'text', text: 'Some facts as text' });
    expect(parseClaudeOutput(ok({ facts: [{ text: 'x' }] }, 'plain'))).toEqual({ kind: 'text', text: 'plain' });
  });
  it('treats is_error as a failure even when subtype is success', () => {
    const raw = JSON.stringify({ is_error: true, subtype: 'success', result: 'Authentication error' });
    expect(() => parseClaudeOutput(raw)).toThrow(/Authentication error/);
  });
  it('rejects unreadable output', () => {
    expect(() => parseClaudeOutput('nope')).toThrow(TriviaError);
  });
});

describe('trimArticle', () => {
  it('drops references and later sections', () => {
    expect(trimArticle('Intro\n\n== Production ==\nFacts\n\n== References ==\nlinks')).toBe('Intro\n\n== Production ==\nFacts');
  });
});

describe('generateTrivia', () => {
  const facts = { facts: [
    { text: 'The beaver suits were bought online from a mascot website.', spoiler: false, section: 'Production' },
    { text: 'The final scene was reshot at the director’s own expense.', spoiler: true },
  ] };

  it('saves facts to a per-movie file with source links, and reuses them next time', async () => {
    const res = await generateTrivia(movieId, false, { run: runner(ok(facts)), findArticle: article, now: () => new Date('2026-01-01T00:00:00Z') });
    expect(res.status).toBe('ready');
    expect(res.facts.map((f) => f.spoiler)).toEqual([false, true]);
    const file = readTrivia(99)!;
    expect(file.article).toEqual({ title: 'Test Film', url: 'https://en.wikipedia.org/wiki/Test_Film', revisionId: 42 });
    expect(file.year).toBe(2020);
    expect(file.facts[0]!.sourceUrl).toBe('https://en.wikipedia.org/wiki/Test_Film#Production');
    expect(file.facts[1]!.sourceUrl).toBe('https://en.wikipedia.org/wiki/Test_Film');
    // Second call must not run Claude again.
    const boom: Runner = async (args) => { if (args[0] === '--version') return { stdout: '', code: 0 }; throw new Error('should not run'); };
    expect((await generateTrivia(movieId, false, { run: boom, findArticle: article })).facts).toHaveLength(2);
  });

  it('pins an accuracy note for films based on real events, and rates it', async () => {
    const withAccuracy = { ...facts, accuracy: { text: 'Mostly faithful, but the trial was compressed into a single day.', spoiler: false, section: 'Historical accuracy' } };
    const run = runner(ok(withAccuracy));
    const res = await generateTrivia(movieId, false, { run, findArticle: article });
    expect(res.accuracy?.sourceUrl).toBe('https://en.wikipedia.org/wiki/Test_Film#Historical_accuracy');
    await setFactRating(movieId, res.accuracy!.id, 'MEH');
    expect((await getTrivia(movieId, { run })).accuracy?.rating).toBe('MEH');
    expect(res.facts.some((f) => f.id === res.accuracy!.id)).toBe(false);
  });

  it('has no accuracy note for fiction', async () => {
    const res = await generateTrivia(movieId, false, { run: runner(ok({ ...facts, accuracy: null })), findArticle: article });
    expect(res.accuracy).toBeNull();
  });

  it('shows plain text and saves nothing when structured output is unusable', async () => {
    const res = await generateTrivia(movieId, false, { run: runner(ok(null, '- a fact')), findArticle: article });
    expect(res.rawText).toBe('- a fact');
    expect(res.status).toBe('none');
    expect(readTrivia(99)).toBeNull();
  });

  it('reports thin articles without calling Claude', async () => {
    const thin = async () => ({ title: 'T', url: 'https://en.wikipedia.org/wiki/T', revisionId: 1, text: 'short' });
    const res = await generateTrivia(movieId, false, { run: runner('{}'), findArticle: thin });
    expect(res.thin).toBe(true);
    expect(readTrivia(99)).toBeNull();
  });

  it('keeps ratings by fact id and keeps manual facts on force regenerate', async () => {
    const run = runner(ok(facts));
    const first = await generateTrivia(movieId, false, { run, findArticle: article });
    const id = first.facts[0]!.id;
    await setFactRating(movieId, id, 'UP');
    expect((await getTrivia(movieId, { run })).facts[0]!.rating).toBe('UP');
    const again = await generateTrivia(movieId, true, { run, findArticle: article });
    expect(again.facts.find((f) => f.id === id)!.rating).toBe('UP');
    await setFactRating(movieId, id, null);
    expect((await getTrivia(movieId, { run })).facts[0]!.rating).toBeNull();
  });

  it('rejects ratings for unknown facts', async () => {
    await expect(setFactRating(movieId, 'nope', 'UP')).rejects.toThrow(/not found/);
  });
});
