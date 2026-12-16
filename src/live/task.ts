import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';

import { planAllReminders } from '../reminders/plan';
import { syncReminders } from '../reminders/schedule';
import { loadData, saveData } from '../storage/store';
import { fetchDrive, fetchFlight } from './api';
import { flightNews, tell } from './news';
import { checkNow } from './watch';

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

/** The open app's own check, while it's running. */
let foreground: (() => Promise<void>) | null = null;
export function setForeground(run: (() => Promise<void>) | null): void {
  foreground = run;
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
    if (foreground) await foreground();
    else {
      // The app isn't running: work from what's saved, then save it back.
      const now = new Date();
      const before = await loadData();
      const r = await checkNow(before, now, API);
      if (r.checked) {
        // Read again, so anything saved meanwhile isn't lost.
        const after = r.patch(await loadData());
        await saveData(after);
        await tell([...flightNews(before, after, now), ...r.alerts]);
        await syncReminders(planAllReminders(after, now), after.trips.map((t) => t.id));
      }
    }
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});
