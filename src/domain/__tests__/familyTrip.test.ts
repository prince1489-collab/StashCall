import { describe, expect, it } from 'vitest';

import { planReminders } from '../../reminders/plan';
import { pickupText, pickupUpdate } from '../rides';
import { buildTimeline, defaultFlight, exitMinutes } from '../timeline';
import type { FlightLeg, Trip } from '../types';

/** A family flies London to Mumbai, a hotel then an Airbnb, and home on 1 Feb. */
const out: FlightLeg = {
  ...defaultFlight('2027-01-06T21:40', 'Europe/London', true),
  airport: 'LHR',
  destination: 'BOM',
  flightNumber: 'BA199',
  lands: '2027-01-07T11:15',
};
const home = (departure: string): FlightLeg => ({ ...defaultFlight(departure, 'Asia/Kolkata', true), airport: 'BOM', destination: 'LHR', flightNumber: 'BA138' });
const trip = (returnFlight: FlightLeg): Trip => ({
  id: 't',
  name: 'Mumbai',
  flight: out,
  checkout: { checkout: '2027-01-13T12:00', timeZone: 'Asia/Kolkata', sweepMinutesBefore: 30 },
  stops: [{ id: 'airbnb', checkout: { checkout: '2027-02-01T12:00', timeZone: 'Asia/Kolkata', sweepMinutesBefore: 30 } }],
  returnFlight,
  itemIds: [],
  ticked: {},
  createdAt: '',
});

describe('leaving before checkout', () => {
  it('drops the room sweep and checkout after leaving for a 02:15 flight home', () => {
    const steps = buildTimeline(trip(home('2027-02-01T02:15')));
    expect(steps.some((s) => s.stop === 'airbnb' && (s.kind === 'sweep' || s.kind === 'checkout'))).toBe(false);
    // The last check of the room before leaving stays.
    expect(steps.some((s) => s.kind === 'returnLeaveCheck')).toBe(true);
    // The hotel left by road on 13 Jan keeps its sweep and checkout.
    expect(steps.filter((s) => !s.stop && (s.kind === 'sweep' || s.kind === 'checkout'))).toHaveLength(2);
  });

  it('keeps them when the flight home leaves after checkout', () => {
    const steps = buildTimeline(trip(home('2027-02-01T19:00')));
    expect(steps.filter((s) => s.stop === 'airbnb' && (s.kind === 'sweep' || s.kind === 'checkout'))).toHaveLength(2);
  });

  it('on a one-hotel trip, sends no sweep reminder after leaving for the airport', () => {
    const t: Trip = {
      id: 'g',
      name: 'Goa',
      checkout: { checkout: '2027-01-13T11:00', timeZone: 'Asia/Kolkata', sweepMinutesBefore: 30 },
      returnFlight: { ...defaultFlight('2027-01-13T10:00', 'Asia/Kolkata', false), airport: 'GOI', destination: 'BOM' },
      itemIds: [],
      ticked: {},
      createdAt: '',
    };
    const kinds = planReminders(t, [], new Date('2027-01-01T00:00:00Z')).map((r) => r.kind);
    expect(kinds).not.toContain('sweep');
    expect(kinds).toContain('returnLeave');
  });
});

describe('evening and night flights', () => {
  it('asks to get ready, without an alarm, for a 21:40 flight', () => {
    const wake = buildTimeline({ flight: out }).find((s) => s.kind === 'wake')!;
    expect(wake.title).toBe('Get ready');
    const r = planReminders({ ...trip(home('2027-02-01T02:15')) }, [], new Date('2027-01-01T00:00:00Z'));
    const outWake = r.find((x) => x.kind === 'wake')!;
    expect(outWake.title).toBe('Time to get ready');
    expect(outWake.critical).toBe(false);
    // Leaving the night before a 02:15 flight: no wake-up alarm either.
    const homeWake = r.find((x) => x.kind === 'returnWake')!;
    expect(homeWake.title).toBe('Time to get ready');
    expect(homeWake.critical).toBe(false);
  });

  it('still rings a wake-up alarm for a morning flight', () => {
    const r = planReminders({ ...trip(home('2027-02-01T09:00')) }, [], new Date('2027-01-01T00:00:00Z'));
    const homeWake = r.find((x) => x.kind === 'returnWake')!;
    expect(homeWake.title).toBe('Time to get up');
    expect(homeWake.critical).toBe(true);
  });
});

describe('getting out of the airport', () => {
  it('allows longer after an international flight, and can be changed', () => {
    expect(exitMinutes(out)).toBe(75);
    expect(exitMinutes({ ...out, international: false, airport: 'DEL' })).toBe(30);
    expect(exitMinutes({ ...out, exitMinutes: 90 })).toBe(90);
    const arrive = buildTimeline({ flight: out }).find((s) => s.kind === 'arrive')!;
    expect(arrive.localTime).toBe('13:30'); // 11:15 + 75 min + 1 h to the hotel
  });

  it('tells whoever collects a family when they will be out, as "we"', () => {
    const u = pickupUpdate(out, new Date('2027-01-07T00:00:00Z'), out.lands, true)!;
    expect(pickupText(u)).toBe('Hi, our flight BA199 lands at Mumbai airport (BOM) at 11:15. Please pick us up at about 12:30.');
    const landed = pickupUpdate({ ...out, liveStatus: 'Landed' }, new Date('2027-01-07T06:00:00Z'), out.lands, true)!;
    expect(pickupText(landed)).toBe("Hi, we've landed at Mumbai airport (BOM). We'll be out in about 60 min, around 12:30.");
  });
});
