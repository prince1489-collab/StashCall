import AsyncStorage from '@react-native-async-storage/async-storage';

import type { CheckInDetails } from '../domain/bookingRef';
import type { FollowedTrip } from '../domain/follow';
import type { EntryRule } from '../domain/entryRules';
import type { TravelGroup } from '../domain/groups';
import type { Place } from '../domain/places';
import type { SavedPlace } from '../domain/savedPlaces';
import type { TrafficCheck } from '../domain/traffic';
import type { InsuranceCover, Item, LocalDate, Owner, Ticket, Trip } from '../domain/types';

/**
 * Everything StashCall knows, kept on the device only.
 * Bump `version` and add a migration when the shape changes.
 */
export interface AppData {
  version: 1;
  owners: Owner[];
  items: Item[];
  trips: Trip[];
  /** How the household is insured for travel; unset until asked. */
  insurance?: InsuranceCover;
  /** When the annual or bank policy ends, if known. */
  insuranceEnds?: LocalDate;
  /** Photos of the annual or bank policy, shown on every trip. */
  insuranceDocs?: Ticket[];
  /** Which person uses this phone, once the household has people. */
  meId?: string;
  /** The household passport that runs out first, if known. Used until people have their own dates. */
  passportExpires?: LocalDate;
  /** The household passport's country (ISO code), used until people have their own. */
  passportCountry?: string;
  /** The household passport holder has an OCI card. */
  oci?: boolean;
  /** AI summaries of entry rules StashCall hasn't checked, by "passport:country[:oci]". On this phone only. */
  entryAI?: Record<string, EntryRule>;
  /** This phone's own messages for a driver, in any language, with {time}-style blanks. Not shared. */
  driverTemplates?: { toAirport?: string; fromAirport?: string };
  /** This phone's person's home, with its map pin, for rides to and from the airport. Not shared. */
  home?: Place;
  /** More places to pick for a trip: a second home, parents' house. On this phone only. */
  places?: SavedPlace[];
  /** The home a trip starts from, by trip id, when picked by hand (see homeFor). On this phone only. */
  startFrom?: Record<string, string>;
  /** Booking references and surname for filling in online check-in. On this phone only, never shared. */
  checkIn?: CheckInDetails;
  /** Things on Next up waved away with "Not now": "home", "stay:<trip id>", "backup". On this phone only. */
  pinPromptsDismissed?: string[];
  /** The "Make sure it rings" check has been seen. On this phone only. */
  alarmsChecked?: boolean;
  /** Live drive times to the airport, by "tripId:out" or "tripId:home". On this phone only. */
  traffic?: Record<string, TrafficCheck>;
  /** Saved travel groups for picking who's going in one tap. On this phone only. */
  groups?: TravelGroup[];
  /** Who a new trip starts with: "me", "everyone" or a group id. Unset means everyone. On this phone only. */
  newTripGoing?: string;
  /** Other families' trips this phone follows with a follow code, to collect them. On this phone only. */
  following?: FollowedTrip[];
  /** Trips made on this phone for other people, by id, so whoever planned one can still open it. On this phone only. */
  planning?: string[];
}

const KEY = 'stashcall:data';
/** The last copy of the data that couldn't be read, kept in case it can be rescued. */
const CORRUPT_KEY = 'stashcall:data:corrupt';
/** Why it couldn't be read, until a problem report has been made of it. */
export const CORRUPT_NOTE_KEY = 'stashcall:data:corrupt-note';

export const EMPTY_DATA: AppData = { version: 1, owners: [], items: [], trips: [] };

export async function loadData(): Promise<AppData> {
  const raw = await AsyncStorage.getItem(KEY);
  if (!raw) return EMPTY_DATA;
  try {
    const parsed = JSON.parse(raw) as AppData;
    return { ...EMPTY_DATA, ...parsed };
  } catch (e) {
    // Corrupt data should never brick the app; start fresh, but keep the
    // broken copy (it may be rescued by hand). Problem reports pick up the note.
    await AsyncStorage.setItem(CORRUPT_KEY, raw).catch(() => {});
    await AsyncStorage.setItem(CORRUPT_NOTE_KEY, e instanceof Error ? e.message : String(e)).catch(() => {});
    return EMPTY_DATA;
  }
}

export async function saveData(data: AppData): Promise<void> {
  await AsyncStorage.setItem(KEY, JSON.stringify(data));
}

/** "Delete all my data". Photos are removed separately by the caller. */
export async function clearData(): Promise<void> {
  // The unreadable copy kept for rescue holds the same data, so it goes too.
  await AsyncStorage.multiRemove([KEY, CORRUPT_KEY, CORRUPT_NOTE_KEY]);
}

export function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
