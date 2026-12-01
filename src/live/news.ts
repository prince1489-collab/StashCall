import { liveAlerts } from '../domain/live';
import { isGoing } from '../domain/people';
import { notifyFamily } from '../reminders/schedule';
import type { AppData } from '../storage/store';

/**
 * What to tell this phone after live flight status changed. The watcher
 * itself runs while StashCall is open (LiveWatcher).
 */
const BODY = 'Open StashCall for the latest plan.';

/** Flight news on the trips this phone's person is going on, from comparing before and after. */
export function flightNews(before: AppData['trips'], after: AppData): string[] {
  const old = new Map(before.map((t) => [t.id, t]));
  return after.trips
    .filter((t) => isGoing(t, after.meId))
    .flatMap((t) => liveAlerts(old.get(t.id), t, after.owners, after.meId));
}

export const tell = (texts: string[]) => Promise.all([...new Set(texts)].map((t) => notifyFamily(t, BODY).catch(() => {})));
