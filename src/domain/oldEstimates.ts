import type { AppData } from '../storage/store';
import { airportPoint } from './airportPins';
import { distanceKm, driveMinutes } from './mapDistance';
import { tripFor } from './people';
import { homeFor } from './savedPlaces';
import type { FlightLeg, Trip } from './types';

/**
 * The map's estimate as it was until 28 Dec 2026: 30 km/h however long the
 * drive, so Heathrow to Solihull came out at 7 h 45. Trips keep the time
 * they were saved with, so it's still in some of them.
 */
export function oldDriveMinutes(a: Point, b: Point): number {
  const road = distanceKm(a, b) * 1.6;
  return Math.max(15, Math.ceil(((road / (road < 20 ? 20 : 30)) * 60) / 15) * 15);
}

type Point = { lat: number; lng: number };

/** `onward` after landing, `travel` to catch a flight. */
export type DriveWay = 'onward' | 'travel';

/** How far a saved time may be from the old estimate: the pin can have moved a little since. */
const NEAR_MINUTES = 30;

/** Whether a saved time came from the old estimate, on a drive where that was far too long. */
function fromOldEstimate(had: number, from: Point, to: Point): boolean {
  const old = oldDriveMinutes(from, to);
  return Math.abs(had - old) <= NEAR_MINUTES && old - NEAR_MINUTES >= driveMinutes(from, to) * 1.5;
}

/**
 * The better time for each drive that still has the old, far too long
 * estimate for its two ends. Any other time is someone's own, and stays. `better` answers
 * undefined to leave one alone. The same `data` back when nothing changes.
 */
export function replaceOldEstimates(
  data: AppData,
  better: (from: Point, to: Point, way: DriveWay) => number | undefined,
): AppData {
  const swap = (had: number | undefined, from: Point | undefined, to: Point | undefined, way: DriveWay) => {
    if (had === undefined || !from || !to || !fromOldEstimate(had, from, to)) return had;
    return better(from, to, way) ?? had;
  };
  const leg = <T extends FlightLeg | null | undefined>(f: T, from: Point | undefined, to: Point | undefined): T => {
    if (!f) return f;
    const travelMinutes = swap(f.travelMinutes, from, airportPoint(f.airport, f.terminal), 'travel')!;
    const onwardMinutes = swap(f.onwardMinutes, airportPoint(f.destination), to, 'onward');
    return travelMinutes === f.travelMinutes && onwardMinutes === f.onwardMinutes ? f : { ...f, travelMinutes, onwardMinutes };
  };
  const fix = (t: Trip): Trip => {
    const home = homeFor(data, tripFor(t, data.meId));
    const stops = t.stops ?? [];
    const stays = [t.stay, ...stops.map((s) => s.stay)];
    const last = stays[stays.length - 1];
    const next: Trip = { ...t, flight: leg(t.flight, home, t.stay), returnFlight: leg(t.returnFlight, last, home) };
    let changed = next.flight !== t.flight || next.returnFlight !== t.returnFlight;
    if (t.stops) {
      next.stops = t.stops.map((s, i) => {
        const flight = leg(s.flight, stays[i], s.stay);
        return flight === s.flight ? s : { ...s, flight };
      });
      changed ||= next.stops.some((s, i) => s !== t.stops![i]);
    }
    if (t.personFlights) {
      next.personFlights = Object.fromEntries(
        Object.entries(t.personFlights).map(([id, p]) => {
          // Only this phone's person has a home this phone knows.
          const own = id === data.meId ? home : undefined;
          const flight = leg(p.flight, own, t.stay);
          const returnFlight = leg(p.returnFlight, last, own);
          if (flight === p.flight && returnFlight === p.returnFlight) return [id, p];
          changed = true;
          return [id, { ...p, flight, returnFlight }];
        }),
      );
    }
    return changed ? next : t;
  };
  const trips = data.trips.map(fix);
  return trips.some((t, i) => t !== data.trips[i]) ? { ...data, trips } : data;
}
