import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';

import { refreshTravelDayNotice } from '../reminders/ongoing';
import { refreshWidget } from '../widget/refresh';
import { planAllReminders, reminderTripIds } from '../reminders/plan';
import { syncReminders } from '../reminders/schedule';
import { loadData, saveData } from '../storage/store';
import type { AppData } from '../storage/store';
import { fetchDrive, fetchFlight } from './api';
import { flightNews, tell } from './news';
import { checkNow } from './watch';
import { checkFollowing } from '../follow/watch';
import { fetchFollowed } from '../follow/api';

/**
 * Live flight and traffic checks while StashCall is closed. Android runs
 * this about every 15 minutes when it allows (less often on battery saver);
 * iPhone when it decides to. Each run checks only what's due (watch.ts),
 * moves the plan and its reminders, and tells anything worth knowing.
 *
 * Loaded from index.js inside a try, so a problem here can never stop the
 * app opening. The open app does its own checks (LiveWatcher) and hands
 * them to this task while it's running, so the two never write at once.
 */
export const TASK = 'stashcall-live-watch';
const API = { flight: fetchFlight, drive: fetchDrive };
const FOLLOW_API = { ...API, followed: fetchFollowed };

/** The open app, while it's running: its own check, and how to apply results to its data. */
export interface Foreground {
  run: () => Promise<void>;
  apply: (patch: (d: AppData) => AppData) => Promise<void>;
}
let foreground: Foreground | null = null;
export function setForeground(f: Foreground | null): void {
  foreground = f;
}

/** Asks the phone to run the task. Never throws. */
export async function registerWatchTask(): Promise<void> {
  try {
    if ((await BackgroundTask.getStatusAsync()) !== BackgroundTask.BackgroundTaskStatus.Available) return;
    await BackgroundTask.registerTaskAsync(TASK, { minimumInterval: 15 });
  } catch {
    // No background checks on this phone: the open app still checks.
  }
}

TaskManager.defineTask(TASK, async () => {
  try {
    if (foreground) await foreground.run();
    else {
      // The app isn't running: work from what's saved, then save it back.
      const now = new Date();
      const before = await loadData();
      const own = await checkNow(before, now, API);
      // Trips this phone follows, to collect someone, in the same round.
      const fol = await checkFollowing(own.patch(before), now, FOLLOW_API);
      const r = { checked: own.checked || fol.checked, patch: (d: AppData) => fol.patch(own.patch(d)), alerts: [...own.alerts, ...fol.alerts] };
      // The app opened while this check waited on the network: hand the
      // results to it, so its data and reminders take them in and nothing
      // it holds overwrites them.
      const open = foreground as Foreground | null;
      if (open) {
        if (r.checked) await open.apply(r.patch);
        await tell(r.alerts);
      } else if (r.checked) {
        // Read again, so anything saved meanwhile isn't lost.
        const after = r.patch(await loadData());
        await saveData(after);
        await tell([...flightNews(before, after, now), ...r.alerts]);
        await syncReminders(planAllReminders(after, now), reminderTripIds(after));
      }
    }
    // The travel-day notification and widget move on to the next step even when nothing
    // was checked, and also when the app is open but in the background, where
    // its own timer may not run. Both only re-post when the words change.
    const latest = await loadData();
    await refreshTravelDayNotice(latest, new Date());
    refreshWidget(latest, new Date());
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});
