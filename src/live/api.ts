import { ensureSignedIn, supabase } from '../sync/client';
import { AIRPORTS, type Airport } from '../domain/airports';
import type { FlightDetails } from '../domain/ticketParse';
import type { FlightLive, LiveStatus, TimeBasis } from '../domain/types';

/**
 * The two small functions on StashCall's Supabase server that hold the
 * flight-status and traffic keys (supabase/functions). Until they're set
 * up, every call quietly returns nothing and the app plans as before.
 */

/** Functions found not set up, so this run doesn't keep asking. */
const off = new Set<string>();

async function call<T>(name: string, body: Record<string, unknown>): Promise<T | undefined> {
  const sb = supabase();
  if (!sb || off.has(name)) return undefined;
  try {
    await ensureSignedIn(sb);
    const { data, error } = await sb.functions.invoke(name, { body });
    if (error) {
      // Not deployed yet (404) or no key saved yet (503): stop asking until the app restarts.
      const status = (error as { context?: { status?: number } }).context?.status;
      if (status === 404 || status === 503) off.add(name);
      return undefined;
    }
    return data as T;
  } catch {
    return undefined;
  }
}

const STATUSES: LiveStatus[] = ['scheduled', 'delayed', 'boarding', 'departed', 'landed', 'cancelled', 'diverted', 'unknown'];
const BASES: TimeBasis[] = ['actual', 'airline', 'estimate', 'timetable'];
const iso = (v: unknown) => (typeof v === 'string' && !Number.isNaN(new Date(v).getTime()) ? v : undefined);
const str = (v: unknown) => (typeof v === 'string' && v.length < 20 ? v : undefined);

/** One flight's live status, or undefined when it can't be had right now. */
export async function fetchFlight(flight: string, date: string, from: string | undefined, now: Date): Promise<FlightLive | undefined> {
  const r = await call<Record<string, unknown>>('flight-status', { flight, date, from });
  if (!r || r.found !== true) return r?.found === false ? { status: 'unknown', checkedAt: now.toISOString() } : undefined;
  const status = STATUSES.includes(r.status as LiveStatus) ? (r.status as LiveStatus) : 'unknown';
  const out: FlightLive = { status, checkedAt: now.toISOString() };
  for (const k of ['departs', 'likelyDeparts', 'lands', 'scheduledDeparts', 'scheduledLands'] as const) {
    const v = iso(r[k]);
    if (v) out[k] = v;
  }
  for (const k of ['terminal', 'gate', 'arrivalTerminal'] as const) {
    const v = str(r[k]);
    if (v) out[k] = v;
  }
  for (const k of ['departsBasis', 'landsBasis'] as const) {
    if (BASES.includes(r[k] as TimeBasis)) out[k] = r[k] as TimeBasis;
  }
  const updatedAt = iso(r.updatedAt);
  if (updatedAt) out.updatedAt = updatedAt;
  if (typeof r.liveFeed === 'boolean') out.liveFeed = r.liveFeed;
  return out;
}

/** Seconds to drive between two points with traffic now, or undefined. */
export async function fetchDrive(from: { lat: number; lng: number }, to: { lat: number; lng: number }): Promise<number | undefined> {
  const r = await call<{ found?: boolean; seconds?: number }>('drive-time', { from, to });
  return r?.found && typeof r.seconds === 'number' && r.seconds > 0 ? r.seconds : undefined;
}

/** The same for planning ahead, giving up after a few seconds so nobody waits on a bad signal. */
export function fetchDriveSoon(from: { lat: number; lng: number }, to: { lat: number; lng: number }): Promise<number | undefined> {
  return Promise.race([fetchDrive(from, to), new Promise<undefined>((done) => setTimeout(() => done(undefined), 6000))]);
}

export interface FoundPlace {
  name: string;
  address: string;
  lat: number;
  lng: number;
}

/**
 * Places matching what was typed, best first: a hotel's name, an address.
 * Undefined when they couldn't be looked up (offline, or not set up yet).
 */
export async function findPlaces(q: string, near?: { lat: number; lng: number }): Promise<FoundPlace[] | undefined> {
  const r = await call<{ places?: unknown }>('find-place', { q, ...(near && { near }) });
  if (!Array.isArray(r?.places)) return undefined;
  return (r.places as Partial<FoundPlace>[])
    .filter((p) => typeof p.lat === 'number' && typeof p.lng === 'number')
    .map((p) => ({ name: String(p.name ?? ''), address: String(p.address ?? ''), lat: p.lat!, lng: p.lng! }));
}

const LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

function airportOf(v: unknown): Airport | undefined {
  const a = v as Partial<Airport> | undefined;
  if (!a || typeof a.code !== 'string' || !/^[A-Z]{3}$/.test(a.code)) return undefined;
  const known = AIRPORTS[a.code];
  if (known) return known;
  if (typeof a.timeZone !== 'string' || !a.timeZone) return undefined;
  return { code: a.code, city: typeof a.city === 'string' ? a.city : a.code, country: typeof a.country === 'string' ? a.country : '', timeZone: a.timeZone };
}

/**
 * A flight's schedule from its number and day, to fill in a trip without a
 * ticket: "none" when the service doesn't know it, undefined when it
 * couldn't be asked (offline, or not set up).
 */
export async function lookupFlight(flight: string, date: string): Promise<FlightDetails | 'none' | undefined> {
  const r = await call<Record<string, unknown>>('flight-status', { flight, date });
  if (!r) return undefined;
  const departure = typeof r.departsLocal === 'string' && LOCAL.test(r.departsLocal) ? r.departsLocal : undefined;
  const from = airportOf(r.from);
  if (r.found !== true || !departure || !from) return 'none';
  const to = airportOf(r.to);
  // A landing time is only usable where the trip can know that airport's clock.
  const zoneKnown = !to || !!AIRPORTS[to.code] || to.timeZone === from.timeZone;
  const arrival = zoneKnown && typeof r.landsLocal === 'string' && LOCAL.test(r.landsLocal) ? r.landsLocal : undefined;
  const terminal = str(r.terminal);
  return { flightNumber: flight, from, to, departure, ...(arrival && { arrival }), ...(terminal && { terminal }) };
}
