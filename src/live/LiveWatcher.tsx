import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import type { AppData } from '../storage/store';
import { useAppData } from '../state/AppData';
import { flightNews, tell } from './news';
import { fetchDrive, fetchFlight } from './api';
import { checkNow } from './watch';
import { checkFollowing } from '../follow/watch';
import { fetchFollowed } from '../follow/api';

/** The background task, when it loaded (see index.js). Optional: the app works without it. */
function backgroundTask(): typeof import('./task') | undefined {
  try {
    return require('./task') as typeof import('./task');
  } catch {
    return undefined;
  }
}

const API = { flight: fetchFlight, drive: fetchDrive };
const FOLLOW_API = { ...API, followed: fetchFollowed };

/**
 * Checks every five minutes while StashCall is open, and on coming back to
 * it. When closed, the background task (./task) checks about every 15 minutes.
 */
const EVERY_MS = 5 * 60 * 1000;

export function LiveWatcher() {
  const { data, ready, update } = useAppData();
  const latest = useRef(data);
  latest.current = data;
  const seen = useRef<Pick<AppData, 'trips' | 'traffic'> | null>(null);

  // Tell about flight and leave-time changes however they arrived: this phone's check, or another phone's through sync.
  useEffect(() => {
    if (!ready) return;
    if (seen.current) tell(flightNews(seen.current, data)).catch(() => {});
    seen.current = { trips: data.trips, traffic: data.traffic };
  }, [ready, data]);

  useEffect(() => {
    if (!ready) return;
    let busy = false;
    const run = async () => {
      if (busy) return;
      busy = true;
      try {
        const r = await checkNow(latest.current, new Date(), API);
        if (r.checked) await update(r.patch);
        await tell(r.alerts);
        // Trips this phone follows, to collect someone.
        const f = await checkFollowing(latest.current, new Date(), FOLLOW_API);
        if (f.checked) await update(f.patch);
        await tell(f.alerts);
      } catch {
        // Next time.
      } finally {
        busy = false;
      }
    };
    const bg = backgroundTask();
    bg?.setForeground({ run, apply: (patch) => update(patch) });
    // A little after start-up, so opening the app never waits on it.
    const later = setTimeout(() => {
      bg?.registerWatchTask().catch(() => {});
    }, 10_000);
    run();
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') run();
    }, EVERY_MS);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') run();
    });
    return () => {
      bg?.setForeground(null);
      clearTimeout(later);
      clearInterval(timer);
      sub.remove();
    };
  }, [ready, update]);

  return null;
}
