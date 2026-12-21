import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { AppState } from 'react-native';

import { useAppData } from '../state/AppData';
import { planAllReminders, reminderTripIds } from './plan';
import { latestOnly } from './serial';
import type { PermissionState } from './schedule';
import { alarmChannelProblem, getPermission, hasExactAlarms, requestExactAlarms, requestPermission, syncReminders } from './schedule';
import type { AlarmProblem } from './alarmHealth';

interface RemindersContext {
  permission: PermissionState;
  /** False only on Android when exact alarms are off (reminders may be late). */
  exact: boolean;
  /** Set when the Travel alarms channel has been turned off or silenced in Android settings. */
  alarm?: AlarmProblem;
  /** How many reminders are scheduled on the phone right now. */
  scheduled: number;
  askPermission: () => Promise<PermissionState>;
  askExact: () => Promise<void>;
  /** Re-plans and re-checks now, after a setting changes. */
  refresh: () => void;
}

const Ctx = createContext<RemindersContext | null>(null);

/**
 * Keeps the phone's scheduled notifications in step with every trip still to come.
 * Re-syncs whenever trips or items change and whenever the app comes back
 * to the foreground (to pick up permission changes made in Settings).
 */
export function RemindersProvider({ children }: { children: ReactNode }) {
  // Reminders follow this phone's person's own flights.
  const { data, ready } = useAppData();
  const [permission, setPermission] = useState<PermissionState>('undetermined');
  const [exact, setExact] = useState(true);
  const [alarm, setAlarm] = useState<AlarmProblem | undefined>();
  const [scheduled, setScheduled] = useState(0);
  const [tick, setTick] = useState(0);

  // One sync at a time, and only the newest: an older sync finishing late
  // must never re-schedule reminders a newer one has cancelled.
  const queue = useRef(latestOnly<void>()).current;

  const sync = useCallback(
    () =>
      queue(async () => {
        const [perm, ex, al] = await Promise.all([getPermission(), hasExactAlarms(), alarmChannelProblem()]);
        setPermission(perm);
        setExact(ex);
        setAlarm(al);
        const now = new Date();
        const plan = planAllReminders(data, now);
        setScheduled(await syncReminders(plan, reminderTripIds(data)));
      }),
    [queue, data],
  );

  useEffect(() => {
    if (!ready) return;
    sync().catch(() => setScheduled(0));
  }, [ready, sync, tick]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') setTick((t) => t + 1);
    });
    return () => sub.remove();
  }, []);

  const askPermission = useCallback(async () => {
    const p = await requestPermission();
    setTick((t) => t + 1);
    return p;
  }, []);

  const askExact = useCallback(async () => {
    await requestExactAlarms();
    setTick((t) => t + 1);
  }, []);

  const refresh = useCallback(() => setTick((t) => t + 1), []);

  const value = useMemo(
    () => ({ permission, exact, alarm, scheduled, askPermission, askExact, refresh }),
    [permission, exact, alarm, scheduled, askPermission, askExact, refresh],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useReminders(): RemindersContext {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useReminders must be used inside RemindersProvider');
  return ctx;
}
