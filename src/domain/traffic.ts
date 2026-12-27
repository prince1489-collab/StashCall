import { airportPoint } from './airportPins';
import { AIRPORTS } from './airports';
import { exitMinutes } from './timeline';
import { stayWords } from './places';
import type { Place } from './places';
import { addMinutes, timeLabel, zonedToInstant } from './time';
import { lastStay, mapStopFlights, stayBefore } from './stops';
import type { FlightLeg, Trip } from './types';

/**
 * Live traffic before leaving for the airport (from home on the way out,
 * from the hotel on the way back), and for the ride on after landing (to
 * the hotel, or home). Checked on this phone, for this phone's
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

export type TrafficKey =
  | `${string}:out`
  | `${string}:home`
  | `${string}:outLanded`
  | `${string}:homeLanded`
  | `${string}:stop:${string}`
  | `${string}:stopLanded:${string}`;

/** One drive to check: where from, where to, and when the plan says to leave. */
export interface DriveDue {
  key: TrafficKey;
  from: { lat: number; lng: number };
  to: { lat: number; lng: number };
  leave: Date;
  /** From the airport after landing, rather than to it. */
  landed?: boolean;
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
  const add = (f: FlightLeg | undefined, from: Place | undefined, which: 'out' | 'home' | `stop:${string}`) => {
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
  // After landing: from the arrival airport to the hotel, or home.
  const on = (f: FlightLeg | undefined, to: Place | undefined, which: 'outLanded' | 'homeLanded' | `stopLanded:${string}`) => {
    const from = f?.lands ? airportPoint(f.destination) : undefined;
    if (!f?.lands || !to || !from) return;
    const zone = (f.destination && AIRPORTS[f.destination]?.timeZone) || f.timeZone;
    out.push({
      key: `${plan.id}:${which}`,
      from,
      to: { lat: to.lat, lng: to.lng },
      leave: addMinutes(zonedToInstant(f.lands, zone), exitMinutes(f)),
      landed: true,
      planned: f.onwardMinutes ?? f.travelMinutes,
      departure: f.departure,
      label: which === 'homeLanded' ? 'home' : stayWords(to).to,
      zone,
    });
  };
  // On a multi-stop trip, each flight on leaves from the last hotel and lands for the next.
  add(plan.flight, places.home, 'out');
  (plan.stops ?? []).forEach((s, i) => add(s.flight, i === 0 ? places.stay : stayBefore(plan, i), `stop:${s.id}`));
  add(plan.returnFlight, plan.stops?.length ? lastStay(plan) : places.stay, 'home');
  on(plan.flight, places.stay, 'outLanded');
  (plan.stops ?? []).forEach((s) => on(s.flight, s.stay, `stopLanded:${s.id}`));
  on(plan.returnFlight, places.home, 'homeLanded');
  return out;
}

/**
 * Whether to check a drive's traffic now: from three hours before leaving,
 * every half hour, then every ten minutes in the last hour and a half.
 */
export function trafficDue(d: DriveDue, last: TrafficCheck | undefined, now: Date): boolean {
  const toGo = d.leave.getTime() - now.getTime();
  // After landing: from an hour and a half before getting in the car, every 15 minutes.
  if (d.landed) {
    if (toGo > 90 * MIN || toGo < -30 * MIN) return false;
    if (!last || last.departure !== d.departure) return true;
    return now.getTime() - new Date(last.at).getTime() >= 15 * MIN;
  }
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
 * stays as a margin. After landing, the ride on takes what traffic says,
 * quicker or slower, so the time getting there is the best guess.
 */
export function withTraffic(plan: Trip, traffic: Record<string, TrafficCheck> | undefined, now: Date): Trip {
  if (!traffic) return plan;
  const apply = (f: FlightLeg | undefined, which: 'out' | 'home' | `stop:${string}`): FlightLeg | undefined => {
    const t = f && traffic[`${plan.id}:${which}`];
    if (!f || !t || t.departure !== f.departure || now.getTime() - new Date(t.at).getTime() > STALE) return f;
    return { ...f, travelMinutes: Math.max(f.travelMinutes, t.minutes), traffic: { minutes: t.minutes, at: t.at } };
  };
  const landed = (f: FlightLeg | undefined, which: 'outLanded' | 'homeLanded' | `stopLanded:${string}`): FlightLeg | undefined => {
    const t = f && traffic[`${plan.id}:${which}`];
    if (!f || !t || t.departure !== f.departure || now.getTime() - new Date(t.at).getTime() > STALE) return f;
    return { ...f, onwardMinutes: t.minutes, onwardTraffic: { minutes: t.minutes, at: t.at } };
  };
  return {
    ...mapStopFlights(plan, (f, s) => landed(apply(f, `stop:${s.id}`), `stopLanded:${s.id}`)),
    ...(plan.flight && { flight: landed(apply(plan.flight, 'out'), 'outLanded') }),
    ...(plan.returnFlight && { returnFlight: landed(apply(plan.returnFlight, 'home'), 'homeLanded') }),
  };
}

const mins = (m: number) => (m < 60 ? `${m} min` : m % 60 === 0 ? `${m / 60} h` : `${Math.floor(m / 60)} h ${m % 60} min`);

/**
 * What to say after a traffic check: heavy traffic that means leaving
 * earlier, told when it first passes ten minutes over the plan and again
 * if it gets ten minutes worse.
 */
export function trafficAlert(d: DriveDue, before: TrafficCheck | undefined, minutes: number, zone: string): string | undefined {
  if (d.landed) return landedAlert(d, before, minutes, zone);
  const extra = minutes - d.planned;
  if (extra < 10) return undefined;
  const had = before && before.departure === d.departure ? before.minutes : undefined;
  // Told already, and not ten minutes worse since.
  if (had !== undefined && had - d.planned >= 10 && minutes - had < 10) return undefined;
  const leave = timeLabel(addMinutes(d.leave, -extra), zone);
  return `Heavy traffic to ${d.label || 'the airport'}: about ${mins(minutes)}. Leave by ${leave}, ${mins(extra)} earlier than planned.`;
}

/**
 * After landing: the drive on and when you'll get there, told at the first
 * check and again when it moves by ten minutes or more.
 */
function landedAlert(d: DriveDue, before: TrafficCheck | undefined, minutes: number, zone: string): string | undefined {
  const had = before && before.departure === d.departure ? before.minutes : undefined;
  if (had !== undefined && Math.abs(minutes - had) < 10) return undefined;
  const there = timeLabel(addMinutes(d.leave, minutes), zone);
  const where = d.label === 'home' ? 'Home' : `At ${d.label}`;
  return `Traffic to ${d.label}: about ${mins(minutes)} from the airport. ${where} by about ${there}.`;
}

/** Rounds a live drive time up to the next 5 minutes. */
export const roundDrive = (seconds: number) => Math.max(5, Math.ceil(seconds / 60 / 5) * 5);
