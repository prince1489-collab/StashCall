import { describe, expect, it } from 'vitest';

import { EMPTY_DATA } from '../../storage/store';
import type { AppData } from '../../storage/store';
import { checkNow } from '../../live/watch';
import { leaveNews, saidByLeave } from '../leave';
import { checkEvery, dueFlights, liveAlerts, livePlan, mergeLive, pruneLive, trackedFlights, withLive } from '../live';
import { buildTimeline, defaultFlight } from '../timeline';
import { drives, trafficAlert, trafficDue, withTraffic } from '../traffic';
import type { FlightLeg, FlightLive, Person, Trip } from '../types';

// Made-up flights and people.
const IST = 'Asia/Kolkata';
const people: Person[] = [
  { id: 'me', name: 'Aman', ownPhone: true },
  { id: 'dad', name: 'Raj', ownPhone: true },
];

function leg(over: Partial<FlightLeg>): FlightLeg {
  return { ...defaultFlight('2026-12-06T07:00', IST, false), ...over };
}

// Aman: Mumbai to Delhi, then Delhi T1 to Pantnagar.
const mine = leg({
  flightNumber: '6E100',
  airport: 'BOM',
  terminal: 'T2',
  destination: 'PGH',
  arrives: '2026-12-06T09:10',
  lands: '2026-12-06T13:05',
  connections: [{ departure: '2026-12-06T12:00', timeZone: IST, flightNumber: '6E7415', airport: 'DEL', destination: 'PGH', terminal: 'T1', arrives: '2026-12-06T13:05' }],
});
// Raj: Udaipur to Delhi T2, then the same Delhi flight.
const dads = leg({
  departure: '2026-12-06T08:00',
  flightNumber: '6E2008',
  airport: 'UDR',
  destination: 'PGH',
  arrives: '2026-12-06T09:35',
  lands: '2026-12-06T13:05',
  connections: mine.connections,
});

function trip(live?: Trip['live']): Trip {
  return {
    id: 't1',
    name: 'Wedding',
    flight: mine,
    personFlights: { dad: { flight: dads } },
    travellerIds: ['me', 'dad'],
    itemIds: [],
    ticked: {},
    createdAt: '2026-11-30T00:00:00Z',
    ...(live && { live }),
  };
}

const ist = (local: string) => new Date(`${local}:00+05:30`).toISOString();

/** Raj's first flight, late by `late` minutes at both ends. */
function dadLate(late: number, over: Partial<FlightLive> = {}): Record<string, FlightLive> {
  const add = (local: string) => new Date(new Date(ist(local)).getTime() + late * 60000).toISOString();
  return {
    '6E2008@2026-12-06': {
      status: late > 0 ? 'delayed' : 'scheduled',
      scheduledDeparts: ist('2026-12-06T08:00'),
      departs: add('2026-12-06T08:00'),
      scheduledLands: ist('2026-12-06T09:35'),
      lands: add('2026-12-06T09:35'),
      arrivalTerminal: 'T2',
      checkedAt: '2026-12-06T01:00:00Z',
      ...over,
    },
  };
}

describe('which flights to watch', () => {
  it('lists each flight once, with everyone on it', () => {
    const f = trackedFlights(trip(), people);
    expect(f.map((x) => x.key)).toEqual(['6E100@2026-12-06', '6E2008@2026-12-06', '6E7415@2026-12-06']);
    expect(f.find((x) => x.flight === '6E7415')!.people.sort()).toEqual(['dad', 'me']);
    expect(f.find((x) => x.flight === '6E2008')).toMatchObject({ from: 'UDR', to: 'DEL', people: ['dad'] });
  });

  it('checks from a day before, more often as it gets close, and stops once landed', () => {
    const f = trackedFlights(trip(), people).find((x) => x.flight === '6E2008')!;
    expect(checkEvery(f, undefined, new Date(ist('2026-12-05T06:00')))).toBeNull();
    expect(checkEvery(f, undefined, new Date(ist('2026-12-05T20:00')))).toBe(3 * 3600000);
    expect(checkEvery(f, undefined, new Date(ist('2026-12-06T07:00')))).toBe(20 * 60000);
    expect(checkEvery(f, undefined, new Date(ist('2026-12-06T09:00')))).toBe(15 * 60000);
    expect(checkEvery(f, { status: 'landed', checkedAt: '' }, new Date(ist('2026-12-06T09:40')))).toBeNull();
  });

  it('is due again once the interval has passed', () => {
    const t = trip({ '6E2008@2026-12-06': { status: 'scheduled', checkedAt: ist('2026-12-06T06:50') } });
    const at = (local: string) => dueFlights(t, people, new Date(ist(local))).map((x) => x.flight);
    expect(at('2026-12-06T07:00')).not.toContain('6E2008');
    expect(at('2026-12-06T07:15')).toContain('6E2008');
  });
});

describe('a late flight moves the plan', () => {
  it("moves Raj's departure and landing, and his leave-home with 15 minutes spare", () => {
    const plan = livePlan(trip(dadLate(40)), 'dad');
    expect(plan.flight).toMatchObject({ departure: '2026-12-06T08:40', arrives: '2026-12-06T10:15', late: 40 });
    const steps = buildTimeline(plan);
    const before = buildTimeline(livePlan(trip(), 'dad'));
    const leave = (s: typeof steps) => s.find((x) => x.kind === 'leave')!.at.getTime();
    expect((leave(steps) - leave(before)) / 60000).toBe(25);
    expect(steps.find((x) => x.kind === 'takeoff')!.detail).toBe('6E2008 · 40 min late');
    expect(steps.find((x) => x.kind === 'midLand')!.detail).toMatch(/^1 h 45 min to change/);
  });

  it("leaves Aman's own plan alone, and small delays alone", () => {
    expect(livePlan(trip(dadLate(40)), 'me').flight).toEqual(mine);
    expect(withLive(trip(dadLate(3))).personFlights).toEqual(trip().personFlights);
    expect(livePlan(trip(dadLate(3)), 'dad').flight!.departure).toBe('2026-12-06T08:00');
  });

  it('is never saved: the trip itself keeps its times', () => {
    const t = trip(dadLate(40));
    livePlan(t, 'dad');
    expect(t.personFlights!.dad.flight!.departure).toBe('2026-12-06T08:00');
  });
});

describe('what to tell', () => {
  it("tells Aman when Raj's flight runs late, once", () => {
    const after = trip(dadLate(40));
    expect(liveAlerts(trip(), after, people, 'me')).toEqual(["Raj's flight 6E2008 is running 40 min late, now leaving at 08:40."]);
    const again = trip(dadLate(42, { checkedAt: '2026-12-06T01:20:00Z' }));
    expect(liveAlerts(after, again, people, 'me')).toEqual([]);
  });

  it('tells a delay that creeps up 10 minutes at a time', () => {
    const told = [0, 10, 20, 30, 40].map((m, i, all) =>
      liveAlerts(trip(dadLate(all[i - 1] ?? 0, { checkedAt: `t${i}` })), trip(dadLate(m, { checkedAt: `t${i + 1}` })), people, 'me'),
    );
    expect(told.flat()).toEqual([
      "Raj's flight 6E2008 is running 20 min late, now leaving at 08:20.",
      "Raj's flight 6E2008 is running 30 min late, now leaving at 08:30.",
    ]);
  });

  it('warns when a terminal change makes the same gap tight', () => {
    // 6E2008 lands at T2 at 11:10: 50 min, fine if 6E7415 leaves from T2, not from T1.
    const t = (terminal: string, checkedAt: string) =>
      trip({ ...dadLate(95, { checkedAt }), '6E7415@2026-12-06': { status: 'scheduled', terminal, checkedAt } });
    expect(liveAlerts(t('T2', 'a'), t('T2', 'b'), people, 'me').filter((x) => x.startsWith('Tight'))).toEqual([]);
    expect(liveAlerts(t('T2', 'a'), t('T1', 'b'), people, 'me')).toContain('Tight connection: Raj has 50 min in Delhi for 6E7415 from T1.');
  });

  it('finds a landing before a connection when a delay pushes it past midnight', () => {
    const late = leg({ departure: '2026-12-06T23:30', flightNumber: '6E9', airport: 'UDR', destination: 'PGH', arrives: '2026-12-07T00:50', lands: '2026-12-07T08:00',
      connections: [{ departure: '2026-12-07T06:00', timeZone: IST, flightNumber: '6E10', airport: 'DEL', destination: 'PGH', terminal: 'T1', arrives: '2026-12-07T08:00' }] });
    const base: Trip = { ...trip(), flight: late, personFlights: undefined, travellerIds: ['me'] };
    const live = (status: FlightLive['status'], checkedAt: string): Trip['live'] => ({
      '6E9@2026-12-06': { status, scheduledDeparts: ist('2026-12-06T23:30'), departs: ist('2026-12-07T00:30'), scheduledLands: ist('2026-12-07T00:50'), lands: ist('2026-12-07T01:50'), checkedAt },
    });
    const out = liveAlerts({ ...base, live: live('delayed', 'a') }, { ...base, live: live('landed', 'b') }, people, 'me');
    expect(out).toEqual(['You landed in Delhi at 01:50: 4 h 10 min to make 6E10 from T1.']);
  });

  it('shows and tells "Delayed" when there is no new time yet', () => {
    const after = trip({ '6E2008@2026-12-06': { status: 'delayed', checkedAt: 'b' } });
    expect(liveAlerts(trip(), after, people, 'me')).toEqual(["Raj's flight 6E2008 is delayed. No new time yet."]);
    expect(livePlan(after, 'dad').flight).toMatchObject({ liveStatus: 'Delayed, no new time yet', liveChecked: { at: 'b', known: true } });
    expect(livePlan(trip(dadLate(40)), 'dad').flight!.liveStatus).toBeUndefined();
  });

  it('shows and tells a likely delay without moving the plan', () => {
    const l: FlightLive = { status: 'scheduled', scheduledDeparts: ist('2026-12-06T08:00'), departs: ist('2026-12-06T08:00'), likelyDeparts: ist('2026-12-06T08:20'), checkedAt: 'b' };
    const after = trip({ '6E2008@2026-12-06': l });
    expect(liveAlerts(trip(), after, people, 'me')).toEqual(["Raj's flight 6E2008 will probably leave about 20 min late. No new time from the airline yet, so keep to the plan."]);
    const f = livePlan(after, 'dad').flight!;
    expect(f).toMatchObject({ departure: '2026-12-06T08:00', liveStatus: 'Likely about 20 min late, no new time yet' });
    expect(f.late).toBeUndefined();
    // Not told again until it moves a 15-minute step.
    expect(liveAlerts(after, trip({ '6E2008@2026-12-06': { ...l, likelyDeparts: ist('2026-12-06T08:25'), checkedAt: 'c' } }), people, 'me')).toEqual([]);
  });

  it('tells when a connection gets tight, naming the terminal', () => {
    const out = liveAlerts(trip(), trip(dadLate(120)), people, 'me');
    expect(out).toContain('Tight connection: Raj has 25 min in Delhi for 6E7415 from T1.');
  });

  it('tells Raj himself, as "you"', () => {
    const out = liveAlerts(trip(), trip(dadLate(120)), people, 'dad');
    expect(out).toContain('Your flight 6E2008 is running 2 h late, now leaving at 10:00.');
    expect(out).toContain('Tight connection: you have 25 min in Delhi for 6E7415 from T1.');
  });

  it('tells when Raj lands in Delhi, with the time to make the next flight', () => {
    const before = trip(dadLate(0));
    const after = trip(dadLate(0, { status: 'landed', checkedAt: '2026-12-06T04:10:00Z' }));
    expect(liveAlerts(before, after, people, 'me')).toEqual(['Raj landed in Delhi at 09:35: 2 h 25 min to make 6E7415 from T1.']);
  });

  it('tells about a cancellation', () => {
    const after = trip({ '6E7415@2026-12-06': { status: 'cancelled', checkedAt: '2026-12-06T01:00:00Z' } });
    expect(liveAlerts(trip(), after, people, 'me')).toEqual(['Your and Raj\'s flight 6E7415 is cancelled. Check with the airline for another flight.']);
  });
});

describe('two phones checking', () => {
  it('keeps the newer check of each flight', () => {
    const a = { x: { status: 'scheduled' as const, checkedAt: '2026-12-06T01:00:00Z' } };
    const b = { x: { status: 'delayed' as const, checkedAt: '2026-12-06T01:10:00Z' }, y: { status: 'scheduled' as const, checkedAt: '2026-12-06T01:00:00Z' } };
    expect(mergeLive(a, b)).toEqual(b);
    expect(mergeLive(b, a)).toEqual(b);
  });

  it('drops flights from more than a week ago', () => {
    expect(pruneLive({ 'AB1@2026-11-01': { status: 'landed', checkedAt: '' } }, new Date('2026-12-06T00:00:00Z'))).toBeUndefined();
  });
});

describe('traffic before leaving', () => {
  const home = { lat: 19.07, lng: 72.88 };
  const plan = livePlan(trip(), 'me');
  const d = drives(plan, { home })[0];

  it('drives from home to the terminal, checked from three hours before leaving', () => {
    expect(d).toMatchObject({ key: 't1:out', label: 'Mumbai T2', planned: mine.travelMinutes });
    expect(trafficDue(d, undefined, new Date(d.leave.getTime() - 4 * 3600000))).toBe(false);
    expect(trafficDue(d, undefined, new Date(d.leave.getTime() - 2 * 3600000))).toBe(true);
    const last = { minutes: 50, at: new Date(d.leave.getTime() - 50 * 60000).toISOString(), departure: d.departure };
    expect(trafficDue(d, last, new Date(d.leave.getTime() - 45 * 60000))).toBe(false);
    expect(trafficDue(d, last, new Date(d.leave.getTime() - 40 * 60000))).toBe(true);
  });

  it('moves leaving earlier for a slow drive, never later for a quick one', () => {
    const now = new Date(d.leave.getTime() - 3600000);
    const slow = withTraffic(plan, { 't1:out': { minutes: 80, at: now.toISOString(), departure: d.departure } }, now);
    expect(slow.flight!.travelMinutes).toBe(80);
    expect(buildTimeline(slow).find((s) => s.kind === 'leave')!.detail).toMatch(/^Traffic: about 1 h 20 min/);
    const quick = withTraffic(plan, { 't1:out': { minutes: 20, at: now.toISOString(), departure: d.departure } }, now);
    expect(quick.flight!.travelMinutes).toBe(mine.travelMinutes);
  });

  it('says when to leave, once, and again if it gets ten minutes worse', () => {
    const extra = 80 - d.planned;
    const said = trafficAlert(d, undefined, 80, 'Asia/Kolkata');
    expect(said).toMatch(new RegExp(`^Heavy traffic to Mumbai T2: about 1 h 20 min. Leave by \\d\\d:\\d\\d, ${extra} min earlier than planned.$`));
    const told = { minutes: 80, at: '', departure: d.departure };
    expect(trafficAlert(d, told, 85, 'Asia/Kolkata')).toBeUndefined();
    expect(trafficAlert(d, told, 90, 'Asia/Kolkata')).toBeDefined();
    expect(trafficAlert(d, undefined, d.planned + 5, 'Asia/Kolkata')).toBeUndefined();
    // Under the line last time, over it now: told.
    expect(trafficAlert(d, { ...told, minutes: d.planned + 5 }, d.planned + 12, 'Asia/Kolkata')).toBeDefined();
  });
});

describe('traffic after landing', () => {
  const home = { lat: 19.07, lng: 72.88 };
  // Coming home: Pantnagar to Mumbai, landing 23:05.
  const back = leg({ departure: '2026-12-08T20:45', flightNumber: '6E200', airport: 'PGH', destination: 'BOM', lands: '2026-12-08T23:05' });
  const plan: Trip = { ...trip(), returnFlight: back };
  const d = drives(plan, { home }).find((x) => x.landed)!;

  it('drives from the arrival airport home, checked from 90 minutes before the car', () => {
    expect(d).toMatchObject({ key: 't1:homeLanded', label: 'home', to: home });
    expect(d.leave.toISOString()).toBe(ist('2026-12-08T23:35'));
    expect(trafficDue(d, undefined, new Date(ist('2026-12-08T21:30')))).toBe(false);
    expect(trafficDue(d, undefined, new Date(ist('2026-12-08T22:30')))).toBe(true);
    const last = { minutes: 50, at: ist('2026-12-08T22:30'), departure: d.departure };
    expect(trafficDue(d, last, new Date(ist('2026-12-08T22:40')))).toBe(false);
    expect(trafficDue(d, last, new Date(ist('2026-12-08T22:45')))).toBe(true);
  });

  it('takes the traffic time, quicker or slower, and shows when you get home', () => {
    const now = new Date(ist('2026-12-08T22:30'));
    const slow = withTraffic(plan, { 't1:homeLanded': { minutes: 70, at: now.toISOString(), departure: d.departure } }, now);
    expect(slow.returnFlight).toMatchObject({ onwardMinutes: 70, onwardTraffic: { minutes: 70 } });
    const quick = withTraffic(plan, { 't1:homeLanded': { minutes: 25, at: now.toISOString(), departure: d.departure } }, now);
    expect(quick.returnFlight!.onwardMinutes).toBe(25);
    expect(trafficAlert(d, undefined, 70, IST)).toBe('Traffic to home: about 1 h 10 min from the airport. Home by about 00:45.');
    const told = { minutes: 70, at: '', departure: d.departure };
    expect(trafficAlert(d, told, 75, IST)).toBeUndefined();
    expect(trafficAlert(d, told, 55, IST)).toBeDefined();
  });
});

describe('one alert when the time to leave moves', () => {
  const now = new Date(ist('2026-12-06T03:00'));
  const mineLate = (late: number): Record<string, FlightLive> => ({
    '6E100@2026-12-06': {
      status: 'delayed',
      scheduledDeparts: ist('2026-12-06T07:00'),
      departs: new Date(new Date(ist('2026-12-06T07:00')).getTime() + late * 60000).toISOString(),
      checkedAt: `c${late}`,
    },
  });

  it('says when to leave and why, in place of the delay alert', () => {
    const before = { trips: [trip()] };
    const after = { trips: [trip(mineLate(40))] };
    const news = leaveNews(before, after, 'me', now);
    expect(news).toEqual([
      { tripId: 't1', flight: '6E100', text: expect.stringMatching(/^Leave for the airport at \d\d:\d\d, 25 min later than before\. Your flight 6E100 is running 40 min late, now leaving at 07:40\.$/) },
    ]);
    expect(saidByLeave('Your flight 6E100 is running 40 min late, now leaving at 07:40.', news)).toBe(true);
    expect(saidByLeave("Raj's flight 6E2008 is running 40 min late, now leaving at 08:40.", news)).toBe(false);
  });

  it('says nothing for small moves or a trip edited by hand', () => {
    expect(leaveNews({ trips: [trip()] }, { trips: [trip(mineLate(5))] }, 'me', now)).toEqual([]);
    const edited = { ...trip(), flight: { ...mine, departure: '2026-12-06T09:00' } };
    expect(leaveNews({ trips: [trip()] }, { trips: [edited] }, 'me', now)).toEqual([]);
  });
});

describe('one round of the watcher', () => {
  it('checks due flights and traffic, and patches them in', async () => {
    const data: AppData = { ...EMPTY_DATA, owners: people, meId: 'me', trips: [trip()], home: { lat: 19.07, lng: 72.88 } };
    const now = new Date(ist('2026-12-06T03:30'));
    const asked: string[] = [];
    const r = await checkNow(data, now, {
      flight: async (f) => {
        asked.push(f);
        return { status: 'scheduled', checkedAt: now.toISOString() };
      },
      drive: async () => 75 * 60,
    });
    expect(asked.sort()).toEqual(['6E100', '6E2008', '6E7415']);
    const after = r.patch(data);
    expect(Object.keys(after.trips[0].live!)).toHaveLength(3);
    expect(after.traffic?.['t1:out']).toMatchObject({ minutes: 75 });
    // Traffic to the airport is told with the leave time it moves, not here.
    expect(r.alerts).toEqual([]);
    const news = leaveNews(data, { trips: after.trips, traffic: after.traffic }, 'me', now);
    expect(news).toHaveLength(1);
    expect(news[0].text).toMatch(/^Leave for the airport at \d\d:\d\d, \d+ min earlier than before\. Traffic: about 1 h 15 min to Mumbai T2\.$/);
  });

  it('saves traffic against a delay found in the same round, so both reach the leave alert', async () => {
    const data: AppData = { ...EMPTY_DATA, owners: people, meId: 'me', trips: [trip()], home: { lat: 19.07, lng: 72.88 } };
    const now = new Date(ist('2026-12-06T03:00'));
    const r = await checkNow(data, now, {
      flight: async (f) =>
        f === '6E100'
          ? { status: 'delayed', scheduledDeparts: ist('2026-12-06T07:00'), departs: ist('2026-12-06T07:40'), checkedAt: now.toISOString() }
          : { status: 'scheduled', checkedAt: now.toISOString() },
      drive: async () => 100 * 60,
    });
    const after = r.patch(data);
    const news = leaveNews(data, { trips: after.trips, traffic: after.traffic }, 'me', now);
    expect(news[0].text).toMatch(/Traffic: about 1 h 40 min to Mumbai T2\. Your flight 6E100 is running 40 min late/);
  });

  it('does nothing when the server functions are not set up', async () => {
    const data: AppData = { ...EMPTY_DATA, owners: people, meId: 'me', trips: [trip()] };
    const r = await checkNow(data, new Date(ist('2026-12-06T04:30')), { flight: async () => undefined, drive: async () => undefined });
    expect(r.checked).toBe(false);
    expect(r.patch(data)).toBe(data);
  });
});
