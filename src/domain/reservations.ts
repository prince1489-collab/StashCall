import { AIRPORTS } from './airports';
import { groupFlights, type FlightDetails, type TicketDetails } from './ticketParse';
import { instantToZoned } from './time';
import type { LocalDateTime } from './types';

/**
 * A booking as the sender marked it up for mail apps (schema.org), as the
 * inbound-email function stores it. Times as written, usually ISO with an
 * offset ("2027-01-16T08:55:00+05:30").
 */
export type Booking =
  | { kind: 'flight'; flightNumber?: string; from?: string; to?: string; departs?: string; arrives?: string; terminal?: string; reference?: string }
  | { kind: 'hotel'; name?: string; checkin?: string; checkout?: string; reference?: string };

/**
 * The wall-clock time at the place it happens. A time with its own offset
 * ("+05:30") is already local, so its digits are kept. A UTC time ("Z") is
 * moved into the airport's zone when we know it. A plain date gets `noon`.
 */
export function wallClock(iso: string | undefined, zone?: string, dateOnlyTime = '12:00'): LocalDateTime | undefined {
  if (!iso) return undefined;
  const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?(?::\d{2}(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i.exec(iso.trim());
  if (!m) return undefined;
  const [, day, time, offset] = m;
  if (!time) return `${day}T${dateOnlyTime}`;
  if (offset?.toUpperCase() === 'Z' && zone) return instantToZoned(new Date(iso), zone);
  return `${day}T${time}`;
}

const terminal = (t?: string) => (t ? (/^\d+[A-Z]?$/i.test(t.trim()) ? `T${t.trim()}` : t.trim()) : undefined);

/** Trip details from the marked-up bookings, or undefined if there's no flight or stay in them. */
export function detailsFromBookings(bookings: Booking[]): TicketDetails | undefined {
  const flights: FlightDetails[] = [];
  let checkout: LocalDateTime | undefined;
  for (const b of bookings) {
    if (b.kind === 'flight') {
      const from = b.from ? AIRPORTS[b.from.toUpperCase()] : undefined;
      const to = b.to ? AIRPORTS[b.to.toUpperCase()] : undefined;
      const departure = wallClock(b.departs, from?.timeZone);
      if (!departure) continue;
      flights.push({
        ...(b.flightNumber && { flightNumber: b.flightNumber.toUpperCase() }),
        ...(from && { from }),
        ...(to && { to }),
        departure,
        ...(b.arrives && { arrival: wallClock(b.arrives, to?.timeZone) }),
        ...(terminal(b.terminal) && { terminal: terminal(b.terminal) }),
      });
    } else if (b.checkout && !checkout) {
      // A checkout with no time of day: hotels usually say 11:00.
      checkout = wallClock(b.checkout, undefined, '11:00');
    }
  }
  flights.sort((a, b) => (a.departure! < b.departure! ? -1 : 1));
  // The same flight marked up twice (once per passenger) is one flight.
  const unique = flights.filter((f, i) => flights.findIndex((g) => g.flightNumber === f.flightNumber && g.departure === f.departure) === i);
  if (unique.length === 0 && !checkout) return undefined;
  const details: TicketDetails = unique.length >= 2 ? groupFlights(unique) : { ...unique[0] };
  if (checkout) details.checkout = checkout;
  return details;
}
