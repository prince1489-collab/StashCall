import type { AppData } from '../storage/store';
import { airportPoint } from './airportPins';
import { distanceKm } from './mapDistance';
import type { Place } from './places';
import type { Trip } from './types';

/**
 * Places someone keeps going back to: a second home, their parents' house.
 * Kept on this phone beside the main home (`AppData.home`). Picking one for
 * a trip copies it onto the trip, so everyone going sees where it is.
 */
export interface SavedPlace extends Place {
  id: string;
  name: string;
  kind: 'home' | 'other';
}

/** The id the main home goes by in lists and choices. */
export const MAIN_HOME = 'main';

type Saved = Pick<AppData, 'home' | 'places'>;

/** Every saved place, the main home first. */
export function savedPlaces(data: Saved): SavedPlace[] {
  const main: SavedPlace[] = data.home ? [{ ...data.home, id: MAIN_HOME, name: data.home.name?.trim() || 'Home', kind: 'home' }] : [];
  return [...main, ...(data.places ?? [])];
}

export const homes = (data: Saved): SavedPlace[] => savedPlaces(data).filter((p) => p.kind === 'home');

/** An airport this close to a home is that home's airport. */
const NEAR_KM = 150;

/** Whether a place is within reach of an airport. */
export function nearAirport(p: Place, code: string | undefined): boolean {
  const at = airportPoint(code);
  return !!at && distanceKm(at, p) <= NEAR_KM;
}

/**
 * The home a trip starts from and comes back to: the one chosen for it, else
 * the one near the airport it leaves from, else the main home. Flying out of
 * London, it's the London home that matters, not Mumbai's.
 */
export function homeFor(data: Saved & Pick<AppData, 'startFrom'>, trip: Pick<Trip, 'id' | 'flight' | 'returnFlight'>): SavedPlace | undefined {
  const all = homes(data);
  const chosen = all.find((p) => p.id === data.startFrom?.[trip.id]);
  if (chosen) return chosen;
  const code = trip.flight?.airport ?? trip.returnFlight?.destination;
  return all.find((p) => nearAirport(p, code)) ?? all[0];
}

/** A place as a trip keeps it: no id, as that means nothing on another phone. */
export const asStay = ({ name, lat, lng, kind }: SavedPlace): Place => ({ name, lat, lng, kind });

/** Adds or changes a saved place. Trips already going to the old pin follow it. */
export function putPlace(data: AppData, place: SavedPlace): AppData {
  const old = data.places?.find((p) => p.id === place.id);
  const places = old ? data.places!.map((p) => (p.id === place.id ? place : p)) : [...(data.places ?? []), place];
  const moved = (s: Place | undefined) => (old && s?.kind && s.lat === old.lat && s.lng === old.lng ? asStay(place) : s);
  const trips = !old
    ? data.trips
    : data.trips.map((t) => {
        const stay = moved(t.stay);
        const stops = t.stops?.some((s) => moved(s.stay) !== s.stay) ? t.stops.map((s) => ({ ...s, stay: moved(s.stay) })) : t.stops;
        return stay === t.stay && stops === t.stops ? t : { ...t, stay, stops };
      });
  return { ...data, places, trips };
}

/** Removes a saved place. Trips going there keep their own copy. */
export function dropPlace(data: AppData, id: string): AppData {
  const startFrom = Object.fromEntries(Object.entries(data.startFrom ?? {}).filter(([, v]) => v !== id));
  return { ...data, places: data.places?.filter((p) => p.id !== id), startFrom };
}
