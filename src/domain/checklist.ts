import type { AppData } from '../storage/store';
import { tickKey } from './stops';
import { stepItems } from './tripItems';
import type { Item, Person, TimelineStep, Trip } from './types';

/** How long after an item reminder its checklist stays on Today at most. */
const OPEN_FOR_MS = 4 * 60 * 60 * 1000;

/**
 * The item reminder the user should be acting on right now: one that has
 * fired and whose window hasn't closed. A window closes at the next
 * reminder or the end of the trip step it leads to, and after 4 hours
 * at most.
 */
export function openChecklistStep(steps: TimelineStep[], now: Date): TimelineStep | undefined {
  const t = now.getTime();
  for (let i = steps.length - 1; i >= 0; i--) {
    const s = steps[i];
    if (!s.itemMoment || s.at.getTime() > t) continue;
    const next = steps.slice(i + 1).find((x) => x.notify || x.kind === 'checkout' || x.kind === 'takeoff' || x.kind === 'stopTakeoff' || x.kind === 'returnTakeoff');
    const closes = Math.min(s.at.getTime() + OPEN_FOR_MS, next ? next.at.getTime() : Infinity);
    return t < closes ? s : undefined;
  }
  return undefined;
}

/**
 * How a checklist stands, in words: "2 things left, both with Priya". A
 * thing is with whoever packs it, else its owner; shared things are nobody's.
 */
export function progressWords(items: Item[], done: string[], people: Person[], meId: string | undefined): string {
  const left = items.filter((i) => !done.includes(i.id));
  if (left.length === 0) return 'All done. Have a good trip.';
  // The last thing ticked, by name: more of a nod than a count.
  const last = items.find((i) => i.id === done.filter((id) => items.some((x) => x.id === id)).pop());
  const start = `${last ? `${last.name} packed. ` : ''}${left.length} thing${left.length === 1 ? '' : 's'} left`;
  const adults = people.filter((p) => !p.child);
  if (adults.length < 2) return start;
  const withWhom = left.map((i) => {
    const p = adults.find((o) => o.id === (i.packerId ?? i.ownerId));
    return p ? (p.id === meId ? 'you' : p.name) : undefined;
  });
  const names = [...new Set(withWhom)];
  if (names.length === 1) return names[0] ? `${start}, ${left.length === 1 ? '' : left.length === 2 ? 'both ' : 'all '}with ${names[0]}` : start;
  const parts = names.filter((n): n is string => !!n).map((n) => `${withWhom.filter((w) => w === n).length} with ${n}`);
  return `${start}: ${parts.join(', ')}`;
}

/** How long after packing starts the others' progress still shows. */
const PACKING_MS = 24 * 60 * 60 * 1000;

/**
 * What another person has packed, once packing for a journey has started:
 * "All packed" or "Still to pack: Toy". Only for things given to them.
 */
export function packedWords(trip: Trip, items: Item[], steps: TimelineStep[], people: Person[], personId: string, now: Date): string | undefined {
  const t = now.getTime();
  const pack = steps.filter((s) => ['pack', 'stopPack', 'returnPack'].includes(s.kind) && s.at.getTime() <= t && t - s.at.getTime() < PACKING_MS).pop();
  if (!pack) return undefined;
  const theirs = stepItems(trip, items, pack, people).filter((i) => (i.packerId ?? i.ownerId) === personId);
  if (theirs.length === 0) return undefined;
  const left = theirs.filter((i) => !(trip.ticked[tickKey(pack)] ?? []).includes(i.id));
  return left.length === 0 ? 'All packed' : `Still to pack: ${left.map((i) => i.name).join(', ')}`;
}

/** Ticks every given item for one step (by its tickKey), e.g. from a reminder's "Done" button. */
export function tickAll(data: AppData, tripId: string, kind: string, itemIds: string[]): AppData {
  return {
    ...data,
    trips: data.trips.map((trip) => {
      if (trip.id !== tripId) return trip;
      const done = new Set([...(trip.ticked[kind] ?? []), ...itemIds]);
      return { ...trip, ticked: { ...trip.ticked, [kind]: [...done] } };
    }),
  };
}

/** Ticks or unticks an item for one step (by its tickKey) of the current trip. */
export function toggleTick(data: AppData, tripId: string, kind: string, itemId: string): AppData {
  return {
    ...data,
    trips: data.trips.map((trip) => {
      if (trip.id !== tripId) return trip;
      const done = trip.ticked[kind] ?? [];
      const nextDone = done.includes(itemId) ? done.filter((x) => x !== itemId) : [...done, itemId];
      return { ...trip, ticked: { ...trip.ticked, [kind]: nextDone } };
    }),
  };
}
