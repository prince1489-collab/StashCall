import type { AppData } from '../storage/store';
import { isGoing } from './people';
import type { Person } from './types';

/**
 * Who comes into the family, and who goes: someone with the invite code can
 * only ask, and a phone already in the family says yes or no (the server
 * side is supabase/family.sql). Pure functions; SyncProvider does the asking.
 */

/** A phone in the family. */
export interface FamilyPhone {
  user: string;
  /** Whose it is. Unset for a phone that hasn't said, or on an older build. */
  person?: string;
  joined: string;
  me: boolean;
}

/** Someone waiting for a yes or no. */
export interface JoinRequest {
  id: string;
  name: string;
}

export interface FamilyDoor {
  /** The invite code as it is now: removing a phone changes it. */
  code?: string;
  phones: FamilyPhone[];
  asking: JoinRequest[];
}

const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const list = (v: unknown) => (Array.isArray(v) ? v.filter(obj) : []);

/** Reads the server's answer. */
export function parseDoor(raw: unknown): FamilyDoor | undefined {
  if (!obj(raw)) return undefined;
  return {
    ...(typeof raw.code === 'string' && { code: raw.code }),
    phones: list(raw.phones)
      .filter((p) => typeof p.user === 'string')
      .map((p) => ({
        user: p.user as string,
        ...(typeof p.person === 'string' && { person: p.person }),
        joined: typeof p.joined === 'string' ? p.joined : '',
        me: p.me === true,
      })),
    asking: list(raw.asking)
      .filter((r) => typeof r.id === 'string' && typeof r.name === 'string')
      .map((r) => ({ id: r.id as string, name: r.name as string })),
  };
}

/** The adults someone asking could be: already on the list, with no phone in the family yet. */
export function couldBe(people: Person[], meId: string | undefined, phones: FamilyPhone[]): Person[] {
  return people.filter((p) => !p.child && p.id !== meId && !p.ownPhone && !phones.some((x) => x.person === p.id));
}

/**
 * Trips for "everyone" become trips for the people there are now, so
 * someone new to the family isn't put on every trip by joining it.
 */
export function keepTripsAsTheyAre(data: AppData): AppData {
  if (data.owners.length === 0 || data.trips.every((t) => t.travellerIds)) return data;
  const ids = data.owners.map((p) => p.id);
  return { ...data, trips: data.trips.map((t) => (t.travellerIds ? t : { ...t, travellerIds: ids })) };
}

/**
 * This phone's data, ready to go into a family. The phone's person is there
 * under the name they asked with, and its own trips stay theirs. When the
 * family already has them on its list (`person`), they become that person
 * everywhere: on trips, items, ticks and flights.
 */
export function readyToJoin(data: AppData, name: string, person: string | undefined, newId: string): AppData {
  let next = data;
  if (!next.owners.some((p) => p.id === next.meId)) {
    next = { ...next, owners: [...next.owners, { id: newId, name }], meId: newId };
  }
  next = keepTripsAsTheyAre(next);
  const me = next.meId!;
  if (!person || person === me) return next;
  // Ids are long and random, so they can be swapped wherever they appear, keys included.
  const swapped = JSON.parse(JSON.stringify(next).split(JSON.stringify(me).slice(1, -1)).join(person)) as AppData;
  return { ...swapped, owners: swapped.owners.filter((p, i, all) => all.findIndex((x) => x.id === p.id) === i) };
}

/** What this phone knew about its person that the family's record doesn't say. */
export function fillPerson(data: AppData, id: string | undefined, before: Person | undefined): AppData {
  if (!id || !before) return data;
  return { ...data, owners: data.owners.map((p) => (p.id === id ? { ...before, ...p } : p)) };
}

/** The phone was taken out of the family: the trips its person isn't on go, except ones planned here for someone. */
export function afterRemoval(data: AppData): AppData {
  return { ...data, trips: data.trips.filter((t) => isGoing(t, data.meId) || data.planning?.includes(t.id)) };
}
