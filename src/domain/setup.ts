import type { Item, Owner } from './types';
import type { Place } from './places';
import { savedItems } from './household';
import { passportIsTheirs } from './people';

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
 * on Today after the first trip.
 */
export function setupSteps(
  data: { items: Item[]; owners: Owner[]; meId?: string; passportCountry?: string; passportExpires?: string; home?: Place },
  /** Whether the phone allows everything an alarm needs, and the check has been seen. */
  alarms: { ok: boolean },
): SetupStep[] {
  // Adults with their own phone add their own passport there; this phone
  // does its own person, children and anyone without the app.
  const mine = data.owners.filter((p) => !passportIsTheirs(p, data.meId));
  const passportsDone =
    mine.length > 0
      ? mine.every((p) => p.passportCountry && p.passportExpires)
      : data.owners.length > 0 || (!!data.passportCountry && !!data.passportExpires);
  const onlyMine = mine.length === 0 || (mine.length === 1 && mine[0].id === data.meId);
  const steps: SetupStep[] = [
    { key: 'items', title: 'Pick what you tend to forget', why: 'Reminders name them', done: savedItems(data.items).length > 0 },
    { key: 'passports', title: onlyMine ? 'Add your passport' : 'Add passports', why: 'For visa rules and renewal warnings', done: passportsDone },
    { key: 'home', title: 'Pin your home', why: 'For traffic and a leave-now time', done: !!data.home },
  ];
  // First: a plan nobody hears is no plan.
  return [{ key: 'alarms', title: 'Make sure it rings', why: 'Check your phone, then ring a test alarm', done: alarms.ok }, ...steps];
}
