import { DEFAULTS } from './defaults';
import { isFlightNumber, suggestTripName, type FlightDetails, type TicketDetails } from './ticketParse';
import { zonedToInstant } from './time';
import { defaultFlight } from './timeline';
import { AIRPORTS } from './airports';
import { isGoing, tripFor } from './people';
import type { Connection, FlightLeg, HotelCheckout, LocalDateTime, Trip } from './types';

export interface TripDraft {
  name: string;
  flight?: FlightLeg;
  checkout?: HotelCheckout;
  returnFlight?: FlightLeg;
}

/**
 * Turns what was read off a ticket into trip form values. The departure is in
 * the departure airport's zone when we know the airport, else `fallbackZone`.
 * A hotel zone taken from the arrival airport counts as chosen.
 */
export function draftFromTicket(d: TicketDetails, fallbackZone: string): TripDraft {
  const flight = d.departure ? flightLeg(d, fallbackZone) : undefined;
  const checkout: HotelCheckout | undefined = d.checkout
    ? {
        checkout: d.checkout,
        timeZone: d.to?.timeZone ?? fallbackZone,
        sweepMinutesBefore: DEFAULTS.sweepMinutesBefore,
        timeZoneConfirmed: !!d.to,
      }
    : undefined;
  const returnFlight = d.returnFlight?.departure
    ? flightLeg(d.returnFlight, checkout?.timeZone ?? fallbackZone, !!checkout?.timeZoneConfirmed)
    : undefined;
  return { name: suggestTripName(d), flight, checkout, returnFlight };
}

/**
 * A flight from what was read. Its zone is the departure airport's when we
 * know the airport (then it counts as confirmed), else `fallbackZone`.
 */
export function flightLeg(
  f: FlightDetails & { connections?: FlightDetails[] },
  fallbackZone: string,
  fallbackConfirmed = false,
): FlightLeg {
  const international = f.from && f.to ? f.from.country !== f.to.country : true;
  const zone = f.from?.timeZone ?? fallbackZone;
  const connections = (f.connections ?? [])
    .filter((c) => c.departure)
    .map(
      (c): Connection => ({
        departure: c.departure!,
        timeZone: c.from?.timeZone ?? zone,
        ...(c.flightNumber && { flightNumber: c.flightNumber }),
        ...(c.from && { airport: c.from.code }),
        ...(c.to && { destination: c.to.code }),
        ...(c.terminal && { terminal: c.terminal }),
        ...(c.arrival && { arrives: c.arrival }),
      }),
    );
  return {
    ...defaultFlight(f.departure!, zone, international),
    airport: f.from?.code,
    destination: f.to?.code,
    timeZoneConfirmed: f.from ? true : fallbackConfirmed,
    ...(f.flightNumber && { flightNumber: f.flightNumber }),
    ...(f.terminal && { terminal: f.terminal }),
    ...(connections.length > 0 && { connections }),
    // With a connection to catch, when the first flight lands matters too.
    ...(connections.length > 0 && f.arrival && { arrives: f.arrival }),
    // The journey lands when its last flight does.
    ...(lastArrival(f) && { lands: lastArrival(f) }),
  };
}

/**
 * A leg filled in from a flight-number lookup: airports, times and terminal
 * from the lookup, while the person's own minutes (getting ready, the drive,
 * packing) stay. The airport buffer follows domestic or international only
 * if it was still the default.
 */
export function withLookup(leg: FlightLeg, d: FlightDetails): FlightLeg {
  const next = flightLeg(d, leg.timeZone);
  const wasDefault = leg.bufferMinutes === (leg.international ? DEFAULTS.bufferMinutesInternational : DEFAULTS.bufferMinutesDomestic);
  return {
    ...next,
    travelMinutes: leg.travelMinutes,
    getReadyMinutes: leg.getReadyMinutes,
    packTime: leg.packTime,
    bufferMinutes: wasDefault ? next.bufferMinutes : leg.bufferMinutes,
    ...(leg.onwardMinutes !== undefined && next.lands && { onwardMinutes: leg.onwardMinutes }),
    ...(leg.bus && next.lands && { bus: leg.bus }),
    ...(leg.busTo && { busTo: leg.busTo }),
    // A time out of the airport set by hand stays.
    ...(leg.exitMinutes !== undefined && { exitMinutes: leg.exitMinutes }),
    // A connecting journey keeps its later flights, final airport and landing:
    // the lookup is for the first flight only, which lands at the connection.
    ...(leg.connections?.length && {
      connections: leg.connections,
      destination: leg.destination,
      lands: leg.lands,
      onwardMinutes: leg.onwardMinutes,
      arrives: d.arrival ?? leg.arrives,
    }),
  };
}

const lastArrival = (f: FlightDetails & { connections?: FlightDetails[] }) =>
  f.connections?.length ? f.connections[f.connections.length - 1].arrival : f.arrival;

/**
 * True when a single flight read off a screenshot looks like the way home
 * for `outbound`: it leaves later, and lands where the outbound left from
 * or leaves from where it landed (or we can't tell the airports).
 */
export function isReturnOf(outbound: FlightLeg, f: FlightDetails): boolean {
  if (!f.departure || f.departure <= outbound.departure) return false;
  // Back to where the trip started, even from somewhere else: out to
  // Kanpur, home from Lucknow.
  if (f.to && outbound.airport && f.to.code === outbound.airport) return true;
  if (f.from && outbound.destination) return f.from.code === outbound.destination;
  if (f.to && outbound.airport) return false;
  return true;
}

/**
 * Someone else's flights for the same trip: a different departure that
 * lands where the trip goes, or leaves within a day of it. Dad's Udaipur
 * flight to Pantnagar joins the trip rather than starting a new one.
 */
export function joinsTrip(trip: Trip, d: TicketDetails): boolean {
  const f = trip.flight;
  if (!f || !d.departure || d.departure === f.departure) return false;
  if (d.to && f.destination && d.to.code === f.destination) return true;
  const day = (x: string) => Date.parse(`${x.slice(0, 10)}T00:00Z`);
  return Math.abs(day(d.departure) - day(f.departure)) <= 86400000;
}

const instant = (f: { departure: string; timeZone: string }) => zonedToInstant(f.departure, f.timeZone).getTime();

/**
 * A journey's first flight as a connection of another. A journey's
 * destination is its final stop, so its first flight lands where its first
 * connection leaves from.
 */
function asConnection(f: FlightLeg): Connection {
  const lands = f.connections?.[0]?.airport ?? f.destination;
  return {
    departure: f.departure,
    timeZone: f.timeZone,
    ...(f.flightNumber && { flightNumber: f.flightNumber }),
    ...(f.airport && { airport: f.airport }),
    ...(lands && { destination: lands }),
    ...(f.terminal && { terminal: f.terminal }),
  };
}

/** Only the fields that hold a value. */
const defined = <T extends object>(o: T): Partial<T> =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== '')) as Partial<T>;

/** Every departure on a journey, as instants. */
const departures = (f: FlightLeg) => [instant(f), ...(f.connections ?? []).map(instant)];

/**
 * Whether `second` carries on from `first`: it leaves from where `first`
 * lands, or the two share a flight (the same booking read twice). A flight
 * with no airports, like the form's made-up one, joins nothing.
 */
function connects(first: FlightLeg, second: FlightLeg): boolean {
  const a = departures(first);
  if (departures(second).some((t) => a.includes(t))) return true;
  return !!first.destination && !!second.airport && first.destination === second.airport;
}

/**
 * Two bookings for one journey, like Udaipur → Delhi and Delhi → Pantnagar
 * on the same day, become one: the day is planned from the first flight, and
 * the later ones are its connections. Flights more than a day apart, or
 * that don't carry on from each other, aren't one journey: the new one
 * replaces the old.
 */
export function joinLegs(had: FlightLeg | null | undefined, read: FlightLeg): FlightLeg {
  if (!had || Math.abs(instant(had) - instant(read)) > 24 * 3600 * 1000) return read;
  const same = instant(had) === instant(read);
  // The same first flight read again: keep the user's settings for it
  // (time to the airport, buffer), but take what the ticket says now.
  // A saved number that isn't a flight at all ("G57", a seat read as one
  // before) goes, even when this reading has no number to put in its place.
  const lead = same
    ? {
        ...had,
        flightNumber: read.flightNumber ?? (had.flightNumber && isFlightNumber(had.flightNumber) ? had.flightNumber : undefined),
        ...(read.terminal && { terminal: read.terminal }),
        ...(read.airport && { airport: read.airport }),
      }
    : had;
  const [first, second] = instant(had) <= instant(read) ? [lead, read] : [read, had];
  if (!connects(first, second)) return read;
  // Every later flight; where both bookings have one, the newer reading wins.
  const later = (f: FlightLeg) => [...(f === first ? [] : [asConnection(f)]), ...(f.connections ?? [])];
  const all = [...later(first === lead ? read : first), ...later(second === read ? had : second)];
  // The same flight on both: the newer reading's details win, but a detail
  // it didn't catch (a terminal, say) is kept from the older one.
  const byTime = new Map<number, Connection>();
  for (const c of all) {
    const t = instant(c);
    if (t === instant(first)) continue;
    const newer = byTime.get(t);
    byTime.set(t, newer ? { ...c, ...defined(newer) } : c);
  }
  const connections = [...byTime.values()].sort((a, b) => instant(a) - instant(b));
  const last = connections[connections.length - 1];
  return {
    ...first,
    destination: last?.destination ?? first.destination,
    // Abroad if any flight on the way is.
    international: first.international || second.international,
    ...(connections.length > 0 && { connections }),
    // Lands when the later booking's last flight does; the person's own
    // airport-to-hotel time stays.
    lands: Math.max(...departures(second)) >= Math.max(...departures(first)) ? (second.lands ?? (same ? had.lands : undefined)) : first.lands,
    onwardMinutes: had.onwardMinutes ?? read.onwardMinutes,
    ...((had.bus ?? read.bus) && { bus: had.bus ?? read.bus }),
    ...((had.busTo ?? read.busTo) && { busTo: had.busTo ?? read.busTo }),
  };
}

/**
 * The trip a hotel booking belongs to: one of `trips` (as `meId` travels
 * it) whose stay its checkout falls in, from the flight out to a day after
 * the flight home. The soonest such trip, or undefined.
 */
export function hotelTripFor(trips: Trip[], d: TicketDetails, meId?: string): Trip | undefined {
  if (!d.checkout || d.departure) return undefined;
  let best: { trip: Trip; start: number } | undefined;
  for (const trip of trips) {
    // Only this person's own trips: another member's booking isn't theirs to change.
    if (!isGoing(trip, meId)) continue;
    const t = tripFor(trip, meId);
    if (!t.flight?.departure) continue;
    const start = zonedToInstant(t.flight.departure, t.flight.timeZone).getTime();
    const zone = stayZone(t)?.zone ?? t.flight.timeZone;
    const out = zonedToInstant(d.checkout, zone).getTime();
    const end = t.returnFlight?.departure
      ? zonedToInstant(t.returnFlight.departure, t.returnFlight.timeZone).getTime() + DAY_MS
      : start + 30 * DAY_MS;
    if (out < start || out > end) continue;
    if (!best || start < best.start) best = { trip, start };
  }
  return best?.trip;
}

const DAY_MS = 24 * 3600 * 1000;

/**
 * Where a trip stays, as a time zone: the hotel's own if set, else where
 * the flight home leaves from, else where the flight out lands. `sure` is
 * false only when none of those is known.
 */
function stayZone(t: Trip): { zone: string; sure: boolean } | undefined {
  if (t.checkout?.timeZone) return { zone: t.checkout.timeZone, sure: !!t.checkout.timeZoneConfirmed };
  if (t.returnFlight?.timeZone) return { zone: t.returnFlight.timeZone, sure: !!t.returnFlight.timeZoneConfirmed || !t.flight?.international };
  const f = t.flight;
  const last = f?.connections?.length ? f.connections[f.connections.length - 1].destination : f?.destination;
  const landed = last ? AIRPORTS[last]?.timeZone : undefined;
  if (landed) return { zone: landed, sure: true };
  return f ? { zone: f.timeZone, sure: !f.international } : undefined;
}

/**
 * The trip with a hotel booking's checkout, in the zone of where it's
 * staying. A zone that's only a guess is left unconfirmed, so the trip
 * form asks.
 */
export function withHotelCheckout(trip: Trip, checkout: LocalDateTime, meId?: string): Trip {
  const at = stayZone(tripFor(trip, meId)) ?? { zone: 'UTC', sure: false };
  return {
    ...trip,
    checkout: {
      ...trip.checkout,
      checkout,
      timeZone: at.zone,
      sweepMinutesBefore: trip.checkout?.sweepMinutesBefore ?? DEFAULTS.sweepMinutesBefore,
      timeZoneConfirmed: at.sure,
    },
  };
}
