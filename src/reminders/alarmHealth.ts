/**
 * Whether the "Travel alarms" channel can still ring. Android lets people
 * turn a channel off, make it silent or take its sound away in Settings,
 * and StashCall can't change it back once it's made, so the app checks and
 * asks the person to fix it. Kept free of native imports so it can be tested.
 */

/** expo-notifications' AndroidImportance values (NONE 2, MIN 3, LOW 4, DEFAULT 5, HIGH 6, MAX 7). */
const IMPORTANCE = { UNKNOWN: 0, NONE: 2, LOW: 4, DEFAULT: 5, HIGH: 6 } as const;

export type AlarmProblem = 'off' | 'silent' | 'no-sound' | 'no-popup' | 'volume-zero' | 'no-full-screen';

export interface ChannelLike {
  importance: number;
  sound: 'default' | 'custom' | null;
}

/** What's wrong with the alarm channel, worst first, or undefined if it will ring. */
export function alarmProblem(channel: ChannelLike | null | undefined): AlarmProblem | undefined {
  // Not created yet, or not Android: nothing to say.
  if (!channel || channel.importance === IMPORTANCE.UNKNOWN) return undefined;
  if (channel.importance <= IMPORTANCE.NONE) return 'off';
  if (channel.importance <= IMPORTANCE.LOW) return 'silent';
  if (!channel.sound) return 'no-sound';
  if (channel.importance < IMPORTANCE.HIGH) return 'no-popup';
  return undefined;
}

/** A title and a sentence for each problem, for the reminder card. */
export const ALARM_PROBLEM_TEXT: Record<AlarmProblem, { title: string; text: string }> = {
  off: {
    title: 'Travel alarms are turned off',
    text: "Your wake-up and leave alarms won't appear at all. Turn on Travel alarms in StashCall's notification settings.",
  },
  silent: {
    title: 'Travel alarms are set to silent',
    text: "Your wake-up and leave alarms will arrive without a sound. Set Travel alarms to Alert or Sound in StashCall's notification settings.",
  },
  'no-sound': {
    title: 'Travel alarms have no sound',
    text: "Your wake-up and leave alarms will arrive silently. Pick a sound for Travel alarms in StashCall's notification settings.",
  },
  'volume-zero': {
    title: 'Your alarm volume is off',
    text: 'StashCall rings at your alarm volume, which is turned all the way down. Turn it up with the volume buttons or in Sound settings.',
  },
  'no-full-screen': {
    title: "Travel alarms can't fill the screen",
    text: 'Your wake-up and leave alarms will still ring, but only as a notification. Allow full-screen notifications for StashCall so they show over the lock screen.',
  },
  'no-popup': {
    title: "Travel alarms won't pop up",
    text: "Your wake-up and leave alarms won't show on screen. Turn on pop-up (or 'Pop on screen') for Travel alarms in StashCall's notification settings.",
  },
};
