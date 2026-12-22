import type { AppData } from '../storage/store';
import { addMinutes } from './time';
import { stepDone } from './stepsDone';
import { tickKey } from './stops';
import { stepItems } from './tripItems';
import type { Item, Person, TimelineStep, Trip } from './types';

/**
 * After a trip: what nearly got left behind, asked once, so the next list
 * starts with it; and whether they left on time, said only when they ticked it.
 */

/** Ticked this soon after the time to leave still counts as on time. */
const ON_TIME_MINUTES = 10;

/** "You left on time every time": from this person's own ticks on the leave steps, or nothing. */
export function leftOnTime(trip: Pick<Trip, 'stepsDone'>, steps: TimelineStep[], meId: string | undefined, all = steps): string | undefined {
  const leaves = steps.filter((s) => LEAVES.includes(s.kind));
  const ticked = leaves.map((s) => ({ s, done: stepDone(trip, meId, s, all) })).filter((x) => x.done);
  if (ticked.length === 0) return undefined;
  const good = ticked.filter(({ s, done }) => Date.parse(done!.at) <= addMinutes(s.at, ON_TIME_MINUTES).getTime());
  if (good.length < ticked.length) return undefined;
  if (ticked.length < leaves.length || leaves.length === 1) return 'You left on time.';
  return leaves.length === 2 ? 'You left on time, both ways.' : 'You left on time, every time.';
}

const LEAVES = ['leave', 'stopLeave', 'returnLeave'];
const CHECKS = ['leaveCheck', 'stopLeaveCheck', 'returnLeaveCheck'];

/**
 * Once they've landed: "You left on time, with everything on your list."
 * Each half only when they ticked it themselves.
 */
export function arrivedWell(trip: Trip, steps: TimelineStep[], items: Item[], people: Person[], meId: string | undefined, now: Date): string | undefined {
  const past = steps.filter((s) => s.at.getTime() <= now.getTime());
  const leave = past.filter((s) => LEAVES.includes(s.kind)).pop();
  if (!leave || !past.some((s) => s.kind === 'land' && s.at.getTime() > leave.at.getTime())) return undefined;
  const onTime = !!leftOnTime(trip, [leave], meId, steps);
  const check = past.filter((s) => CHECKS.includes(s.kind) && s.at.getTime() <= leave.at.getTime()).pop();
  const wanted = check ? stepItems(trip, items, check, people) : [];
  const all = !!check && wanted.length > 0 && wanted.every((i) => (trip.ticked[tickKey(check)] ?? []).includes(i.id));
  if (onTime) return all ? 'You left on time, with everything on your list.' : 'You left on time.';
  return all ? 'You left with everything on your list.' : undefined;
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
  return { ...data, items, trips: data.trips.map((t) => (t.id === tripId ? { ...t, reviewed: true, ...(picked.size === 0 && !name && { nothingLeft: true }) } : t)) };
}

/** The drive to the same airport on their last trip, for a new one to start from. */
export function lastDrive(trips: Trip[], airport: string | undefined): number | undefined {
  if (!airport) return undefined;
  const past = trips.filter((t) => t.flight?.airport === airport).sort((a, b) => b.flight!.departure.localeCompare(a.flight!.departure));
  return past[0]?.flight?.travelMinutes;
}
