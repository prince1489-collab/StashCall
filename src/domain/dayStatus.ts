import { livePlan } from './live';
import { isGoing, tripFor } from './people';
import { stepDone } from './stepsDone';
import { buildTimeline } from './timeline';
import { withTraffic, type TrafficCheck } from './traffic';
import { travelDay } from './travelDay';
import { nextTrip } from './trips';
import type { Trip } from './types';

/**
 * The travel day in a few words, for places outside the app: the ongoing
 * notification and the home-screen widget. The same "now" and "then" as
 * the travel-day card on Today, for this phone's person, with live times.
 */
export interface DayStatus {
  tripId: string;
  tripName: string;
  /** The thing to do now: "Leave home". */
  title: string;
  /** Its time on its own clock: "06:10". */
  time: string;
  at: Date;
  detail?: string;
  /** What comes after it. */
  then?: { title: string; time: string; at: Date };
  /** "step 3 of 9". */
  position: number;
  total: number;
  /** The day's steps not done yet, from now on, so a widget can move on by itself. */
  upcoming: { title: string; time: string; at: Date; detail?: string }[];
}

export function dayStatus(
  data: { trips: Trip[]; meId?: string; traffic?: Record<string, TrafficCheck> },
  now: Date,
): DayStatus | undefined {
  const mine = nextTrip(data.trips.filter((t) => isGoing(t, data.meId)).map((t) => tripFor(t, data.meId)), now);
  const trip = mine && data.trips.find((t) => t.id === mine.id);
  if (!trip) return undefined;
  const plan = withTraffic(livePlan(trip, data.meId), data.traffic, now);
  const steps = buildTimeline(plan);
  const done = (s: (typeof steps)[number]) => !!stepDone(plan, data.meId, s, steps);
  const day = travelDay(steps, now, done);
  if (!day) return undefined;
  const s = day.now;
  const upcoming = day.steps
    .filter((x) => x.at.getTime() >= s.at.getTime() && !done(x))
    .map((x) => ({ title: x.title, time: x.localTime, at: x.at, ...(x.detail && { detail: x.detail }) }));
  return {
    tripId: trip.id,
    tripName: trip.name,
    title: s.title,
    time: s.localTime,
    at: s.at,
    ...(s.detail && { detail: s.detail }),
    ...(day.then && { then: { title: day.then.title, time: day.then.localTime, at: day.then.at } }),
    position: day.steps.indexOf(s) + 1,
    total: day.steps.length,
    upcoming,
  };
}

/** The ongoing notification's words: "06:10 · Leave home", then the detail and what's next. */
export function dayNotice(d: DayStatus): { title: string; body: string } {
  const then = d.then ? `Then ${d.then.time} ${d.then.title}` : 'Last step of the day';
  return {
    title: `${d.time} · ${d.title}`,
    body: [d.detail, `${then} · step ${d.position} of ${d.total}`].filter(Boolean).join('\n'),
  };
}
