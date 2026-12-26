import type { DashboardDTO, DashboardSeriesItem, DashboardUpcomingItem } from '@tulu/shared';
import { compareUpcoming, computeAvailability, dashboardSection, upcomingFor } from '@tulu/shared';
import type { SeriesStatus } from '@tulu/shared';
import { prisma } from '../db.js';
import { movieInclude, seriesInclude, toSeriesDTO } from './dto.js';
import type { SeriesRow } from './dto.js';
import { getRefreshStatus } from './refresh.js';

const byTitle = (a: { series: { title: string } }, b: { series: { title: string } }) => a.series.title.localeCompare(b.series.title);

export function seriesItem(row: SeriesRow, today: Date) {
  const series = toSeriesDTO(row, today);
  const availability = computeAvailability(series);
  const airedEpisodes = series.seasons.filter((s) => s.tracked && s.seasonNumber !== 0).reduce((n, s) => n + (s.airedCount ?? 0), 0);

  let future: { date: Date; season: number; episode: number } | null = null;
  for (const season of row.seasons) {
    for (const e of season.episodes) {
      if (e.airDate && e.airDate.getTime() > today.getTime() && (!future || e.airDate.getTime() < future.date.getTime())) {
        future = { date: e.airDate, season: season.seasonNumber, episode: e.episodeNumber };
      }
    }
  }
  const upcoming = upcomingFor(
    {
      tmdbStatus: row.tmdbStatus,
      nextEpisodeAirDate: row.nextEpisodeAirDate,
      nextEpisodeSeason: row.nextEpisodeSeason,
      nextEpisodeNumber: row.nextEpisodeNumber,
      futureEpisodeDate: future,
      seasonAirDates: row.seasons.map((s) => ({ seasonNumber: s.seasonNumber, airDate: s.airDate })),
    },
    today,
  );
  const section = dashboardSection(series.status as SeriesStatus, availability, airedEpisodes);
  const item: DashboardSeriesItem = { series, unwatchedAired: availability.unwatchedAired, firstUnwatched: availability.first, upcoming };
  return { section, item };
}

export async function buildDashboard(today: Date = new Date()): Promise<DashboardDTO> {
  const [rows, movies, refresh] = await Promise.all([
    prisma.series.findMany({ where: { status: { in: ['WATCHING', 'REWATCHING', 'UP_TO_DATE', 'WISHLIST', 'ON_HOLD'] } }, include: seriesInclude }),
    prisma.movie.findMany({ where: { status: 'WISHLIST', releaseDate: { gt: today } }, include: movieInclude }),
    getRefreshStatus(),
  ]);

  const out: DashboardDTO = { watching: [], newEpisodes: [], upToDate: [], upcoming: [], refresh };
  const upcoming: DashboardUpcomingItem[] = [];
  for (const row of rows) {
    const { section, item } = seriesItem(row, today);
    if (section === 'upcoming') {
      upcoming.push({ kind: 'tv', id: row.id, title: row.title, posterUrl: row.posterUrl, status: row.status, when: item.upcoming ?? { kind: 'unannounced' } });
    } else if (section) {
      out[section].push(item);
    }
  }
  for (const m of movies) {
    upcoming.push({ kind: 'movie', id: m.id, title: m.title, posterUrl: m.posterUrl, status: m.status, when: { kind: 'date', date: m.releaseDate!.toISOString(), label: null } });
  }

  out.watching.sort(byTitle);
  out.newEpisodes.sort((a, b) => b.unwatchedAired - a.unwatchedAired || byTitle(a, b));
  out.upToDate.sort((a, b) => compareUpcoming(a.upcoming, b.upcoming) || byTitle(a, b));
  out.upcoming = upcoming.sort((a, b) => compareUpcoming(a.when, b.when) || a.title.localeCompare(b.title));
  return out;
}
