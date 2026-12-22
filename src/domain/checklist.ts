import type { AppData } from '../storage/store';
import type { Item, Person, TimelineStep } from './types';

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
  const start = `${left.length} thing${left.length === 1 ? '' : 's'} left`;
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
