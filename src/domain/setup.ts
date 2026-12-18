import type { Item, Owner } from './types';
import type { Place } from './places';
import { savedItems } from './household';

export type SetupKey = 'items' | 'passports' | 'home' | 'alarms';

export interface SetupStep {
  key: SetupKey;
  title: string;
  /** Why it matters, in a few words. */
  why: string;
  done: boolean;
}

/**
 * The few things that make StashCall work at its best, for the setup card
 * on Today after the first trip. Alarms only where full-screen alarms exist.
 */
export function setupSteps(
  data: { items: Item[]; owners: Owner[]; passportCountry?: string; passportExpires?: string; home?: Place },
  alarms: { available: boolean; on: boolean },
): SetupStep[] {
  const passportsDone =
    data.owners.length > 0
      ? data.owners.every((p) => p.passportCountry && p.passportExpires)
      : !!data.passportCountry && !!data.passportExpires;
  const steps: SetupStep[] = [
    { key: 'items', title: 'Pick what you tend to forget', why: 'Reminders name them', done: savedItems(data.items).length > 0 },
    { key: 'passports', title: data.owners.length > 0 ? 'Add passports' : 'Add your passport', why: 'For visa rules and renewal warnings', done: passportsDone },
    { key: 'home', title: 'Pin your home', why: 'For traffic and a leave-now time', done: !!data.home },
  ];
  if (alarms.available) steps.push({ key: 'alarms', title: 'Turn on full-screen alarms', why: 'So you hear them on a muted phone', done: alarms.on });
  return steps;
}
