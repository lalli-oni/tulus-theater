import type { ProgressSeason } from './progress';

/**
 * Episode availability from real air dates. Pure and shared by server and web.
 * Personal status is never changed here; this only reports what is available to watch.
 */

export interface AvailabilitySeason extends ProgressSeason {
  /** Episodes of this season that have aired. Null when unknown (treated as episodeCount). */
  airedCount: number | null;
}

export interface AvailabilityInput {
  seasons: AvailabilitySeason[];
  currentSeason: number | null;
  currentEpisode: number | null;
}

/** `isAired` callback for `nextEpisode` / `advanceOne`: episodes air in order, so aired means number <= airedCount. */
export function makeIsAired(seasons: Array<{ seasonNumber: number; airedCount?: number | null }>): (season: number, episode: number) => boolean {
  const byNumber = new Map(seasons.map((s) => [s.seasonNumber, s.airedCount ?? null]));
  return (season, episode) => {
    const aired = byNumber.get(season);
    return aired === null || aired === undefined ? true : episode <= aired;
  };
}

export interface CachedEpisode { episodeNumber: number; airDate: Date | null }

export interface AiredCountInput {
  episodes: CachedEpisode[];
  episodeCount: number | null;
  seasonAirDate: Date | null;
  seasonNumber: number;
  /** TMDB's next episode to air, when it falls in this season. */
  next: { season: number | null; episode: number | null } | null;
  tmdbEnded: boolean;
}

/**
 * How many episodes of a season have aired by `today`.
 * Uses cached episode dates. Without them, falls back to the season air date and TMDB's next-episode pointer,
 * so an ongoing season is never reported as fully aired.
 */
export function airedCountForSeason(i: AiredCountInput, today: Date): number {
  if (i.episodes.length > 0) {
    // Episodes air in order; count the unbroken run from episode 1 that has a real date in the past.
    const sorted = [...i.episodes].sort((a, b) => a.episodeNumber - b.episodeNumber);
    let aired = 0;
    for (const e of sorted) {
      if (e.airDate && e.airDate.getTime() <= today.getTime()) aired = e.episodeNumber;
      else break;
    }
    return aired;
  }
  const total = i.episodeCount ?? 0;
  if (total === 0) return 0;
  if (i.next && i.next.season === i.seasonNumber && i.next.episode) return Math.min(total, Math.max(0, i.next.episode - 1));
  if (i.seasonAirDate) return i.seasonAirDate.getTime() <= today.getTime() ? total : 0;
  return i.tmdbEnded ? total : 0;
}

export interface Availability {
  /** Aired regular-season episodes not covered by what has been watched. */
  unwatchedAired: number;
  /** First of them, in viewing order. */
  first: { season: number; episode: number } | null;
  /** Aired, unwatched episodes in tracked specials. Reported apart; they never count as "new episodes". */
  specialsUnwatched: number;
}

/**
 * Watched position = watched seasons, plus episodes 1..currentEpisode in the current season.
 * Seasons before an explicit current season count as covered (same rule as `nextEpisode`).
 * Specials are counted separately.
 */
export function computeAvailability(p: AvailabilityInput): Availability {
  let unwatchedAired = 0;
  let first: Availability['first'] = null;
  let specialsUnwatched = 0;
  const tracked = p.seasons.filter((s) => s.tracked).sort((a, b) => a.seasonNumber - b.seasonNumber);
  for (const s of tracked) {
    if (s.watched) continue;
    const isSpecial = s.seasonNumber === 0;
    if (!isSpecial && p.currentSeason !== null && s.seasonNumber < p.currentSeason) continue;
    const watchedUpTo = s.seasonNumber === p.currentSeason ? (p.currentEpisode ?? 0) : 0;
    const aired = s.airedCount ?? s.episodeCount ?? 0;
    const n = Math.max(0, aired - watchedUpTo);
    if (n === 0) continue;
    if (isSpecial) specialsUnwatched += n;
    else {
      unwatchedAired += n;
      first ??= { season: s.seasonNumber, episode: watchedUpTo + 1 };
    }
  }
  return { unwatchedAired, first, specialsUnwatched };
}

export type Upcoming =
  | { kind: 'date'; date: string; label: string | null }
  | { kind: 'unannounced' };

export interface UpcomingInput {
  tmdbStatus: string | null;
  nextEpisodeAirDate: Date | null;
  nextEpisodeSeason: number | null;
  nextEpisodeNumber: number | null;
  /** Earliest cached episode date after today, if any. */
  futureEpisodeDate: { date: Date; season: number; episode: number } | null;
  /** Air dates of tracked regular seasons. */
  seasonAirDates: Array<{ seasonNumber: number; airDate: Date | null }>;
}

const ONGOING = new Set(['Returning Series', 'In Production', 'Planned', 'Pilot']);

/** When more of a series is coming: a confirmed date, "Date not announced" for ongoing shows, or null. */
export function upcomingFor(i: UpcomingInput, today: Date): Upcoming | null {
  const code = (s: number | null, e: number | null) => (s !== null && e !== null ? `S${String(s).padStart(2, '0')}E${String(e).padStart(2, '0')}` : null);
  if (i.nextEpisodeAirDate && i.nextEpisodeAirDate.getTime() > today.getTime()) {
    return { kind: 'date', date: i.nextEpisodeAirDate.toISOString(), label: code(i.nextEpisodeSeason, i.nextEpisodeNumber) };
  }
  if (i.futureEpisodeDate) return { kind: 'date', date: i.futureEpisodeDate.date.toISOString(), label: code(i.futureEpisodeDate.season, i.futureEpisodeDate.episode) };
  const future = i.seasonAirDates
    .filter((s) => s.seasonNumber !== 0 && s.airDate && s.airDate.getTime() > today.getTime())
    .sort((a, b) => a.airDate!.getTime() - b.airDate!.getTime())[0];
  if (future?.airDate) return { kind: 'date', date: future.airDate.toISOString(), label: `Season ${future.seasonNumber}` };
  return i.tmdbStatus && ONGOING.has(i.tmdbStatus) ? { kind: 'unannounced' } : null;
}
