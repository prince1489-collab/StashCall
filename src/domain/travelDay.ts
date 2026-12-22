import { addMinutes } from './time';
import type { StepKind, TimelineStep } from './types';

/**
 * The travel day, one thing at a time: from an hour before the wake-up (or
 * the room sweep) until half an hour after arriving, Today shows only what
 * to do now and what comes after it.
 */

/** Steps that happen days before (check-in, packing, booking a ride) aren't part of the day itself. */
const BEFORE: StepKind[] = ['pack', 'returnPack', 'stopPack', 'checkin', 'bookRide'];
const HOTEL: StepKind[] = ['sweep', 'checkout'];

/** How long a step stays "now" after its time, unless it's ticked off. */
export const GRACE_MINUTES = 30;
export const LEAD_MINUTES = 60;
export const TAIL_MINUTES = 30;

export interface TravelDay {
  /** The thing to do now. */
  now: TimelineStep;
  /** What comes after it, if anything. */
  then?: TimelineStep;
  /** Every step of the day, for "3 of 9 done". */
  steps: TimelineStep[];
}

/**
 * The day's groups: the way there, each hotel checkout, each flight on to a
 * stop, and the way home. A move by road is one day: the sweep and checkout
 * of the hotel left behind, the drive, and checking in at the next.
 */
export function groups(steps: TimelineStep[]): TimelineStep[][] {
  const day = steps.filter((s) => !BEFORE.includes(s.kind));
  // The checkout that starts each move by road, by the stop being left.
  const moves = new Map(
    day.filter((s) => s.kind === 'moveOn').map((m) => [day.find((s) => s.kind === 'checkout' && s.at.getTime() === m.at.getTime())?.stop, m.stop]),
  );
  const key = (s: TimelineStep) => (HOTEL.includes(s.kind) && moves.has(s.stop) ? `stop:${moves.get(s.stop)}` : HOTEL.includes(s.kind) ? `hotel:${s.stop ?? ''}` : s.stop ? `stop:${s.stop}` : s.home ? 'home' : 'out');
  const out = new Map<string, TimelineStep[]>();
  for (const s of day) out.set(key(s), [...(out.get(key(s)) ?? []), s]);
  return [...out.values()].map((g) => g.sort((a, b) => a.at.getTime() - b.at.getTime()));
}

/**
 * The travel day happening now, or undefined on any other day. `done`
 * says whether a step is ticked off; ticked steps are skipped.
 */
export function travelDay(steps: TimelineStep[], now: Date, done: (s: TimelineStep) => boolean): TravelDay | undefined {
  const t = now.getTime();
  const active = groups(steps).filter((g) => {
    const start = addMinutes(g[0].at, -LEAD_MINUTES).getTime();
    const end = addMinutes(g[g.length - 1].at, TAIL_MINUTES).getTime();
    return t >= start && t <= end;
  });
  if (active.length === 0) return undefined;
  const day = active.flat().sort((a, b) => a.at.getTime() - b.at.getTime());
  const left = day.filter((s) => !done(s) && s.at.getTime() >= t - GRACE_MINUTES * 60000);
  if (left.length === 0) return undefined;
  return { now: left[0], then: left[1], steps: day };
}
