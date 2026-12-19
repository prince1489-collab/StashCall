import { describe, expect, it } from 'vitest';

import { planReminders } from '../../reminders/plan';
import { tickAll } from '../../domain/checklist';
import { checkIns } from '../checkin';
import { withStayTimes } from '../driveTime';
import { trackedFlights, withLive } from '../live';
import { pinPrompts } from '../pinPrompts';
import { stepAction } from '../rides';
import { stepKey } from '../stepsDone';
import { checkoutStop, lastStay, planJourneys, tickKey, withReadStops } from '../stops';
import { defaultTrain } from '../trains';
import { buildTimeline, defaultFlight } from '../timeline';
import { drives, withTraffic } from '../traffic';
import { travelDay } from '../travelDay';
import { tripDays } from '../trips';
import type { AppData } from '../../storage/store';
import type { FlightLeg, Item, Trip } from '../types';

const leg = (departure: string, from: string, to: string, flightNumber: string, lands?: string): FlightLeg => ({
  ...defaultFlight(departure, 'Asia/Kolkata', false),
  airport: from,
  destination: to,
  flightNumber,
  ...(lands && { lands }),
});

const home = { lat: 19.06, lng: 72.83, name: 'Home' };
const pantnagarHotel = { lat: 28.6, lng: 77.2, name: 'Pantnagar hotel' };
const udaipurHotel = { lat: 26.9, lng: 75.8, name: 'Udaipur hotel' };

/** Mumbai → Pantnagar, two nights; on to Udaipur, two nights; home to Mumbai. */
const trip: Trip = {
  id: 't',
  name: 'Pantnagar and Udaipur',
  flight: leg('2027-01-10T07:00', 'BOM', 'PGH', '6E2134', '2027-01-10T09:10'),
  checkout: { checkout: '2027-01-12T11:00', timeZone: 'Asia/Kolkata', sweepMinutesBefore: 30 },
  stay: pantnagarHotel,
  stops: [
    {
      id: 's1',
      flight: leg('2027-01-12T14:00', 'PGH', 'UDR', '6E2201', '2027-01-12T15:05'),
      checkout: { checkout: '2027-01-14T10:00', timeZone: 'Asia/Kolkata', sweepMinutesBefore: 30 },
      stay: udaipurHotel,
    },
  ],
  returnFlight: leg('2027-01-14T13:30', 'UDR', 'BOM', '6E6010', '2027-01-14T15:20'),
  itemIds: ['c', 'p'],
  ticked: {},
  createdAt: '',
};

const items: Item[] = [
  { id: 'c', name: 'Phone charger', moment: 'both', createdAt: '' },
  { id: 'p', name: 'Passports', moment: 'home', createdAt: '' },
];

describe('multi-stop trips', () => {
  it('plans the flight on from the hotel, with its own checkout', () => {
    const steps = buildTimeline(trip).filter((s) => s.stop === 's1');
    expect(steps.map((s) => s.kind)).toEqual(
      expect.arrayContaining(['stopPack', 'stopWake', 'stopLeaveCheck', 'stopLeave', 'stopAirport', 'stopTakeoff', 'land', 'arrive', 'sweep', 'checkout']),
    );
    expect(steps.find((s) => s.kind === 'stopTakeoff')!.title).toBe('Flight to Udaipur departs');
    // The room check before moving on names hotel items, not home-only ones.
    expect(steps.find((s) => s.kind === 'stopLeaveCheck')!.itemMoment).toBe('checkout');
    // The way there's steps stay the trip's own.
    expect(buildTimeline(trip).find((s) => s.kind === 'takeoff')!.stop).toBeUndefined();
  });

  it('keeps the steps in time order across the stops', () => {
    const steps = buildTimeline(trip);
    const order = ['takeoff', 'checkout', 'stopTakeoff', 'returnTakeoff'].map((k) => steps.findIndex((s) => s.kind === k));
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // Two hotel checkouts, each its own step key.
    const checkouts = steps.filter((s) => s.kind === 'checkout');
    expect(checkouts).toHaveLength(2);
    expect(new Set(checkouts.map((s) => stepKey(s, steps))).size).toBe(2);
  });

  it('gives each stop its own alarms, with the room check folded into leaving', () => {
    const reminders = planReminders(trip, items, new Date('2027-01-01T00:00:00Z'));
    const ids = reminders.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    const leave = reminders.find((r) => r.kind === 'stopLeave')!;
    expect(leave.critical).toBe(true);
    expect(leave.stop).toBe('s1');
    expect(leave.id).toBe('t:stopLeave:s1');
    expect(leave.body).toContain('Phone charger');
    expect(leave.body).not.toContain('Passports');
    expect(leave.doneKind).toBe('stopLeaveCheck');
    expect(reminders.some((r) => r.kind === 'stopLeaveCheck')).toBe(false);
    // Both hotels get a room sweep, each naming its own checkout time.
    const sweeps = reminders.filter((r) => r.kind === 'sweep');
    expect(sweeps.map((r) => r.body.slice(0, 20))).toEqual(['Checkout at 11:00. L', 'Checkout at 10:00. L']);
    expect(sweeps[1].stop).toBe('s1');
  });

  it('ticks items per stop', () => {
    const steps = buildTimeline(trip);
    const sweep = steps.filter((s) => s.kind === 'sweep');
    expect(sweep.map(tickKey)).toEqual(['sweep', 'sweep@s1']);
    const data = { trips: [trip] } as unknown as AppData;
    const next = tickAll(data, 't', tickKey(sweep[1]), ['c']);
    expect(next.trips[0].ticked).toEqual({ 'sweep@s1': ['c'] });
  });

  it('lists every journey in order, with the hotels at each end', () => {
    const js = planJourneys(trip, home);
    expect(js.map((j) => j.key)).toEqual(['out', 'stop:s1', 'home']);
    expect(js[1].from).toBe(pantnagarHotel);
    expect(js[1].to).toBe(udaipurHotel);
    expect(js[2].from).toBe(udaipurHotel);
    expect(js[2].to).toBe(home);
    expect(lastStay(trip)).toBe(udaipurHotel);
  });

  it('dates the trip from the way there to the way home', () => {
    expect(tripDays(trip)).toEqual({ from: '2027-01-10', to: '2027-01-14' });
    const noHome = { ...trip, returnFlight: undefined };
    expect(tripDays(noHome).to).toBe('2027-01-14');
  });

  it('checks live status and check-in for the flight on too', () => {
    expect(trackedFlights(trip, []).map((f) => f.flight)).toEqual(['6E2134', '6E2201', '6E6010']);
    const live = withLive({
      ...trip,
      live: { '6E2201@2027-01-12': { status: 'delayed', departs: '2027-01-12T09:30:00.000Z', scheduledDeparts: '2027-01-12T08:30:00.000Z', checkedAt: '2027-01-12T05:00:00.000Z' } },
    });
    expect(live.stops![0].flight!.late).toBe(60);
    const c = checkIns(trip).find((x) => x.stop === 's1')!;
    expect(c.flightNumbers).toEqual(['6E2201']);
  });

  it('checks traffic from the Pantnagar hotel for the flight on, and to the Udaipur hotel after landing', () => {
    const ds = drives(trip, { home, stay: trip.stay });
    expect(ds.map((d) => d.key)).toEqual(['t:out', 't:stop:s1', 't:home', 't:outLanded', 't:stopLanded:s1', 't:homeLanded']);
    expect(ds.find((d) => d.key === 't:stop:s1')!.from).toEqual({ lat: pantnagarHotel.lat, lng: pantnagarHotel.lng });
    expect(ds.find((d) => d.key === 't:home')!.from).toEqual({ lat: udaipurHotel.lat, lng: udaipurHotel.lng });
    const now = new Date('2027-01-12T06:00:00Z');
    const slow = withTraffic(trip, { 't:stop:s1': { minutes: 90, at: now.toISOString(), departure: '2027-01-12T14:00' } }, now);
    expect(slow.stops![0].flight!.travelMinutes).toBe(90);
  });

  it('messages a driver from the right hotel', () => {
    const steps = buildTimeline(trip);
    const book = steps.find((s) => s.kind === 'bookRide' && s.stop === 's1')!;
    const action = stepAction(book, steps, trip, undefined, { home, stay: trip.stay });
    expect(decodeURIComponent(action!.url)).toContain('Pantnagar hotel');
    const land = steps.find((s) => s.kind === 'land' && s.stop === 's1')!;
    expect(decodeURIComponent(stepAction(land, steps, trip, undefined, { home, stay: trip.stay })!.url)).toContain('Udaipur hotel');
  });

  it('shows one travel day at a time', () => {
    const steps = buildTimeline(trip);
    const day = travelDay(steps, new Date('2027-01-12T07:00:00Z'), () => false)!;
    // Checkout in Pantnagar and the flight to Udaipur are the same day; nothing from the 10th or 14th.
    expect(day.steps.every((s) => s.at.toISOString().startsWith('2027-01-12'))).toBe(true);
  });

  it('works out drive times from each hotel pin', () => {
    const r = withStayTimes(trip, udaipurHotel, 's1');
    // Udaipur airport to the Udaipur hotel, and back for the flight home.
    expect(r.trip.stops![0].flight!.onwardMinutes).toBeDefined();
    expect(r.trip.returnFlight!.travelMinutes).not.toBe(trip.returnFlight!.travelMinutes);
    expect(r.trip.flight).toBe(trip.flight);
    const first = withStayTimes(trip, pantnagarHotel);
    // Pantnagar's pin times the landing in Pantnagar and the flight on from Pantnagar, not the flight home.
    expect(first.trip.stops![0].flight!.travelMinutes).not.toBe(trip.stops![0].flight!.travelMinutes);
    expect(first.trip.returnFlight).toBe(trip.returnFlight);
  });

  it('asks for each hotel pin', () => {
    const bare = { ...trip, stay: undefined, stops: [{ ...trip.stops![0], stay: undefined }] };
    const ps = pinPrompts(bare, { home }, new Date('2027-01-05T00:00:00Z'));
    expect(ps.map((p) => p.key)).toEqual(['stay:t', 'stay:t:s1']);
    expect(ps[1].title).toBe('Where are you staying in Udaipur?');
  });

  it('puts hotel bookings with the stay they fall in', () => {
    expect(checkoutStop(trip, '2027-01-12T11:00')).toBeUndefined();
    expect(checkoutStop(trip, '2027-01-14T10:00')).toBe('s1');
    // Flying on at 09:00 before an 11:00 checkout: still the first hotel's.
    const early = { ...trip, stops: [{ ...trip.stops![0], flight: { ...trip.stops![0].flight!, departure: '2027-01-12T09:00' } }] };
    expect(checkoutStop(early, '2027-01-12T11:00')).toBeUndefined();
    expect(checkoutStop(early, '2027-01-13T11:00')).toBe('s1');
  });

  it('starts a stay where a train leaves too', () => {
    const byTrain = { ...trip, stops: [{ id: 't1', train: defaultTrain('2027-01-12T17:00') }] };
    expect(checkoutStop(byTrain, '2027-01-12T11:00')).toBeUndefined();
    expect(checkoutStop(byTrain, '2027-01-14T10:00')).toBe('t1');
  });

  it('turns flights in between into stops, keeping a stop already there', () => {
    let n = 0;
    const id = () => `n${++n}`;
    const on = leg('2027-01-16T09:00', 'UDR', 'PGH', '6E7001');
    const stops = withReadStops(trip.stops!, [on, trip.stops![0].flight!], id);
    expect(stops.map((s) => s.id)).toEqual(['s1', 'n1']);
    expect(stops[0].stay).toBe(udaipurHotel);
  });
});
