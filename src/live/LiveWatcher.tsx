import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import type { Trip } from '../domain/types';
import { useAppData } from '../state/AppData';
import { flightNews, registerWatchTask, setForeground, tell } from './task';
import { fetchDrive, fetchFlight } from './api';
import { checkNow } from './watch';

const API = { flight: fetchFlight, drive: fetchDrive };

/** The open app checks every five minutes; the background task (./task) about every fifteen. */
const EVERY_MS = 5 * 60 * 1000;

export function LiveWatcher() {
  const { data, ready, update } = useAppData();
  const latest = useRef(data);
  latest.current = data;
  const seen = useRef<Trip[] | null>(null);

  // Tell about flight changes however they arrived: this phone's check, or another phone's through sync.
  useEffect(() => {
    if (!ready) return;
    if (seen.current) tell(flightNews(seen.current, data)).catch(() => {});
    seen.current = data.trips;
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
    setForeground(run);
    run();
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') run();
    }, EVERY_MS);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') run();
    });
    registerWatchTask();
    return () => {
      setForeground(null);
      clearInterval(timer);
      sub.remove();
    };
  }, [ready, update]);

  return null;
}
