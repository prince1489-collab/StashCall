import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';

import { StashcallAlarm } from '../../modules/stashcall-alarm';
import { reportError } from '../reports/reports';
import type { PlannedReminder } from './plan';

/**
 * Full-screen alarms (Android): wake-up, leave and next-flight alarms also
 * ring through StashCall's own alarm, which shows a full-screen alarm over
 * the lock screen and plays on the alarm stream, so a muted phone still
 * rings. The normal reminder notification still arrives alongside it, with
 * its Done and In 15 min buttons, so nothing is lost if this part fails.
 */

const KEY = 'stashcall:fullScreenAlarms';

/** True in a build that has the native alarm (Android, not Expo Go). */
export const NATIVE_ALARMS = Platform.OS === 'android' && !!StashcallAlarm;

let enabled: boolean | null = null;
const listeners = new Set<(on: boolean) => void>();

/** On unless the person turned it off in Settings. */
export async function fullScreenAlarmsOn(): Promise<boolean> {
  if (!NATIVE_ALARMS) return false;
  if (enabled === null) enabled = (await AsyncStorage.getItem(KEY).catch(() => null)) !== 'off';
  return enabled;
}

export async function setFullScreenAlarms(on: boolean): Promise<void> {
  enabled = on;
  await AsyncStorage.setItem(KEY, on ? 'on' : 'off').catch(() => {});
  if (!on) clearNativeAlarms();
  for (const l of listeners) l(on);
}

export function useFullScreenAlarms(): boolean {
  const [on, setOn] = useState(enabled ?? NATIVE_ALARMS);
  useEffect(() => {
    void fullScreenAlarmsOn().then(setOn);
    listeners.add(setOn);
    return () => {
      listeners.delete(setOn);
    };
  }, []);
  return on;
}

function setNativeAlarms(alarms: { id: string; at: number; title: string; body: string }[]): void {
  try {
    StashcallAlarm?.setAlarms(alarms);
  } catch (e) {
    reportError('setAlarms', e);
  }
}

/** Cancels every full-screen alarm, snoozes too, so none can ring. */
export function clearNativeAlarms(): void {
  try {
    StashcallAlarm?.clearAlarms();
  } catch (e) {
    reportError('clearAlarms', e);
  }
}

/** Sets the full-screen alarms to match the plan's alarm-style reminders. */
export async function syncNativeAlarms(plan: PlannedReminder[]): Promise<void> {
  if (!NATIVE_ALARMS) return;
  if (!(await fullScreenAlarmsOn())) return clearNativeAlarms();
  const now = Date.now();
  setNativeAlarms(
    plan
      .filter((r) => r.critical && r.at.getTime() > now)
      .map((r) => ({ id: r.id, at: r.at.getTime(), title: r.title, body: r.body })),
  );
}

/** Rings the full-screen alarm again after a snooze from the notification. */
export async function snoozeNativeAlarm(key: string, at: Date, title: string, body: string): Promise<void> {
  if (!(await fullScreenAlarmsOn())) return;
  try {
    StashcallAlarm?.addAlarm({ id: `snooze:${key}`, at: at.getTime(), title, body });
  } catch (e) {
    reportError('addAlarm', e);
  }
}

/** Stops a ringing alarm: the person has answered its notification or opened the app from it. */
export function stopNativeAlarm(): void {
  try {
    StashcallAlarm?.stop();
  } catch {
    // Nothing ringing, or no native alarm in this build.
  }
}

/** Whether the phone lets StashCall fill the screen. True where it can't be told. */
export function fullScreenAllowed(): boolean {
  try {
    return !NATIVE_ALARMS || StashcallAlarm!.canUseFullScreen();
  } catch {
    return true;
  }
}

/** The alarm volume is all the way down. */
export function alarmVolumeOff(): boolean {
  try {
    const v = NATIVE_ALARMS ? StashcallAlarm!.alarmVolume() : undefined;
    return !!v && v.max > 0 && v.volume === 0;
  } catch {
    return false;
  }
}

/** Phone settings that would stop the full-screen alarm working. */
export function nativeAlarmProblem(): 'volume-zero' | 'no-full-screen' | undefined {
  if (!NATIVE_ALARMS) return undefined;
  try {
    const { volume, max } = StashcallAlarm!.alarmVolume();
    if (max > 0 && volume === 0) return 'volume-zero';
    if (enabled !== false && !StashcallAlarm!.canUseFullScreen()) return 'no-full-screen';
  } catch {
    // Can't tell: say nothing.
  }
  return undefined;
}

export function openFullScreenSettings(): void {
  try {
    StashcallAlarm?.openFullScreenSettings();
  } catch {
    // Older build.
  }
}
