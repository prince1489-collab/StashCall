import { describe, expect, it } from 'vitest';

import { EMPTY_DATA } from '../../storage/store';
import type { AppData } from '../../storage/store';
import { mergeTrip } from '../../sync/records';
import { leaveSoon, nextUp } from '../nextUp';
import { prepTasks, setVisa } from '../prep';
import { showStatus } from '../status';
import { buildTimeline, defaultFlight } from '../timeline';
import type { Item, Person, Trip } from '../types';

const IN = 'Asia/Kolkata';
const trip: Trip = {
  id: 't',
  name: 'Mumbai',
  flight: { ...defaultFlight('2027-01-06T21:40', 'Europe/London', true), airport: 'LHR', destination: 'BOM', lands: '2027-01-07T11:15' },
  checkout: { checkout: '2027-01-13T12:00', timeZone: IN, sweepMinutesBefore: 60, hotelName: 'the hotel' },
  returnFlight: { ...defaultFlight('2027-02-01T13:20', IN, true), airport: 'BOM', destination: 'LHR', lands: '2027-02-01T18:10' },
  itemIds: ['i'],
  ticked: {},
  createdAt: '2026-12-22T09:00:00Z',
};
const people: Person[] = [
  { id: 'k', name: 'Kabir', passportCountry: 'GB', oci: true, passportExpires: '2031-01-01', ownPhone: true },
  { id: 'p', name: 'Priya', passportCountry: 'GB', passportExpires: '2031-01-01', ownPhone: true },
  { id: 'a', name: 'Aarav', passportCountry: 'GB', passportExpires: '2031-01-01', child: true },
];
const data: AppData = { ...EMPTY_DATA, owners: people, meId: 'k', trips: [trip], items: [{ id: 'i', name: 'Passports', moment: 'home', createdAt: '' } as Item] };
const calm = { alarmsOk: true, backedUp: true, soon: false };
const at = (iso: string) => new Date(iso);
const keys = (t: Trip, d: AppData, phone = calm, now = at('2026-12-22T09:00:00Z')) => nextUp(t, t, d, phone, now).map((x) => x.key);

describe('visas, one person at a time', () => {
  it('names each person who needs one, and is done only when all have it', () => {
    const visa = nextUp(trip, trip, data, calm, at('2026-12-22T09:00:00Z')).find((t) => t.key === 'visa')!;
    expect(visa.title).toBe('2 people need an India e-visa');
    expect(visa.why).toBe('Still to apply: Priya and Aarav');
    const one = setVisa(data, 't', 'p:IN', 'got', () => 'v');
    expect(prepTasks(one.trips[0], one).find((t) => t.kind === 'visa')!.status).toBe('todo');
    expect(nextUp(one.trips[0], one.trips[0], one, calm, at('2026-12-22T09:00:00Z')).find((t) => t.key === 'visa')!.title).toBe('Aarav: India e-visa');
    const both = setVisa(one, 't', 'a:IN', 'got', () => 'v');
    expect(prepTasks(both.trips[0], both).find((t) => t.kind === 'visa')!.status).toBe('done');
    expect(both.items.some((i) => i.presetId === 'visa')).toBe(true);
    // Changed back: the task opens again.
    const back = setVisa(both, 't', 'a:IN', 'applied', () => 'v');
    expect(prepTasks(back.trips[0], back).find((t) => t.kind === 'visa')!.status).toBe('todo');
    expect(back.items.some((i) => i.presetId === 'visa')).toBe(false);
  });

  it('reminds the evening the trip is added, then every few days', () => {
    const days = prepTasks(trip, data).find((t) => t.kind === 'visa')!.remindAt.map((d) => d.toISOString().slice(0, 10));
    expect(days).toEqual(['2026-12-22', '2026-12-25', '2026-12-28', '2026-12-31', '2027-01-03']);
  });

  it("keeps both phones' answers", () => {
    const v = (key: string, when: string) => ({ ...trip, visas: { [key]: { state: 'got' as const, at: when } } }) as never;
    const m = mergeTrip(JSON.stringify(trip), v('p:IN', '2026-12-23T00:00:00Z'), v('a:IN', '2026-12-24T00:00:00Z'));
    expect(Object.keys(m.visas!).sort()).toEqual(['a:IN', 'p:IN']);
  });
});

describe('next up', () => {
  it('puts the alarm check first and leaves pins for the last fortnight', () => {
    const k = keys(trip, data, { ...calm, alarmsOk: false, backedUp: false });
    expect(k.slice(0, 2)).toEqual(['alarms', 'visa']);
    expect(k).not.toContain('home');
    expect(keys(trip, data, calm, at('2026-12-30T09:00:00Z'))).toContain('home');
  });

  it('keeps only what could stop the trip within a day of it', () => {
    expect(keys(trip, data, { ...calm, soon: true, backedUp: false }, at('2027-01-06T09:00:00Z'))).toEqual(['visa']);
  });

  it('drops the way out once it has gone, and a hotel pin after checkout', () => {
    expect(keys(trip, data, calm, at('2027-01-08T06:00:00Z'))).toEqual(['home', 'stay:t']);
    expect(keys({ ...trip, stay: undefined }, { ...data, home: { lat: 1.5, lng: 2.5 } }, calm, at('2027-01-20T06:00:00Z'))).toEqual([]);
  });

  it('warns about the alarm only near a leave time', () => {
    const steps = buildTimeline(trip);
    expect(leaveSoon(steps, at('2027-01-05T09:00:00Z'))).toBe(true);
    expect(leaveSoon(steps, at('2026-12-22T09:00:00Z'))).toBe(false);
  });
});

describe('where everyone is', () => {
  it('shows from the day before each flight until arriving, not on the days between', () => {
    expect(showStatus(trip, people, at('2027-01-04T12:00:00Z'))).toBe(false);
    expect(showStatus(trip, people, at('2027-01-05T12:00:00Z'))).toBe(true);
    expect(showStatus(trip, people, at('2027-01-07T08:00:00Z'))).toBe(true);
    expect(showStatus(trip, people, at('2027-01-20T08:00:00Z'))).toBe(false);
    expect(showStatus(trip, people, at('2027-02-01T03:00:00Z'))).toBe(true);
  });
});
