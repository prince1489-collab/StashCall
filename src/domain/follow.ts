import { AIRPORTS } from './airports';
import { mergeLive, trackedFlights, withLive } from './live';
import { airportLabel } from './rides';
import { newStatuses } from './status';
import { addMinutes, timeLabel, zonedToInstant } from './time';
import { exitMinutes } from './timeline';
import type { FlightLeg, FlightLive, Person, Trip } from './types';

/**
 * Following someone else's trip with a follow code: the person picking
 * them up sees their flights, live status and travel-day updates, without
 * joining their family. Pure functions; the fetching is in src/follow.
 */

/** A traveller as a follower sees them: first name and latest update only. */
export type FollowedPerson = Pick<Person, 'id' | 'name' | 'child' | 'status'>;

export interface FollowedTrip {
  /** The follow code, as given: "K7PM2QXA". */
  code: string;
  /** Their trip as the server shares it: flights and live status, nothing else. */
  trip: Trip;
  people: FollowedPerson[];
  /** When the server was last asked, as an ISO instant. */
  fetchedAt?: string;
  /** This phone's own live checks, merged with what the family's phones found. */
  live?: Record<string, FlightLive>;
  /** Collecting them at the airport: a reminder when to leave, with traffic. */
  pickup: boolean;
  /** Live drive time from this phone's home to the airport they land at. */
  drive?: { minutes: number; at: string };
  /** The family stopped sharing, or the trip was deleted. */
  gone?: boolean;
}

const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Follow codes are 8 letters and numbers, without 0, O, 1 or I. */
export function cleanCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Reads the server's answer; undefined when it isn't a trip. */
export function parseFollowed(raw: unknown): { trip: Trip; people: FollowedPerson[] } | undefined {
  if (!obj(raw) || !obj(raw.trip)) return undefined;
  const t = raw.trip;
  if (typeof t.id !== 'string' || typeof t.name !== 'string') return undefined;
  const trip = { ...(t as unknown as Trip), itemIds: [], ticked: {}, createdAt: typeof t.createdAt === 'string' ? t.createdAt : '' };
  const people = (Array.isArray(raw.people) ? raw.people : [])
    .filter((p): p is Record<string, unknown> => obj(p) && typeof p.id === 'string' && typeof p.name === 'string')
    .map((p) => p as unknown as FollowedPerson);
  return { trip, people };
}

/** The trip with every live check, the family's and this phone's, newest winning. */
export function followedPlan(f: FollowedTrip): Trip {
  return withLive({ ...f.trip, live: mergeLive(f.trip.live, f.live) });
}

/** The journey a follower collects them from: the way there, else the way home. */
function arrivingLeg(plan: Trip): FlightLeg | undefined {
  return plan.flight ?? plan.returnFlight;
}

const zoneOf = (code: string | undefined, fallback: string) => (code && AIRPORTS[code]?.timeZone) || fallback;
const cityOf = (code?: string) => (code ? (AIRPORTS[code]?.city ?? code) : undefined);

/** When to leave home without a live drive time. */
export const DEFAULT_DRIVE_MINUTES = 60;

export interface Pickup {
  flight?: string;
  /** "Mumbai airport (BOM), Terminal 2". */
  where: string;
  airport?: string;
  terminal?: string;
  lands: Date;
  /** When they should be out of the airport. */
  out: Date;
  /** When to leave home to be there as they come out. */
  leave: Date;
  driveMinutes: number;
  /** The drive time is a live one, not a guess. */
  liveDrive: boolean;
  zone: string;
  late?: number;
  landed: boolean;
}

/**
 * Collecting them: when they land (live), when they'll be out (immigration
 * and bags take longer from abroad), and when to leave home for that.
 */
export function pickupPlan(f: FollowedTrip, now: Date): Pickup | undefined {
  const raw = arrivingLeg(f.trip);
  const leg = arrivingLeg(followedPlan(f));
  if (!leg?.lands || !raw?.lands) return undefined;
  const zone = zoneOf(leg.destination, leg.timeZone);
  const lands = zonedToInstant(leg.lands, zone);
  const out = addMinutes(lands, exitMinutes(leg));
  // A drive time over 3 hours old is a guess again.
  const fresh = !!f.drive && now.getTime() - Date.parse(f.drive.at) < 3 * 3600_000;
  const driveMinutes = fresh ? f.drive!.minutes : DEFAULT_DRIVE_MINUTES;
  const last = leg.connections?.length ? leg.connections[leg.connections.length - 1] : undefined;
  const late = Math.round((lands.getTime() - zonedToInstant(raw.lands, zone).getTime()) / 60000);
  const status = last ? last.liveStatus : leg.liveStatus;
  return {
    flight: last ? last.flightNumber : leg.flightNumber,
    where: airportLabel(leg.destination, leg.arrivalTerminal),
    airport: leg.destination,
    terminal: leg.arrivalTerminal,
    lands,
    out,
    leave: addMinutes(out, -driveMinutes),
    driveMinutes,
    liveDrive: fresh,
    zone,
    ...(Math.abs(late) >= 5 && { late }),
    landed: status === 'Landed' || (!status && now.getTime() >= lands.getTime()),
  };
}

/** Ask for a live drive time from 3 hours before leaving until they're out, every 15 minutes. */
export function driveDue(f: FollowedTrip, now: Date): boolean {
  if (!f.pickup || f.gone) return false;
  const p = pickupPlan(f, now);
  if (!p) return false;
  const t = now.getTime();
  if (t < p.leave.getTime() - 3 * 3600_000 || t > p.out.getTime()) return false;
  return !f.drive || t - Date.parse(f.drive.at) >= 15 * 60_000;
}

/** Whether to ask the server and the flight service now: from two days before take-off until a day after landing. */
export function followActive(f: FollowedTrip, now: Date): boolean {
  if (f.gone) return false;
  const flights = trackedFlights(f.trip, f.people as Person[]);
  if (flights.length === 0) return true;
  const t = now.getTime();
  const first = flights[0].departs.getTime();
  const last = flights[flights.length - 1];
  const end = (last.lands ?? addMinutes(last.departs, 12 * 60)).getTime();
  return t >= first - 48 * 3600_000 && t <= end + 24 * 3600_000;
}

/**
 * What to tell the follower after an update: each traveller's news
 * ("Arjun is through security"), take-off, a landing time that moved,
 * landing, a cancellation or diversion. Each once, whichever phone found it.
 */
export function followAlerts(before: FollowedTrip | undefined, after: FollowedTrip, now: Date): string[] {
  const out: string[] = [];
  if (before) out.push(...newStatuses(before.people as Person[], after.people as Person[], undefined, now));
  const was = before ? mergeLive(before.trip.live, before.live) ?? {} : {};
  const is = mergeLive(after.trip.live, after.live) ?? {};
  const step = (m: number) => Math.round(m / 15);
  for (const f of trackedFlights(after.trip, after.people as Person[])) {
    const l = is[f.key];
    const o = was[f.key];
    if (!l || l.checkedAt === o?.checkedAt) continue;
    const toZone = zoneOf(f.to, 'UTC');
    const at = (iso?: string) => (iso ? timeLabel(new Date(iso), toZone) : undefined);
    if (l.status === 'cancelled' && o?.status !== 'cancelled') {
      out.push(`${f.flight} is cancelled.`);
      continue;
    }
    if (l.status === 'diverted' && o?.status !== 'diverted') out.push(`${f.flight} has been diverted.`);
    if (l.status === 'departed' && o?.status !== 'departed' && o?.status !== 'landed') {
      const lands = at(l.lands);
      out.push(`${f.flight} has taken off from ${cityOf(f.from) ?? 'the airport'}${lands ? `, landing at ${lands} ${cityOf(f.to) ?? ''} time`.trimEnd() : ''}.`);
    }
    if (l.status === 'landed' && o?.status !== 'landed') {
      const when = at(l.lands);
      out.push(`${f.flight} has landed in ${cityOf(f.to) ?? 'their destination'}${when ? ` at ${when}` : ''}.`);
      continue;
    }
    // A landing time that moves by a quarter of an hour or more, told once per step.
    const shift = (x?: FlightLive) => (x?.lands && x.scheduledLands ? (Date.parse(x.lands) - Date.parse(x.scheduledLands)) / 60000 : 0);
    if (o && l.status !== 'landed' && step(shift(l)) !== step(shift(o)) && l.lands) {
      const m = Math.round(shift(l));
      const how = Math.abs(m) < 15 ? 'on time' : m > 0 ? `${m} min late` : `${-m} min early`;
      out.push(`${f.flight} now lands at ${at(l.lands)}, ${how}.`);
    }
  }
  return [...new Set(out)];
}

/** "Collect them": a reminder when to leave home, ringing like an alarm. */
export interface FollowReminder {
  id: string;
  at: Date;
  title: string;
  body: string;
  code: string;
}

export function followReminders(following: FollowedTrip[] | undefined, now: Date): FollowReminder[] {
  const out: FollowReminder[] = [];
  for (const f of following ?? []) {
    if (!f.pickup || f.gone) continue;
    const p = pickupPlan(f, now);
    // Kept until it's time to leave, even after landing: with a short drive, leaving comes after touchdown.
    if (!p || p.leave.getTime() <= now.getTime()) continue;
    const t = (d: Date) => timeLabel(d, p.zone);
    out.push({
      id: `follow:${f.code}:leave`,
      at: p.leave,
      title: 'Time to leave for the airport',
      body: `${p.flight ?? 'Their flight'} lands at ${t(p.lands)} at ${p.where}. They should be out around ${t(p.out)}.`,
      code: f.code,
    });
  }
  return out;
}

/** Keeps this phone's live checks for flights still on the trip, newest kept. */
export function withOwnLive(f: FollowedTrip, add: Record<string, FlightLive>): FollowedTrip {
  return { ...f, live: { ...f.live, ...add } };
}

