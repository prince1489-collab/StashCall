import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import type { AppData } from '../storage/store';
import { useAppData } from '../state/AppData';
import { flightNews, tell } from './news';
import { fetchDrive, fetchFlight } from './api';
import { checkNow } from './watch';

const API = { flight: fetchFlight, drive: fetchDrive };

/** Checks every five minutes while StashCall is open, and on coming back to it. */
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
      } catch {
        // Next time.
      } finally {
        busy = false;
      }
    };
    run();
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') run();
    }, EVERY_MS);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') run();
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [ready, update]);

  return null;
}
