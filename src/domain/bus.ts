import { AIRPORTS, CITY_NAMES } from './airports';
import { tripFor } from './people';
import { findDates, findTimes } from './ticketParse';
import { zonedToInstant } from './time';
import type { BusLeg, FlightLeg, LocalDateTime, Trip } from './types';

/**
 * Buses and coaches to and from the airport: Heathrow to Solihull after
 * landing, or the coach that gets you to a flight. Read from the ticket on
 * the phone, then joined to the flight it goes with.
 */

/** Bus stop to where you're going, or from where you set off, until they say otherwise. */
export const BUS_RIDE_MINUTES = 15;
/** At the stop before it leaves. */
export const BUS_EARLY_MINUTES = 15;
/** Told this long before a bus from the airport leaves. */
export const BUS_REMINDER_MINUTES = 20;

const OPERATORS: [RegExp, string][] = [
  [/national\s*express/i, 'National Express'],
  [/flix\s*bus/i, 'FlixBus'],
  [/mega\s*bus/i, 'Megabus'],
  [/oxford\s*bus|the\s+airline\s+(?:coach|bus)/i, 'Oxford Bus Company'],
  [/scottish\s*citylink/i, 'Scottish Citylink'],
  [/red\s*bus\b/i, 'redBus'],
  [/abhi\s*bus/i, 'AbhiBus'],
  [/\b(?:MSRTC|KSRTC|GSRTC|RSRTC|TSRTC|APSRTC|UPSRTC|HRTC|UTC)\b/, 'State bus'],
  [/greyhound/i, 'Greyhound'],
];

/** True when the text is a bus or coach ticket, not a flight that mentions one. */
export function looksLikeBusTicket(text: string): boolean {
  if (/\bflight\s*(?:no|number|details)\b|\bboarding\s+pass\b|\bpnr\b[^\n]{0,30}\bflight\b|\bairlines\b|\bairways\b/i.test(text)) return false;
  if (OPERATORS.some(([re]) => re.test(text))) return true;
  return /\b(?:coach|bus)\s*(?:ticket|station|stop|stand|no\b|number|service|operator|type)/i.test(text) && !/\bflight\b/i.test(text);
}

/** Every bus on a ticket: one, or the way there and back. Empty when it isn't a bus ticket, or has no time on it. */
export function parseBusText(text: string, today = new Date()): BusLeg[] {
  if (!looksLikeBusTicket(text)) return [];
  const operator = OPERATORS.find(([re]) => re.test(text))?.[1];
  // "Returning: Solihull to Heathrow", "Return journey", "Inbound". Not "Ticket type: Return".
  const back = text.search(/^[^\S\n]*(?:returning\b|return\s+journey(?!\s+ref)|inbound\b|return[^\S\n]*$)/im);
  const parts = back > 0 && findTimes(text.slice(0, back)).length > 0 ? [text.slice(0, back), text.slice(back)] : [text];
  return parts.map((p) => parseLeg(p, operator, today)).filter((b): b is BusLeg => !!b);
}

function parseLeg(text: string, operator: string | undefined, today: Date): BusLeg | undefined {
  const dates = findDates(text);
  // A dotted date ("19.02.2027") starts like a time. "09:00 (9:00 AM)" says one time twice.
  const times = findTimes(text).filter((t) => !dates.some((d) => t.index < d.end && t.end > d.index));
  const labelled = (label: string) => {
    for (const m of text.matchAll(new RegExp(`\\b(?:${label})\\b`, 'gi'))) {
      const t = times.find((x) => x.index >= m.index + m[0].length);
      // Nothing but words between a label and its time: another number means a table, read in order below.
      if (t && t.index - m.index < 60 && !/\d/.test(text.slice(m.index + m[0].length, t.index))) return t;
    }
    return undefined;
  };
  const other = /report|check[- ]?in|booked|issued|printed/i;
  const lineOf = (i: number) => text.slice(text.lastIndexOf('\n', i - 1) + 1, i);
  const travel = times.filter((t) => !other.test(lineOf(t.index)));
  const dep = labelled('depart(?:s|ure|ing)?|leaves?|leaving|boarding\\s+time|dep') ?? travel[0];
  if (!dep) return undefined;
  const later = travel.filter((t) => t.index > dep.index && t.value !== dep.value);
  const saidArr = labelled('arriv(?:e|es|al|ing)|dropping\\s+time|drop(?:-|\\s)?off\\s+time|arr');
  const arr = saidArr && saidArr.value !== dep.value ? saidArr : later[0];

  // The date nearest the time it leaves; not when it was booked.
  const near = dates
    .filter((d) => !/book|issue|purchase|print|paid/i.test(lineOf(d.index)))
    .sort((a, b) => Math.abs(a.index - dep.index) - Math.abs(b.index - dep.index))[0];
  if (!near) return undefined;
  const day = dayString(near.value, today);
  const route = stops(text, dep.end, arr?.end);
  if (!route.from && !route.to) return undefined;
  const service = /\b(?:service|route|coach|bus)[^\S\n]*(?:no\.?|number|#)?[^\S\n]*[:#]?[^\S\n]*\n?[^\S\n]*((?:[A-Z]{1,2}[^\S\n]?)?\d{1,4}[A-Z]?)\b(?![:.]\d)/i.exec(text)?.[1];
  const seat = /\bseats?[^\S\n]*(?:no\.?|numbers?)?[^\S\n]*[:#]?[^\S\n]*((?:\d{1,2}[A-Z]?|[A-Z]\d{1,2})(?:[^\S\n]*,[^\S\n]*(?:\d{1,2}[A-Z]?|[A-Z]\d{1,2}))*)\b/i.exec(text)?.[1];
  return {
    departure: `${day}T${dep.value}`,
    // Past midnight: the next day.
    ...(arr && { arrives: `${arr.value < dep.value ? nextDay(day) : day}T${arr.value}` }),
    ...route,
    ...(operator && { operator }),
    ...(service && { service: service.replace(/\s+/g, ' ').trim() }),
    ...(seat && { seat }),
  };
}

const LABELS = 'from|to|leaving|returning|date|departs?|departure|arrives?|arrival|service|time|seat|passengers?|ticket|coach|bus|operator|duration|direction';

/** Where it goes from and to, by label, as "A to B", or printed beside the times. */
function stops(text: string, depEnd: number, arrEnd: number | undefined): { from?: string; to?: string } {
  const pair = /\b(?:leaving|outbound|returning|journey|route|inbound)[^\S\n]*:?[^\S\n]*([^\n]{3,60}?)[^\S\n]+(?:to|→|->|–)[^\S\n]+([^\n]{3,60})/i.exec(text);
  const line = (label: string) => new RegExp(`(?:^|\\n)[^\\S\\n]*(?:${label})[^\\S\\n]*(?::[^\\S\\n]*\\n?|[^\\S\\n]{2,}|\\n|[^\\S\\n])[^\\S\\n]*([^\\n]{3,70})`, 'i').exec(text)?.[1];
  const beside = (end?: number) => {
    if (end === undefined) return undefined;
    const rest = text.slice(end).replace(/^[^\S\n]*(?:\([^)\n]*\))?[^\S\n]*[-–·|,]?[^\S\n]*/, '');
    return rest.split('\n').slice(0, 2).map((x) => place(x)).find(Boolean);
  };
  const from = place(pair?.[1]) ?? place(line('from|boarding\\s+(?:point|at)|departing\\s+from|leaving\\s+from|pick(?:-|\\s)?up(?:\\s+point)?')) ?? beside(depEnd);
  const to = place(pair?.[2]) ?? place(line('to|dropping\\s+(?:point|at)|going\\s+to|destination|drop(?:-|\\s)?off(?:\\s+point)?')) ?? beside(arrEnd);
  return { ...(from && { from }), ...(to && to !== from && { to }) };
}

/** A stop's name, or nothing when it's a label, a date or a price. */
function place(raw: string | undefined): string | undefined {
  const s = raw
    ?.replace(/\b(?:on\s+)?\d{1,2}[:.]\d{2}\b.*$/, '')
    .replace(/[|·,:\s-]+$/, '')
    .replace(/^[|·,:\s-]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s || s.length < 3 || s.length > 60 || !/[a-z]{3}/i.test(s)) return undefined;
  if (new RegExp(`^(?:${LABELS})\\b[^a-z]*(?:$|(?:${LABELS})\\b)`, 'i').test(s) || findDates(s).length > 0) return undefined;
  return s;
}

const pad = (n: number) => String(n).padStart(2, '0');

function dayString(d: { y?: number; m: number; d: number }, today: Date): string {
  let y = d.y ?? today.getFullYear();
  // No year printed: the next time that day comes round.
  if (!d.y && new Date(y, d.m - 1, d.d) < new Date(today.getFullYear(), today.getMonth(), today.getDate())) y += 1;
  return `${y}-${pad(d.m)}-${pad(d.d)}`;
}

function nextDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/** "Solihull" from "Solihull, Station Approach"; the short name for a heading. */
export const shortStop = (s: string | undefined) => s?.split(/[,(]/)[0].trim() || undefined;

/** "National Express 777 · from Heathrow Terminal 5 · seat 12". */
export function busDetail(b: BusLeg): string | undefined {
  return [[b.operator, b.service].filter(Boolean).join(' '), b.from && `from ${b.from}`, b.seat && `seat ${b.seat}`].filter(Boolean).join(' · ') || undefined;
}

/** The time zone where a flight lands. */
export const landingZone = (f: Pick<FlightLeg, 'destination' | 'timeZone'>) => (f.destination && AIRPORTS[f.destination]?.timeZone) || f.timeZone;

const HOUR = 3600_000;
const AT_AIRPORT = /airport|terminal|\bT[1-5]\b/i;

/** Airports that share a city, or go by a name of their own. */
const OWN_NAMES: Record<string, string> = {
  heathrow: 'LHR',
  gatwick: 'LGW',
  stansted: 'STN',
  luton: 'LTN',
  'london city': 'LCY',
  'charles de gaulle': 'CDG',
  orly: 'ORY',
  narita: 'NRT',
  haneda: 'HND',
  kennedy: 'JFK',
  newark: 'EWR',
};

const NAMES: [string, string[]][] = [
  ...Object.entries({ ...CITY_NAMES, ...OWN_NAMES }).map(([name, code]): [string, string[]] => [name, [code]]),
  ...[...new Set(Object.values(AIRPORTS).map((a) => a.city))].map((city): [string, string[]] => [
    city.toLowerCase(),
    Object.values(AIRPORTS).filter((a) => a.city === city).map((a) => a.code),
  ]),
].sort((a, b) => b[0].length - a[0].length) as [string, string[]][];

/**
 * The airports a bus stop could be at: LHR for "Heathrow Airport T5", either
 * of Goa's for "Goa Airport". Undefined when it names none we know.
 */
export function airportsAt(stop: string | undefined): string[] | undefined {
  const s = (stop ?? '').toLowerCase();
  const own = s.match(/\b(heathrow|gatwick|stansted)\b/);
  if (own) return [OWN_NAMES[own[1]]];
  // "Airport Road" is a street, often nowhere near.
  if (!/\bairport\b(?!\s+(?:road|rd)\b)/.test(s)) return undefined;
  const code = stop!.match(/\b[A-Z]{3}\b/g)?.find((c) => AIRPORTS[c]);
  if (code) return [code];
  // Longest name first, so Navi Mumbai isn't read as Mumbai.
  return NAMES.find(([name]) => new RegExp(`\\b${name.replace(/[.]/g, '\\.')}(?![a-z])`).test(s))?.[1];
}

/** False only when a stop names a different airport from the flight's. */
function sameAirport(stop: string | undefined, code: string | undefined): boolean {
  const named = airportsAt(stop);
  return !named || !code || !AIRPORTS[code] || named.includes(code);
}

/** Where a bus fits: which flight, and whether it's before it or after landing. */
export interface BusFit {
  /** The outbound flight, the flight home, or a stop's (by id). */
  leg: 'flight' | 'returnFlight' | { stop: string };
  way: 'to' | 'from';
}

/**
 * The flight a bus goes with, as one person travels: it leaves soon after
 * that flight lands, or gets in before it takes off. When both are
 * possible, the end that's at an airport decides, then the shorter wait.
 * A bus from or to a different airport never fits.
 */
export function busFit(trip: Trip, personId: string | undefined, bus: BusLeg): BusFit | undefined {
  const plan = tripFor(trip, personId);
  const legs: { leg: BusFit['leg']; f: FlightLeg }[] = [
    ...(plan.flight ? [{ leg: 'flight' as const, f: plan.flight }] : []),
    ...(plan.stops ?? []).flatMap((s) => (s.flight ? [{ leg: { stop: s.id }, f: s.flight }] : [])),
    ...(plan.returnFlight ? [{ leg: 'returnFlight' as const, f: plan.returnFlight }] : []),
  ];
  const fits: (BusFit & { score: number })[] = [];
  const says = { from: AT_AIRPORT.test(bus.from ?? ''), to: AT_AIRPORT.test(bus.to ?? '') };
  for (const { leg, f } of legs) {
    if (f.lands && sameAirport(bus.from, f.destination)) {
      const tz = landingZone(f);
      const wait = zonedToInstant(bus.departure, tz).getTime() - zonedToInstant(f.lands, tz).getTime();
      if (wait >= 0 && wait <= 18 * HOUR) fits.push({ leg, way: 'from', score: wait + (says.to && !says.from ? 48 * HOUR : 0) });
    }
    const spare = zonedToInstant(f.departure, f.timeZone).getTime() - zonedToInstant(bus.arrives ?? bus.departure, f.timeZone).getTime();
    if (spare >= 0 && spare <= 18 * HOUR && sameAirport(bus.to, f.airport)) fits.push({ leg, way: 'to', score: spare + (says.from && !says.to ? 48 * HOUR : 0) });
  }
  fits.sort((a, b) => a.score - b.score);
  return fits[0] && { leg: fits[0].leg, way: fits[0].way };
}

/**
 * A flight without buses that no longer go with it: moved to another day,
 * or its landing time taken off. A late landing keeps its bus.
 */
export function keepFittingBuses<T extends FlightLeg | undefined>(f: T): T {
  if (!f || (!f.bus && !f.busTo)) return f;
  const { bus, busTo, ...rest } = f;
  const tz = landingZone(f);
  const wait = bus && f.lands ? zonedToInstant(bus.departure, tz).getTime() - zonedToInstant(f.lands, tz).getTime() : NaN;
  const spare = busTo ? zonedToInstant(f.departure, f.timeZone).getTime() - zonedToInstant(busTo.departure, f.timeZone).getTime() : NaN;
  return { ...rest, ...(wait >= -6 * HOUR && wait <= 24 * HOUR && { bus }), ...(spare > 0 && spare <= 36 * HOUR && { busTo }) } as T;
}

/** The leg with the bus on it; the minutes to or from the stop stay when one bus replaces another. */
export function legWithBus(f: FlightLeg, way: BusFit['way'], bus: BusLeg): FlightLeg {
  const key = way === 'to' ? 'busTo' : 'bus';
  return { ...f, [key]: { ...(f[key]?.rideMinutes !== undefined && { rideMinutes: f[key]!.rideMinutes }), ...bus } };
}

/** The trip with a bus joined to its flight: on this person's own flight when they have one, else the trip's. */
export function withBus(trip: Trip, personId: string | undefined, fit: BusFit, bus: BusLeg): Trip {
  const put = (f: FlightLeg) => legWithBus(f, fit.way, bus);
  if (typeof fit.leg === 'object') {
    const id = fit.leg.stop;
    return { ...trip, stops: trip.stops?.map((s) => (s.id === id && s.flight ? { ...s, flight: put(s.flight) } : s)) };
  }
  const own = personId ? trip.personFlights?.[personId] : undefined;
  const mine = own?.[fit.leg];
  if (mine) return { ...trip, personFlights: { ...trip.personFlights, [personId!]: { ...own, [fit.leg]: put(mine) } } };
  const shared = trip[fit.leg];
  return shared ? { ...trip, [fit.leg]: put(shared) } : trip;
}

/** Joins every bus that fits one of these trips, the first trip that takes it winning. */
export function addBuses(
  trips: Trip[],
  personId: string | undefined,
  buses: BusLeg[],
): { trips: Trip[]; added: { tripId: string; bus: BusLeg; fit: BusFit }[]; left: BusLeg[] } {
  let next = trips;
  const added: { tripId: string; bus: BusLeg; fit: BusFit }[] = [];
  const left: BusLeg[] = [];
  for (const bus of buses) {
    let done = false;
    for (const t of next) {
      const fit = busFit(t, personId, bus);
      if (!fit) continue;
      next = next.map((x) => (x.id === t.id ? withBus(x, personId, fit, bus) : x));
      added.push({ tripId: t.id, bus, fit });
      done = true;
      break;
    }
    if (!done) left.push(bus);
  }
  return { trips: next, added, left };
}

/** "09:30 bus from Heathrow Airport to Solihull". */
export function describeBus(b: BusLeg): string {
  return [`${b.departure.slice(11)} bus`, b.from && `from ${shortStop(b.from)}`, b.to && `to ${shortStop(b.to)}`].filter(Boolean).join(' ');
}

/** A blank bus to fill in by hand, leaving at `departure`. */
export const blankBus = (departure: LocalDateTime): BusLeg => ({ departure });
