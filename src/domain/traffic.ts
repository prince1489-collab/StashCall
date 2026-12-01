import { airportPoint } from './airportPins';
import { AIRPORTS } from './airports';
import type { Place } from './places';
import { addMinutes, timeLabel, zonedToInstant } from './time';
import type { FlightLeg, Trip } from './types';

/**
 * Live traffic before leaving for the airport: from home on the way out,
 * from the hotel on the way back. Checked on this phone, for this phone's
 * person, and kept here only (AppData.traffic), since home is private.
 */

/** A drive time checked with live traffic. */
export interface TrafficCheck {
  /** Drive time with traffic, in minutes. */
  minutes: number;
  /** When it was checked, as an ISO instant. */
  at: string;
  /** The flight's departure it was checked for, so a changed flight starts afresh. */
  departure: string;
}

export type TrafficKey = `${string}:out` | `${string}:home`;

/** One drive to check: where from, where to, and when the plan says to leave. */
export interface DriveDue {
  key: TrafficKey;
  from: { lat: number; lng: number };
  to: { lat: number; lng: number };
  leave: Date;
  /** The leg's own drive time, before traffic. */
  planned: number;
  departure: string;
  /** "Mumbai T2". */
  label: string;
  /** The time zone leaving is told in. */
  zone: string;
}

const MIN = 60000;

/** When the plan says to leave for this flight. */
export function leaveAt(f: FlightLeg): Date {
  return addMinutes(zonedToInstant(f.departure, f.timeZone), -(f.bufferMinutes + f.travelMinutes));
}

/** The drives to the airport on this person's plan that have a pin at each end. */
export function drives(plan: Trip, places: { home?: Place; stay?: Place }): DriveDue[] {
  const out: DriveDue[] = [];
  const add = (f: FlightLeg | undefined, from: Place | undefined, which: 'out' | 'home') => {
    const to = f && airportPoint(f.airport, f.terminal);
    if (!f || !from || !to) return;
    out.push({
      key: `${plan.id}:${which}`,
      from: { lat: from.lat, lng: from.lng },
      to,
      leave: leaveAt(f),
      planned: f.travelMinutes,
      departure: f.departure,
      label: [f.airport && (AIRPORTS[f.airport]?.city ?? f.airport), f.terminal].filter(Boolean).join(' '),
      zone: f.timeZone,
    });
  };
  add(plan.flight, places.home, 'out');
  add(plan.returnFlight, places.stay, 'home');
  return out;
}

/**
 * Whether to check a drive's traffic now: from three hours before leaving,
 * every half hour, then every ten minutes in the last hour and a half.
 */
export function trafficDue(d: DriveDue, last: TrafficCheck | undefined, now: Date): boolean {
  const toGo = d.leave.getTime() - now.getTime();
  if (toGo > 3 * 60 * MIN || toGo < -15 * MIN) return false;
  if (!last || last.departure !== d.departure) return true;
  const every = toGo > 90 * MIN ? 30 * MIN : 10 * MIN;
  return now.getTime() - new Date(last.at).getTime() >= every;
}

/** Traffic checks older than this no longer move the plan. */
const STALE = 3 * 60 * MIN;

/**
 * This person's plan with traffic: a slower drive than planned moves
 * leaving earlier. A quicker one changes nothing; the plan's own time
 * stays as a margin.
 */
export function withTraffic(plan: Trip, traffic: Record<string, TrafficCheck> | undefined, now: Date): Trip {
  if (!traffic) return plan;
  const apply = (f: FlightLeg | undefined, which: 'out' | 'home'): FlightLeg | undefined => {
    const t = f && traffic[`${plan.id}:${which}`];
    if (!f || !t || t.departure !== f.departure || now.getTime() - new Date(t.at).getTime() > STALE) return f;
    return { ...f, travelMinutes: Math.max(f.travelMinutes, t.minutes), traffic: { minutes: t.minutes, at: t.at } };
  };
  return { ...plan, ...(plan.flight && { flight: apply(plan.flight, 'out') }), ...(plan.returnFlight && { returnFlight: apply(plan.returnFlight, 'home') }) };
}

const mins = (m: number) => (m < 60 ? `${m} min` : m % 60 === 0 ? `${m / 60} h` : `${Math.floor(m / 60)} h ${m % 60} min`);

/**
 * What to say after a traffic check: heavy traffic that means leaving
 * earlier, told when it first passes ten minutes over the plan and again
 * if it gets ten minutes worse.
 */
export function trafficAlert(d: DriveDue, before: TrafficCheck | undefined, minutes: number, zone: string): string | undefined {
  const extra = minutes - d.planned;
  if (extra < 10) return undefined;
  const had = before && before.departure === d.departure ? before.minutes : undefined;
  // Told already, and not ten minutes worse since.
  if (had !== undefined && had - d.planned >= 10 && minutes - had < 10) return undefined;
  const leave = timeLabel(addMinutes(d.leave, -extra), zone);
  return `Heavy traffic to ${d.label || 'the airport'}: about ${mins(minutes)}. Leave by ${leave}, ${mins(extra)} earlier than planned.`;
}

/** Rounds a live drive time up to the next 5 minutes. */
export const roundDrive = (seconds: number) => Math.max(5, Math.ceil(seconds / 60 / 5) * 5);
