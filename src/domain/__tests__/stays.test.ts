import { describe, expect, it } from 'vitest';

import { planPrepReminders, planReminders } from '../../reminders/plan';
import { presetsFor } from '../presets';
import { buildTimeline, defaultFlight } from '../timeline';
import { travelDay } from '../travelDay';
import type { Trip } from '../types';

/** London to Mumbai: a hotel, then an Airbnb across the city from 13:00. */
const trip: Trip = {
  id: 't',
  name: 'Mumbai',
  flight: { ...defaultFlight('2027-01-06T21:40', 'Europe/London', true), airport: 'LHR', destination: 'BOM', flightNumber: 'BA199', lands: '2027-01-07T11:15' },
  checkout: { checkout: '2027-01-13T12:00', timeZone: 'Asia/Kolkata', sweepMinutesBefore: 30, hotelName: 'ITC Grand Central', checkIn: '2027-01-07T15:00' },
  stops: [
    {
      id: 'airbnb',
      checkout: { checkout: '2027-02-01T12:00', timeZone: 'Asia/Kolkata', sweepMinutesBefore: 30, hotelName: 'the Airbnb', checkIn: '2027-01-13T13:00', notes: 'Flat 4B, Sea View, Bandra\nHost Rohan 98200 00000' },
    },
  ],
  itemIds: [],
  ticked: {},
  createdAt: '',
};

describe('checking in', () => {
  const steps = buildTimeline(trip);

  it('plans checking in at each stay, with the first line of its notes', () => {
    const ins = steps.filter((s) => s.kind === 'stayIn');
    expect(ins.map((s) => [s.title, s.localTime, s.stop])).toEqual([
      ['Check in at ITC Grand Central', '15:00', undefined],
      ['Check in at the Airbnb', '13:00', 'airbnb'],
    ]);
    expect(ins[1].detail).toBe('Flat 4B, Sea View, Bandra');
    expect(ins.every((s) => !s.notify)).toBe(true);
  });

  it('says when they arrive before check-in', () => {
    const arrive = steps.find((s) => s.kind === 'arrive')!;
    expect(arrive.localTime).toBe('13:30');
    expect(arrive.detail).toBe('Check-in from 15:00: ask for early check-in, or leave the bags');
  });

  it('says so for a later stop too, against that stop\'s own check-in', () => {
    const t: Trip = {
      ...trip,
      stops: [
        {
          id: 'goa',
          flight: { ...defaultFlight('2027-01-13T09:00', 'Asia/Kolkata', false), airport: 'BOM', destination: 'GOX', flightNumber: '6E5242', lands: '2027-01-13T10:15' },
          checkout: { checkout: '2027-01-16T11:00', timeZone: 'Asia/Kolkata', sweepMinutesBefore: 30, hotelName: 'Taj Holiday Village', checkIn: '2027-01-13T15:00' },
        },
      ],
    };
    const arrive = buildTimeline(t).find((s) => s.kind === 'arrive' && s.stop === 'goa')!;
    expect(arrive.detail).toBe('Check-in from 15:00: ask for early check-in, or leave the bags');
  });

  it('says nothing when check-in is open on arrival', () => {
    const t = { ...trip, checkout: { ...trip.checkout!, checkIn: '2027-01-07T12:00' } };
    expect(buildTimeline(t).find((s) => s.kind === 'arrive')!.detail).toBeUndefined();
  });
});

describe('moving across town', () => {
  const steps = buildTimeline(trip);
  const move = steps.find((s) => s.kind === 'moveOn')!;

  it('packs the evening before, leaves at checkout and says where to', () => {
    const day = steps.filter((s) => s.at >= new Date('2027-01-12T00:00:00Z') && s.at < new Date('2027-01-14T00:00:00Z'));
    expect(day.map((s) => [s.localTime, s.title])).toEqual([
      ['20:00', 'Pack to move to the Airbnb'],
      ['11:30', 'Sweep the room'],
      ['12:00', 'Check out of ITC Grand Central'],
      ['12:00', 'Travel to the Airbnb'],
      ['13:00', 'Check in at the Airbnb'],
    ]);
    expect(move.detail).toBe('1 h to spare before check-in at 13:00 · Flat 4B, Sea View, Bandra');
  });

  it('is one travel day, from the sweep to checking in', () => {
    const at = (iso: string) => travelDay(steps, new Date(iso), () => false);
    expect(at('2027-01-13T06:05:00Z')!.steps.map((s) => s.kind)).toEqual(['sweep', 'checkout', 'moveOn', 'stayIn']);
    // The days in between are quiet.
    expect(at('2027-01-20T06:00:00Z')).toBeUndefined();
  });

  it('reminds to pack and to go, with directions, without ringing', () => {
    const r = planReminders(trip, [], new Date('2027-01-12T00:00:00Z')).filter((x) => x.stop === 'airbnb' && x.at < new Date('2027-01-14T00:00:00Z'));
    expect(r.map((x) => [x.title, x.critical])).toEqual([['Pack to move to the Airbnb', false], ['Time to go to the Airbnb', false]]);
    expect(r[1].url).toContain('Sea+View');
  });

  it('uses both pins for the drive, and none when it goes by train', () => {
    const pinned: Trip = { ...trip, stay: { lat: 19.0, lng: 72.83 }, stops: [{ ...trip.stops![0], stay: { lat: 19.06, lng: 72.83 } }] };
    expect(buildTimeline(pinned).find((s) => s.kind === 'moveOn')!.detail).toMatch(/^About 45 min by car/);
    const flown: Trip = { ...trip, stops: [{ ...trip.stops![0], flight: defaultFlight('2027-01-13T15:00', 'Asia/Kolkata', false) }] };
    expect(buildTimeline(flown).some((s) => s.kind === 'moveOn')).toBe(false);
  });
});

describe('travelling with children', () => {
  it('offers children’s items only when someone is a child', () => {
    expect(presetsFor(false).some((p) => p.id === 'nappies')).toBe(false);
    expect(presetsFor(true).some((p) => p.id === 'nappies')).toBe(true);
  });

  it('says a family needs a visa each, babies too', () => {
    const owners = ['Priya', 'Kabir', 'Baby', 'Uncle', 'Aunty'].map((name, i) => ({ id: `p${i}`, name, passportCountry: 'GB' }));
    const [r] = planPrepReminders(trip, { owners } as never, new Date('2026-12-21T00:00:00Z')).filter((x) => x.kind === 'visa');
    expect(r.body).toContain('One each for all 5, children and babies too.');
  });
});

describe('getting ready with children', () => {
  it('gives a new trip 90 minutes, unless changed by hand', async () => {
    const { withChildrenTime } = await import('../defaults');
    const f = defaultFlight('2027-01-06T09:00', 'Europe/London', true);
    expect(withChildrenTime(f, true)!.getReadyMinutes).toBe(90);
    expect(withChildrenTime(f, false)!.getReadyMinutes).toBe(60);
    expect(withChildrenTime({ ...f, getReadyMinutes: 45 }, true)!.getReadyMinutes).toBe(45);
  });
});

describe('out of the airport', () => {
  it('counts immigration where the last flight lands from abroad', async () => {
    const { exitMinutes } = await import('../timeline');
    const viaDubai = { ...defaultFlight('2027-01-06T09:00', 'Europe/London', true), airport: 'LHR', destination: 'BOM', connections: [{ departure: '2027-01-07T03:00', timeZone: 'Asia/Dubai', airport: 'DXB' }] };
    expect(exitMinutes(viaDubai)).toBe(75);
    const onToPantnagar = { ...viaDubai, destination: 'PGH', connections: [{ departure: '2027-01-07T12:00', timeZone: 'Asia/Kolkata', airport: 'DEL' }] };
    expect(exitMinutes(onToPantnagar)).toBe(30);
  });

  it('keeps a time set by hand through a flight-number lookup', async () => {
    const { withLookup } = await import('../ticketDraft');
    const leg = { ...defaultFlight('2027-01-06T21:40', 'Europe/London', true), exitMinutes: 120 };
    const next = withLookup(leg, { flightNumber: 'BA199', departure: '2027-01-06T21:40', origin: 'LHR', destination: 'BOM' } as never);
    expect(next.exitMinutes).toBe(120);
  });
});
