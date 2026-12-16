import { describe, expect, it } from 'vitest';

import { buildTimeline, defaultFlight } from '../../domain/timeline';
import { stepKey } from '../../domain/stepsDone';
import type { Item, Trip } from '../../domain/types';
import { listItems, outsideQuietHours, planCheckInFollowUps, planCheckInReminders, planReminders } from '../plan';

const items: Item[] = [
  { id: 'p', name: 'Passports', moment: 'home', createdAt: '' },
  { id: 'g', name: 'Glasses', moment: 'both', createdAt: '' },
  { id: 'c', name: 'Phone charger', moment: 'both', createdAt: '' },
];

const trip: Trip = {
  id: 't1',
  name: 'Paris',
  flight: defaultFlight('2026-11-27T10:00', 'Europe/London', true),
  checkout: { checkout: '2026-12-01T11:00', timeZone: 'Europe/Paris', sweepMinutesBefore: 60 },
  itemIds: ['p', 'g', 'c'],
  ticked: {},
  createdAt: '',
};

describe('listItems', () => {
  it('reads naturally', () => {
    expect(listItems(['A'])).toBe('A');
    expect(listItems(['A', 'B', 'C'])).toBe('A, B and C');
    expect(listItems(['A', 'B', 'C', 'D'], 2)).toBe('A, B and 2 more');
  });
});

describe('planReminders', () => {
  it('plans pack, wake, leave (with the last check) and sweep with their items', () => {
    const r = planReminders(trip, items, new Date('2026-11-20T00:00:00Z'));
    expect(r.map((x) => x.kind)).toEqual(['pack', 'wake', 'leave', 'sweep']);
    expect(r[0].body).toBe("Don't forget: Passports, Glasses and Phone charger.");
    expect(r[1].body).toBe('Leave home at 06:00.');
    expect(r[2].body).toBe('Your flight departs at 10:00. Check you have: Passports, Glasses and Phone charger.');
    expect(r[2].doneKind).toBe('leaveCheck');
    expect(r[2].hasItems).toBe(true);
    expect(r[3].body).toBe('Checkout at 11:00. Look for: Glasses and Phone charger.');
    expect(r[3].at.toISOString()).toBe('2026-12-01T09:00:00.000Z');
  });

  it('skips reminders already in the past', () => {
    const r = planReminders(trip, items, new Date('2026-11-27T05:30:00Z'));
    expect(r.map((x) => x.kind)).toEqual(['leave', 'sweep']);
  });

  it('keeps leave plain once the last check is ticked off', () => {
    const r = planReminders({ ...trip, itemIds: [] }, [], new Date('2026-11-20T00:00:00Z'));
    const leave = r.find((x) => x.kind === 'leave')!;
    expect(leave.body).toBe('Your flight departs at 10:00.');
    expect(leave.doneKind).toBeUndefined();
    expect(r.map((x) => x.kind)).not.toContain('leaveCheck');
  });

  it('rings only wake and leave as alarms, and uses stable ids', () => {
    const r = planReminders(trip, items, new Date('2026-11-20T00:00:00Z'));
    expect(r.filter((x) => x.critical).map((x) => x.kind)).toEqual(['wake', 'leave']);
    expect(r[0].id).toBe('t1:pack');
  });

  it('still reminds with no items saved', () => {
    const r = planReminders({ ...trip, itemIds: [] }, [], new Date('2026-11-20T00:00:00Z'));
    expect(r[0].body).toBe('Pack tonight so tomorrow morning is calm.');
  });
});

describe('quiet hours for check-in', () => {
  it('moves a night-time check-in nudge to 07:00', () => {
    // 02:30 in Delhi is 21:00 UTC the day before.
    const at = outsideQuietHours(new Date('2026-12-03T21:00:00Z'), 'Asia/Kolkata');
    expect(at.toISOString()).toBe('2026-12-04T01:30:00.000Z');
    // 23:00 moves to the next morning.
    expect(outsideQuietHours(new Date('2026-12-04T17:30:00Z'), 'Asia/Kolkata').toISOString()).toBe('2026-12-05T01:30:00.000Z');
  });

  it('leaves daytime alone, and night alone when morning is too late', () => {
    const day = new Date('2026-12-04T06:30:00Z');
    expect(outsideQuietHours(day, 'Asia/Kolkata')).toBe(day);
    const night = new Date('2026-12-03T21:00:00Z');
    expect(outsideQuietHours(night, 'Asia/Kolkata', new Date('2026-12-04T03:00:00Z'))).toBe(night);
  });

  it('plans an IndiGo check-in for a 02:30 flight at 07:00', () => {
    const t: Trip = { ...trip, flight: { ...defaultFlight('2026-12-06T02:30', 'Asia/Kolkata', false), flightNumber: '6E2008' }, checkout: undefined };
    const [c] = planCheckInReminders(t, new Date('2026-12-01T00:00:00Z'));
    expect(c.at.toISOString()).toBe('2026-12-04T01:30:00.000Z');
    expect(c.critical).toBe(false);
  });
});

describe('check-in follow-up', () => {
  const t: Trip = {
    ...trip,
    checkout: undefined,
    flight: { ...defaultFlight('2026-12-06T07:00', 'Asia/Kolkata', false), flightNumber: 'QP1111', airport: 'BOM' },
  };

  it('nudges once at 19:00 the evening before, opening Akasa check-in', () => {
    const [r] = planCheckInFollowUps(t, new Date('2026-12-01T00:00:00Z'));
    expect(r.at.toISOString()).toBe('2026-12-05T13:30:00.000Z');
    expect(r.title).toBe('Still to check in for QP1111');
    expect(r.url).toBe('https://www.akasaair.com/check-in/web-check-in');
    expect(r.critical).toBe(false);
  });

  it('stays quiet once ticked off', () => {
    const steps = buildTimeline(t);
    const step = steps.find((s) => s.kind === 'checkin')!;
    const done = { ...t, stepsDone: { [`me|${stepKey(step, steps)}`]: { by: 'me', at: '' } } };
    expect(planCheckInFollowUps(done, new Date('2026-12-01T00:00:00Z'), 'me')).toEqual([]);
  });

  it('skips it when check-in only opens that evening', () => {
    // A 24-hour airline for a 20:00 flight opens at 20:00 the day before.
    const late: Trip = { ...t, flight: { ...t.flight!, departure: '2026-12-06T20:00', flightNumber: 'XY123' } };
    expect(planCheckInFollowUps(late, new Date('2026-12-01T00:00:00Z'))).toEqual([]);
  });
});
