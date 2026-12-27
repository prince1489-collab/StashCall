import { dueFlights, livePlan, pruneLive } from '../domain/live';
import { homeFor } from '../domain/savedPlaces';
import { isGoing } from '../domain/people';
import { drives, roundDrive, trafficAlert, trafficDue } from '../domain/traffic';
import type { TrafficCheck } from '../domain/traffic';
import type { FlightLive } from '../domain/types';
import type { AppData } from '../storage/store';

/** At most this many flight checks per run, to stay well inside a free plan. */
const MAX_FLIGHTS = 6;

/** How to ask the server (./api), passed in so tests can stand in for it. */
export interface Fetchers {
  flight: (flight: string, date: string, from: string | undefined, now: Date) => Promise<FlightLive | undefined>;
  drive: (from: { lat: number; lng: number }, to: { lat: number; lng: number }) => Promise<number | undefined>;
}

export interface CheckResult {
  /** Applies what was found to the latest data, so nothing typed meanwhile is lost. */
  patch: (d: AppData) => AppData;
  /** Traffic news to tell this phone. Flight news comes from comparing trips (liveAlerts). */
  alerts: string[];
  /** Whether anything was checked at all. */
  checked: boolean;
}

/**
 * One round of the watcher: checks the flights and drives that are due on
 * the trips this phone's person is going on. Flights are checked for
 * everyone on the trip, so a son sees his dad's delay; traffic only for
 * this person's own drives, from their home or the trip's hotel.
 */
export async function checkNow(data: AppData, now: Date, api: Fetchers): Promise<CheckResult> {
  const trips = data.trips.filter((t) => isGoing(t, data.meId));
  const found = new Map<string, Record<string, FlightLive>>();
  let budget = MAX_FLIGHTS;
  for (const trip of trips) {
    for (const f of dueFlights(trip, data.owners, now)) {
      if (budget-- <= 0) break;
      const got = await api.flight(f.flight, f.date, f.from, now);
      if (!got) continue;
      const had = trip.live?.[f.key];
      // Nothing known this time: keep what was known, checked now.
      const next = got.status === 'unknown' && had ? { ...had, checkedAt: got.checkedAt } : got;
      found.set(trip.id, { ...found.get(trip.id), [f.key]: next });
    }
  }

  const traffic: Record<string, TrafficCheck> = {};
  const alerts: string[] = [];
  for (const trip of trips) {
    // Planned without traffic, so "earlier than planned" means the plan; with
    // this round's flight news already in, so traffic is saved against the new times.
    const fresh = found.get(trip.id);
    const plan = livePlan(fresh ? { ...trip, live: { ...trip.live, ...fresh } } : trip, data.meId);
    for (const d of drives(plan, { home: homeFor(data, plan), stay: trip.stay })) {
      const last = data.traffic?.[d.key];
      if (!trafficDue(d, last, now)) continue;
      const seconds = await api.drive(d.from, d.to);
      if (!seconds) continue;
      const minutes = roundDrive(seconds);
      // Traffic to the airport is told with the leave time it moves (domain/leave.ts); after landing, here.
      const said = d.landed ? trafficAlert(d, last, minutes, d.zone) : undefined;
      if (said) alerts.push(said);
      traffic[d.key] = { minutes, at: now.toISOString(), departure: d.departure };
    }
  }

  const checked = found.size > 0 || Object.keys(traffic).length > 0;
  const patch = (d: AppData): AppData => {
    if (!checked) return d;
    return {
      ...d,
      trips: d.trips.map((t) => {
        const add = found.get(t.id);
        return add ? { ...t, live: pruneLive({ ...t.live, ...add }, now) } : t;
      }),
      ...(Object.keys(traffic).length > 0 && { traffic: { ...d.traffic, ...traffic } }),
    };
  };
  return { patch, alerts, checked };
}
