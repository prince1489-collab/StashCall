import { flightLeg, joinLegs } from './ticketDraft';
import type { FlightDetails, TicketDetails } from './ticketParse';
import { AIRPORTS } from './airports';
import { addMinutes, zonedToInstant } from './time';
import { thereAt } from './timeline';
import type { FlightLeg, LiveChecked, Person } from './types';

/** One flight on a journey, for listing: "07:00 6E 2134 BOM → DEL from T1". */
export interface JourneyFlight {
  departure: string;
  /** The zone `departure` is in. */
  timeZone?: string;
  flightNumber?: string;
  from?: string;
  to?: string;
  terminal?: string;
  late?: number;
  liveStatus?: string;
  liveChecked?: LiveChecked;
}

/** Every flight on a journey in order: the first, then each connection. */
export function journeyFlights(f: FlightLeg): JourneyFlight[] {
  const cs = f.connections ?? [];
  const first: JourneyFlight = {
    departure: f.departure,
    timeZone: f.timeZone,
    flightNumber: f.flightNumber,
    from: f.airport,
    to: cs[0]?.airport ?? f.destination,
    terminal: f.terminal,
    ...(f.late && { late: f.late }),
    ...(f.liveStatus && { liveStatus: f.liveStatus }),
    ...(f.liveChecked && { liveChecked: f.liveChecked }),
  };
  return [
    first,
    ...cs.map((c, i) => ({
      departure: c.departure,
      timeZone: c.timeZone,
      flightNumber: c.flightNumber,
      from: c.airport,
      to: c.destination ?? cs[i + 1]?.airport ?? (i === cs.length - 1 ? f.destination : undefined),
      terminal: c.terminal,
      ...(c.late && { late: c.late }),
      ...(c.liveStatus && { liveStatus: c.liveStatus }),
      ...(c.liveChecked && { liveChecked: c.liveChecked }),
    })),
  ];
}

export interface SortedJourneys {
  /** The way there. */
  flight?: FlightLeg;
  /** The way home: the last journey, when there's more than one. */
  returnFlight?: FlightLeg;
  /** Journeys in between (A → B, then B → C): not planned yet, only counted. */
  between: FlightLeg[];
}

const DAY_MS = 24 * 3600 * 1000;
const at = (f: FlightLeg) => zonedToInstant(f.departure, f.timeZone).getTime();

/** Each single flight a reading holds, outbound and home, connections included. */
function singleFlights(d: TicketDetails, booking: number): { f: FlightDetails; booking: number; home: boolean }[] {
  const out: FlightDetails[] = [d, ...(d.connections ?? [])];
  const home: FlightDetails[] = d.returnFlight ? [d.returnFlight, ...(d.returnFlight.connections ?? [])] : [];
  return [...out.map((f) => ({ f, booking, home: false })), ...home.map((f) => ({ f, booking, home: true }))].filter(
    (x) => !!x.f.departure,
  );
}

/**
 * Sorts the flights read from any number of screenshots, picked in any
 * order, into journeys. Flights a day or less apart, each leaving from where
 * the last landed, are one journey; a longer gap is a stay. Mumbai → Delhi +
 * Delhi → Mumbai on one booking and Delhi → Pantnagar + Pantnagar → Delhi on
 * another become BOM → DEL → PGH, then PGH → DEL → BOM.
 */
export function sortJourneys(readings: TicketDetails[], fallbackZone: string): SortedJourneys {
  const seen = new Set<string>();
  const legs = readings
    .flatMap(singleFlights)
    .map((x) => ({ ...x, leg: flightLeg(x.f, fallbackZone) }))
    // The same flight on two screenshots counts once.
    .filter(({ leg: l }) => {
      const key = `${l.departure}|${l.airport ?? ''}`;
      return seen.has(key) ? false : (seen.add(key), true);
    })
    .sort((a, b) => at(a.leg) - at(b.leg));
  const journeys: FlightLeg[] = [];
  // Which bookings' outbound and home flights each journey holds: a booking's
  // own flight home never joins its way there, even on a day trip.
  const parts: { out: Set<number>; home: Set<number> }[] = [];
  for (const { leg, booking, home } of legs) {
    const i = journeys.length - 1;
    const last = journeys[i];
    const opposite = last && (home ? parts[i].out : parts[i].home).has(booking);
    const joined = last && !opposite && at(leg) - at(last) <= DAY_MS ? joinLegs(last, leg) : leg;
    if (last && joined !== leg) {
      journeys[i] = joined;
    } else {
      journeys.push(leg);
      parts.push({ out: new Set(), home: new Set() });
    }
    parts[journeys.length - 1][home ? 'home' : 'out'].add(booking);
  }
  if (journeys.length === 0) return { between: [] };
  if (journeys.length === 1) return { flight: journeys[0], between: [] };
  return { flight: journeys[0], returnFlight: journeys[journeys.length - 1], between: journeys.slice(1, -1) };
}

/**
 * The people a ticket names, by first name as a whole word. A booking for
 * the whole family names everyone; the booker's contact details can add a
 * name too, so only a single name is a sure match.
 */
export function namedOn(text: string | undefined, people: Person[]): Person[] {
  if (!text) return [];
  return people.filter((p) =>
    // The first name they go by, or the first name on their passport: "Dad" won't be on a ticket, "Bajrang" will.
    [p.name, p.fullName].some((n) => {
      const first = n?.trim().split(/\s+/)[0];
      if (!first || first.length < 3) return false;
      const esc = first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`\\b${esc}\\b`, 'i').test(text);
    }),
  );
}

/**
 * Whether a journey is over: an hour after it lands, or, without a landing
 * time, three hours after its last flight leaves.
 */
export function journeyOver(f: FlightLeg, now: Date): boolean {
  // On a bus from the airport, it's over when that gets there.
  if (f.lands && f.bus) return now.getTime() > thereAt(f)!.getTime();
  const end = f.lands
    ? addMinutes(zonedToInstant(f.lands, (f.destination && AIRPORTS[f.destination]?.timeZone) || f.timeZone), 60)
    : (() => {
        const last = f.connections?.length ? f.connections[f.connections.length - 1] : undefined;
        return addMinutes(zonedToInstant(last?.departure ?? f.departure, last?.timeZone ?? f.timeZone), 180);
      })();
  return now.getTime() > end.getTime();
}
