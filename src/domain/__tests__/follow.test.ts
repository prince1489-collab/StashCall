import { describe, expect, it } from 'vitest';

import { checkFollowing } from '../../follow/watch';
import { planAllReminders, reminderTripIds } from '../../reminders/plan';
import { EMPTY_DATA } from '../../storage/store';
import type { AppData } from '../../storage/store';
import { cleanCode, followAlerts, followReminders, parseFollowed, pickupPlan } from '../follow';
import type { FollowedTrip } from '../follow';
import { defaultFlight } from '../timeline';
import type { FlightLive, Trip } from '../types';

/** A family flying London to Mumbai; this phone collects them. */
const trip: Trip = {
  id: 'uk',
  name: 'Mumbai in January',
  flight: { ...defaultFlight('2027-01-06T21:40', 'Europe/London', true), airport: 'LHR', destination: 'BOM', flightNumber: 'BA199', lands: '2027-01-07T11:15' },
  itemIds: [],
  ticked: {},
  createdAt: '',
};
const people = [
  { id: 'a', name: 'Arjun' },
  { id: 'p', name: 'Priya' },
  { id: 'k', name: 'Kabir', child: true },
];
const followed: FollowedTrip = { code: 'K7PM2QXA', trip, people, pickup: true, fetchedAt: '2027-01-06T10:00:00Z' };
const KEY = 'BA199@2027-01-06';
const live = (l: Partial<FlightLive>): FlightLive => ({
  status: 'scheduled',
  checkedAt: '2027-01-06T20:00:00Z',
  scheduledDeparts: '2027-01-06T21:40:00Z',
  scheduledLands: '2027-01-07T05:45:00Z',
  ...l,
});

describe('reading what the server shares', () => {
  it('takes a trip and its people', () => {
    const r = parseFollowed({ trip: { id: 'uk', name: 'Mumbai', flight: trip.flight }, people: [{ id: 'a', name: 'Arjun' }, { name: 'no id' }] })!;
    expect(r.trip.flight?.flightNumber).toBe('BA199');
    expect(r.trip.itemIds).toEqual([]);
    expect(r.people).toEqual([{ id: 'a', name: 'Arjun' }]);
  });

  it('turns down anything else', () => {
    expect(parseFollowed(null)).toBeUndefined();
    expect(parseFollowed({ trip: { name: 'x' } })).toBeUndefined();
  });

  it('cleans a code typed with spaces', () => {
    expect(cleanCode(' k7pm 2qxa ')).toBe('K7PM2QXA');
  });
});

describe('collecting them', () => {
  it('allows 75 min out of the airport after an international flight, and an hour to drive', () => {
    const p = pickupPlan(followed, new Date('2027-01-07T00:00:00Z'))!;
    expect(p.where).toBe('Mumbai airport (BOM)');
    expect(p.out.toISOString()).toBe('2027-01-07T07:00:00.000Z'); // 12:30 in Mumbai
    expect(p.leave.toISOString()).toBe('2027-01-07T06:00:00.000Z'); // 11:30
    expect(p.liveDrive).toBe(false);
  });

  it('moves with a late landing and the live drive', () => {
    const f = { ...followed, live: { [KEY]: live({ status: 'departed', lands: '2027-01-07T06:25:00Z' }) }, drive: { minutes: 80, at: '2027-01-07T04:00:00Z' } };
    const p = pickupPlan(f, new Date('2027-01-07T04:30:00Z'))!;
    expect(p.late).toBe(40);
    expect(p.leave.toISOString()).toBe('2027-01-07T06:20:00.000Z'); // out 13:10, less 80 min
    expect(p.liveDrive).toBe(true);
  });

  it('rings an alarm when to leave home, on this phone only', () => {
    const [r] = followReminders([followed], new Date('2027-01-06T12:00:00Z'));
    expect(r.at.toISOString()).toBe('2027-01-07T06:00:00.000Z');
    expect(r.body).toBe('BA199 lands at 11:15 at Mumbai airport (BOM). They should be out around 12:30.');
    expect(followReminders([{ ...followed, pickup: false }], new Date('2027-01-06T12:00:00Z'))).toEqual([]);
    const data: AppData = { ...EMPTY_DATA, following: [followed] };
    const planned = planAllReminders(data, new Date('2027-01-06T12:00:00Z'));
    expect(planned).toHaveLength(1);
    expect(planned[0]).toMatchObject({ kind: 'followLeave', critical: true, tripId: 'follow:K7PM2QXA' });
    expect(reminderTripIds(data)).toEqual(['follow:K7PM2QXA']);
  });
});

describe('what the follower is told', () => {
  const now = new Date('2027-01-06T20:30:00Z');
  it('tells each traveller update', () => {
    const after = { ...followed, people: [{ ...people[0], status: { tripId: 'uk', step: 'security' as const, at: '2027-01-06T20:20:00Z' } }, people[1], people[2]] };
    expect(followAlerts(followed, after, now)).toEqual(['Arjun is through security']);
  });

  it('tells take-off, a landing that moves, and landing', () => {
    const before = { ...followed, live: { [KEY]: live({}) } };
    const off = { ...followed, live: { [KEY]: live({ status: 'departed', checkedAt: '2027-01-06T22:00:00Z', lands: '2027-01-07T05:45:00Z' }) } };
    expect(followAlerts(before, off, now)).toEqual(['BA199 has taken off from London, landing at 11:15 Mumbai time.']);
    const later = { ...followed, live: { [KEY]: live({ status: 'departed', checkedAt: '2027-01-07T03:00:00Z', lands: '2027-01-07T06:15:00Z' }) } };
    expect(followAlerts(off, later, now)).toEqual(['BA199 now lands at 11:45, 30 min late.']);
    const down = { ...followed, live: { [KEY]: live({ status: 'landed', checkedAt: '2027-01-07T06:20:00Z', lands: '2027-01-07T06:12:00Z' }) } };
    expect(followAlerts(later, down, now)).toEqual(['BA199 has landed in Mumbai at 11:42.']);
  });

  it('uses the family phones’ checks too', () => {
    const after = { ...followed, trip: { ...trip, live: { [KEY]: live({ status: 'cancelled', checkedAt: '2027-01-06T21:00:00Z' }) } } };
    expect(followAlerts(followed, after, now)).toEqual(['BA199 is cancelled.']);
  });
});

describe('checking followed trips', () => {
  const data: AppData = { ...EMPTY_DATA, home: { lat: 19.0, lng: 72.8, name: 'Home' }, following: [followed] };

  it('fetches updates, checks the flight and the drive, and tells what changed', async () => {
    const calls: string[] = [];
    const r = await checkFollowing(data, new Date('2027-01-07T04:30:00Z'), {
      followed: async () => ({ trip, people: [{ ...people[0], status: { tripId: 'uk', step: 'boarded', at: '2027-01-06T21:00:00Z' } }, people[1]] }),
      flight: async (f) => {
        calls.push(f);
        return live({ status: 'departed', checkedAt: '2027-01-07T04:30:00Z', lands: '2027-01-07T05:45:00Z' });
      },
      drive: async () => 3900,
    });
    expect(r.checked).toBe(true);
    expect(calls).toEqual(['BA199']);
    const after = r.patch(data).following![0];
    expect(after.live?.[KEY]?.status).toBe('departed');
    expect(after.drive?.minutes).toBe(65);
    expect(after.people).toHaveLength(2);
    expect(r.alerts).toContain('BA199 has taken off from London, landing at 11:15 Mumbai time.');
  });

  it('says when the family stops sharing', async () => {
    const r = await checkFollowing(data, new Date('2027-01-06T12:00:00Z'), {
      followed: async () => 'gone',
      flight: async () => undefined,
      drive: async () => undefined,
    });
    expect(r.patch(data).following![0].gone).toBe(true);
    expect(r.alerts).toEqual(['Mumbai in January: the family stopped sharing this trip.']);
  });

  it('far from travel, only asks for changes now and then, and checks no flights', async () => {
    const api = {
      followed: async () => ({ trip: { ...trip, name: 'Mumbai, Jan' }, people }),
      flight: async (): Promise<FlightLive | undefined> => {
        throw new Error('not asked');
      },
      drive: async () => undefined,
    };
    const r = await checkFollowing(data, new Date('2026-12-21T12:00:00Z'), api);
    expect(r.patch(data).following![0].trip.name).toBe('Mumbai, Jan');
    const soon = await checkFollowing(r.patch(data), new Date('2026-12-21T13:00:00Z'), api);
    expect(soon.checked).toBe(false);
  });
});

describe('review fixes', () => {
  it('keeps the leave alarm after landing when leaving comes after touchdown', () => {
    const f = { ...followed, live: { [KEY]: live({ status: 'landed', checkedAt: '2027-01-07T05:50:00Z', lands: '2027-01-07T05:45:00Z' }) } };
    const [r] = followReminders([f], new Date('2027-01-07T05:50:00Z'));
    expect(r.at.toISOString()).toBe('2027-01-07T06:00:00.000Z');
  });
});
