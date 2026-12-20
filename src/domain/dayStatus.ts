import { livePlan } from './live';
import { isGoing, tripFor } from './people';
import { stepDone } from './stepsDone';
import { buildTimeline } from './timeline';
import { withTraffic, type TrafficCheck } from './traffic';
import { GRACE_MINUTES, LEAD_MINUTES, TAIL_MINUTES, groups, travelDay } from './travelDay';
import { addMinutes } from './time';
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

/** The coming trip as this phone's person flies it, with live times and its steps. */
function comingPlan(data: { trips: Trip[]; meId?: string; traffic?: Record<string, TrafficCheck> }, now: Date) {
  const mine = nextTrip(data.trips.filter((t) => isGoing(t, data.meId)).map((t) => tripFor(t, data.meId)), now);
  const trip = mine && data.trips.find((t) => t.id === mine.id);
  if (!trip) return undefined;
  const plan = withTraffic(livePlan(trip, data.meId), data.traffic, now);
  const steps = buildTimeline(plan);
  const done = (s: (typeof steps)[number]) => !!stepDone(plan, data.meId, s, steps);
  return { trip, plan, steps, done };
}

/** What the home-screen widget needs to move on by itself (see WidgetState.kt). */
export interface WidgetState {
  graceMinutes: number;
  days: { label: string; from: number; to: number; steps: { title: string; time: string; at: number; detail?: string }[] }[];
  /**
   * Between travel days: the trip's name and "Next: <step>, <day>". `next`
   * lists the first step of each day still to come, so the widget moves the
   * line on by itself; once none is left it shows "No trips coming up".
   */
  idle: { title: string; text?: string; next?: { title: string; at: number; when: string }[] };
}

/**
 * The coming trip's travel days for the widget: each day's window (an hour
 * before its first step until half an hour after its last) and its steps
 * not done yet, so the widget can show "now" and "then" at any moment
 * without the app. Other days it shows the next trip.
 */
export function widgetState(data: { trips: Trip[]; meId?: string; traffic?: Record<string, TrafficCheck> }, now: Date): WidgetState {
  const c = comingPlan(data, now);
  if (!c) return { graceMinutes: GRACE_MINUTES, days: [], idle: { title: 'No trips yet', text: 'Add one in StashCall' } };
  const days = groups(c.steps)
    .map((g) => ({
      label: `Travel day · ${c.trip.name}`,
      from: addMinutes(g[0].at, -LEAD_MINUTES).getTime(),
      to: addMinutes(g[g.length - 1].at, TAIL_MINUTES).getTime(),
      steps: g
        .filter((s) => !c.done(s))
        .map((s) => ({ title: s.title, time: s.localTime, at: s.at.getTime(), ...(s.detail && { detail: s.detail }) })),
    }))
    .filter((d) => d.to >= now.getTime());
  const dayOf = (s: { at: Date; timeZone?: string }) =>
    s.at.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: s.timeZone });
  const next = groups(c.steps)
    .map((g) => g.find((s) => !c.done(s)))
    .filter((s): s is NonNullable<typeof s> => !!s && s.at.getTime() >= now.getTime())
    .map((s) => ({ title: s.title, at: s.at.getTime(), when: dayOf(s) }));
  const idle = next[0]
    ? { title: c.trip.name, text: `Next: ${next[0].title}, ${next[0].when}`, next }
    : { title: 'No trips coming up', text: 'Add one in StashCall' };
  return { graceMinutes: GRACE_MINUTES, days, idle };
}

export function dayStatus(
  data: { trips: Trip[]; meId?: string; traffic?: Record<string, TrafficCheck> },
  now: Date,
): DayStatus | undefined {
  const c = comingPlan(data, now);
  if (!c) return undefined;
  const { trip, steps, done } = c;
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
