import { airportPoint } from './airportPins';
import { AIRPORTS } from './airports';
import { driveMinutes } from './mapDistance';
import type { Place } from './places';
import { travellers } from './people';
import type { FlightLeg, Person, Trip } from './types';

/** One drive time a pin changes: "Pantnagar airport to the hotel, about 2 h". */
export interface DriveChange {
  airport: string;
  minutes: number;
}

type Point = { lat: number; lng: number };

/** Minutes to drive from one point to another. */
export type Drive = (from: Point, to: Point) => number;

const pairKey = (a: Point, b: Point) => `${a.lat},${a.lng}>${b.lat},${b.lng}`;

/**
 * Drive times by road where they can be looked up, and the map's estimate
 * where they can't (offline, or the service is down). `byRoad` is the looked-up time
 * only, undefined for any other drive. `plan` is run once to
 * see which drives it asks for. `looked` counts how many came from the road
 * service. They're rounded up to the next quarter hour, like the estimate.
 */
export async function roadDrives(
  plan: (drive: Drive) => void,
  seconds: (from: Point, to: Point) => Promise<number | undefined>,
): Promise<{ drive: Drive; byRoad: (from: Point, to: Point) => number | undefined; looked: number; asked: number }> {
  const pairs = new Map<string, [Point, Point]>();
  plan((a, b) => {
    pairs.set(pairKey(a, b), [a, b]);
    return driveMinutes(a, b);
  });
  const known = new Map<string, number>();
  await Promise.all(
    [...pairs].map(async ([key, [a, b]]) => {
      const s = await seconds(a, b).catch(() => undefined);
      if (s) known.set(key, Math.max(15, Math.ceil(s / 60 / 15) * 15));
    }),
  );
  const byRoad = (a: Point, b: Point) => known.get(pairKey(a, b));
  return { drive: (a, b) => byRoad(a, b) ?? driveMinutes(a, b), byRoad, looked: known.size, asked: pairs.size };
}

/** Where the offered drive times come from, said under them. */
export function driveSource(r: { looked: number; asked: number }): string {
  if (r.looked === 0) return 'Estimated from the map, without traffic.';
  return r.looked === r.asked ? 'By road, with traffic as it is now.' : 'By road with traffic as it is now, or estimated from the map where that could not be looked up.';
}

type Leg = FlightLeg | null | undefined;

/**
 * The trip with the hotel's drive times: from each landing airport to the
 * hotel, and from the hotel to each airport on the way home, for everyone.
 * On a multi-stop trip, `stopId` names the stop whose hotel this is: the
 * flight there lands for it, and the next flight on (or home) leaves from it.
 */
export function withStayTimes(trip: Trip, stay: Place, stopId?: string, drive: Drive = driveMinutes): { trip: Trip; changes: DriveChange[] } {
  const changes: DriveChange[] = [];
  const note = (code: string, minutes: number) => {
    if (!changes.some((c) => c.airport === code)) changes.push({ airport: code, minutes });
  };
  const there = <T extends Leg>(f: T): T => {
    const p = f && airportPoint(f.destination);
    if (!f || !p) return f;
    const minutes = drive(p, stay);
    note(f.destination!, minutes);
    return { ...f, onwardMinutes: minutes };
  };
  const back = <T extends Leg>(f: T): T => {
    const p = f && airportPoint(f.airport, f.terminal);
    if (!f || !p) return f;
    const minutes = drive(stay, p);
    note(f.airport!, minutes);
    return { ...f, travelMinutes: minutes };
  };
  const stops = trip.stops ?? [];
  const k = stopId ? stops.findIndex((s) => s.id === stopId) : -1;
  if (stopId && k < 0) return { trip, changes };
  const last = k === stops.length - 1;
  const leaving = stops[k + 1];
  const next: Trip = {
    ...trip,
    ...(k < 0 && { flight: there(trip.flight) }),
    ...(last && { returnFlight: back(trip.returnFlight) }),
    ...(stops.length > 0 && {
      stops: stops.map((s, i) => (i === k ? { ...s, flight: there(s.flight) } : s === leaving ? { ...s, flight: back(s.flight) } : s)),
    }),
  };
  if (trip.personFlights && (k < 0 || last)) {
    next.personFlights = Object.fromEntries(
      Object.entries(trip.personFlights).map(([id, p]) => [
        id,
        { ...p, ...(k < 0 && { flight: there(p.flight) }), ...(last && { returnFlight: back(p.returnFlight) }) },
      ]),
    );
  }
  return { trip: next, changes };
}

/**
 * The trip with this phone's person's drive times from home: to the airport
 * on the way out, and from the airport on the way back. On their own flights
 * when they have them; on the trip's when nobody else going uses those, so
 * the trip's flights keep reaching them; otherwise as their own copy, so
 * someone else's day doesn't move to fit this home.
 */
export function withHomeTimes(trip: Trip, meId: string | undefined, home: Place, people: Person[] = [], drive: Drive = driveMinutes): { trip: Trip; changes: DriveChange[] } {
  const changes: DriveChange[] = [];
  const note = (code: string, minutes: number) => {
    if (!changes.some((c) => c.airport === code)) changes.push({ airport: code, minutes });
  };
  const out = (f: FlightLeg): FlightLeg | undefined => {
    const p = airportPoint(f.airport, f.terminal);
    if (!p) return undefined;
    const minutes = drive(home, p);
    note(f.airport!, minutes);
    return { ...f, travelMinutes: minutes };
  };
  const inbound = (f: FlightLeg): FlightLeg | undefined => {
    const p = airportPoint(f.destination);
    if (!p) return undefined;
    const minutes = drive(p, home);
    note(f.destination!, minutes);
    return { ...f, onwardMinutes: minutes };
  };
  const others = travellers(trip, people).filter((p) => p.id !== meId);
  let next = trip;
  for (const [key, set] of [['flight', out], ['returnFlight', inbound]] as const) {
    const own = meId ? next.personFlights?.[meId] : undefined;
    const mine = own?.[key];
    if (mine === null) continue;
    const leg = mine ?? next[key];
    if (!leg) continue;
    const changed = set(leg);
    if (!changed) continue;
    const othersShare = others.some((p) => next.personFlights?.[p.id]?.[key] === undefined);
    if (mine || (meId && othersShare)) {
      next = { ...next, personFlights: { ...next.personFlights, [meId!]: { ...own, [key]: changed } } };
    } else {
      next = { ...next, [key]: changed };
    }
  }
  return { trip: next, changes };
}

/** "Pantnagar airport, about 2 h; Mumbai airport, about 45 min". */
export function describeChanges(changes: DriveChange[], fmt: (m: number) => string): string {
  return changes.map((c) => `${AIRPORTS[c.airport]?.city ?? c.airport} airport: about ${fmt(c.minutes)}`).join('\n');
}
