import * as Notifications from 'expo-notifications';
import { Linking, Platform } from 'react-native';

import type { PlannedReminder } from './plan';
import { alarmProblem, type AlarmProblem } from './alarmHealth';
import { clearNativeAlarms, nativeAlarmProblem, snoozeNativeAlarm, syncNativeAlarms } from './nativeAlarm';
import { TRAVEL_DAY_ID, configureTravelDayChannel } from './ongoing';

// Android fixes a channel's sound and importance when it's first created, so
// alarm-style reminders need a new channel id.
const CHANNEL = 'travel-alarms';
const OLD_CHANNEL = 'travel-reminders';
/** Packing, check-in, room sweep and "Before you go": a normal notification, not an alarm. */
const GENTLE_CHANNEL = 'trip-reminders';
/** Family updates ("Bajrang has landed"): a normal notification, not an alarm. */
const FAMILY_CHANNEL = 'family-updates';
/** Bundled via the expo-notifications plugin in app.json (assets/sounds). */
const ALARM_SOUND = 'stashcall_alarm.wav';

/** Notification button sets. Item reminders get "Done", every reminder gets snooze. */
export const CATEGORY_ITEMS = 'reminder-items';
export const CATEGORY_PLAIN = 'reminder-plain';
export const ACTION_DONE = 'done';
export const ACTION_SNOOZE = 'snooze';
export const SNOOZE_MINUTES = 15;
const SNOOZE_PREFIX = 'snooze:';

// The buttons open the app briefly: Android only runs our code for a button
// press when the app comes up, so this is the reliable way to act on it.
const DONE_BUTTON = { identifier: ACTION_DONE, buttonTitle: 'Done ✓', options: { opensAppToForeground: true } };
const SNOOZE_BUTTON = {
  identifier: ACTION_SNOOZE,
  buttonTitle: `In ${SNOOZE_MINUTES} min`,
  options: { opensAppToForeground: true },
};

/** Show reminders even when the app is open. Call once at start-up. */
export function configureNotifications(): void {
  Notifications.setNotificationHandler({
    // The travel-day notification updates quietly in the shade; everything else pops up.
    handleNotification: async (n) => {
      const quiet = n.request.identifier === TRAVEL_DAY_ID;
      return { shouldShowBanner: !quiet, shouldShowList: true, shouldPlaySound: !quiet, shouldSetBadge: false };
    },
  });
  Notifications.setNotificationCategoryAsync(CATEGORY_ITEMS, [DONE_BUTTON, SNOOZE_BUTTON]).catch(() => {});
  Notifications.setNotificationCategoryAsync(CATEGORY_PLAIN, [SNOOZE_BUTTON]).catch(() => {});
  configureTravelDayChannel();
  if (Platform.OS === 'android') {
    Notifications.setNotificationChannelAsync(FAMILY_CHANNEL, {
      name: 'Family updates',
      description: 'When someone on your trip leaves, gets to the airport or lands',
      importance: Notifications.AndroidImportance.HIGH,
    }).catch(() => {});
    Notifications.setNotificationChannelAsync(GENTLE_CHANNEL, {
      name: 'Trip reminders',
      description: 'Packing, check-in, room sweep and before-you-go reminders',
      importance: Notifications.AndroidImportance.HIGH,
    }).catch(() => {});
    Notifications.setNotificationChannelAsync(CHANNEL, {
      name: 'Travel alarms',
      description: 'Wake-up, leave and next-flight alarms',
      importance: Notifications.AndroidImportance.MAX,
      sound: ALARM_SOUND,
      // Play on the alarm volume, so a phone on silent still rings.
      audioAttributes: {
        usage: Notifications.AndroidAudioUsage.ALARM,
        contentType: Notifications.AndroidAudioContentType.SONIFICATION,
      },
      vibrationPattern: [0, 800, 400, 800, 400, 800, 400, 800],
      enableVibrate: true,
      bypassDnd: true,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    }).catch(() => {});
    // The old quiet channel is kept: a snooze set before this update still
    // points at it, and deleting it would push that snooze onto Expo's
    // fallback channel. It holds nothing else now.
    void OLD_CHANNEL;
  }
}

/**
 * Opens Android's settings page for the alarm channel, where the user can
 * check the sound and volume StashCall's reminders use.
 */
export async function openAlarmSoundSettings(packageName: string): Promise<void> {
  try {
    await Linking.sendIntent('android.settings.CHANNEL_NOTIFICATION_SETTINGS', [
      { key: 'android.provider.extra.APP_PACKAGE', value: packageName },
      { key: 'android.provider.extra.CHANNEL_ID', value: CHANNEL },
    ]);
  } catch {
    await Linking.openSettings();
  }
}

/** Whether the Travel alarms channel can still ring (Android only; undefined elsewhere). */
export async function alarmChannelProblem(): Promise<AlarmProblem | undefined> {
  if (Platform.OS !== 'android') return undefined;
  try {
    return alarmProblem(await Notifications.getNotificationChannelAsync(CHANNEL)) ?? nativeAlarmProblem();
  } catch {
    return undefined;
  }
}

export type PermissionState = 'granted' | 'denied' | 'undetermined';

export async function getPermission(): Promise<PermissionState> {
  const { status } = await Notifications.getPermissionsAsync();
  return status as PermissionState;
}

/** Asks once; returns the result. Safe to call repeatedly. */
export async function requestPermission(): Promise<PermissionState> {
  const current = await Notifications.getPermissionsAsync();
  if (current.status === 'granted' || !current.canAskAgain) return current.status as PermissionState;
  const { status } = await Notifications.requestPermissionsAsync();
  return status as PermissionState;
}

/** Android 12+: whether reminders can fire at the exact minute. Always true on iOS. */
export async function hasExactAlarms(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  try {
    return (await Notifications.getExactAlarmPermissionsAsync()).granted;
  } catch {
    return true;
  }
}

export async function requestExactAlarms(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  try {
    return (await Notifications.requestExactAlarmPermissionsAsync()).granted;
  } catch {
    return false;
  }
}

/**
 * Makes the phone's scheduled notifications match `plan` exactly:
 * everything StashCall scheduled before is cancelled, then the plan is
 * scheduled. Simple and safe because the plan is small (a dozen or so per trip).
 */
export async function syncReminders(plan: PlannedReminder[], tripIds: string[]): Promise<number> {
  // Cancel everything except snoozes, which the user asked for themselves,
  // unless the snoozed reminder's trip has since been deleted.
  const existing = await Notifications.getAllScheduledNotificationsAsync();
  const keep = (n: Notifications.NotificationRequest) => {
    if (!n.identifier.startsWith(SNOOZE_PREFIX)) return false;
    const tripId = (n.content.data as { tripId?: string } | undefined)?.tripId;
    return !tripId || tripIds.includes(tripId);
  };
  await Promise.all(
    existing.filter((n) => !keep(n)).map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier)),
  );
  if ((await getPermission()) !== 'granted') {
    // Without notifications the alarm screen can't show, so it couldn't be stopped: set none.
    clearNativeAlarms();
    return 0;
  }
  await syncNativeAlarms(plan);
  let scheduled = 0;
  for (const r of plan) {
    if (r.at.getTime() <= Date.now()) continue;
    await Notifications.scheduleNotificationAsync({
      identifier: r.id,
      content: {
        title: r.title,
        body: r.body,
        ...tone(r.critical),
        data: {
          kind: r.kind,
          tripId: r.tripId,
          critical: r.critical,
          ...(r.doneKind && { doneKind: r.doneKind }),
          ...(r.stop && { stop: r.stop }),
          ...(r.url && { url: r.url }),
          ...(r.flight && { flight: r.flight }),
        },
        categoryIdentifier: r.hasItems ? CATEGORY_ITEMS : CATEGORY_PLAIN,
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: r.at,
        channelId: r.critical ? CHANNEL : GENTLE_CHANNEL,
        delivery: r.critical ? 'alarmClock' : 'bestEffort',
      },
    });
    scheduled++;
  }
  return scheduled;
}

/**
 * Alarms ring at alarm volume and stay until "Done", "In 15 min" or a tap.
 * Everything else uses the phone's normal sound and can be swiped away.
 */
function tone(critical: boolean): Pick<Notifications.NotificationContentInput, 'sound' | 'priority' | 'sticky'> {
  return critical
    ? { sound: ALARM_SOUND, priority: Notifications.AndroidNotificationPriority.MAX, sticky: true }
    : { sound: 'default', priority: Notifications.AndroidNotificationPriority.HIGH, sticky: false };
}

/** Shows the same reminder again in SNOOZE_MINUTES. Survives syncReminders. */
export async function snoozeReminder(content: Notifications.NotificationContent, key: string): Promise<void> {
  // Reminders from before this update carry no flag: they were all alarms.
  const critical = (content.data as { critical?: unknown } | undefined)?.critical !== false;
  await Notifications.scheduleNotificationAsync({
    identifier: `${SNOOZE_PREFIX}${key}`,
    content: {
      title: content.title ?? 'StashCall',
      body: content.body ?? '',
      ...tone(critical),
      data: content.data,
      categoryIdentifier: content.categoryIdentifier ?? undefined,
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
      seconds: SNOOZE_MINUTES * 60,
      channelId: critical ? CHANNEL : GENTLE_CHANNEL,
    },
  });
  if (critical) {
    await snoozeNativeAlarm(key, new Date(Date.now() + SNOOZE_MINUTES * 60 * 1000), content.title ?? 'StashCall', content.body ?? '');
  }
}

/** Sends a sample reminder a few seconds from now so testers can trust it works. */
export async function sendTestReminder(body: string): Promise<boolean> {
  if ((await requestPermission()) !== 'granted') return false;
  await Notifications.scheduleNotificationAsync({
    content: {
      title: 'StashCall test reminder',
      body,
      sound: ALARM_SOUND,
      priority: Notifications.AndroidNotificationPriority.MAX,
      categoryIdentifier: CATEGORY_PLAIN,
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
      seconds: 5,
      channelId: CHANNEL,
    },
  });
  // And the full-screen alarm, so the person sees and hears exactly what will wake them.
  await snoozeNativeAlarm('test', new Date(Date.now() + 5000), 'StashCall test alarm', body);
  return true;
}

/** Tells this phone about a family update now: "Bajrang has landed". */
export async function notifyFamily(text: string, body = 'Open StashCall to see where everyone is.'): Promise<void> {
  if ((await getPermission()) !== 'granted') return;
  await Notifications.scheduleNotificationAsync({
    content: { title: text, body },
    trigger: Platform.OS === 'android' ? { channelId: FAMILY_CHANNEL } : null,
  }).catch(() => {});
}
