import { airportPoint } from '../domain/airportPins';
import { checkEvery, mergeLive, trackedFlights } from '../domain/live';
import { driveDue, followActive, followAlerts, pickupPlan } from '../domain/follow';
import type { FollowedTrip } from '../domain/follow';
import type { FlightLive, Person } from '../domain/types';
import type { AppData } from '../storage/store';
import { roundDrive } from '../domain/traffic';

/** How to reach the server, passed in so tests can stand in for it. */
export interface FollowFetchers {
  followed: (code: string) => Promise<{ trip: FollowedTrip['trip']; people: FollowedTrip['people'] } | 'gone' | undefined>;
  flight: (flight: string, date: string, from: string | undefined, now: Date) => Promise<FlightLive | undefined>;
  drive: (from: { lat: number; lng: number }, to: { lat: number; lng: number }) => Promise<number | undefined>;
}

/** Updates from the family's phones are asked for this often around travel, */
const REFRESH_MS = 4 * 60_000;
/** and this often the rest of the time, in case they add or change flights. */
const QUIET_REFRESH_MS = 6 * 3600_000;
/** At most this many flight checks per run for followed trips. */
const MAX_FLIGHTS = 3;

/**
 * One round for the trips this phone follows: their latest flights and
 * updates from the server, this phone's own live check of each flight
 * (so a landing is known even while the travellers' phones are off), and
 * the drive to the airport when collecting them.
 */
export async function checkFollowing(
  data: AppData,
  now: Date,
  api: FollowFetchers,
  force = false,
): Promise<{ patch: (d: AppData) => AppData; alerts: string[]; checked: boolean }> {
  const next = new Map<string, FollowedTrip>();
  const alerts: string[] = [];
  let budget = MAX_FLIGHTS;
  for (const f of data.following ?? []) {
    if (f.gone) continue;
    const active = force || followActive(f, now);
    let cur = f;
    // A fetch time in the future (the phone's clock moved) counts as old.
    const age = f.fetchedAt ? now.getTime() - Date.parse(f.fetchedAt) : Infinity;
    if (force || !(age >= 0 && age < (active ? REFRESH_MS : QUIET_REFRESH_MS))) {
      const got = await api.followed(f.code);
      if (got === 'gone') cur = { ...cur, gone: true };
      else if (got) cur = { ...cur, trip: got.trip, people: got.people, fetchedAt: now.toISOString() };
    }
    if (!cur.gone && (active || followActive(cur, now))) {
      // The family's phones may be in the air or switched off: check the flights here too.
      const known = mergeLive(cur.trip.live, cur.live) ?? {};
      for (const t of trackedFlights(cur.trip, cur.people as Person[])) {
        const live = known[t.key];
        const every = checkEvery(t, live, now);
        if (every === null || (live && now.getTime() - Date.parse(live.checkedAt) < every)) continue;
        if (budget-- <= 0) break;
        const l = await api.flight(t.flight, t.date, t.from, now);
        if (l) cur = { ...cur, live: { ...cur.live, [t.key]: l.status === 'unknown' && live ? { ...live, checkedAt: l.checkedAt } : l } };
      }
      if (data.home && driveDue(cur, now)) {
        const p = pickupPlan(cur, now);
        const to = p && airportPoint(p.airport, p.terminal);
        const seconds = to ? await api.drive({ lat: data.home.lat, lng: data.home.lng }, to) : undefined;
        if (seconds) cur = { ...cur, drive: { minutes: roundDrive(seconds), at: now.toISOString() } };
      }
    }
    if (cur !== f) {
      next.set(f.code, cur);
      alerts.push(...followAlerts(f, cur, now));
      if (cur.gone && !f.gone) alerts.push(`${f.trip.name}: the family stopped sharing this trip.`);
    }
  }
  const checked = next.size > 0;
  const patch = (d: AppData): AppData =>
    checked ? { ...d, following: (d.following ?? []).map((f) => next.get(f.code) ?? f) } : d;
  return { patch, alerts, checked };
}
