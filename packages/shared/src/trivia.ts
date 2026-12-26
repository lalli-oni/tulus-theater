import { z } from 'zod';

export const TRIVIA_RATINGS = ['UP', 'MEH', 'DOWN'] as const;
export const TriviaRatingSchema = z.enum(TRIVIA_RATINGS);
export type TriviaRating = z.infer<typeof TriviaRatingSchema>;

/** What the model is asked to return for one movie. */
export const GeneratedFactsSchema = z.object({
  facts: z
    .array(
      z.object({
        text: z.string().trim().min(10).max(400),
        /** True when the fact gives away plot, twists or the ending. */
        spoiler: z.boolean(),
        /** Heading of the article section the fact comes from, if any. */
        section: z.string().trim().max(120).optional(),
      }),
    )
    .max(15),
  /** Only for films based on or inspired by real events and only when the article discusses accuracy. */
  accuracy: z
    .object({
      text: z.string().trim().min(20).max(600),
      spoiler: z.boolean(),
      section: z.string().trim().max(120).optional(),
    })
    .nullish(),
});
export type GeneratedFacts = z.infer<typeof GeneratedFactsSchema>;

/** The same shape as JSON Schema, passed to `claude -p --json-schema`. */
export const GENERATED_FACTS_JSON_SCHEMA = {
  type: 'object',
  properties: {
    facts: {
      type: 'array',
      maxItems: 15,
      items: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'One specific, fun fact in one or two sentences.' },
          spoiler: { type: 'boolean', description: 'True if it reveals plot, twists or the ending.' },
          section: { type: 'string', description: 'Heading of the article section it came from.' },
        },
        required: ['text', 'spoiler'],
      },
    },
    accuracy: {
      type: ['object', 'null'],
      description: 'How the film compares to the real events it is based on. Null if it is not based on real events or the article says nothing about accuracy.',
      properties: {
        text: { type: 'string' },
        spoiler: { type: 'boolean' },
        section: { type: 'string' },
      },
      required: ['text', 'spoiler'],
    },
  },
  required: ['facts'],
} as const;

export const TriviaFactSchema = z.object({
  /** Stable id (hash of the text) so ratings survive regeneration of other facts. */
  id: z.string().min(4).max(32),
  text: z.string().min(1).max(600),
  spoiler: z.boolean(),
  sourceUrl: z.string().url().nullable(),
  addedBy: z.enum(['ai', 'manual']),
});
export type TriviaFact = z.infer<typeof TriviaFactSchema>;

/** One file per movie: data/trivia/<tmdbId>.json. Contains no personal data, so it can be published. */
export const TriviaFileSchema = z.object({
  tmdbId: z.number().int().positive(),
  title: z.string(),
  year: z.number().int().nullable(),
  /** Facts are reworded from this article (CC BY-SA 4.0). */
  article: z.object({ title: z.string(), url: z.string().url(), revisionId: z.number().int().nullable() }).nullable(),
  generatedAt: z.string(),
  facts: z.array(TriviaFactSchema),
  /** How the film compares to the real events behind it. Absent for fiction. */
  accuracy: TriviaFactSchema.nullish(),
});
export type TriviaFile = z.infer<typeof TriviaFileSchema>;

export interface TriviaFactDTO extends TriviaFact {
  rating: TriviaRating | null;
}

export interface TriviaDTO {
  /** `none` means nothing has been generated for this movie yet. */
  status: 'ready' | 'none';
  facts: TriviaFactDTO[];
  article: TriviaFile['article'];
  /** Pinned "how true is it" note for films based on real events. */
  accuracy: TriviaFactDTO | null;
  generatedAt: string | null;
  /** Whether this computer can generate trivia (Claude Code installed). */
  canGenerate: boolean;
  /** Why generating is impossible right now, in plain words. */
  generateHint: string | null;
}

/** Result of asking for generation. `rawText` is the plain answer shown when structured output was unusable. */
export interface TriviaGenerateResult extends TriviaDTO {
  rawText: string | null;
  /** True when the article had too little to work with. */
  thin: boolean;
}

export const SetTriviaRatingSchema = z.object({ rating: TriviaRatingSchema.nullable() });
export type SetTriviaRatingInput = z.infer<typeof SetTriviaRatingSchema>;
