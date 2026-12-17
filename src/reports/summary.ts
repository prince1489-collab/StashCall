import { hasTripDetails, type TicketDetails } from '../domain/ticketParse';
import type { FlightLeg, HotelCheckout } from '../domain/types';

/** Where a booking came from: shared to the app, picked in the trip form, or forwarded by email. */
export type ReadingSource = 'share' | 'form' | 'email';

/** What a reading needs for a report; matches TicketReading without importing native code. */
export interface ReadingLike {
  details: TicketDetails;
  error?: string;
  blocks: number;
  pdf?: boolean;
  ai?: boolean;
}

/**
 * One reading, as a report: whether a flight or hotel time was found and
 * which fields, but never the text, names or booking references.
 */
export interface ReadingReport {
  source: ReadingSource;
  outcome: 'found' | 'nothing' | 'error';
  /** What was read: departure, flightNumber, from, to, arrival, terminal, checkout, returnFlight, connections. */
  fields: string[];
  /** Airline codes from the flight numbers, e.g. ["6E"]. */
  airlines: string[];
  /** Airport codes read, e.g. ["BOM", "DEL"]: shows which airports the table misses. */
  airports: string[];
  /** How many things were read (screenshots, PDFs, email text), and how many were PDFs. */
  readings: number;
  pdfs: number;
  ai: boolean;
  /** The reader's own error, cut short. */
  error?: string;
}

const FIELDS: (keyof TicketDetails)[] = ['departure', 'flightNumber', 'from', 'to', 'arrival', 'terminal', 'checkout', 'returnFlight'];

/** Sums up every reading of one booking (all its screenshots, PDFs and email text) in one report. */
export function readingReport(source: ReadingSource, readings: ReadingLike[]): ReadingReport {
  const found = readings.filter((r) => hasTripDetails(r.details));
  const fields = new Set<string>();
  const airlines = new Set<string>();
  const airports = new Set<string>();
  for (const r of found) {
    const d = r.details;
    for (const f of FIELDS) if (d[f]) fields.add(f);
    if (d.connections?.length) fields.add('connections');
    const legs = [d, ...(d.connections ?? []), ...(d.returnFlight ? [d.returnFlight, ...(d.returnFlight.connections ?? [])] : [])];
    for (const l of legs) {
      if (l.flightNumber) airlines.add(l.flightNumber.slice(0, 2).toUpperCase());
      if (l.from?.code) airports.add(l.from.code);
      if (l.to?.code) airports.add(l.to.code);
    }
  }
  const error = readings.find((r) => r.error)?.error;
  return {
    source,
    outcome: found.length > 0 ? 'found' : error ? 'error' : 'nothing',
    fields: [...fields].sort(),
    airlines: [...airlines].sort(),
    airports: [...airports].sort(),
    readings: readings.length,
    pdfs: readings.filter((r) => r.pdf).length,
    ai: readings.some((r) => r.ai && hasTripDetails(r.details)),
    ...(error && { error: error.slice(0, 200) }),
  };
}

/** The times and flights a trip was saved with, to compare with what was read. */
export interface SavedTimes {
  legs: { departure?: string; flightNumber?: string }[];
  checkouts: string[];
}

/**
 * What the person changed, before saving, in what was read from their
 * bookings: [] means it was all read right. A read departure, flight number
 * or checkout counts as right if the saved trip has it on any of its legs.
 */
export function changedFromReading(read: TicketDetails[], saved: SavedTimes): string[] {
  const changed = new Set<string>();
  const departures = new Set(saved.legs.map((l) => l.departure).filter(Boolean));
  const numbers = new Set(saved.legs.map((l) => l.flightNumber?.toUpperCase()).filter(Boolean));
  const checkouts = new Set(saved.checkouts);
  for (const d of read) {
    const legs = [d, ...(d.connections ?? []), ...(d.returnFlight ? [d.returnFlight, ...(d.returnFlight.connections ?? [])] : [])];
    for (const l of legs) {
      if (l.departure && !departures.has(l.departure)) changed.add('departure');
      if (l.flightNumber && !numbers.has(l.flightNumber.toUpperCase())) changed.add('flightNumber');
    }
    if (d.checkout && !checkouts.has(d.checkout)) changed.add('checkout');
  }
  return [...changed].sort();
}

/** Every leg and checkout of a trip draft, flat, for changedFromReading. */
export function savedTimes(t: {
  flight?: Pick<FlightLeg, 'departure' | 'flightNumber' | 'connections'>;
  returnFlight?: Pick<FlightLeg, 'departure' | 'flightNumber' | 'connections'>;
  checkout?: Pick<HotelCheckout, 'checkout'>;
  stops?: { flight?: Pick<FlightLeg, 'departure' | 'flightNumber' | 'connections'>; checkout?: Pick<HotelCheckout, 'checkout'> }[];
}): SavedTimes {
  const flights = [t.flight, ...(t.stops ?? []).map((s) => s.flight), t.returnFlight].filter((f) => !!f);
  return {
    legs: flights.flatMap((f) => [f, ...(f.connections ?? [])]),
    checkouts: [t.checkout, ...(t.stops ?? []).map((s) => s.checkout)].filter((c) => !!c).map((c) => c.checkout),
  };
}
