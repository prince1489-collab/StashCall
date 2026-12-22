import { AIRPORTS } from './airports';
import { entryRule } from './entryRules';
import type { EntryForm, EntryRule } from './entryRules';
import { travellers } from './people';
import { addMinutes, zonedToInstant } from './time';
import type { FlightLeg, LocalDate, Person, Trip } from './types';

/**
 * Visa and entry rules for a trip: which countries it goes to, whose
 * passports are going, and what each passport needs in each country.
 */

export interface EntryCheck {
  country: string;
  passport: string;
  oci?: boolean;
  /** People on this passport, when the household has people. */
  names: string[];
  /** Their person ids, in the same order. */
  ids?: string[];
  /** The checked rule, when StashCall has one. */
  rule?: EntryRule;
  /** There was a rule, but it was temporary and ends before this trip. */
  lapsed?: boolean;
  /** Days in the country, when the trip says, and it's longer than the rule allows. */
  overstay?: number;
}

export interface TripEntry {
  /** Countries the trip goes to, other than home. */
  countries: string[];
  checks: EntryCheck[];
  /** People going whose passport country isn't known. An empty object is the household's own passport. */
  missing: { personId?: string; name?: string }[];
  /** Flights abroad whose destination isn't known and that no hand-picked country covers yet. */
  unknownLegs: number;
}

/** What the household told us about passports, for every trip. */
export interface EntryPrefs {
  owners?: Person[];
  passportCountry?: string;
  oci?: boolean;
  entryAI?: Record<string, EntryRule>;
}

/** Where an AI summary is kept: one per passport, OCI card and country. */
export function aiKey(passport: string, country: string, oci?: boolean): string {
  return `${passport}:${country}${oci && country === 'IN' ? ':oci' : ''}`;
}

/** AI summaries are asked again after this many days. */
export const AI_DAYS = 60;

function freshAI(prefs: EntryPrefs, key: string, today: LocalDate | undefined): EntryRule | undefined {
  const r = prefs.entryAI?.[key];
  if (!r) return undefined;
  const [y, m, d] = r.checked.split('-').map(Number);
  const stale = new Date(Date.UTC(y, m - 1, d + AI_DAYS)).toISOString().slice(0, 10);
  return today && today > stale ? undefined : r;
}

const countryOf = (code?: string) => (code ? AIRPORTS[code]?.country : undefined);

/** Needs nothing sorted before travel day. */
const NOTHING_AHEAD = new Set(['none', 'visaFree', 'onArrival']);

type Legs = Pick<Trip, 'flight' | 'returnFlight' | 'stops' | 'entryCountries'>;

/** The flights out: the trip's first, then each stop's. */
const legsOut = (trip: Legs) => [trip.flight, ...(trip.stops ?? []).map((s) => s.flight)].filter((f): f is FlightLeg => !!f);

/**
 * Countries the trip goes to, from where its flights land, plus any picked
 * by hand for flights that don't say. Home is where the first flight leaves from.
 */
export function tripCountries(trip: Legs): string[] {
  const home = countryOf(trip.flight?.airport) ?? countryOf(trip.returnFlight?.destination);
  const landed = legsOut(trip)
    .map((f) => countryOf(f.destination))
    .filter((c): c is string => !!c && c !== home);
  return [...new Set([...landed, ...(trip.entryCountries ?? [])])];
}

/** International flights out whose landing country StashCall can't tell, less those covered by a picked country. */
export function unknownLegs(trip: Legs): number {
  const unknown = legsOut(trip).filter((f) => f.international && !countryOf(f.destination)).length;
  return Math.max(0, unknown - (trip.entryCountries?.length ?? 0));
}

/** The flight that lands in a country: the trip's first flight or a stop's. */
function legInto(trip: Legs, country: string): FlightLeg | undefined {
  return legsOut(trip).find((f) => countryOf(f.destination) === country);
}

/** Days from one date to another. */
function daysBetween(from: LocalDate, to: LocalDate): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
}

/** Days spent in a country: from arriving to the next flight out, when the trip says. */
function stayDays(trip: Trip, country: string): number | undefined {
  const legs = legsOut(trip);
  const i = legs.findIndex((f) => countryOf(f.destination) === country);
  if (i < 0) return undefined;
  const arrive = arrivalDay(trip, country);
  const out = (legs[i + 1] ?? trip.returnFlight)?.departure?.slice(0, 10);
  return arrive && out ? daysBetween(arrive, out) : undefined;
}

/** When the trip gets to a country: its flight's landing day, else take-off day, else the trip's start. */
function arrivalDay(trip: Trip, country: string): LocalDate | undefined {
  const leg = legInto(trip, country);
  return (leg?.lands ?? leg?.departure ?? trip.flight?.departure ?? trip.returnFlight?.departure)?.slice(0, 10);
}

export function tripEntry(trip: Trip, prefs: EntryPrefs, now = new Date()): TripEntry {
  const countries = tripCountries(trip);
  const people = travellers(trip, prefs.owners ?? []);
  const passports: { passport?: string; oci?: boolean; personId?: string; name?: string }[] = people.length > 0
    ? people.map((p) => ({ passport: p.passportCountry, oci: p.oci, personId: p.id, name: p.name }))
    : [{ passport: prefs.passportCountry, oci: prefs.oci }];
  const missing = passports.filter((p) => !p.passport).map(({ personId, name }) => (personId ? { personId, name } : {}));

  // One check per passport (and OCI card) per country.
  const groups = new Map<string, { passport: string; oci?: boolean; names: string[]; ids: string[] }>();
  for (const p of passports) {
    if (!p.passport) continue;
    const key = `${p.passport}:${p.oci ? 'oci' : ''}`;
    const g = groups.get(key) ?? { passport: p.passport, oci: p.oci, names: [], ids: [] };
    if (p.personId && p.name) {
      g.names.push(p.name);
      g.ids.push(p.personId);
    }
    groups.set(key, g);
  }
  const checks: EntryCheck[] = [];
  for (const country of countries) {
    // A temporary rule counts if it still applies the day the trip gets there.
    const start = arrivalDay(trip, country);
    for (const g of groups.values()) {
      if (g.passport === country) continue; // Going home needs nothing.
      const found = entryRule(g.passport, country, { oci: g.oci });
      const ended = (r?: EntryRule) => !!r?.until && !!start && start > r.until;
      let lapsed = ended(found);
      // Nothing checked (or no longer): an AI summary, if one was asked for.
      // After a checked rule ends, only a summary from after that day counts
      // (an earlier one describes the same temporary rule), and a summary's
      // own temporary rule must still apply on arrival.
      const ai = found && !lapsed ? undefined : freshAI(prefs, aiKey(g.passport, country, g.oci), now.toISOString().slice(0, 10));
      const aiOk = !!ai && !(lapsed && found?.until && ai.checked <= found.until) && !ended(ai);
      if (ai && !aiOk) lapsed = true;
      const rule = found && !lapsed ? found : aiOk ? ai : undefined;
      const days = rule?.maxDays ? stayDays(trip, country) : undefined;
      const overstay = days !== undefined && days > rule!.maxDays! ? days : undefined;
      checks.push({
        country,
        passport: g.passport,
        ...(g.oci && { oci: true }),
        names: g.names,
        ...(g.ids.length > 0 && { ids: g.ids }),
        rule,
        ...(lapsed && { lapsed }),
        ...(overstay && { overstay }),
      });
    }
  }
  return { countries, checks, missing, unknownLegs: unknownLegs(trip) };
}

/**
 * What the visa task should say before anyone answers it:
 * clear when every check is known and needs nothing applied for ahead,
 * needed when at least one does, unknown otherwise.
 */
export function entryStatus(e: TripEntry): 'clear' | 'needed' | 'unknown' {
  if (e.checks.some((c) => c.rule && !NOTHING_AHEAD.has(c.rule.need))) return 'needed';
  // A stay longer than the rule allows needs a visa StashCall can't name.
  // An AI summary never ticks the visa off: someone should check it.
  if (e.countries.length === 0 || e.unknownLegs > 0 || e.missing.length > 0 || e.checks.some((c) => !c.rule || c.rule.ai || c.overstay)) return 'unknown';
  return 'clear';
}

/** Whether this check needs a visa or authorisation sorted before travel. */
export function needsApplying(c: EntryCheck): boolean {
  return !!c.rule && !NOTHING_AHEAD.has(c.rule.need);
}

/** The day before a local date-time, as "YYYY-MM-DD". */
function dayBefore(local: string): string {
  const [y, m, d] = local.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

export interface FormReminder {
  country: string;
  form: EntryForm;
  at: Date;
}

/**
 * When to remind about each arrival form: the evening before the flight
 * that lands there, when people pack, unless the form's window hasn't
 * opened by then (India's health form opens 24 hours before landing).
 * Without a landing time, a short window is reminded 2 hours before take-off.
 */
export function formReminders(trip: Trip, entry: TripEntry): FormReminder[] {
  const out: FormReminder[] = [];
  for (const country of entry.countries) {
    const leg = legInto(trip, country);
    if (!leg) continue;
    const departs = zonedToInstant(leg.departure, leg.timeZone);
    const landZone = (leg.destination && AIRPORTS[leg.destination]?.timeZone) || leg.timeZone;
    const lands = leg.lands ? zonedToInstant(leg.lands, landZone) : undefined;
    const evening = zonedToInstant(`${dayBefore(leg.departure)}T${leg.packTime}`, leg.timeZone);
    const forms = new Map<string, EntryForm>();
    for (const c of entry.checks) if (c.country === country) for (const f of c.rule?.forms ?? []) if (!f.optional) forms.set(f.name, f);
    for (const form of forms.values()) {
      let at = evening;
      if (form.hoursBefore) {
        if (form.fromDeparture) {
          // New Zealand's declaration opens 24 hours before take-off.
          const opens = addMinutes(departs, -form.hoursBefore * 60 + 30);
          if (opens.getTime() > at.getTime()) at = opens;
        } else if (lands) {
          const opens = addMinutes(lands, -form.hoursBefore * 60 + 30);
          if (opens.getTime() > at.getTime()) at = opens;
        } else if (form.hoursBefore < 48) {
          at = addMinutes(departs, -120);
        }
      }
      out.push({ country, form, at });
    }
  }
  return out;
}
