import { zonedToInstant } from './time';
import type { FlightLeg, Trip } from './types';

/** How early online check-in opens and closes, and where to do it. */
interface Airline {
  name: string;
  /** Opens this many hours before take-off. */
  hours: number;
  /** Online check-in closes this many minutes before take-off. Default 60. */
  closes?: number;
  url?: string;
  /** What the airline does if you don't check in yourself, in a sentence. */
  auto?: string;
}

/**
 * Airlines we know, by flight-number code. Others: 24 hours, no link.
 * No Indian airline lets apps check in for you, so StashCall reminds at the
 * right minute and opens the airline's own page with the PNR filled in.
 */
const AIRLINES: Record<string, Airline> = {
  '6E': {
    name: 'IndiGo',
    hours: 48,
    url: 'https://www.goindigo.in/web-check-in.html',
    auto: 'IndiGo often checks you in by itself with a free seat a few hours before, and sends the boarding pass by email or WhatsApp.',
  },
  QP: {
    name: 'Akasa Air',
    hours: 48,
    url: 'https://www.akasaair.com/check-in/web-check-in',
    auto: "Akasa can check you in with a free seat if you turned on Auto Seat Assign in their app.",
  },
  AI: { name: 'Air India', hours: 48, url: 'https://www.airindia.com/in/en/manage/web-checkin.html' },
  // Air India Express opens check-in two weeks ahead.
  IX: { name: 'Air India Express', hours: 14 * 24, url: 'https://www.airindiaexpress.com' },
  SG: { name: 'SpiceJet', hours: 48, url: 'https://www.spicejet.com' },
  '9I': { name: 'Alliance Air', hours: 48, closes: 120, url: 'https://allianceair.in' },
  S5: { name: 'Star Air', hours: 72, closes: 120, url: 'https://www.starair.in' },
  BA: { name: 'British Airways', hours: 24, url: 'https://www.britishairways.com' },
  EK: { name: 'Emirates', hours: 48, url: 'https://www.emirates.com' },
  VS: { name: 'Virgin Atlantic', hours: 24, url: 'https://www.virginatlantic.com' },
};

export interface CheckIn {
  /** When check-in opens for the first of these flights. */
  at: Date;
  airline: string;
  flightNumbers: string[];
  url?: string;
  /** When online check-in closes for the first of these flights. */
  closesAt: Date;
  /** The zone of the airport it closes for, to show the time. */
  closesZone: string;
  /** What the airline does if you don't check in yourself. */
  auto?: string;
  home: boolean;
  /** On a multi-stop trip, the stop this journey flies on to. */
  stop?: string;
  /** The journey it's for. */
  leg: FlightLeg;
}

const codeOf = (n: string) => n.slice(0, 2).toUpperCase();

/**
 * When online check-in opens on each journey, one reminder per airline:
 * QP1111 then 6E7415 on the way there are two check-ins; 6E7414 and 6E328
 * home are one reminder, at the earlier opening. Flights with no number
 * are skipped, since we can't tell the airline.
 */
export function checkIns(trip: Pick<Trip, 'flight' | 'returnFlight' | 'stops'>): CheckIn[] {
  return [
    ...journeyCheckIns(trip.flight, false),
    ...(trip.stops ?? []).flatMap((s) => journeyCheckIns(s.flight, false).map((c) => ({ ...c, stop: s.id }))),
    ...journeyCheckIns(trip.returnFlight, true),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());
}

/** When check-in opens for each airline on one journey. */
export function journeyCheckIns(f: FlightLeg | undefined, home = false): CheckIn[] {
  {
    if (!f) return [];
    const flights = [f, ...(f.connections ?? [])].filter((x) => x.flightNumber);
    const byCode = new Map<string, CheckIn>();
    for (const x of flights) {
      const code = codeOf(x.flightNumber!);
      const known = AIRLINES[code];
      const departs = zonedToInstant(x.departure, x.timeZone).getTime();
      const opens = new Date(departs - (known?.hours ?? 24) * 3600 * 1000);
      const closes = new Date(departs - (known?.closes ?? 60) * 60 * 1000);
      const had = byCode.get(code);
      if (had) {
        had.flightNumbers.push(x.flightNumber!);
        if (opens < had.at) had.at = opens;
        if (closes < had.closesAt) {
          had.closesAt = closes;
          had.closesZone = x.timeZone;
        }
      } else {
        byCode.set(code, {
          at: opens,
          closesAt: closes,
          closesZone: x.timeZone,
          airline: known?.name ?? code,
          flightNumbers: [x.flightNumber!],
          url: known?.url,
          ...(known?.auto && { auto: known.auto }),
          home,
          leg: f,
        });
      }
    }
    return [...byCode.values()];
  }
}

/** The app's own check-in screen for one check-in, named by its first flight. */
export function checkInPath(tripId: string, flightNumber: string): string {
  return `/checkin?trip=${encodeURIComponent(tripId)}&flight=${encodeURIComponent(flightNumber)}`;
}

/** Minutes before take-off that online check-in closes for a flight. */
export function checkInClosesMinutes(flightNumber: string): number {
  return AIRLINES[codeOf(flightNumber)]?.closes ?? 60;
}
