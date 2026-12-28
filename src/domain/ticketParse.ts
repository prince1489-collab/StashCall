import { instantToZoned, zonedToInstant } from './time';
import { AIRPORTS, CITY_NAMES, type Airport } from './airports';
import type { LocalDateTime } from './types';

/**
 * What we could read from a ticket, boarding pass or booking screenshot.
 * Every field is a best guess: the trip form shows them for the user to check.
 */
export interface TicketDetails {
  flightNumber?: string;
  from?: Airport;
  to?: Airport;
  /** Departure, in the departure airport's wall-clock time. */
  departure?: LocalDateTime;
  /** When it lands, in the arrival airport's wall-clock time, if the ticket says. */
  arrival?: LocalDateTime;
  /** Hotel checkout, in the hotel's wall-clock time. */
  checkout?: LocalDateTime;
  /** Departure terminal, e.g. "T1". */
  terminal?: string;
  /** Later flights on the same journey: Delhi → Pantnagar after Udaipur → Delhi. */
  connections?: FlightDetails[];
  /** The flight home, when the booking has one, with its own connections. */
  returnFlight?: FlightDetails & { connections?: FlightDetails[] };
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const ORD = '(?:st|nd|rd|th)?';

const pad = (n: number) => String(n).padStart(2, '0');

interface Found<T> {
  index: number;
  end: number;
  value: T;
}

/** A calendar day, year possibly unknown. */
interface Day {
  y?: number;
  m: number;
  d: number;
}

function monthOf(word: string): number {
  return MONTHS.indexOf(word.slice(0, 3).toLowerCase()) + 1;
}

function validDay({ m, d }: Day): boolean {
  return m >= 1 && m <= 12 && d >= 1 && d <= 31;
}

/** Every date written in a way tickets commonly use, in text order. */
export function findDates(text: string): Found<Day>[] {
  const out: Found<Day>[] = [];
  const add = (m: RegExpExecArray, day: Day) => {
    if (validDay(day)) out.push({ index: m.index, end: m.index + m[0].length, value: day });
  };
  const year = (s?: string) => (s ? Number(s.length === 2 ? `20${s}` : s) : undefined);

  // 19 February 2027, 19 Feb, 19FEB, 19-Feb-27
  // 18JAN27 too, as printed on boarding passes.
  for (const m of text.matchAll(new RegExp(`\\b(\\d{1,2})${ORD}[\\s\\-]*${MONTH}(?:\\b|(?=\\d{2}\\b))\\.?(?:[\\s,\\-]*(\\d{4}|\\d{2}(?![:.]?\\d)))?`, 'gi'))) {
    add(m as RegExpExecArray, { d: Number(m[1]), m: monthOf(m[2]), y: year(m[3]) });
  }
  // February 19, 2027. Not "Sep 18:30", a month cut off from its day with a time after it.
  for (const m of text.matchAll(new RegExp(`\\b${MONTH}\\.?\\s+(\\d{1,2})${ORD}\\b(?![:.]\\d)(?:,?\\s*(\\d{4}))?`, 'gi'))) {
    add(m as RegExpExecArray, { d: Number(m[2]), m: monthOf(m[1]), y: year(m[3]) });
  }
  // 2027-02-19
  for (const m of text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) {
    add(m, { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) });
  }
  // 19/02/2027 or 19.02.2027, day first as in the UK and India
  for (const m of text.matchAll(/\b(\d{1,2})[/.](\d{1,2})[/.](\d{4}|\d{2})\b/g)) {
    add(m, { d: Number(m[1]), m: Number(m[2]), y: year(m[3]) });
  }
  // 30-11-2026, day first, as on Indian e-tickets. A full year only, so a
  // phone number or a fare isn't read as a date.
  for (const m of text.matchAll(/\b(\d{1,2})-(\d{1,2})-(\d{4})\b/g)) {
    add(m, { d: Number(m[1]), m: Number(m[2]), y: year(m[3]) });
  }
  // Overlapping matches ("Feb 19, 2027" inside "19 Feb ..."): keep the earliest, longest.
  out.sort((a, b) => a.index - b.index || b.end - a.end);
  return out.filter((f, i) => i === 0 || f.index >= out[i - 1].end);
}

/** Every time of day like 02:15, 2.15 pm or 14h30, in text order, as "HH:mm". */
export function findTimes(text: string): Found<string>[] {
  const out: Found<string>[] = [];
  for (const m of text.matchAll(/\b([01]?\d|2[0-3])[:.h]([0-5]\d)(?:\b|(?=[ap]m\b))(?:\s*([ap])\.?\s?m\b\.?)?/gi)) {
    let h = Number(m[1]);
    const ampm = m[3]?.toLowerCase();
    if (ampm === 'p' && h < 12) h += 12;
    if (ampm === 'a' && h === 12) h = 0;
    out.push({ index: m.index, end: m.index + m[0].length, value: `${pad(h)}:${m[2]}` });
  }
  return out;
}

/** The line of `text` that contains position `index`. */
function lineAt(text: string, index: number): string {
  const start = text.lastIndexOf('\n', index - 1) + 1;
  const end = text.indexOf('\n', index);
  return text.slice(start, end === -1 ? undefined : end);
}

/**
 * The words that label a time: what's printed before it on its line, back to
 * the previous time. "Departure 06:20 Arrival 07:35" labels 07:35 "Arrival"
 * and 06:20 "Departure". A time with nothing before it takes its whole line.
 */
export function labelAt(text: string, index: number): string {
  const start = text.lastIndexOf('\n', index - 1) + 1;
  const before = text.slice(start, index);
  const lastTime = [...before.matchAll(/\d[:.h]\d\d\b(?:\s*[ap]\.?\s?m\b\.?)?/gi)].pop();
  const label = lastTime ? before.slice(lastTime.index + lastTime[0].length) : before;
  // Only a known label counts ("Departure", "Arrival", "Boarding"...). A
  // city name before the time ("Delhi 11:00 Arrival") isn't one, and the
  // label may be printed after the time, so then the whole line is read.
  return TIME_LABEL.test(label) ? label : lineAt(text, index);
}

const TIME_LABEL = /depart|arriv|land|board|gate|check[\s-]?in|clos|duration|take[\s-]?off|\bst[ad]\b|\bet[ad]\b|reach|leav/i;

/**
 * OCR often reads the 0 in "02:15" as the letter O, or 1 as I or l. Fix
 * those inside anything shaped like a time, so the time isn't missed.
 */
export function fixOcrDigits(text: string): string {
  const digit = (c: string) => (/[Oo]/.test(c) ? '0' : /[Il|]/.test(c) ? '1' : c);
  return text.replace(/(?<![\w:])([0-9OoIl|]{1,2})([:.])([0-9OoIl|]{2})(?![\w:])/g, (m, h: string, sep: string, mm: string) =>
    /\d/.test(h + mm) ? `${[...h].map(digit).join('')}${sep}${[...mm].map(digit).join('')}` : m,
  );
}

/** A day with no year is the next one on or after `today`. */
function withYear(day: Day, today: Date): Day {
  if (day.y) return day;
  const y = today.getFullYear();
  const thisYear = new Date(y, day.m - 1, day.d);
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return { ...day, y: thisYear < startOfToday ? y + 1 : y };
}

const local = (day: Day, time: string): LocalDateTime => `${day.y}-${pad(day.m)}-${pad(day.d)}T${time}`;

/** Times that are about something other than take-off. */
const NOT_DEPARTURE = /board|gate|arriv|land|check[\s-]?in|duration|clos/i;

/** Whether a saved number is shaped like a flight: "6E328", "QP1111", not "G57". */
export function isFlightNumber(s: string): boolean {
  const m = /^([A-Z]{2}|[A-Z]\d|\d[A-Z])\d{1,4}$/.exec(s.replace(/[\s-]/g, '').toUpperCase());
  return !!m && !(/\d/.test(m[1]) && !DIGIT_AIRLINES.has(m[1]));
}

function findFlightNumber(text: string): string | undefined {
  const all = [...text.matchAll(/\b([A-Z]{2}|[A-Z]\d|\d[A-Z])(?:\s?-\s?|\s?)(\d{1,4})\b/g)].filter(
    // Codes with a digit ("6E" IndiGo) only from the known list: "G57" is not a flight.
    (m) => !/^(AM|PM|NO|TO|OF|ON|AT|IN|BY)$/.test(m[1]) && !(/\d/.test(m[1]) && !DIGIT_AIRLINES.has(m[1])),
  );
  // Prefer one next to the word "flight", then any with a two-letter code.
  const near = all.find((m) => /flight/i.test(lineAt(text, m.index)));
  const best = near ?? all.find((m) => /^[A-Z]{2}$/.test(m[1])) ?? all[0];
  return best ? `${best[1]}${best[2]}` : misreadFlightNumber(text);
}

/**
 * A number the phone misread next to an airline's name: "Akasa Air QP -11n"
 * is QP1111. OCR reads 1 as l, I or |, two 1s run together as n, and 0 as O.
 */
function misreadFlightNumber(text: string): string | undefined {
  const AIRLINE = /\b(air|airways|airlines|indigo|akasa|vistara|spicejet|emirates|qatar|etihad|alliance|flybig|fly91)\b/i;
  for (const m of text.matchAll(/\b([A-Z]{2}|[A-Z]\d|\d[A-Z])\s?-?\s?([0-9lI|Oon]{2,6})\b/g)) {
    if (!AIRLINE.test(lineAt(text, m.index)) || !/\d/.test(m[2])) continue;
    if (/\d/.test(m[1]) && !DIGIT_AIRLINES.has(m[1])) continue;
    const digits = m[2].replace(/n/g, '11').replace(/[lI|]/g, '1').replace(/[Oo]/g, '0');
    if (/^\d{1,4}$/.test(digits)) return `${m[1]}${digits}`;
  }
  return undefined;
}

/** The first airport listed for each city, and other names for it: "Delhi" and "New Delhi" → DEL. */
const BY_CITY = new Map<string, Airport>();
for (const a of Object.values(AIRPORTS)) if (!BY_CITY.has(a.city.toLowerCase())) BY_CITY.set(a.city.toLowerCase(), a);
for (const [name, code] of Object.entries(CITY_NAMES)) if (AIRPORTS[code]) BY_CITY.set(name, AIRPORTS[code]);
// Longest first, so "New Delhi" wins over "Delhi" and "Navi Mumbai" over "Mumbai".
const CITY = new RegExp(
  `\\b(${[...BY_CITY.keys()]
    .sort((a, b) => b.length - a.length)
    .map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|')})\\b`,
  'gi',
);

/**
 * Airports in the order they appear, by code ("DEL") or, when a booking
 * only names cities ("Delhi (T1)" on IndiGo), by city.
 */
function findAirports(text: string): Airport[] {
  const seen: Airport[] = [];
  for (const { airport } of airportHits(text)) {
    if (!seen.some((s) => s.code === airport.code)) seen.push(airport);
  }
  return seen;
}

/** Every airport named, in order, repeats included, with where it ends. */
function airportHits(text: string): { index: number; end: number; airport: Airport }[] {
  const hits: { index: number; end: number; airport: Airport }[] = [];
  for (const m of text.matchAll(/\b([A-Z]{3})\b/g)) {
    const a = AIRPORTS[m[1]];
    if (a) hits.push({ index: m.index, end: m.index + m[0].length, airport: a });
  }
  // A city named alongside its code is that airport: "London (LGW)" is Gatwick, not Heathrow.
  const coded = new Map<string, Airport>();
  for (const h of hits) if (!coded.has(h.airport.city)) coded.set(h.airport.city, h.airport);
  for (const m of text.matchAll(CITY)) {
    const a = BY_CITY.get(m[1].toLowerCase());
    if (a) hits.push({ index: m.index, end: m.index + m[0].length, airport: coded.get(a.city) ?? a });
  }
  hits.sort((a, b) => a.index - b.index);
  // "Goa (Mopa)" or "Mumbai - Chhatrapati Shivaji" is one stop: a city
  // followed by one of its airports' names is that airport, not two stops.
  const isCity = (h: (typeof hits)[number]) => text.slice(h.index, h.end).toLowerCase() === h.airport.city.toLowerCase();
  return hits.filter((h, i) => {
    const next = hits[i + 1];
    if (!next || next.airport.city !== h.airport.city || !isCity(h) || isCity(next)) return true;
    return !/^[\s(\[,–—-]{0,4}$/.test(text.slice(h.end, next.index));
  });
}

/**
 * A booking table read column by column, as the phone's reader often does
 * with IndiGo's: every date, then every From city, then every departure
 * time, then every flight number. Lines the columns back up into one flight
 * per row. Undefined when the text isn't laid out like that.
 */
function columnFlights(text: string, today: Date): FlightDetails[] | undefined {
  const numbers: { value: string; index: number }[] = [];
  for (const m of text.matchAll(/\b([A-Z]{2}|[A-Z]\d|\d[A-Z])(?:\s?-\s?|\s?)(\d{2,4})\b/g)) {
    if (/^(AM|PM|NO|TO|OF|ON|AT|IN|BY)$/.test(m[1])) continue;
    // "(A321)" is the aircraft: codes with a digit only for known airlines.
    if (/\d/.test(m[1]) && !DIGIT_AIRLINES.has(m[1])) continue;
    const value = `${m[1]}${m[2]}`;
    if (!numbers.some((n) => n.value === value)) numbers.push({ value, index: m.index });
  }
  const n = numbers.length;
  if (n < 2) return undefined;
  const firstNumber = numbers[0].index;
  const dates = findDates(text).filter((d) => d.index < firstNumber);
  if (dates.length < n) return undefined;
  const depart = text.search(/\bdepart/i);
  if (depart === -1 || depart > firstNumber) return undefined;
  const times = findTimes(text.slice(depart, firstNumber)).slice(0, n);
  if (times.length < n) return undefined;

  // The From and To columns: the cities after each heading.
  const column = (heading: RegExp, until: RegExp) => {
    const start = text.search(heading);
    if (start === -1) return [];
    const rest = text.slice(start);
    const stop = rest.search(until);
    const part = stop === -1 ? rest : rest.slice(0, stop);
    // A code right after its city ("Delhi (T1) DEL") is the same stop.
    return airportHits(part)
      .filter((h, i, all) => i === 0 || !(all[i - 1].airport.code === h.airport.code && h.index - all[i - 1].end < 12))
      .map((h) => ({ airport: h.airport, terminal: /^\s*\(T\s?(\d)\)/.exec(part.slice(h.end))?.[1] }));
  };
  const from = column(/^\s*From\b/im, /\bdepart/i);
  const to = column(/^\s*To\s*$/im, /\barriv/i);
  // Only a real table: From and To headings with a city under each.
  if (from.length === 0 || to.length === 0) return undefined;
  // The Arrives column: its first n times, after the heading.
  const arrivesAt = text.search(/\barriv/i);
  const landings = arrivesAt === -1 ? [] : findTimes(text.slice(arrivesAt)).slice(0, n);

  return numbers.map((num, i) => {
    const f: FlightDetails = {
      flightNumber: num.value,
      departure: local(withYear(dates[i].value, today), times[i].value),
    };
    const a = from[i]?.airport ?? to[i - 1]?.airport;
    const b = to[i]?.airport ?? from[i + 1]?.airport;
    if (a) f.from = a;
    if (b) f.to = b;
    if (from[i]?.terminal) f.terminal = `T${from[i].terminal}`;
    if (landings.length === n) f.arrival = arrivalAfter(f.departure!, landings[i].value, undefined, undefined, { from: f.from?.timeZone, to: f.to?.timeZone });
    return f;
  });
}

/** Every way to choose `k` of `items`, keeping their order. */
function choose<T>(items: T[], k: number): T[][] {
  if (k === 0) return [[]];
  return items.flatMap((x, i) => choose(items.slice(i + 1), k - 1).map((rest) => [x, ...rest]));
}

const clockMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const minutesUntil = (a: string, b: string) => (clockMinutes(b) - clockMinutes(a) + 1440) % 1440;

/**
 * An IndiGo itinerary table, whatever order the phone read its cells in.
 * Each flight has three times: it departs, bag drop closes a fixed 60 or 75
 * minutes before that, and it arrives. That gap tells the times apart even
 * when the columns are mixed up. Undefined when the times don't add up.
 *
 * A flight whose day couldn't be read comes back with no departure, so it's
 * left out rather than given a wrong date.
 */
function bagDropFlights(text: string, today: Date): FlightDetails[] | undefined {
  if (!/\bindigo\b|\b6E\s?-?\s?\d{2,4}\b/i.test(text)) return undefined;
  if (!/bag\s*drop/i.test(text) || !/\bdepart/i.test(text) || !/\barriv/i.test(text)) return undefined;
  const seats = text.search(/\bseats\s+and\s+additional/i);

  // A day and month, or a month whose day was lost ("Sep 26" is the year here).
  const dateHeading = text.search(/^\s*Date\s*$/im);
  const days = [...text.matchAll(new RegExp(`(?:\\b(\\d{1,2})[\\s\\-]*)?\\b${MONTH}\\b(?:[\\s,\\-]*(\\d{4}|\\d{2})(?![\\d:.]))?`, 'gi'))]
    .filter((m) => m.index >= dateHeading && (m[1] || m[3]))
    .map((m) => ({ d: m[1] ? Number(m[1]) : undefined, m: monthOf(m[2]), y: m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : undefined }));
  // "January 10, 2027" is a whole date, not one with its day lost: the
  // other readers know it.
  const thisYear = today.getFullYear();
  const monthFirst = new RegExp(`\\b${MONTH}\\.?\\s+\\d{1,2}${ORD},?\\s+20\\d{2}\\b`, 'i').test(text);
  if (monthFirst || days.some((x) => !x.d && Math.abs(x.y! - thisYear) > 1)) return undefined;
  const n = days.length;
  if (n < 1 || n > 4) return undefined;

  // Times from the first "Departs" on, so the phone's clock and the email's
  // own time aren't counted; else every time.
  const all = findTimes(text);
  const heading = text.search(/\bdepart/i);
  const times = [all.filter((t) => t.index > heading), all].find((list) => list.length === 3 * n);
  if (!times) return undefined;
  const rows = bagDropTimes(times, n);
  if (!rows) return undefined;

  const numbers = [...new Set([...text.matchAll(/\b6E\s?-?\s?(\d{2,4})\b/g)].map((m) => `6E${m[1]}`))];

  // From and To for each flight: the cities by name, else by code. The seat
  // table names the airports again, by code.
  const stops = airportHits(text).map((h) => ({
    ...h,
    coded: /^[A-Z]{3}$/.test(text.slice(h.index, h.end)),
    terminal: /^\s*\(T\s?(\d)\)/.exec(text.slice(h.end))?.[1],
  }));
  const beforeSeats = stops.filter((h) => seats === -1 || h.index < seats);
  const named = (list: typeof stops) => list.filter((h) => !h.coded);
  const table = [named(stops), named(beforeSeats), beforeSeats.filter((h) => h.coded), beforeSeats].find((list) => list.length === 2 * n) ?? [];
  // Read by columns, both From cities come before either To city; read by
  // rows, each flight's two cities come together.
  const byColumn = n > 1 && rows.every((r) => r.lands.index > rows[n - 1].departs.index);
  const stop = (i: number, to: boolean) => (table.length !== 2 * n ? undefined : byColumn ? table[to ? n + i : i] : table[2 * i + (to ? 1 : 0)]);

  // The flights are listed in order. A year that couldn't be read is the
  // one that keeps them so: 24 Sep before 10 Jan 2027 is in 2026.
  const dated: (Day | undefined)[] = [];
  let next: Day | undefined;
  const key = (x: Day) => x.y! * 10000 + x.m * 100 + x.d;
  for (let i = n - 1; i >= 0; i--) {
    const { d, m, y } = days[i];
    if (!d || !validDay({ m, d })) continue;
    let day = withYear({ d, m, y }, today);
    if (!y && next) {
      day = { d, m, y: next.y };
      if (key(day) > key(next)) day.y = next.y! - 1;
    }
    dated[i] = next = day;
  }

  return rows.map((row, i) => {
    const from = stop(i, false);
    const to = stop(i, true);
    const f: FlightDetails = {};
    if (dated[i]) f.departure = local(dated[i]!, row.departs.value);
    // With a number missing, there's no telling whose the others are.
    if (numbers.length === n) f.flightNumber = numbers[i];
    if (from) f.from = from.airport;
    if (to) f.to = to.airport;
    if (from?.terminal) f.terminal = `T${from.terminal}`;
    if (f.departure) f.arrival = arrivalAfter(f.departure, row.lands.value, undefined, undefined, { from: f.from?.timeZone, to: f.to?.timeZone });
    return f;
  });
}

/** Sorts 3n times into n departures, their bag drop closings and landings. */
function bagDropTimes(times: Found<string>[], n: number): { departs: Found<string>; lands: Found<string> }[] | undefined {
  const fits: { departs: Found<string>; lands: Found<string> }[][] = [];
  for (const gap of [60, 75]) {
    for (const departs of choose(times, n)) {
      const rest = times.filter((t) => !departs.includes(t));
      const closes = departs.map((d) => {
        const at = rest.findIndex((t) => minutesUntil(t.value, d.value) === gap);
        return at === -1 ? undefined : rest.splice(at, 1)[0];
      });
      if (closes.includes(undefined)) continue;
      const rows = departs.map((d, i) => ({ departs: d, lands: rest[i] }));
      if (rows.every((r) => minutesUntil(r.departs.value, r.lands.value) >= 30 && minutesUntil(r.departs.value, r.lands.value) <= 12 * 60)) fits.push(rows);
    }
  }
  return fits.length === 1 ? fits[0] : undefined;
}

/**
 * When the booking was made, not when anyone flies: "30 Oct 26 11:12:20
 * (UTC)". Times with seconds are always timestamps like this one.
 */
function dropTimestamps(text: string): string {
  return text
    .replace(new RegExp(`\\b\\d{1,2}[\\s\\-]*${MONTH}[\\s,\\-]*\\d{2,4}\\s+\\d{1,2}:\\d{2}:\\d{2}(?:\\s*\\(UTC\\))?`, 'gi'), ' ')
    .replace(/\b\d{1,2}:\d{2}:\d{2}\b(?:\s*\(UTC\))?/g, ' ');
}

/**
 * When the booking was made, not when anyone flies: "Booked on : 18-Nov-2026
 * 19:21 HRs" would otherwise be read as the departure.
 */
function dropBookedOn(text: string): string {
  return text.replace(
    /\b(?:booked\s+on|booking\s+date|date\s+of\s+(?:booking|issue)|issued?\s+on|issue\s+date|ticketed\s+on)\b[^\n]*/gi,
    (m) => {
      // Blank out the label, its date and a time right after that date:
      // nothing further, as a departure can follow on the same line.
      const date = findDates(m).find((d) => d.index < 25);
      if (!date) return m;
      const time = /^\s*,?\s*(?:at\s+)?\d{1,2}[:.]\d{2}(?:\s*(?:hrs|[ap]\.?m\.?))?\b/i.exec(m.slice(date.end));
      const end = date.end + (time ? time[0].length : 0);
      return ' '.repeat(end) + m.slice(end);
    },
  );
}

/**
 * The small print after an itinerary ("Points to remember", "Terms and
 * conditions") mentions other places and dates: "travel to and from Dubai".
 * Cut each such section, up to the next flight with a date (a later page's
 * itinerary), once a flight number has come before it.
 */
function dropFinePrint(text: string): string {
  const heading = /\n[^\n]*\b(?:points\s+to\s+remember|terms\s+(?:and|&)\s+conditions|important\s+(?:information|notes?|instructions)|fare\s+rules)\b/gi;
  let out = '';
  let from = 0;
  for (const m of text.matchAll(heading)) {
    if (m.index < from || !findFlightNumber(text.slice(0, m.index))) continue;
    out += text.slice(from, m.index) + '\n';
    from = nextItinerary(text, m.index + m[0].length) ?? text.length;
  }
  return out + text.slice(from);
}

/** Where the next flight number with a date close by starts its line. */
function nextItinerary(text: string, after: number): number | undefined {
  for (const m of text.slice(after).matchAll(/\b([A-Z]{2}|[A-Z]\d|\d[A-Z])(?:\s?-\s?|\s?)(\d{1,4})\b/g)) {
    if (/^(AM|PM|NO|TO|OF|ON|AT|IN|BY)$/.test(m[1]) || (/\d/.test(m[1]) && !DIGIT_AIRLINES.has(m[1]))) continue;
    const at = after + m.index;
    const start = text.lastIndexOf('\n', at) + 1;
    if (findDates(text.slice(start, at + 120)).length > 0) return start;
  }
  return undefined;
}

function findCheckout(text: string, today: Date): LocalDateTime | undefined {
  const m = /check[\s-]?out/i.exec(text);
  if (!m) return undefined;
  const after = text.slice(m.index, m.index + 160);
  const dates = findDates(after);
  // A table with "Check-in  Check-out" headings, then both dates: the later one.
  const table = /check[\s-]?in\W{0,30}$/i.test(text.slice(Math.max(0, m.index - 40), m.index)) && dates.length >= 2;
  const date = table ? dates[1] : dates[0];
  if (!date) return undefined;
  // "Check-out: Sun 21 Feb 2027, until 11:00"; most hotels say 11:00 or 12:00.
  const time = findTimes(after.slice(date.end)).find((t) => t.index < 60)?.value ?? '11:00';
  return local(withYear(date.value, today), time);
}

/**
 * Reads flight and hotel details out of the text found on a screenshot.
 * Text comes from on-device OCR, so lines may be out of order or split.
 */
export function parseTicketText(blocks: string[], today: Date = new Date()): TicketDetails {
  const text = dropBookedOn(dropTimestamps(fixOcrDigits(blocks.join('\n'))));
  const flightText = dropFinePrint(text).replace(/check[\s-]?out[\s\S]*$/i, '');

  // A booking with an outbound and a return flight lists two flight numbers.
  // Read each part on its own, then take the earliest as the outbound.
  const table = bagDropFlights(flightText, today);
  const flights = (table ?? columnFlights(flightText, today) ?? splitByFlight(flightText).map((part) => parseFlight(part, today)))
    .filter((f): f is FlightDetails => !!f.departure)
    .sort((a, b) => (a.departure! < b.departure! ? -1 : 1));

  const details: TicketDetails = flights.length >= 2 ? groupFlights(flights) : table ? { ...flights[0] } : fixDirection({ ...parseFlight(flightText, today) }, flightText);
  dropLongLanding(details);

  const checkout = findCheckout(text, today);
  if (checkout) details.checkout = checkout;
  return details;
}

/**
 * No flight within India takes over five hours: a landing later than that
 * is some other flight's time. Better none than a wrong one.
 */
function dropLongLanding(d: TicketDetails): void {
  if (!d.connections && d.departure && d.arrival && d.from?.country === 'IN' && d.to?.country === 'IN' && hoursBetween(d.departure, d.arrival) > 5) delete d.arrival;
}

/**
 * The phone can read a booking's two halves in either order, so a single
 * flight can come out the wrong way round: Heathrow 07:05 first, then
 * Mumbai 02:15. Two things on the ticket settle it:
 * - "Mumbai to London" next to the flight number names the direction;
 * - a stated duration ("10 hours 20") or plain sense (landing before take-off)
 *   shows when the two times were swapped.
 */
export function fixDirection(d: TicketDetails, text: string): TicketDetails {
  const out = { ...d };
  // "Departs:" and "Arrives:" each with their own airport and time, in
  // whichever order the phone read them.
  const sections = labelledSections(text);
  if (sections) {
    const { dep, arr } = sections;
    // A section may name only a city: keep an airport the ticket already gave
    // by its code (LGW, not London's first airport).
    const known = (a: Airport) => [d.from, d.to].find((x) => x?.city === a.city) ?? a;
    if (dep.airport && arr.airport && dep.airport.city !== arr.airport.city) [out.from, out.to] = [known(dep.airport), known(arr.airport)];
  }
  // Direction: "<city> to <city>" within a line or two of the flight number.
  const fn = out.flightNumber ? /^([A-Z0-9]{2})(\d+)$/.exec(out.flightNumber) : null;
  const near = fn ? text.search(new RegExp(`\\b${fn[1]}\\s?-?\\s?${fn[2]}\\b`)) : -1;
  if (out.from && out.to && near !== -1) {
    const window = text.slice(near, near + 80);
    for (const m of window.matchAll(/\bto\b/gi)) {
      const before = airportHits(window.slice(0, m.index)).pop()?.airport;
      const after = airportHits(window.slice(m.index + 2))[0]?.airport;
      if (!before || !after) continue;
      if (before.city === out.to.city && after.city === out.from.city) [out.from, out.to] = [out.to, out.from];
      break;
    }
  }
  if (!out.departure) return out;
  const zones = { from: out.from?.timeZone, to: out.to?.timeZone };
  const setTimes = (depart: string, land?: string) => {
    out.departure = out.departure!.slice(0, 11) + depart;
    if (land) out.arrival = out.arrival ? out.arrival.slice(0, 11) + land : arrivalAfter(out.departure, land, undefined, undefined, zones);
  };
  // Times: the one under "Departs:" and the one under "Arrives:".
  const dep = sections?.dep.time;
  const arr = sections?.arr.time;
  if (dep && dep !== arr) setTimes(dep, arr);
  else if (out.from && out.to) {
    // No labels: each time belongs to the airport printed nearest to it.
    const pair = timesByAirport(text, out.from, out.to);
    if (pair) setTimes(pair.depart, pair.land);
    else {
      // Only one time could be read, printed by the destination: it's the
      // landing. With the flight's stated length, take-off is that much before.
      const only = loneTime(text, out.from, out.to);
      const stated = statedDuration(text);
      if (only && only.city === out.to.city && stated) {
        const lands = zonedToInstant(out.departure.slice(0, 11) + only.value, out.to.timeZone);
        out.departure = instantToZoned(new Date(lands.getTime() - stated * 60000), out.from.timeZone);
        out.arrival = instantToZoned(lands, out.to.timeZone);
      }
    }
  }
  // Then check take-off against landing, each in its airport's own time.
  if (out.arrival && out.from && out.to) {
    const minutes = (a: LocalDateTime, b: LocalDateTime) =>
      (zonedToInstant(b, out.to!.timeZone).getTime() - zonedToInstant(a, out.from!.timeZone).getTime()) / 60000;
    const swapped = { departure: out.departure!.slice(0, 11) + out.arrival.slice(11), arrival: out.arrival.slice(0, 11) + out.departure!.slice(11) };
    const now = minutes(out.departure!, out.arrival);
    const then = minutes(swapped.departure, swapped.arrival);
    const stated = statedDuration(text);
    const fits = (m: number) => m > 0 && m < 20 * 60;
    const better = stated ? Math.abs(then - stated) <= 30 && Math.abs(now - stated) > 60 : !fits(now) && fits(then);
    if (better) Object.assign(out, swapped);
  }
  return out;
}

/**
 * With exactly two times on the ticket, the one printed nearest the
 * departure airport is take-off and the other is landing.
 */
function flightTimes(text: string, from: Airport, to: Airport) {
  const dates = findDates(text);
  const times = findTimes(text).filter(
    (t) => !dates.some((f) => t.index < f.end && t.end > f.index) && !/board|gate|check[\s-]?in|clos|duration|flight\s*time|journey|travel\s*time/i.test(lineAt(text, t.index)),
  );
  const hits = airportHits(text).filter((h) => h.airport.city === from.city || h.airport.city === to.city);
  const nearest = (t: Found<string>) => {
    let best: { city: string; gap: number } | undefined;
    for (const h of hits) {
      const gap = t.index >= h.end ? t.index - h.end : h.index - t.end;
      if (!best || gap < best.gap) best = { city: h.airport.city, gap };
    }
    return best?.city;
  };
  return { times, values: [...new Set(times.map((t) => t.value))], nearest };
}

/** The only time on the ticket, and the city it's printed nearest to. */
function loneTime(text: string, from: Airport, to: Airport): { value: string; city: string } | undefined {
  const { times, values, nearest } = flightTimes(text, from, to);
  if (values.length !== 1) return undefined;
  // A time labelled as the departure stays the departure.
  if (times.some((t) => /depart|take[\s-]?off|\bstd\b|\betd\b/i.test(lineAt(text, t.index)))) return undefined;
  const cities = new Set(times.map(nearest));
  const city = [...cities][0];
  return cities.size === 1 && city ? { value: values[0], city } : undefined;
}

function timesByAirport(text: string, from: Airport, to: Airport): { depart: string; land: string } | undefined {
  const { times, values, nearest } = flightTimes(text, from, to);
  if (values.length !== 2) return undefined;
  const owner = new Map(values.map((v) => [v, new Set(times.filter((t) => t.value === v).map(nearest))]));
  const [a, b] = values;
  const only = (v: string, city: string) => owner.get(v)!.size === 1 && owner.get(v)!.has(city);
  if (only(a, from.city) && only(b, to.city)) return { depart: a, land: b };
  if (only(b, from.city) && only(a, to.city)) return { depart: b, land: a };
  return undefined;
}

/** The first airport and time after "Departs" and after "Arrives", each up to the other label. */
function labelledSections(text: string): { dep: { airport?: Airport; time?: string }; arr: { airport?: Airport; time?: string } } | undefined {
  const depAt = /\bdepart(?:s|ure|ing)?\b\s*:/i.exec(text);
  const arrAt = /\barriv(?:es|al|ing)?\b\s*:/i.exec(text);
  if (!depAt || !arrAt) return undefined;
  const part = (at: RegExpExecArray, other: RegExpExecArray) => {
    const start = at.index + at[0].length;
    const end = other.index > start ? Math.min(other.index, start + 150) : start + 150;
    const body = text.slice(start, end);
    const dates = findDates(body);
    const time = findTimes(body).find(
      (t) => !dates.some((f) => t.index < f.end && t.end > f.index) && !/board|gate|check[\s-]?in|clos/i.test(lineAt(body, t.index)),
    )?.value;
    return { airport: airportHits(body)[0]?.airport, time };
  };
  return { dep: part(depAt, arrAt), arr: part(arrAt, depAt) };
}

/**
 * The flight's own duration, "Duration: 10 hours 20 minutes", "Flight time
 * 2h 05m", in minutes: only right after such a label, so "check in 2 hours
 * before departure" never counts.
 */
function statedDuration(text: string): number | undefined {
  const label = /\b(?:duration|flight\s+time|journey\s+time|travel\s+time)\b/i.exec(text);
  if (!label) return undefined;
  const after = text.slice(label.index + label[0].length, label.index + label[0].length + 60);
  const m = /\b(\d{1,2})\s*(?:hours?|hrs?|h)\b\.?\s*(?:(\d{1,2})\s*(?:minutes?|mins?|m)?\b)?/i.exec(after);
  if (!m || /before|check[\s-]?in|board/i.test(after.slice(0, m.index + m[0].length + 20))) return undefined;
  const total = Number(m[1]) * 60 + Number(m[2] ?? 0);
  return total >= 30 && total <= 20 * 60 ? total : undefined;
}

/**
 * Several flights, in departure order, sorted into the way there (with its
 * connections) and the way home (with its own).
 */
export function groupFlights(flights: FlightDetails[]): TicketDetails {
  const details: TicketDetails = {};
  // Connections leave within a day of the flight before; the flight home
  // is the first one after a longer gap, and only counts if the booking
  // ends back where it started (LHR → DXB → BOM is one way, not a return).
  const gap = flights.findIndex((f, i) => i > 0 && hoursBetween(flights[i - 1].departure!, f.departure!) >= 24);
  const outbound = gap === -1 ? flights : flights.slice(0, gap);
  const last = flights[flights.length - 1];
  const endsHome = !last.to || !flights[0].from || last.to.city === flights[0].from.city;
  Object.assign(details, flights[0]);
  // Name the trip after the final stop, not the connecting airport.
  const arrival = outbound[outbound.length - 1].to;
  if (arrival) details.to = arrival;
  if (outbound.length > 1) details.connections = outbound.slice(1);
  if (gap !== -1 && endsHome) {
    // The way home, with the flights it connects to that day.
    const home = flights.slice(gap);
    const end = home.findIndex((f, i) => i > 0 && hoursBetween(home[i - 1].departure!, f.departure!) >= 24);
    const legs = end === -1 ? home : home.slice(0, end);
    details.returnFlight = { ...legs[0], ...(legs.length > 1 && { to: legs[legs.length - 1].to ?? legs[0].to, connections: legs.slice(1) }) };
  }
  return details;
}

function hoursBetween(a: LocalDateTime, b: LocalDateTime): number {
  return (Date.parse(`${b}:00Z`) - Date.parse(`${a}:00Z`)) / 36e5;
}

/** One flight's worth of details. */
export interface FlightDetails {
  flightNumber?: string;
  from?: Airport;
  to?: Airport;
  departure?: LocalDateTime;
  /** When it lands, in the arrival airport's time, if the ticket says. */
  arrival?: LocalDateTime;
  terminal?: string;
}

/**
 * A landing time with no date of its own: the first day on which it comes
 * after take-off, judged in each airport's own time zone when we know them,
 * so a flight west that lands "earlier" on the clock stays on the same day.
 */
function arrivalAfter(
  departure: LocalDateTime,
  time: string,
  day?: Day,
  today?: Date,
  zones?: { from?: string; to?: string },
): LocalDateTime {
  if (day && today) return local(withYear(day, today), time);
  const date = departure.slice(0, 10);
  const shift = (n: number) => {
    const d = new Date(`${date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return `${d.toISOString().slice(0, 10)}T${time}`;
  };
  if (zones?.from && zones.to) {
    const off = zonedToInstant(departure, zones.from).getTime();
    for (const n of [-1, 0, 1, 2]) {
      const at = zonedToInstant(shift(n), zones.to).getTime();
      // Flights take under a day; the first landing after take-off.
      if (at > off) return shift(n);
    }
  }
  return time >= departure.slice(11, 16) ? shift(0) : shift(1);
}

/** Airline codes that contain a digit: IndiGo, Go First, AirAsia India, easyJet, Wizz, JetBlue, Frontier, Cebu, Jet. */
// 9I Alliance Air, S5 Star Air, S9 Flybig, G9/3L Air Arabia, J9 Jazeera.
const DIGIT_AIRLINES = new Set(['6E', 'G8', 'I5', 'U2', 'W6', 'B6', 'F9', '5J', '9W', '9I', 'S5', 'S9', 'G9', '3L', 'J9']);

/**
 * Splits text at each distinct flight number ("BA137 … BA138 …"). Returns
 * the whole text when there's one flight or none.
 */
function splitByFlight(text: string): string[] {
  const seen = new Set<string>();
  const starts: number[] = [];
  for (const m of text.matchAll(/\b([A-Z]{2}|[A-Z0-9]{2})(?:\s?-\s?|\s?)(\d{1,4})\b/g)) {
    const code = `${m[1]}${m[2]}`;
    // Airline codes with a digit ("6E" IndiGo) only from a known list, so
    // "T1 06:10" (terminal 1) isn't read as a flight.
    if (/\d/.test(m[1]) && !DIGIT_AIRLINES.has(m[1])) continue;
    if (/^(AM|PM|NO|TO|OF|ON|AT|IN|BY)$/.test(m[1]) || seen.has(code)) continue;
    seen.add(code);
    starts.push(m.index);
  }
  if (starts.length < 2) return [text];
  // Tables like IndiGo's put each flight's date, airport and time before its
  // flight number: then split at the dates instead, one per flight.
  const dates = findDates(text);
  const cuts = dates.length === starts.length && dates[0].index < starts[0] ? dates.map((d) => d.index) : starts;
  return cuts.map((start, i) => text.slice(i === 0 ? 0 : start, cuts[i + 1] ?? text.length));
}

/**
 * A time the ticket itself calls the departure: "Departure Time: 07:00",
 * "Dep. time 07:00". Boarding passes print the boarding time first, often
 * under a label on the line above (Akasa), so a labelled one wins.
 */
function labelledDeparture(text: string): Found<string> | undefined {
  const label = /\b(?:departure|dep\.?)\s*time\b\s*[:\-]?\s*/i.exec(text);
  if (!label) return undefined;
  const start = label.index + label[0].length;
  const t = findTimes(text.slice(start, start + 14))[0];
  return t && t.index === 0 ? { ...t, index: t.index + start, end: t.end + start } : undefined;
}

function parseFlight(flightText: string, today: Date): FlightDetails {
  const details: FlightDetails = {};
  const airports = findAirports(flightText);
  if (airports[0]) details.from = airports[0];
  if (airports[1]) details.to = airports[1];

  // Departure: the first date, then the first time after it that isn't a
  // boarding, gate or arrival time. Look at the part before "Arrives" first.
  const date = findDates(flightText)[0];
  if (date) {
    const arrives = flightText.search(/\barriv/i);
    // "19.02.2027" also looks like the time 19:02, so skip times inside a date.
    const dates = findDates(flightText);
    const insideDate = (t: Found<string>) => dates.some((f) => t.index < f.end && t.end > f.index);
    const candidates = findTimes(flightText).filter(
      (t) => t.index >= date.index - 40 && !insideDate(t) && !NOT_DEPARTURE.test(labelAt(flightText, t.index)),
    );
    const time =
      labelledDeparture(flightText) ??
      candidates.find((t) => arrives === -1 || t.index < arrives || arrives < date.index) ??
      candidates[0];
    const isFlight = time && (airports.length > 0 || /flight|depart|boarding|gate|seat/i.test(flightText));
    if (isFlight) {
      details.departure = local(withYear(date.value, today), time.value);
      // Landing: the next time after take-off that isn't boarding, a gate or
      // check-in, with its own date when one sits just before it.
      const after = findTimes(flightText).filter(
        (t) =>
          t.index > time.index &&
          t.value !== time.value &&
          !insideDate(t) &&
          !/board|gate|check[\s-]?in|clos|depart|duration/i.test(labelAt(flightText, t.index)),
      )[0];
      if (after) {
        const day = dates.filter((d) => d.index > time.index && d.end <= after.index).pop();
        details.arrival = arrivalAfter(details.departure, after.value, day?.value, today, { from: details.from?.timeZone, to: details.to?.timeZone });
      }
    }
  }
  if (details.departure) {
    details.flightNumber = findFlightNumber(flightText);
    // The first terminal named is where it leaves from: "Delhi (T1)",
    // "Terminal 5", "Terminal: T-2". Not one at the destination, as in
    // "Pantnagar 13:20 … Delhi (T1)".
    const toCity = details.to?.city.toLowerCase();
    for (const t of flightText.matchAll(/(\S+)\s*\(T\s?(\d)\)|\bTerminal\s*:?\s*(?:T\s?-?\s?)?(\d)\b/gi)) {
      if (t[1] && toCity && toCity.split(/\s+/).pop() === t[1].toLowerCase()) continue;
      details.terminal = `T${t[2] ?? t[3]}`;
      break;
    }
  }
  return details;
}

/** True when there's enough to plan a trip around. */
export function hasTripDetails(d: TicketDetails): boolean {
  return !!(d.departure || d.checkout);
}

/** "London in February", or a plainer name when we don't know the city. */
export function suggestTripName(d: TicketDetails): string {
  const when = d.departure ?? d.checkout;
  const month = when
    ? new Date(Number(when.slice(0, 4)), Number(when.slice(5, 7)) - 1, 1).toLocaleString('en-GB', { month: 'long' })
    : '';
  if (d.to) return month ? `${d.to.city} in ${month}` : d.to.city;
  if (d.flightNumber) return `Flight ${d.flightNumber}`;
  return month ? `Trip in ${month}` : 'My trip';
}

/** One line for the user, e.g. "BA138 · BOM → LHR · Fri 19 Feb, 02:15". */
export function describeTicket(d: TicketDetails, formatDay: (local: LocalDateTime) => string): string {
  const parts: string[] = [];
  if (d.flightNumber) parts.push(d.flightNumber);
  if (d.from && d.to) parts.push(`${d.from.code} → ${d.to.code}`);
  else if (d.from) parts.push(`from ${d.from.code}`);
  if (d.departure) parts.push(`${formatDay(d.departure)}, ${d.departure.slice(11)}`);
  if (d.returnFlight?.departure)
    parts.push(`home ${d.returnFlight.flightNumber ?? ''} ${formatDay(d.returnFlight.departure)}, ${d.returnFlight.departure.slice(11)}`.replace('  ', ' '));
  if (d.checkout) parts.push(`checkout ${formatDay(d.checkout)}, ${d.checkout.slice(11)}`);
  return parts.join(' · ');
}
