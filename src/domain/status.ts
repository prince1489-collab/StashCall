import type { AppData } from '../storage/store';
import type { Person, StatusStep, Trip } from './types';
import { AIRPORTS } from './airports';
import { DEFAULTS } from './defaults';
import { tripFor } from './people';
import { planJourneys } from './stops';
import { addMinutes, dayBefore, zonedToInstant } from './time';
import { exitMinutes } from './timeline';

/**
 * Travel-day updates shared with the family: "Left for the airport",
 * "Landed". Each person's update lives on their own person record, which
 * only their phone changes, so two phones never overwrite each other.
 */

export const STATUS_STEPS: { step: StatusStep; label: string; told: string }[] = [
  { step: 'left', label: 'Left for the airport', told: 'has left for the airport' },
  { step: 'airport', label: 'At the airport', told: 'is at the airport' },
  { step: 'security', label: 'Through security', told: 'is through security' },
  { step: 'boarded', label: 'Boarded', told: 'has boarded' },
  { step: 'landed', label: 'Landed', told: 'has landed' },
  { step: 'arrived', label: 'Arrived', told: 'has arrived' },
];

const STEP = new Map(STATUS_STEPS.map((s) => [s.step, s]));

/** Updates go stale: after 18 hours they no longer show. */
const FRESH_MS = 18 * 3600 * 1000;

/** Sets this person's update for a trip. */
export function setStatus(data: AppData, personId: string, tripId: string, step: StatusStep, now: Date): AppData {
  return {
    ...data,
    owners: data.owners.map((p) => (p.id === personId ? { ...p, status: { tripId, step, at: now.toISOString() } } : p)),
  };
}

/** A person's current update on this trip, if fresh. */
export function statusOn(p: Person, tripId: string, now: Date) {
  const s = p.status;
  if (!s || s.tripId !== tripId || !STEP.has(s.step)) return undefined;
  const at = new Date(s.at);
  if (Number.isNaN(at.getTime()) || now.getTime() - at.getTime() > FRESH_MS) return undefined;
  return { ...STEP.get(s.step)!, at };
}

/** After arriving, how long the card stays: long enough to see everyone got there. */
const AFTER_ARRIVING_HOURS = 3;

/**
 * The card shows around each journey only: from the day before anyone on
 * the trip flies until they've arrived, each traveller with their own
 * flights. Not on the quiet days in between.
 */
export function showStatus(trip: Trip, people: Person[], now: Date): boolean {
  const plans = people.length > 0 ? people.map((p) => tripFor(trip, p.id)) : [trip];
  const t = now.getTime();
  return plans.some((plan) =>
    planJourneys(plan).some(({ leg }) => {
      const departs = zonedToInstant(leg.departure, leg.timeZone);
      const zone = (leg.destination && AIRPORTS[leg.destination]?.timeZone) || leg.timeZone;
      // Without a landing time, allow for the longest flights.
      const arrives = leg.lands
        ? addMinutes(zonedToInstant(leg.lands, zone), exitMinutes(leg) + (leg.onwardMinutes ?? DEFAULTS.travelMinutes))
        : addMinutes(departs, 18 * 60);
      const from = zonedToInstant(`${dayBefore(leg.departure)}T00:00`, leg.timeZone);
      return t >= from.getTime() && t <= addMinutes(arrives, AFTER_ARRIVING_HOURS * 60).getTime();
    }),
  );
}

/**
 * Other people's new updates after a sync, to tell this phone about:
 * "Bajrang has landed". Only fresh ones, and never this phone's own.
 */
export function newStatuses(before: Person[], after: Person[], meId: string | undefined, now: Date): string[] {
  const out: string[] = [];
  for (const p of after) {
    if (p.id === meId || !p.status) continue;
    const old = before.find((o) => o.id === p.id)?.status;
    if (old && old.at === p.status.at && old.step === p.status.step) continue;
    const s = statusOn(p, p.status.tripId, now);
    if (s) out.push(`${p.name} ${s.told}`);
  }
  return out;
}
