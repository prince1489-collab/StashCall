import type { AppData } from '../storage/store';
import type { Person } from './types';

/**
 * Travel groups: saved sets of people, like "Me and Priya" or "Whole family",
 * so a new trip can pick who's going in one tap. Kept on this phone only,
 * since each person in a household travels with different people.
 */
export interface TravelGroup {
  id: string;
  name: string;
  personIds: string[];
}

/** One-tap choices for who's going: Just me, Everyone, then the saved groups. */
export interface GoingChoice {
  /** "me", "everyone", or a group id. */
  id: string;
  label: string;
  ids: string[];
}

export function goingChoices(data: Pick<AppData, 'owners' | 'meId' | 'groups'>): GoingChoice[] {
  const people = data.owners;
  const known = new Set(people.map((p) => p.id));
  const out: GoingChoice[] = [];
  if (data.meId && known.has(data.meId)) out.push({ id: 'me', label: 'Just me', ids: [data.meId] });
  if (people.length > 1) out.push({ id: 'everyone', label: 'Everyone', ids: people.map((p) => p.id) });
  for (const g of data.groups ?? []) {
    // Removed people drop out; a group with nobody left isn't offered.
    const ids = g.personIds.filter((id) => known.has(id));
    if (ids.length > 0) out.push({ id: g.id, label: g.name, ids });
  }
  return out;
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

/** Which one-tap choice the picked people match, if any. */
export function matchingChoice(choices: GoingChoice[], going: string[]): GoingChoice | undefined {
  return choices.find((c) => same(c.ids, going));
}

/** Who a new trip starts with: the chosen default, else whoever went on the last trip, else everyone. */
export function newTripGoing(data: Pick<AppData, 'owners' | 'meId' | 'groups' | 'newTripGoing' | 'trips'>): string[] {
  const pick = data.newTripGoing && goingChoices(data).find((c) => c.id === data.newTripGoing);
  if (pick) return pick.ids;
  const everyone = data.owners.map((p) => p.id);
  const last = [...data.trips].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).pop()?.travellerIds?.filter((id) => everyone.includes(id));
  return last && last.length > 0 ? last : everyone;
}

export function saveGroup(data: AppData, group: TravelGroup): AppData {
  const groups = data.groups ?? [];
  const exists = groups.some((g) => g.id === group.id);
  return { ...data, groups: exists ? groups.map((g) => (g.id === group.id ? group : g)) : [...groups, group] };
}

export function removeGroup(data: AppData, id: string): AppData {
  const groups = (data.groups ?? []).filter((g) => g.id !== id);
  return {
    ...data,
    groups: groups.length > 0 ? groups : undefined,
    newTripGoing: data.newTripGoing === id ? undefined : data.newTripGoing,
  };
}

/** "Mahiman and Priya", "Mahiman, Priya and Dad". */
export function namesOf(ids: string[], people: Person[]): string {
  const ns = ids.map((id) => people.find((p) => p.id === id)?.name).filter((n): n is string => !!n);
  return ns.length <= 1 ? (ns[0] ?? '') : `${ns.slice(0, -1).join(', ')} and ${ns[ns.length - 1]}`;
}
