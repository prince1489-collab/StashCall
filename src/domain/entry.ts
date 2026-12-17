import { AIRPORTS } from './airports';
import { entryRule } from './entryRules';
import type { EntryRule } from './entryRules';
import { travellers } from './people';
import type { LocalDate, Person, Trip } from './types';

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
  /** The checked rule, when StashCall has one. */
  rule?: EntryRule;
  /** There was a rule, but it was temporary and ends before this trip. */
  lapsed?: boolean;
}

export interface TripEntry {
  /** Countries the trip goes to, other than home. */
  countries: string[];
  checks: EntryCheck[];
  /** People going whose passport country isn't known. An empty object is the household's own passport. */
  missing: { personId?: string; name?: string }[];
}

/** What the household told us about passports, for every trip. */
export interface EntryPrefs {
  owners?: Person[];
  passportCountry?: string;
  oci?: boolean;
}

const countryOf = (code?: string) => (code ? AIRPORTS[code]?.country : undefined);

/** Needs nothing sorted before travel day. */
const NOTHING_AHEAD = new Set(['none', 'visaFree', 'onArrival']);

/**
 * Countries the trip goes to, from where its flights land. Home is where the
 * first flight leaves from. A country picked by hand wins over the flights.
 */
export function tripCountries(trip: Pick<Trip, 'flight' | 'returnFlight' | 'stops' | 'entryCountries'>): string[] {
  if (trip.entryCountries?.length) return trip.entryCountries;
  const home = countryOf(trip.flight?.airport) ?? countryOf(trip.returnFlight?.destination);
  const landed = [trip.flight?.destination, ...(trip.stops ?? []).map((s) => s.flight?.destination)]
    .map(countryOf)
    .filter((c): c is string => !!c && c !== home);
  return [...new Set(landed)];
}

function tripStart(trip: Trip): LocalDate | undefined {
  return (trip.flight?.departure ?? trip.returnFlight?.departure)?.slice(0, 10);
}

export function tripEntry(trip: Trip, prefs: EntryPrefs): TripEntry {
  const countries = tripCountries(trip);
  const people = travellers(trip, prefs.owners ?? []);
  const passports: { passport?: string; oci?: boolean; personId?: string; name?: string }[] = people.length > 0
    ? people.map((p) => ({ passport: p.passportCountry, oci: p.oci, personId: p.id, name: p.name }))
    : [{ passport: prefs.passportCountry, oci: prefs.oci }];
  const missing = passports.filter((p) => !p.passport).map(({ personId, name }) => (personId ? { personId, name } : {}));

  // One check per passport (and OCI card) per country.
  const groups = new Map<string, { passport: string; oci?: boolean; names: string[] }>();
  for (const p of passports) {
    if (!p.passport) continue;
    const key = `${p.passport}:${p.oci ? 'oci' : ''}`;
    const g = groups.get(key) ?? { passport: p.passport, oci: p.oci, names: [] };
    if (p.name) g.names.push(p.name);
    groups.set(key, g);
  }
  const start = tripStart(trip);
  const checks: EntryCheck[] = [];
  for (const country of countries) {
    for (const g of groups.values()) {
      if (g.passport === country) continue; // Going home needs nothing.
      const found = entryRule(g.passport, country, { oci: g.oci });
      const lapsed = !!found?.until && !!start && start > found.until;
      checks.push({ country, passport: g.passport, ...(g.oci && { oci: true }), names: g.names, rule: lapsed ? undefined : found, ...(lapsed && { lapsed }) });
    }
  }
  return { countries, checks, missing };
}

/**
 * What the visa task should say before anyone answers it:
 * clear when every check is known and needs nothing applied for ahead,
 * needed when at least one does, unknown otherwise.
 */
export function entryStatus(e: TripEntry): 'clear' | 'needed' | 'unknown' {
  if (e.checks.some((c) => c.rule && !NOTHING_AHEAD.has(c.rule.need))) return 'needed';
  if (e.countries.length === 0 || e.missing.length > 0 || e.checks.some((c) => !c.rule)) return 'unknown';
  return 'clear';
}

/** Whether this check needs a visa or authorisation sorted before travel. */
export function needsApplying(c: EntryCheck): boolean {
  return !!c.rule && !NOTHING_AHEAD.has(c.rule.need);
}
