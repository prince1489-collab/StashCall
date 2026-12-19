import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';

import { dayNotice, dayStatus } from '../domain/dayStatus';
import type { AppData } from '../storage/store';

/**
 * The travel-day notification: one quiet notification that stays in the
 * shade all day, saying what to do now and what's next ("06:10 · Leave
 * home"). Refreshed whenever the app is open and on each background check,
 * and removed once the day is over. Android only; iPhone has no ongoing
 * notifications without Live Activities.
 */
export const TRAVEL_DAY_ID = 'stashcall-travel-day';
export const TRAVEL_DAY_CHANNEL = 'travel-day';
const KEY = 'stashcall:travelDayNotice';
const SHOWN_KEY = 'stashcall:travelDayNotice:shown';

export const ONGOING_SUPPORTED = Platform.OS === 'android';

let enabled: boolean | null = null;
const listeners = new Set<(on: boolean) => void>();

/** On unless turned off in Settings. */
export async function travelDayNoticeOn(): Promise<boolean> {
  if (!ONGOING_SUPPORTED) return false;
  if (enabled === null) enabled = (await AsyncStorage.getItem(KEY).catch(() => null)) !== 'off';
  return enabled;
}

export async function setTravelDayNotice(on: boolean): Promise<void> {
  enabled = on;
  await AsyncStorage.setItem(KEY, on ? 'on' : 'off').catch(() => {});
  for (const l of listeners) l(on);
}

export function useTravelDayNotice(): boolean {
  const [on, setOn] = useState(enabled ?? ONGOING_SUPPORTED);
  useEffect(() => {
    void travelDayNoticeOn().then(setOn);
    listeners.add(setOn);
    return () => {
      listeners.delete(setOn);
    };
  }, []);
  return on;
}

/** The quiet channel it lives on: no sound, no pop-up. Call once at start-up. */
export function configureTravelDayChannel(): void {
  if (!ONGOING_SUPPORTED) return;
  Notifications.setNotificationChannelAsync(TRAVEL_DAY_CHANNEL, {
    name: 'Travel day',
    description: 'What to do now and next, all through the travel day',
    importance: Notifications.AndroidImportance.LOW,
    showBadge: false,
    enableVibrate: false,
  }).catch(() => {});
}

/**
 * Shows, updates or removes the notification for `data` at `now`. Only
 * posts when the words change, so it never flickers. Never throws.
 */
export async function refreshTravelDayNotice(data: Pick<AppData, 'trips' | 'meId' | 'traffic'>, now = new Date()): Promise<void> {
  try {
    if (!ONGOING_SUPPORTED) return;
    const status = (await travelDayNoticeOn()) ? dayStatus(data, now) : undefined;
    const shown = await AsyncStorage.getItem(SHOWN_KEY).catch(() => null);
    if (!status) {
      if (shown) {
        await AsyncStorage.removeItem(SHOWN_KEY).catch(() => {});
        await Notifications.dismissNotificationAsync(TRAVEL_DAY_ID).catch(() => {});
      }
      return;
    }
    if ((await Notifications.getPermissionsAsync()).status !== 'granted') return;
    const words = dayNotice(status);
    const key = `${words.title}\n${words.body}`;
    if (key === shown) return;
    await Notifications.scheduleNotificationAsync({
      identifier: TRAVEL_DAY_ID,
      content: {
        title: words.title,
        body: words.body,
        subtitle: status.tripName,
        sticky: true,
        autoDismiss: false,
        priority: Notifications.AndroidNotificationPriority.LOW,
        data: { travelDay: true, tripId: status.tripId },
      },
      trigger: { channelId: TRAVEL_DAY_CHANNEL },
    });
    await AsyncStorage.setItem(SHOWN_KEY, key).catch(() => {});
  } catch {
    // A missing travel-day notification never gets in the way of anything else.
  }
}
