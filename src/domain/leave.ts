import { AIRPORTS } from './airports';
import { livePlan } from './live';
import { planJourneys } from './stops';
import { buildTimeline } from './timeline';
import { timeLabel, zonedToInstant } from './time';
import { withTraffic, type TrafficCheck } from './traffic';
import type { FlightLeg, StepKind, Trip } from './types';

/**
 * One alert when the time to leave for the airport moves, whatever moved it:
 * traffic, a late flight, or both, with the reasons in the same sentence.
 * Only live changes count; a trip edited by hand isn't news.
 */

const MIN = 60000;
/** Moves smaller than this aren't worth an alert. */
const MOVED = 10;

export interface LeaveNews {
  tripId: string;
  /** The first flight of the journey whose leave time moved, to fold its own delay alert into this one. */
  flight?: string;
  text: string;
}

const mins = (m: number) => (m < 60 ? `${m} min` : m % 60 === 0 ? `${m / 60} h` : `${Math.floor(m / 60)} h ${m % 60} min`);

function plan(trip: Trip, meId: string | undefined, traffic: Record<string, TrafficCheck> | undefined, now: Date): Trip {
  return withTraffic(livePlan(trip, meId), traffic, now);
}

const leaveAt = (t: Trip, kind: StepKind, stop?: string) => buildTimeline(t).find((s) => s.kind === kind && s.stop === stop);

function reasons(before: FlightLeg | undefined, after: FlightLeg): string[] {
  const out: string[] = [];
  if (after.traffic && after.traffic.minutes !== before?.traffic?.minutes) {
    const to = [after.airport && (AIRPORTS[after.airport]?.city ?? after.airport), after.terminal].filter(Boolean).join(' ') || 'the airport';
    out.push(`Traffic: about ${mins(after.traffic.minutes)} to ${to}.`);
  }
  if ((after.late ?? 0) !== (before?.late ?? 0)) {
    const leaves = timeLabel(zonedToInstant(after.departure, after.timeZone), after.timeZone);
    const name = after.flightNumber ? `Your flight ${after.flightNumber}` : 'Your flight';
    out.push(after.late ? `${name} is running ${mins(after.late)} late, now leaving at ${leaves}.` : `${name} is back on time, leaving at ${leaves}.`);
  }
  return out;
}

/** What to tell about leave times that moved between two checks, for this phone's person. */
export function leaveNews(
  before: { trips: Trip[]; traffic?: Record<string, TrafficCheck> },
  after: { trips: Trip[]; traffic?: Record<string, TrafficCheck> },
  meId: string | undefined,
  now: Date,
): LeaveNews[] {
  const old = new Map(before.trips.map((t) => [t.id, t]));
  const out: LeaveNews[] = [];
  for (const trip of after.trips) {
    const was = old.get(trip.id);
    if (!was) continue;
    // The trip as it is now, with what was known live before.
    const a = plan(trip, meId, after.traffic, now);
    const b = plan({ ...trip, live: was.live }, meId, before.traffic, now);
    // Each journey: there, on to each stop, home. The same journeys before and after, by key.
    const beforeLegs = new Map(planJourneys(b).map((j) => [j.key, j.leg]));
    for (const j of planJourneys(a)) {
      const s = leaveAt(a, j.leaveKind, j.stopId);
      const p = leaveAt(b, j.leaveKind, j.stopId);
      if (!s || !p) continue;
      const moved = Math.round((s.at.getTime() - p.at.getTime()) / MIN);
      const ahead = s.at.getTime() - now.getTime();
      if (Math.abs(moved) < MOVED || ahead <= 0 || ahead > 24 * 60 * MIN) continue;
      const why = reasons(beforeLegs.get(j.key), j.leg);
      const lead = `Leave for the airport at ${s.localTime}, ${mins(Math.abs(moved))} ${moved < 0 ? 'earlier' : 'later'} than before.`;
      out.push({ tripId: trip.id, flight: j.leg.flightNumber, text: [lead, ...why].join(' ') });
    }
  }
  return out;
}

/** A delay alert about this flight that a leave alert already says. */
export function saidByLeave(alert: string, news: LeaveNews[]): boolean {
  return news.some((n) => n.flight && new RegExp(`^Your\\b[^.]* flight ${n.flight} is (running .* late|back on time)`).test(alert));
}
