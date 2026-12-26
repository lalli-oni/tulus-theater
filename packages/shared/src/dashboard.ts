import type { Availability, Upcoming } from './availability';
import type { SeriesStatus } from './index';

export type DashboardSection = 'watching' | 'newEpisodes' | 'upToDate' | 'upcoming';

/**
 * Which dashboard section a series belongs to. Driven only by the personal status the couple chose:
 * a new episode never moves a series between statuses, it only surfaces it as "New episodes available".
 * `airedEpisodes` is the number of aired episodes in tracked regular seasons.
 */
export function dashboardSection(status: SeriesStatus, availability: Availability, airedEpisodes: number): DashboardSection | null {
  switch (status) {
    case 'WATCHING':
    case 'REWATCHING':
      return 'watching';
    case 'UP_TO_DATE':
      return availability.unwatchedAired > 0 ? 'newEpisodes' : 'upToDate';
    case 'WISHLIST':
    case 'ON_HOLD':
      // Nothing has aired yet: it is an upcoming release, not a backlog.
      return airedEpisodes === 0 ? 'upcoming' : null;
    default:
      return null;
  }
}

/** Earliest confirmed date first, "Date not announced" last. */
export function compareUpcoming(a: Upcoming | null, b: Upcoming | null): number {
  const rank = (u: Upcoming | null) => (u?.kind === 'date' ? new Date(u.date).getTime() : Number.POSITIVE_INFINITY);
  return rank(a) - rank(b);
}
