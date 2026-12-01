import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';

import { liveAlerts } from '../domain/live';
import { isGoing } from '../domain/people';
import { planAllReminders } from '../reminders/plan';
import { notifyFamily, syncReminders } from '../reminders/schedule';
import { loadData, saveData } from '../storage/store';
import type { AppData } from '../storage/store';
import { fetchDrive, fetchFlight } from './api';
import { checkNow } from './watch';

const API = { flight: fetchFlight, drive: fetchDrive };

/**
 * The watcher: checks live flight status and traffic while StashCall is
 * open (every five minutes, and on coming back to it), and in the
 * background about every fifteen minutes when Android allows. Changes move
 * the plan and its reminders, and anything worth knowing is told.
 */
const TASK = 'stashcall-live-watch';
const BODY = 'Open StashCall for the latest plan.';

/** The open app's own check, when it's running: the background task uses it, so both don't write at once. */
let foreground: (() => Promise<void>) | null = null;
export const setForeground = (run: (() => Promise<void>) | null) => {
  foreground = run;
};
export const registerWatchTask = () => {
  BackgroundTask.registerTaskAsync(TASK, { minimumInterval: 15 }).catch(() => {});
};

/** Flight news on the trips this phone's person is going on, from comparing before and after. */
export function flightNews(before: AppData['trips'], after: AppData): string[] {
  const old = new Map(before.map((t) => [t.id, t]));
  return after.trips
    .filter((t) => isGoing(t, after.meId))
    .flatMap((t) => liveAlerts(old.get(t.id), t, after.owners, after.meId));
}

export const tell = (texts: string[]) => Promise.all([...new Set(texts)].map((t) => notifyFamily(t, BODY).catch(() => {})));

TaskManager.defineTask(TASK, async () => {
  try {
    if (foreground) await foreground();
    else {
      // The app isn't running: work from what's saved, then save it back.
      const now = new Date();
      const before = await loadData();
      const r = await checkNow(before, now, API);
      if (r.checked) {
        const after = r.patch(await loadData());
        await saveData(after);
        await tell([...flightNews(before.trips, after), ...r.alerts]);
        await syncReminders(planAllReminders(after, now), after.trips.map((t) => t.id));
      }
    }
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

