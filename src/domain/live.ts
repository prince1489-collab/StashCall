import { AIRPORTS } from './airports';
import { travellers, tripFor } from './people';
import { mapStopFlights } from './stops';
import { addMinutes, instantToZoned, timeLabel, zonedToInstant } from './time';
import type { Connection, FlightLeg, FlightLive, LiveChecked, Person, Trip } from './types';

/**
 * Live flight status: which of a trip's flights to check and when, how a
 * delay moves the day's plan, and what to tell people when something
 * changes. Pure functions; the checking itself is in src/live.
 */

/** "6E2008@2026-12-06": a flight number on its scheduled local departure day. */
export const liveKey = (flight: string, localDeparture: string) => `${flight}@${localDeparture.slice(0, 10)}`;

/** One flight someone on the trip takes. */
export interface TrackedFlight {
  key: string;
  flight: string;
  /** Local departure day, as the flight-status service wants it. */
  date: string;
  departs: Date;
  lands?: Date;
  from?: string;
  to?: string;
  /** Ids of the people on it. Empty when the household has no people yet. */
  people: string[];
}

const zoneOf = (code: string | undefined, fallback: string) => (code && AIRPORTS[code]?.timeZone) || fallback;

function at(local: string | undefined, zone: string): Date | undefined {
  if (!local) return undefined;
  try {
    return zonedToInstant(local, zone);
  } catch {
    return undefined;
  }
}

/** Each flight of one journey: the first leg, then its connections. */
function journeyFlights(f: FlightLeg): Omit<TrackedFlight, 'people' | 'key'>[] {
  const out: Omit<TrackedFlight, 'people' | 'key'>[] = [];
  const conns = f.connections ?? [];
  const destZone = zoneOf(f.destination, f.timeZone);
  if (f.flightNumber) {
    const firstTo = conns[0]?.airport ?? f.destination;
    const lands = conns.length > 0 ? at(f.arrives, conns[0].timeZone) : at(f.lands, destZone);
    const departs = at(f.departure, f.timeZone);
    if (departs) out.push({ flight: f.flightNumber, date: f.departure.slice(0, 10), departs, lands, from: f.airport, to: firstTo });
  }
  conns.forEach((c, i) => {
    if (!c.flightNumber) return;
    const last = i === conns.length - 1;
    const arrZone = last ? destZone : zoneOf(c.destination, conns[i + 1].timeZone);
    const lands = last ? (at(c.arrives, arrZone) ?? at(f.lands, destZone)) : at(c.arrives, arrZone);
    const departs = at(c.departure, c.timeZone);
    if (departs) out.push({ flight: c.flightNumber, date: c.departure.slice(0, 10), departs, lands, from: c.airport, to: c.destination ?? (last ? f.destination : undefined) });
  });
  return out;
}

/** Every flight anyone on the trip takes, each once, with who is on it. */
export function trackedFlights(trip: Trip, people: Person[]): TrackedFlight[] {
  const going = travellers(trip, people);
  const plans: { id?: string; plan: Trip }[] = going.length > 0 ? going.map((p) => ({ id: p.id, plan: tripFor(trip, p.id) })) : [{ plan: trip }];
  const out = new Map<string, TrackedFlight>();
  for (const { id, plan } of plans) {
    for (const leg of [plan.flight, ...(plan.stops ?? []).map((s) => s.flight), plan.returnFlight]) {
      if (!leg) continue;
      for (const f of journeyFlights(leg)) {
        const key = liveKey(f.flight, f.date);
        const had = out.get(key);
        if (had) {
          if (id && !had.people.includes(id)) had.people.push(id);
        } else out.set(key, { ...f, key, people: id ? [id] : [] });
      }
    }
  }
  return [...out.values()].sort((a, b) => a.departs.getTime() - b.departs.getTime());
}

const MIN = 60000;
const HOUR = 60 * MIN;

/**
 * How often to check a flight now, or null when there's no point: from a
 * day before it leaves until an hour after it lands, more often as it gets
 * close. Few checks far out keeps within a free plan's monthly allowance.
 */
export function checkEvery(f: TrackedFlight, live: FlightLive | undefined, now: Date): number | null {
  if (live && (live.status === 'landed' || live.status === 'cancelled')) return null;
  const departs = live?.departs ? new Date(live.departs) : f.departs;
  const lands = live?.lands ? new Date(live.lands) : (f.lands ?? addMinutes(departs, 4 * 60));
  const t = now.getTime();
  if (t < f.departs.getTime() - 24 * HOUR || t > lands.getTime() + HOUR) return null;
  const toGo = departs.getTime() - t;
  if (toGo > 6 * HOUR) return 3 * HOUR;
  if (toGo > 2 * HOUR) return HOUR;
  if (toGo > 0) return 20 * MIN;
  // In the air: often near landing, for a connection or a pick-up.
  return lands.getTime() - t < 45 * MIN ? 15 * MIN : 30 * MIN;
}

/** The trip's flights due a check now. */
export function dueFlights(trip: Trip, people: Person[], now: Date): TrackedFlight[] {
  return trackedFlights(trip, people).filter((f) => {
    const live = trip.live?.[f.key];
    const every = checkEvery(f, live, now);
    if (every === null) return false;
    return !live || now.getTime() - new Date(live.checkedAt).getTime() >= every;
  });
}

/** Minutes between two ISO instants, or undefined. */
function minutesBetween(a?: string, b?: string): number | undefined {
  if (!a || !b) return undefined;
  const d = (new Date(a).getTime() - new Date(b).getTime()) / MIN;
  return Number.isFinite(d) ? Math.round(d) : undefined;
}

/** How late a flight leaves, in minutes: 0 when on time or early. */
export function departureLate(l: FlightLive | undefined): number {
  return Math.max(0, minutesBetween(l?.departs, l?.scheduledDeparts) ?? 0);
}

/** How late a flight will probably leave, judged from its landing, while there's no new departure time: 0 otherwise. */
export function likelyLate(l: FlightLive | undefined): number {
  if (departureLate(l) >= NOTICEABLE) return 0;
  return Math.max(0, minutesBetween(l?.likelyDeparts, l?.scheduledDeparts) ?? 0);
}

/** How far a landing has moved, in minutes: negative when early. */
export function arrivalShift(l: FlightLive | undefined): number | undefined {
  return minutesBetween(l?.lands, l?.scheduledLands);
}

const shift = (local: string | undefined, zone: string, minutes: number) => {
  const t = at(local, zone);
  return t && minutes ? instantToZoned(addMinutes(t, minutes), zone) : local;
};

const STATUS_WORD: Partial<Record<FlightLive['status'], string>> = {
  cancelled: 'Cancelled',
  diverted: 'Diverted',
  boarding: 'Boarding',
  departed: 'In the air',
  landed: 'Landed',
};

/** The word to show for a flight's live status, if any: "Delayed" only while there's no new time to show instead. */
function statusWord(l: FlightLive, late: number): string | undefined {
  const likely = l.status === 'scheduled' || l.status === 'delayed' ? likelyLate(l) : 0;
  if (likely >= 10) return `Likely about ${mins(likely)} late, no new time yet`;
  if (l.status === 'delayed') return late >= NOTICEABLE ? undefined : 'Delayed, no new time yet';
  return STATUS_WORD[l.status];
}

/** Delays under five minutes aren't worth moving anyone's plan for. */
const NOTICEABLE = 5;
/** A delayed flight can be brought forward again, so home steps keep this much spare. */
const SPARE = 15;

/** When it was checked and how far to trust it, for the Live line. */
function checkedOf(l: FlightLive, late: number): LiveChecked {
  const out: LiveChecked = { at: l.checkedAt, known: l.status !== 'unknown' };
  if (l.updatedAt) out.updatedAt = l.updatedAt;
  // A delay shown from a guess says so; otherwise the departure time's own source.
  const basis = late < NOTICEABLE && (l.status === 'scheduled' || l.status === 'delayed') && likelyLate(l) >= 10 ? 'estimate' : l.departsBasis;
  if (basis) out.basis = basis;
  if (l.liveFeed === false) out.timetableOnly = true;
  return out;
}

const BASIS_WORD: Record<NonNullable<LiveChecked['basis']>, string> = {
  actual: 'actual time',
  airline: "airline's new time",
  estimate: 'estimate',
  timetable: 'timetable',
};

/** Info older than this, near take-off, may be behind the airline. */
const STALE_MINUTES = 45;

/**
 * The Live line under a flight, honest about what it rests on: the status,
 * where the time came from, how old the service's information is, and a
 * warning when it may be behind. `clock` formats an instant for this phone.
 */
export function liveLine(
  x: { late?: number; liveStatus?: string; liveChecked?: LiveChecked; departure: string },
  departs: Date | undefined,
  now: Date,
  clock: (iso: string) => string,
): { text: string; stale: boolean } | undefined {
  const c = x.liveChecked;
  if (!c) return undefined;
  if (!c.known) return { text: `Live: no news yet · checked ${clock(c.at)}`, stale: false };
  const status = [x.liveStatus, x.late ? `${x.late} min late` : undefined].filter(Boolean).join(', ') || 'on time';
  // The source matters when it says something about timing.
  const basis = c.basis && (x.late || c.basis === 'estimate' || c.basis === 'actual') ? ` (${BASIS_WORD[c.basis]})` : '';
  const ageMin = c.updatedAt ? (now.getTime() - Date.parse(c.updatedAt)) / 60000 : undefined;
  const fresh = c.updatedAt && ageMin !== undefined && ageMin >= 0 ? ` · info from ${clock(c.updatedAt)}` : '';
  // Near take-off (from 3 h before until it's known to have left), old
  // information may be behind. Past the planned time with no word that it
  // left, it's least sure of all; after 6 h it stops warning.
  const near = departs ? departs.getTime() - now.getTime() < 3 * 3600_000 && now.getTime() - departs.getTime() < 6 * 3600_000 : false;
  const settled = /landed|cancelled|diverted|departed/i.test(x.liveStatus ?? '') || c.basis === 'actual';
  const stale = near && !settled && (c.timetableOnly || (ageMin !== undefined && ageMin > STALE_MINUTES));
  const tail = stale ? (c.timetableOnly ? ' · timetable only, check the airline app' : ' · may be behind, check the airline app') : '';
  return { text: `Live: ${status}${basis}${fresh} · checked ${clock(c.at)}${tail}`, stale };
}

function liveLeg(f: FlightLeg, live: Record<string, FlightLive>): FlightLeg {
  const conns = f.connections ?? [];
  const destZone = zoneOf(f.destination, f.timeZone);
  const out: FlightLeg = { ...f };
  if (f.flightNumber) {
    const l = live[liveKey(f.flightNumber, f.departure)];
    if (l) {
      const late = departureLate(l);
      const arr = arrivalShift(l) ?? (late >= NOTICEABLE ? late : 0);
      if (late >= NOTICEABLE) {
        out.departure = shift(f.departure, f.timeZone, late)!;
        // Leave home a little earlier than the delay alone says.
        out.bufferMinutes = f.bufferMinutes + Math.min(SPARE, late);
        out.late = late;
      }
      if (Math.abs(arr) >= NOTICEABLE) {
        if (conns.length > 0) out.arrives = shift(f.arrives, conns[0].timeZone, arr);
        else out.lands = shift(f.lands, destZone, arr);
      }
      if (l.terminal) out.terminal = l.terminal;
      if (conns.length === 0 && l.arrivalTerminal) out.arrivalTerminal = l.arrivalTerminal;
      out.liveStatus = statusWord(l, late);
      out.liveChecked = checkedOf(l, late);
    }
  }
  if (conns.length > 0) {
    out.connections = conns.map((c, i): Connection => {
      if (!c.flightNumber) return c;
      const l = live[liveKey(c.flightNumber, c.departure)];
      if (!l) return c;
      const last = i === conns.length - 1;
      const late = departureLate(l);
      const arr = arrivalShift(l) ?? (late >= NOTICEABLE ? late : 0);
      const next: Connection = { ...c };
      if (late >= NOTICEABLE) {
        next.departure = shift(c.departure, c.timeZone, late)!;
        next.late = late;
      }
      if (Math.abs(arr) >= NOTICEABLE) {
        const arrZone = last ? destZone : zoneOf(c.destination, conns[i + 1].timeZone);
        if (c.arrives) next.arrives = shift(c.arrives, arrZone, arr);
        if (last && f.lands) out.lands = shift(f.lands, destZone, arr);
      }
      if (l.terminal) next.terminal = l.terminal;
      if (last && l.arrivalTerminal) out.arrivalTerminal = l.arrivalTerminal;
      next.liveStatus = statusWord(l, late);
      next.liveChecked = checkedOf(l, late);
      return next;
    });
  }
  return out;
}

/**
 * The trip with its flights' live times: a late flight moves its departure,
 * the wake-up and leave-home steps before it (keeping 15 minutes spare in
 * case it's brought forward), and the landing and ride after it. For
 * showing and reminding only; never saved over the trip.
 */
export function withLive<T extends Pick<Trip, 'flight' | 'returnFlight' | 'stops' | 'live'>>(trip: T): T {
  const live = trip.live;
  if (!live || Object.keys(live).length === 0) return trip;
  return {
    ...mapStopFlights(trip, (f) => liveLeg(f, live)),
    ...(trip.flight && { flight: liveLeg(trip.flight, live) }),
    ...(trip.returnFlight && { returnFlight: liveLeg(trip.returnFlight, live) }),
  };
}

/** One person's plan as it stands now: their own flights, with live times. */
export function livePlan(trip: Trip, personId?: string): Trip {
  return withLive(tripFor(trip, personId));
}

const cityOf = (code?: string) => (code ? (AIRPORTS[code]?.city ?? code) : undefined);

function mins(m: number): string {
  if (m < 60) return `${m} min`;
  return m % 60 === 0 ? `${m / 60} h` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

/** "Your flight", "Bajrang's flight", "Your and Bajrang's flight". */
function whose(ids: string[], people: Person[], meId: string | undefined): string {
  if (ids.length === 0) return 'Your flight';
  const names = ids.map((id) => (id === meId ? 'Your' : `${people.find((p) => p.id === id)?.name ?? 'Someone'}'s`));
  names.sort((a, b) => (a === 'Your' ? -1 : b === 'Your' ? 1 : 0));
  if (names.length === 1) return `${names[0]} flight`;
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1].replace(/^Your$/, 'your')} flight`;
}

/** A person's name as a sentence starts: "You" or "Bajrang". */
const subject = (id: string | undefined, people: Person[], meId: string | undefined) =>
  !id || id === meId ? 'You' : (people.find((p) => p.id === id)?.name ?? 'Someone');

/** Time to change planes: different terminals need longer. */
export function connectionNeeds(fromTerminal?: string, toTerminal?: string): number {
  return fromTerminal && toTerminal && fromTerminal !== toTerminal ? 75 : 45;
}

/** Each person's connections on a trip, with live times: where, how long, which flight. */
function connectionsOf(trip: Trip, people: Person[]) {
  const going = travellers(trip, people);
  // Keys come from the schedule: a delay past midnight mustn't change which day a flight is looked up under.
  const plans = going.length > 0 ? going.map((p) => ({ id: p.id as string | undefined, raw: tripFor(trip, p.id) })) : [{ id: undefined, raw: trip }];
  const out: { person?: string; key: string; inFlight: string; city?: string; gap: number; next: Connection; arrivalTerminal?: string }[] = [];
  for (const { id, raw } of plans) {
    const plan = withLive(raw);
    for (const [leg, rawLeg] of [
      [plan.flight, raw.flight],
      ...(plan.stops ?? []).map((s, i) => [s.flight, raw.stops?.[i]?.flight] as const),
      [plan.returnFlight, raw.returnFlight],
    ] as const) {
      const conns = leg?.connections ?? [];
      const rawConns = rawLeg?.connections ?? [];
      conns.forEach((c, i) => {
        const before = i === 0 ? leg!.arrives : conns[i - 1].arrives;
        const inFlight = i === 0 ? leg!.flightNumber : conns[i - 1].flightNumber;
        const landed = at(before, c.timeZone);
        const leaves = at(c.departure, c.timeZone);
        if (!landed || !leaves || !inFlight) return;
        const inDate = i === 0 ? rawLeg!.departure : rawConns[i - 1].departure;
        const key = liveKey(inFlight, inDate);
        out.push({
          person: id,
          key,
          inFlight,
          city: cityOf(c.airport),
          gap: Math.round((leaves.getTime() - landed.getTime()) / MIN),
          next: c,
          arrivalTerminal: trip.live?.[key]?.arrivalTerminal,
        });
      });
    }
  }
  return out;
}

/**
 * What to tell this phone after the trip's live status changed: a delay, a
 * cancellation, a gate or terminal change, a landing before a connection,
 * a connection getting tight. Compares the trip before and after, so each
 * change is told once whichever phone checked it.
 */
export function liveAlerts(before: Trip | undefined, after: Trip, people: Person[], meId: string | undefined): string[] {
  const out: string[] = [];
  const old = before?.live ?? {};
  const now = after.live ?? {};
  const flights = trackedFlights(after, people);
  for (const f of flights) {
    const l = now[f.key];
    const was = old[f.key];
    if (!l || l.checkedAt === was?.checkedAt) continue;
    const who = whose(f.people, people, meId);
    const mine = f.people.length === 0 || (!!meId && f.people.includes(meId));
    const zone = zoneOf(f.from, 'UTC');
    if (l.status === 'cancelled' && was?.status !== 'cancelled') {
      out.push(`${who} ${f.flight} is cancelled. Check with the airline for another flight.`);
      continue;
    }
    if (l.status === 'diverted' && was?.status !== 'diverted') out.push(`${who} ${f.flight} has been diverted.`);
    const late = departureLate(l);
    const wasLate = departureLate(was);
    // Told in steps of 15 minutes, so a delay creeping up 10 minutes at a time is still told.
    const step = (m: number) => Math.floor(m / 15);
    if (l.status !== 'departed' && l.status !== 'landed' && step(late) !== step(wasLate)) {
      const leaves = l.departs ? timeLabel(new Date(l.departs), zone) : undefined;
      out.push(
        late >= 15
          ? `${who} ${f.flight} is running ${mins(late)} late${leaves ? `, now leaving at ${leaves}` : ''}.`
          : `${who} ${f.flight} is back on time${leaves ? `, leaving at ${leaves}` : ''}.`,
      );
    }
    const likely = likelyLate(l);
    const wasLikely = likelyLate(was);
    if ((l.status === 'scheduled' || l.status === 'delayed') && likely >= 15 && step(likely) !== step(wasLikely) && wasLate < 15) {
      out.push(`${who} ${f.flight} will probably leave about ${mins(likely)} late. No new time from the airline yet, so keep to the plan.`);
    } else if (l.status === 'delayed' && was?.status !== 'delayed' && late < NOTICEABLE && wasLate < 15) out.push(`${who} ${f.flight} is delayed. No new time yet.`);
    if (mine && l.terminal && was?.terminal && l.terminal !== was.terminal) out.push(`${f.flight} now leaves from ${l.terminal}, not ${was.terminal}.`);
    if (mine && l.gate && l.gate !== was?.gate && l.status !== 'departed' && l.status !== 'landed') {
      out.push(was?.gate ? `Gate change for ${f.flight}: now gate ${l.gate}, not ${was.gate}.` : `${f.flight} leaves from gate ${l.gate}.`);
    }
    if (l.status === 'landed' && was?.status !== 'landed') {
      const conns = connectionsOf(after, people).filter((c) => c.key === f.key);
      const landedAt = l.lands ? ` at ${timeLabel(new Date(l.lands), zoneOf(f.to, zone))}` : '';
      if (conns.length > 0) {
        for (const c of conns) {
          const where = c.next.terminal ? ` from ${c.next.terminal}` : '';
          out.push(`${subject(c.person, people, meId)} landed in ${c.city ?? 'the connecting airport'}${landedAt}: ${mins(Math.max(0, c.gap))} to make ${c.next.flightNumber ?? 'the next flight'}${where}.`);
        }
      } else if (!mine) out.push(`${who.replace(/ flight$/, '').replace(/'s$/, '')} landed in ${cityOf(f.to) ?? 'their destination'}${landedAt}.`);
    }
  }
  // A connection that has become tight, told once as it crosses the line.
  const was = new Map(connectionsOf({ ...after, live: old }, people).map((c) => [`${c.person}|${c.key}`, c]));
  for (const c of connectionsOf(after, people)) {
    const need = connectionNeeds(c.arrivalTerminal, c.next.terminal);
    const prev = was.get(`${c.person}|${c.key}`);
    // Safe last time by last time's own needs: a terminal change can make the same gap tight.
    const wasSafe = !prev || prev.gap >= connectionNeeds(prev.arrivalTerminal, prev.next.terminal);
    if (c.gap < need && wasSafe && now[c.key]?.status !== 'landed') {
      const name = subject(c.person, people, meId);
      out.push(
        `Tight connection: ${name === 'You' ? 'you have' : `${name} has`} ${mins(Math.max(0, c.gap))} in ${c.city ?? 'the connecting airport'} for ${c.next.flightNumber ?? 'the next flight'}${c.next.terminal ? ` from ${c.next.terminal}` : ''}.`,
      );
    }
  }
  return [...new Set(out)];
}

/** Merges two phones' live status, flight by flight, newest check winning. */
export function mergeLive(a?: Record<string, FlightLive>, b?: Record<string, FlightLive>): Record<string, FlightLive> | undefined {
  if (!a) return b;
  if (!b) return a;
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) if (!out[k] || out[k].checkedAt < v.checkedAt) out[k] = v;
  return out;
}

/** Old live entries (a week after their day) dropped, so trips don't grow forever. */
export function pruneLive(live: Record<string, FlightLive> | undefined, now: Date): Record<string, FlightLive> | undefined {
  if (!live) return live;
  const keep = Object.entries(live).filter(([k]) => {
    const day = k.split('@')[1];
    return !day || new Date(`${day}T00:00:00Z`).getTime() > now.getTime() - 7 * 24 * HOUR;
  });
  return keep.length > 0 ? Object.fromEntries(keep) : undefined;
}
