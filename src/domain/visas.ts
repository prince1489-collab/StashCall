import { needsApplying } from './entry';
import type { EntryCheck, TripEntry } from './entry';
import type { Trip, VisaState } from './types';

/**
 * Visas, one person at a time: a family of six can need five e-visas, and
 * one tick for the lot hides the one nobody applied for. Each traveller who
 * needs one is on their own row: needed, applied, got it.
 */
export interface VisaRow {
  key: string;
  personId: string;
  name: string;
  country: string;
  check: EntryCheck;
  state: VisaState;
}

export const visaKey = (personId: string, country: string) => `${personId}:${country}`;

/** Everyone on the trip who must sort a visa or authorisation, with how far each has got. */
export function visaRows(trip: Pick<Trip, 'visas'>, entry: TripEntry): VisaRow[] {
  return entry.checks.filter(needsApplying).flatMap((check) =>
    (check.ids ?? []).map((personId, i) => {
      const key = visaKey(personId, check.country);
      return { key, personId, name: check.names[i], country: check.country, check, state: trip.visas?.[key]?.state ?? 'needed' };
    }),
  );
}

/** Nobody left to apply or wait for, and every passport going is known. */
export function visasSorted(rows: VisaRow[], entry: TripEntry): boolean {
  return rows.length > 0 && entry.missing.length === 0 && rows.every((r) => r.state === 'got');
}

/** "Priya and Aarav still to apply. Baby applied, waiting." Undefined when there is nothing open. */
export function visaProgress(rows: VisaRow[]): string | undefined {
  const names = (state: VisaState) => rows.filter((r) => r.state === state).map((r) => r.name);
  const list = (n: string[]) => (n.length > 1 ? `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}` : n[0]);
  const todo = [...new Set(names('needed'))];
  const waiting = [...new Set(names('applied'))];
  return (
    [todo.length > 0 && `Still to apply: ${list(todo)}.`, waiting.length > 0 && `Applied, waiting: ${list(waiting)}.`].filter(Boolean).join(' ') || undefined
  );
}

/** Both phones' answers: for each person, whichever was tapped last. */
export function mergeVisas(mine: Trip['visas'], theirs: Trip['visas']): Trip['visas'] {
  if (!mine && !theirs) return undefined;
  const out = { ...theirs };
  for (const [k, v] of Object.entries(mine ?? {})) if (!out[k] || Date.parse(v.at) >= Date.parse(out[k].at)) out[k] = v;
  return out;
}
