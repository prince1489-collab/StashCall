import type { AppData } from '../storage/store';
import { addMinutes } from './time';
import { stepDone } from './stepsDone';
import type { Item, TimelineStep, Trip } from './types';

/**
 * After a trip: what nearly got left behind, asked once, so the next list
 * starts with it; and whether they left on time, said only when they ticked it.
 */

/** Ticked this soon after the time to leave still counts as on time. */
const ON_TIME_MINUTES = 10;

/** "You left on time every time": from this person's own ticks on the leave steps, or nothing. */
export function leftOnTime(trip: Pick<Trip, 'stepsDone'>, steps: TimelineStep[], meId: string | undefined): string | undefined {
  const leaves = steps.filter((s) => s.kind === 'leave' || s.kind === 'stopLeave' || s.kind === 'returnLeave');
  const ticked = leaves.map((s) => ({ s, done: stepDone(trip, meId, s, steps) })).filter((x) => x.done);
  if (ticked.length === 0) return undefined;
  const good = ticked.filter(({ s, done }) => Date.parse(done!.at) <= addMinutes(s.at, ON_TIME_MINUTES).getTime());
  if (good.length < ticked.length) return undefined;
  if (ticked.length < leaves.length || leaves.length === 1) return 'You left on time.';
  return leaves.length === 2 ? 'You left on time, both ways.' : 'You left on time, every time.';
}

/**
 * Saves the answer. Items picked, and a new one if they named one, go to the
 * top of every later list and reminder. Nothing picked just closes the question.
 */
export function saveReview(data: AppData, tripId: string, nearly: string[], another: string, newId: () => string, now = new Date()): AppData {
  const name = another.trim();
  const same = name ? data.items.find((i) => !i.tripId && i.name.trim().toLowerCase() === name.toLowerCase()) : undefined;
  const picked = new Set(same ? [...nearly, same.id] : nearly);
  const items: Item[] = data.items.map((i) => {
    if (!picked.has(i.id)) return i;
    // A one-off that nearly got left is worth keeping for next time.
    const { tripId: _t, ...keep } = i;
    return { ...keep, nearlyLeft: (i.nearlyLeft ?? 0) + 1 };
  });
  if (name && !same) items.push({ id: newId(), name, moment: 'both', nearlyLeft: 1, createdAt: now.toISOString() });
  return { ...data, items, trips: data.trips.map((t) => (t.id === tripId ? { ...t, reviewed: true } : t)) };
}

/** Things that nearly got left behind before come first, the rest as they were. */
export function riskyFirst(items: Item[]): Item[] {
  return [...items].sort((a, b) => (b.nearlyLeft ?? 0) - (a.nearlyLeft ?? 0));
}

/** The drive to the same airport on their last trip, for a new one to start from. */
export function lastDrive(trips: Trip[], airport: string | undefined): number | undefined {
  if (!airport) return undefined;
  const past = trips.filter((t) => t.flight?.airport === airport).sort((a, b) => b.flight!.departure.localeCompare(a.flight!.departure));
  return past[0]?.flight?.travelMinutes;
}
