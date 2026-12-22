import { AIRPORTS } from './airports';
import type { Place } from './places';
import type { FlightLeg, HotelCheckout, StepKind, Stop, TimelineStep, Trip } from './types';
import { stationCity } from './stations';

/**
 * Multi-stop trips: fly to Delhi, stay, fly on to Jaipur, stay, fly home.
 * The first stay is the trip's own `checkout` and `stay`; each further stop
 * has its own flight there, checkout and pin; the flight home leaves from
 * the last stop.
 */

/** The key a step's ticked items are kept under: its kind, plus its stop on a multi-stop trip. */
export function tickKey(s: Pick<TimelineStep, 'kind' | 'stop'>): string {
  return s.stop ? `${s.kind}@${s.stop}` : s.kind;
}

/** Where the flight home leaves from: the last stop's hotel, or the trip's own. */
export function lastStay(trip: Pick<Trip, 'stay' | 'stops'>): Place | undefined {
  const stops = trip.stops ?? [];
  return stops.length > 0 ? stops[stops.length - 1].stay : trip.stay;
}

/** The last hotel checkout before going home: its zone is where the flight home leaves from. */
export function lastCheckout(trip: Pick<Trip, 'checkout' | 'stops'>): HotelCheckout | undefined {
  const stops = trip.stops ?? [];
  return stops.length > 0 ? stops[stops.length - 1].checkout : trip.checkout;
}

/** The hotel you leave to fly to stop `i`. */
export function stayBefore(trip: Pick<Trip, 'stay' | 'stops'>, i: number): Place | undefined {
  return i === 0 ? trip.stay : trip.stops?.[i - 1]?.stay;
}

/** Which way a journey goes: there, on to a stop, or home. */
export type JourneyWay = 'out' | 'stop' | 'home';

/** One journey on a plan, with where it starts and ends. */
export interface PlanJourney {
  way: JourneyWay;
  leg: FlightLeg;
  /** The stop it flies to, for a journey on to one. */
  stopId?: string;
  /** Short and stable, for keys: "out", "home", or "stop:<id>". */
  key: string;
  /** The step that says to leave for the airport. */
  leaveKind: StepKind;
  /** The step for its first flight leaving. */
  takeoffKind: StepKind;
  /** Where you set off from, and where you end up. Unset where the pin isn't known. */
  from?: Place;
  to?: Place;
}

/** Every journey on a plan, in order: there, on to each stop, home. */
export function planJourneys(plan: Pick<Trip, 'flight' | 'returnFlight' | 'stops' | 'stay'>, home?: Place): PlanJourney[] {
  const out: PlanJourney[] = [];
  if (plan.flight) out.push({ way: 'out', leg: plan.flight, key: 'out', leaveKind: 'leave', takeoffKind: 'takeoff', from: home, to: plan.stay });
  (plan.stops ?? []).forEach((s, i) => {
    if (!s.flight) return;
    out.push({
      way: 'stop',
      leg: s.flight,
      stopId: s.id,
      key: `stop:${s.id}`,
      leaveKind: 'stopLeave',
      takeoffKind: 'stopTakeoff',
      from: stayBefore(plan, i),
      to: s.stay,
    });
  });
  if (plan.returnFlight)
    out.push({ way: 'home', leg: plan.returnFlight, key: 'home', leaveKind: 'returnLeave', takeoffKind: 'returnTakeoff', from: lastStay(plan), to: home });
  return out;
}

/** The plan with each stop's flight changed by `fn`: for live times, traffic, landing times. */
export function mapStopFlights<T extends Pick<Trip, 'stops'>>(trip: T, fn: (f: FlightLeg, stop: Stop) => FlightLeg | undefined): T {
  if (!trip.stops?.length) return trip;
  return { ...trip, stops: trip.stops.map((s) => (s.flight ? { ...s, flight: fn(s.flight, s) } : s)) };
}

/** A stop's flight: the one landing there, by id. */
export function stopFlight(trip: Pick<Trip, 'stops'>, stopId: string | undefined): FlightLeg | undefined {
  return stopId ? trip.stops?.find((s) => s.id === stopId)?.flight : undefined;
}

/**
 * The airport a stay is at: where the flight there lands, else where the
 * next flight leaves from (a stop reached by train, then flying home).
 * `i` is the stop's place in `stops`; -1 is the trip's first stay.
 */
export function stayAirport(trip: Pick<Trip, 'flight' | 'stops' | 'returnFlight'>, i: number): string | undefined {
  const stops = trip.stops ?? [];
  const arriving = i < 0 ? trip.flight : stops[i]?.flight;
  const leaving = i + 1 < stops.length ? stops[i + 1].flight : trip.returnFlight;
  // A stop flown to but with no airport yet is unknown, not the next one's.
  return arriving ? arriving.destination : leaving?.airport;
}

/** "Jaipur", the hotel's name, or "Stop 2" when nothing says where it is. */
export function stopName(stop: Stop, i: number, trip?: Pick<Trip, 'flight' | 'stops' | 'returnFlight'>): string {
  // Reached by train: the city its station is in.
  if (!stop.flight && stop.train?.to) return stationCity(stop.train.to)!;
  const code = trip ? stayAirport(trip, i) : stop.flight?.destination;
  return code ? (AIRPORTS[code]?.city ?? code) : stop.checkout?.hotelName?.trim() || `Stop ${i + 2}`;
}

/** The trip's own city in a time zone: Mumbai for a trip to Mumbai, though the zone is named after Kolkata. */
export function zoneCity(trip: Pick<Trip, 'flight' | 'returnFlight' | 'stops' | 'stay'>, timeZone: string): string | undefined {
  const codes = planJourneys(trip).flatMap(({ leg }) => [leg.airport, leg.destination]);
  const code = codes.find((c) => c && AIRPORTS[c]?.timeZone === timeZone);
  return code ? AIRPORTS[code].city : undefined;
}

/** The step kinds of a flight on to a stop, planned from the hotel you leave. */
export const STOP_KINDS: StepKind[] = ['stopPack', 'stopWake', 'stopLeaveCheck', 'stopLeave', 'stopAirport', 'stopTakeoff', 'stopConnection'];

/** "2026-12-08T10:00" moved by whole days, as wall-clock time. */
function addDays(local: string, days: number): string {
  const d = new Date(`${local}:00Z`);
  return new Date(d.getTime() + days * 86400_000).toISOString().slice(0, 16);
}

/**
 * Starting values for a stop added by hand: its flight two days after the
 * last point of the trip so far, from where that left you.
 */
export function blankStop(
  id: string,
  before: { departure?: string; checkout?: HotelCheckout; flight?: FlightLeg },
  makeFlight: (departure: string, timeZone: string, international: boolean) => FlightLeg,
  fallbackZone: string,
): Stop {
  const from = before.checkout?.checkout ?? before.flight?.lands ?? before.flight?.departure ?? before.departure;
  // After a checkout, the same afternoon; otherwise a couple of days on.
  const day = from ? addDays(from, before.checkout ? 0 : 2).slice(0, 10) : undefined;
  const time = before.checkout ? '15:00' : '10:00';
  const zone =
    before.checkout?.timeZone ?? (before.flight?.destination && AIRPORTS[before.flight.destination]?.timeZone) ?? before.flight?.timeZone ?? fallbackZone;
  const flight = makeFlight(`${day ?? new Date().toISOString().slice(0, 10)}T${time}`, zone, before.flight?.international ?? false);
  // Planned from the hotel: no evening packing at home, the zone of where you are.
  return { id, flight: { ...flight, airport: before.flight?.destination, timeZoneConfirmed: !!before.checkout?.timeZoneConfirmed || !!before.flight?.destination } };
}

/** Where a trip's stays begin and end, by local departure times: for sorting hotel bookings into them. */
function stayWindows(trip: Pick<Trip, 'flight' | 'stops' | 'returnFlight'>): { stop?: string; from?: string; to?: string }[] {
  const stops = trip.stops ?? [];
  // A stop is reached by its flight, or by train; a road stop has neither.
  const leaves = (s: Stop) => s.flight?.departure ?? s.train?.departure;
  const nextFrom = (i: number) => stops.slice(i).map(leaves).find(Boolean) ?? trip.returnFlight?.departure;
  const windows: { stop?: string; from?: string; to?: string }[] = [{ from: trip.flight?.departure, to: nextFrom(0) }];
  stops.forEach((s, i) => {
    windows.push({ stop: s.id, from: leaves(s) ?? windows[windows.length - 1].from, to: nextFrom(i + 1) });
  });
  return windows;
}

/**
 * Puts each hotel checkout read from a booking with the stay it belongs to:
 * the one whose dates it falls in. A checkout before every stop is the
 * first stay's. Undefined `stop` means the trip's own first checkout.
 */
export function checkoutStop(trip: Pick<Trip, 'flight' | 'stops' | 'returnFlight'>, checkout: string): string | undefined {
  // A booking gives the latest checkout, not when you leave: a 09:00 flight
  // on still checks out of that hotel on the day, whatever time it says.
  // So a stay runs to the end of the day you fly on, and the earlier stay wins.
  for (const w of stayWindows(trip)) {
    if ((!w.from || checkout > w.from) && (!w.to || checkout.slice(0, 10) <= w.to.slice(0, 10))) return w.stop;
  }
  return undefined;
}

/**
 * Journeys read between the way there and the way home become stops, in
 * order. Stops already on the trip with the same flight keep their hotel
 * and pin; new ones are added in date order.
 */
export function withReadStops(had: Stop[], between: FlightLeg[], newId: () => string): Stop[] {
  const same = (a?: FlightLeg, b?: FlightLeg) => !!a && !!b && a.departure === b.departure && (a.airport ?? '') === (b.airport ?? '');
  const out = [...had];
  for (const leg of between) {
    const i = out.findIndex((s) => same(s.flight, leg));
    if (i >= 0) out[i] = { ...out[i], flight: leg };
    else out.push({ id: newId(), flight: leg });
  }
  // In date order; a stop with no flight stays after the one before it.
  const keyed = out.map((s, i) => ({ s, at: s.flight?.departure ?? out.slice(0, i).reverse().find((x) => x.flight)?.flight?.departure ?? '', i }));
  return keyed.sort((a, b) => (a.at === b.at ? a.i - b.i : a.at < b.at ? -1 : 1)).map((x) => x.s);
}
