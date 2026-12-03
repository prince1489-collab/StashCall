import { leaveNews, saidByLeave } from '../domain/leave';
import { liveAlerts } from '../domain/live';
import { isGoing } from '../domain/people';
import { notifyFamily } from '../reminders/schedule';
import type { AppData } from '../storage/store';

/**
 * What to tell this phone after live flight status changed. The watcher
 * itself runs while StashCall is open (LiveWatcher).
 */
const BODY = 'Open StashCall for the latest plan.';

/**
 * Flight and leave news on the trips this phone's person is going on, from
 * comparing before and after. When the time to leave moves, that is one
 * alert with its reasons, in place of a separate delay alert for that flight.
 */
export function flightNews(before: Pick<AppData, 'trips' | 'traffic'>, after: AppData, now = new Date()): string[] {
  const old = new Map(before.trips.map((t) => [t.id, t]));
  const mine = after.trips.filter((t) => isGoing(t, after.meId));
  const leave = leaveNews(before, { trips: mine, traffic: after.traffic }, after.meId, now);
  const flights = mine.flatMap((t) => liveAlerts(old.get(t.id), t, after.owners, after.meId)).filter((a) => !saidByLeave(a, leave));
  return [...leave.map((n) => n.text), ...flights];
}

export const tell = (texts: string[]) => Promise.all([...new Set(texts)].map((t) => notifyFamily(t, BODY).catch(() => {})));
