import { AIRPORTS } from './airports';
import { withChildrenTime } from './defaults';
import { stayAirport } from './stops';
import type { FlightLeg, HotelCheckout, Stop, Trip } from './types';

/**
 * The trip form's own rules, kept free of React for testing: which dates the
 * person has really chosen, what still has to be filled in before saving,
 * and which time zone each stay is in.
 */

/** Which parts of a date and time are still only a placeholder. */
export interface Blank {
  date?: boolean;
  time?: boolean;
}
/** Placeholders by field: "flight", "returnFlight", "checkout", "<stop id>:flight", "<stop id>:checkout". */
export type Blanks = Record<string, Blank | undefined>;

export const BLANK: Blank = { date: true, time: true };

/** A date and time the person (or a ticket) has filled in. */
export const isSet = (blanks: Blanks, key: string): boolean => !blanks[key]?.date && !blanks[key]?.time;
/** Nothing chosen yet. */
export const isUntouched = (blanks: Blanks, key: string): boolean => !!blanks[key]?.date && !!blanks[key]?.time;

/** The placeholders left once one part of a field, or all of it, is chosen. */
export function chosen(blanks: Blanks, key: string, part?: 'date' | 'time'): Blanks {
  const had = blanks[key];
  if (!had) return blanks;
  const next = part ? { ...had, [part]: false } : {};
  return { ...blanks, [key]: next.date || next.time ? next : undefined };
}

type DraftTrip = Pick<Trip, 'flight' | 'checkout' | 'stops' | 'returnFlight'>;

/** The one time zone a country's airports share, if they do. */
export function countryZone(country: string | undefined): string | undefined {
  if (!country) return undefined;
  const zones = new Set(Object.values(AIRPORTS).filter((a) => a.country === country).map((a) => a.timeZone));
  return zones.size === 1 ? [...zones][0] : undefined;
}

/**
 * Works out where each stay is, so nobody has to pick a time zone: the
 * airport it's at, else the stay before it (a move across the same city),
 * else the only zone of the country picked under "Where to?". A zone the
 * person picked by hand is left alone.
 */
export function fillZones<T extends DraftTrip>(trip: T, countries: string[] = []): T {
  const stops = trip.stops ?? [];
  const only = countries.length === 1 ? countryZone(countries[0]) : undefined;
  const airportZone = (i: number) => {
    const code = stayAirport(trip, i);
    return code ? AIRPORTS[code]?.timeZone : undefined;
  };
  const place = (c: HotelCheckout | undefined, i: number, before?: string): HotelCheckout | undefined => {
    if (!c || c.timeZoneConfirmed) return c;
    // Reached by flight: only its own airport says where it is. By road: the last place does.
    const zone = airportZone(i) ?? (i >= 0 && stops[i].flight ? undefined : before) ?? only;
    return zone ? { ...c, timeZone: zone, timeZoneConfirmed: true } : c;
  };
  const known = (c?: HotelCheckout) => (c?.timeZoneConfirmed ? c.timeZone : undefined);
  const leg = (f: FlightLeg | undefined, before?: string): FlightLeg | undefined => {
    if (!f || f.timeZoneConfirmed) return f;
    const zone = (f.airport ? AIRPORTS[f.airport]?.timeZone : undefined) ?? before;
    return zone ? { ...f, timeZone: zone, timeZoneConfirmed: true } : f;
  };

  const checkout = place(trip.checkout, -1);
  let here = known(checkout) ?? airportZone(-1) ?? only;
  const filled = stops.map((s, i): Stop => {
    const flight = leg(s.flight, here);
    const c = place(s.checkout, i, here);
    here = known(c) ?? airportZone(i) ?? (s.flight || s.train ? undefined : here);
    return { ...s, ...(flight && { flight }), ...(c && { checkout: c }) };
  });
  const returnFlight = leg(trip.returnFlight, here);
  return { ...trip, checkout, returnFlight, ...(trip.stops && { stops: filled }) };
}

/** What still has to be filled in before the trip can be saved, in the order it's on the form. */
export function missing(
  form: { hasFlight: boolean; flightNumber?: string; hasCheckout: boolean; stops: Stop[]; hasReturn: boolean },
  blanks: Blanks,
): string | undefined {
  const part = (key: string, what: string) => {
    const b = blanks[key];
    if (!b?.date && !b?.time) return undefined;
    return b.date ? `Choose the date ${what}` : `Choose the time ${what}`;
  };
  // A flight nobody has started on isn't wrong, it's just not there yet.
  const started = form.hasFlight && (!isUntouched(blanks, 'flight') || !!form.flightNumber);
  if (started) {
    const p = part('flight', 'you fly out');
    if (p) return `${p}.`;
  }
  if (form.hasCheckout) {
    const p = part('checkout', 'you leave the first place you’re staying');
    if (p) return `${p}.`;
  }
  for (const s of form.stops) {
    const name = s.checkout?.hotelName?.trim() || 'the next place';
    if (s.flight) {
      const p = part(`${s.id}:flight`, `you fly to ${name}`);
      if (p) return `${p}.`;
    }
    if (s.checkout) {
      const p = part(`${s.id}:checkout`, `you leave ${name}`);
      if (p) return `${p}.`;
    }
  }
  if (form.hasReturn) {
    const p = part('returnFlight', 'you fly home');
    if (p) return `${p}, or turn off “I'm flying home”.`;
  }
  if (!started && !form.hasCheckout && !form.hasReturn && !form.stops.some((s) => s.checkout || s.flight || s.train))
    return 'Add a flight or a place to stay to make your plan.';
  return undefined;
}

/** Every flight on the trip with the longer getting-ready time children need, where nobody changed it. */
export function childrenTime<T extends DraftTrip>(trip: T): T {
  return {
    ...trip,
    flight: withChildrenTime(trip.flight, true),
    returnFlight: withChildrenTime(trip.returnFlight, true),
    ...(trip.stops && { stops: trip.stops.map((s) => (s.flight ? { ...s, flight: withChildrenTime(s.flight, true) } : s)) }),
  };
}
