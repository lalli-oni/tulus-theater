/**
 * Season progress to set on an imported series. Without it, a series imported as Up to date or Completed
 * would show every episode as "new". Pure: the caller passes the seasons as the app sees them today.
 */

export interface ImportSeason { seasonNumber: number; episodeCount: number | null; airedCount: number | null }

export interface ImportProgress {
  watchedSeasons: number[];
  currentSeason: number | null;
  currentEpisode: number | null;
}

const NONE: ImportProgress = { watchedSeasons: [], currentSeason: null, currentEpisode: null };

export function progressForImport(seasons: ImportSeason[], status: string, watchedThrough: number | null): ImportProgress {
  const regular = seasons.filter((s) => s.seasonNumber > 0).sort((a, b) => a.seasonNumber - b.seasonNumber);

  if (status === 'COMPLETED' || status === 'UP_TO_DATE') {
    const watched: number[] = [];
    for (const s of regular) {
      const aired = s.airedCount ?? 0;
      if (aired === 0) break;
      const total = s.episodeCount ?? aired;
      // A season that is still airing gets a position instead of a "watched" flag, so new episodes still show up.
      if (aired >= total) watched.push(s.seasonNumber);
      else return { watchedSeasons: watched, currentSeason: s.seasonNumber, currentEpisode: aired };
    }
    return { ...NONE, watchedSeasons: watched };
  }

  if (status === 'WATCHING' && watchedThrough && watchedThrough > 0) {
    return { ...NONE, watchedSeasons: regular.filter((s) => s.seasonNumber <= watchedThrough).map((s) => s.seasonNumber) };
  }
  return NONE;
}
