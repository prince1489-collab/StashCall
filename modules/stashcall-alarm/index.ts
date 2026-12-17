import { requireOptionalNativeModule } from 'expo';

/**
 * StashCall's own alarm (Android only): a full-screen alarm screen and a
 * sound on the alarm stream, so travel alarms ring even when the phone is
 * muted. Null in a build without it (iPhone, Expo Go, web).
 */
export interface NativeAlarm {
  id: string;
  /** When it rings, in ms since 1970. */
  at: number;
  title: string;
  body: string;
}

interface StashcallAlarmModule {
  setAlarms(alarms: NativeAlarm[]): void;
  addAlarm(alarm: NativeAlarm): void;
  /** Cancels every alarm, snoozes included. */
  clearAlarms(): void;
  stop(): void;
  isRinging(): boolean;
  canUseFullScreen(): boolean;
  openFullScreenSettings(): void;
  alarmVolume(): { volume: number; max: number };
}

export const StashcallAlarm = requireOptionalNativeModule<StashcallAlarmModule>('StashcallAlarm');
