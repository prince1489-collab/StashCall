import { describe, expect, it } from 'vitest';

import { planAllReminders } from '../../reminders/plan';
import { EMPTY_DATA } from '../../storage/store';
import type { AppData } from '../../storage/store';
import { arrivedWell, lastDrive, leftOnTime, saveReview } from '../afterTrip';
import { packedWords, progressWords } from '../checklist';
import { newTripGoing } from '../groups';
import { toggleStep } from '../stepsDone';
import { zoneCity } from '../stops';
import { buildTimeline, defaultFlight } from '../timeline';
import { stepItemNames } from '../tripItems';
import { isAutoName, stayDates } from '../trips';
import type { Item, Person, Trip } from '../types';

const item = (id: string, name: string, more: Partial<Item> = {}): Item => ({ id, name, moment: 'both', createdAt: '', ...more });
const trip: Trip = {
  id: 't',
  name: 'Mumbai in January',
  flight: { ...defaultFlight('2027-01-06T21:40', 'Europe/London', true), airport: 'LHR', destination: 'BOM', travelMinutes: 75, lands: '2027-01-07T11:15' },
  returnFlight: { ...defaultFlight('2027-02-01T13:20', 'Asia/Kolkata', true), airport: 'BOM', destination: 'LHR' },
  itemIds: ['a', 'b', 'c'],
  ticked: {},
  createdAt: '2026-12-22T09:00:00Z',
};
const people: Person[] = [
  { id: 'k', name: 'Kabir', passportCountry: 'GB', oci: true, passportExpires: '2031-01-01' },
  { id: 'p', name: 'Priya', passportCountry: 'GB', passportExpires: '2031-01-01' },
];
const items = [item('a', 'Charger'), item('b', 'Glasses', { packerId: 'p' }), item('c', 'Toy', { packerId: 'p' })];
const data: AppData = { ...EMPTY_DATA, owners: people, meId: 'k', items, trips: [trip], insurance: 'annual' };

describe('after a trip', () => {
  it('puts what nearly got left at the top of the next list', () => {
    const d = saveReview(data, 't', ['c'], 'Night light', () => 'n');
    expect(d.trips[0].reviewed).toBe(true);
    expect(d.items.find((i) => i.id === 'n')).toMatchObject({ name: 'Night light', nearlyLeft: 1 });
    const next: Trip = { ...trip, itemIds: d.items.map((i) => i.id) };
    const pack = buildTimeline(next).find((s) => s.kind === 'pack')!;
    expect(stepItemNames(next, d.items, pack)).toEqual(['Toy', 'Night light', 'Charger', 'Glasses']);
  });

  it('counts a thing already on the list, however it was typed', () => {
    const d = saveReview(data, 't', [], ' charger ', () => 'n');
    expect(d.items).toHaveLength(3);
    expect(d.items[0].nearlyLeft).toBe(1);
  });

  it('says they left on time only when they ticked it', () => {
    const steps = buildTimeline(trip);
    const leave = steps.find((s) => s.kind === 'leave')!;
    expect(leftOnTime(trip, steps, 'k')).toBeUndefined();
    const tick = (min: number) => toggleStep(data, 't', 'k', leave, steps, 'k', new Date(leave.at.getTime() + min * 60000)).trips[0];
    expect(leftOnTime(tick(5), steps, 'k')).toBe('You left on time.');
    expect(leftOnTime(tick(40), steps, 'k')).toBeUndefined();
  });

  it('remembers when nothing nearly got left', () => {
    expect(saveReview(data, 't', [], '', () => 'n').trips[0].nothingLeft).toBe(true);
    expect(saveReview(data, 't', ['a'], '', () => 'n').trips[0].nothingLeft).toBeUndefined();
  });

  it('says it went well on landing, from their own ticks only', () => {
    const steps = buildTimeline(trip);
    const leave = steps.find((s) => s.kind === 'leave')!;
    const landed = new Date('2027-01-07T06:00:00Z');
    const left = toggleStep(data, 't', 'k', leave, steps, 'k', leave.at).trips[0];
    expect(arrivedWell(trip, steps, items, people, 'k', landed)).toBeUndefined();
    expect(arrivedWell(left, steps, items, people, 'k', landed)).toBe('You left on time.');
    const all = { ...left, ticked: { leaveCheck: ['a', 'b', 'c'] } };
    expect(arrivedWell(all, steps, items, people, 'k', landed)).toBe('You left on time, with everything on your list.');
    // Not before landing.
    expect(arrivedWell(all, steps, items, people, 'k', new Date('2027-01-06T22:00:00Z'))).toBeUndefined();
  });

  it('starts the next trip with whoever went on the last one', () => {
    expect(newTripGoing({ ...data, trips: [{ ...trip, travellerIds: ['p', 'gone'] }] })).toEqual(['p']);
    expect(newTripGoing(data)).toEqual(['k', 'p']);
  });

  it('starts the drive to a known airport from last time', () => {
    expect(lastDrive([trip], 'LHR')).toBe(75);
    expect(lastDrive([trip], 'LGW')).toBeUndefined();
  });
});

describe('the evening before', () => {
  it('gives tomorrow’s leave time with the packing reminder', () => {
    const pack = planAllReminders(data, new Date('2026-12-23T09:00:00Z')).find((r) => r.kind === 'pack')!;
    expect(pack.body).toContain('Leave home tomorrow at 17:25.');
  });

  it('says today when a flight just after midnight means leaving that same evening', () => {
    const night: Trip = { ...trip, flight: { ...trip.flight!, departure: '2027-01-07T02:15', lands: '2027-01-07T16:00', bufferMinutes: 180, travelMinutes: 60 } };
    const pack = planAllReminders({ ...data, trips: [night] }, new Date('2026-12-23T09:00:00Z')).find((r) => r.kind === 'pack')!;
    expect(pack.at.toISOString().slice(0, 10)).toBe('2027-01-06');
    expect(pack.body).toContain('Leave home today at 22:15.');
  });
});

describe('three days before', () => {
  const summary = (d: AppData) => planAllReminders(d, new Date('2026-12-23T09:00:00Z')).find((r) => r.kind === 'summary')!;

  it('says when to leave and what is still open', () => {
    const r = summary(data);
    expect(r.at.toISOString()).toBe('2027-01-03T18:00:00.000Z');
    expect(r.title).toBe('Mumbai in January: 3 days to go');
    expect(r.body).toBe('Leave home at 17:25 on Wednesday. Still to do: Priya: India e-visa.');
  });

  it('says so when everything is sorted', () => {
    const r = summary({ ...data, trips: [{ ...trip, prep: { visa: 'done' } }] });
    expect(r.body).toContain('Everything is sorted.');
  });
});

describe('words', () => {
  it('says how a list stands and with whom', () => {
    expect(progressWords(items, ['a'], people, 'k')).toBe('Charger packed. 2 things left, both with Priya');
    expect(progressWords(items, ['a'], people, 'p')).toBe('Charger packed. 2 things left, both with you');
    expect(progressWords(items, ['b', 'c'], people, 'k')).toBe('Toy packed. 1 thing left');
    expect(progressWords(items, [], people, 'k')).toBe('3 things left: 2 with Priya');
    expect(progressWords(items, ['a', 'b', 'c'], people, 'k')).toBe('All done. Have a good trip.');
  });

  it("says what someone else has still to pack, from the evening before", () => {
    const steps = buildTimeline(trip);
    const evening = new Date('2027-01-05T21:00:00Z');
    expect(packedWords(trip, items, steps, people, 'p', new Date('2027-01-05T12:00:00Z'))).toBeUndefined();
    expect(packedWords({ ...trip, ticked: { pack: ['b'] } }, items, steps, people, 'p', evening)).toBe('Still to pack: Toy');
    expect(packedWords({ ...trip, ticked: { pack: ['b', 'c'] } }, items, steps, people, 'p', evening)).toBe('All packed');
    expect(packedWords(trip, items, steps, people, 'k', evening)).toBeUndefined();
  });

  it('names India by the city they are in, and dates a stay', () => {
    expect(zoneCity(trip, 'Asia/Kolkata')).toBe('Mumbai');
    expect(zoneCity(trip, 'Europe/Paris')).toBeUndefined();
    expect(stayDates('2027-01-07T15:00', '2027-01-13T12:00')).toBe('7 to 13 Jan');
    expect(stayDates('2027-01-13T13:00', '2027-02-01T12:00')).toBe('13 Jan to 1 Feb');
  });

  it('knows a name made from the country as its own', () => {
    expect(isAutoName('India in January', trip.flight, () => undefined)).toBe(true);
    expect(isAutoName('Wedding in January', trip.flight, () => undefined)).toBe(false);
  });
});
