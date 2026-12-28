import { describe, expect, it } from 'vitest';

import { EMPTY_DATA } from '../../storage/store';
import type { AppData } from '../../storage/store';
import { afterRemoval, couldBe, fillPerson, keepTripsAsTheyAre, parseDoor, readyToJoin } from '../door';
import { myTrips, notePlanned, plannedTrips, showsTrip } from '../people';
import type { Trip } from '../types';

const trip = (id: string, travellerIds?: string[]): Trip => ({ id, name: id, itemIds: [], ticked: {}, createdAt: '', ...(travellerIds && { travellerIds }) });
const data = (o: Partial<AppData>): AppData => ({ ...EMPTY_DATA, ...o });

const family = data({
  meId: 'me',
  owners: [{ id: 'me', name: 'Asha' }, { id: 'dad', name: 'Ravi' }, { id: 'kid', name: 'Kid', child: true }],
  trips: [trip('all'), trip('mine', ['me']), trip('dads', ['dad'])],
});

describe('whose trips show', () => {
  it('lists only trips this person is on', () => {
    expect(myTrips(family).map((t) => t.id)).toEqual(['all', 'mine']);
    expect(plannedTrips(family)).toEqual([]);
    expect(showsTrip(family, 'dads')).toBe(false);
  });

  it('keeps a trip planned here for someone else', () => {
    const d = notePlanned(family, 'dads');
    expect(plannedTrips(d).map((t) => t.id)).toEqual(['dads']);
    expect(showsTrip(d, 'dads')).toBe(true);
    // Your own trip isn't one you planned for others, and noting twice changes nothing.
    expect(notePlanned(family, 'mine')).toBe(family);
    expect(notePlanned(d, 'dads')).toBe(d);
  });

  it('moves it to your own once you are on it', () => {
    const d = notePlanned(family, 'dads');
    const on = { ...d, trips: d.trips.map((t) => (t.id === 'dads' ? { ...t, travellerIds: ['dad', 'me'] } : t)) };
    expect(plannedTrips(on)).toEqual([]);
    expect(myTrips(on).map((t) => t.id)).toContain('dads');
  });
});

describe('joining by approval', () => {
  it('reads the server’s answer and skips what it does not know', () => {
    expect(parseDoor(null)).toBeUndefined();
    expect(
      parseDoor({ code: 'ABCD2345', phones: [{ user: 'u1', person: null, joined: '2026-12-01T00:00:00Z', me: true }, 7], asking: [{ id: 'r1', name: 'Priya' }, { id: 2 }] }),
    ).toEqual({ code: 'ABCD2345', phones: [{ user: 'u1', joined: '2026-12-01T00:00:00Z', me: true }], asking: [{ id: 'r1', name: 'Priya' }] });
  });

  it('offers only adults without a phone in the family', () => {
    expect(couldBe(family.owners, 'me', []).map((p) => p.id)).toEqual(['dad']);
    expect(couldBe(family.owners, 'me', [{ user: 'u', person: 'dad', joined: '', me: false }])).toEqual([]);
  });

  it('does not put a new person on the trips there are', () => {
    const d = keepTripsAsTheyAre(family);
    expect(d.trips[0].travellerIds).toEqual(['me', 'dad', 'kid']);
    expect(d.trips[1]).toBe(family.trips[1]);
    expect(keepTripsAsTheyAre(d)).toBe(d);
    // Nobody named yet: "everyone" must not turn into nobody.
    const unnamed = data({ trips: [trip('t')] });
    expect(keepTripsAsTheyAre(unnamed)).toBe(unnamed);
  });

  it('gives a phone with nobody on it a person, and keeps its trips theirs', () => {
    const d = readyToJoin(data({ trips: [trip('t')] }), 'Priya', undefined, 'new1');
    expect(d.meId).toBe('new1');
    expect(d.owners).toEqual([{ id: 'new1', name: 'Priya' }]);
    expect(d.trips[0].travellerIds).toEqual(['new1']);
  });

  it('becomes the person the family already lists, everywhere', () => {
    const own = data({
      meId: 'm-1',
      owners: [{ id: 'm-1', name: 'Me', fullName: 'Ravi Shah' }],
      items: [{ id: 'i', name: 'Charger', ownerId: 'm-1' } as AppData['items'][number]],
      trips: [{ ...trip('t'), personFlights: { 'm-1': { flight: null } } }],
    });
    const d = readyToJoin(own, 'Ravi', 'dad', 'unused');
    expect(d.meId).toBe('dad');
    expect(d.items[0].ownerId).toBe('dad');
    expect(d.trips[0].travellerIds).toEqual(['dad']);
    expect(d.trips[0].personFlights).toEqual({ dad: { flight: null } });
    // The family's record replaces this one on sync; what only this phone knew is put back.
    const synced = { ...d, owners: [{ id: 'dad', name: 'Dad' }] };
    expect(fillPerson(synced, 'dad', own.owners[0]).owners).toEqual([{ id: 'dad', name: 'Dad', fullName: 'Ravi Shah' }]);
  });

  it('drops the family’s other trips when taken out, not your own', () => {
    expect(afterRemoval(family).trips.map((t) => t.id)).toEqual(['all', 'mine']);
    expect(afterRemoval(notePlanned(family, 'dads')).trips).toHaveLength(3);
  });
});
