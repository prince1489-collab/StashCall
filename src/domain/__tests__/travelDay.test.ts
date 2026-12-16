import { describe, expect, it } from 'vitest';

import { buildTimeline, defaultFlight } from '../timeline';
import { travelDay } from '../travelDay';
import type { Trip } from '../types';

// Made-up flight: 10:00 from London, leave 06:00, wake 05:00.
const trip: Pick<Trip, 'flight' | 'checkout' | 'returnFlight'> = {
  flight: { ...defaultFlight('2026-11-27T10:00', 'Europe/London', true), flightNumber: 'BA304', lands: '2026-11-27T12:15', destination: 'CDG' },
  checkout: { checkout: '2026-12-01T11:00', timeZone: 'Europe/Paris', sweepMinutesBefore: 60 },
};
const steps = buildTimeline(trip);
const none = () => false;

describe('travelDay', () => {
  it('is off the day before and after', () => {
    expect(travelDay(steps, new Date('2026-11-26T20:00:00Z'), none)).toBeUndefined();
    expect(travelDay(steps, new Date('2026-11-28T09:00:00Z'), none)).toBeUndefined();
  });

  it('starts an hour before the wake-up', () => {
    const d = travelDay(steps, new Date('2026-11-27T04:10:00Z'), none)!;
    expect(d.now.kind).toBe('wake');
    expect(d.then?.kind).toBe('leaveCheck');
    expect(d.steps.map((s) => s.kind)).not.toContain('pack');
  });

  it('keeps a step on screen for a while after its time, until ticked', () => {
    const at = new Date('2026-11-27T05:20:00Z');
    expect(travelDay(steps, at, none)!.now.kind).toBe('wake');
    expect(travelDay(steps, at, (s) => s.kind === 'wake')!.now.kind).toBe('leaveCheck');
    expect(travelDay(steps, new Date('2026-11-27T05:40:00Z'), none)!.now.kind).toBe('leaveCheck');
  });

  it('carries on through the flight to landing', () => {
    expect(travelDay(steps, new Date('2026-11-27T10:45:00Z'), none)!.now.kind).toBe('land');
  });

  it('covers a hotel checkout day on its own', () => {
    const d = travelDay(steps, new Date('2026-12-01T08:30:00Z'), none)!;
    expect(d.now.kind).toBe('sweep');
    expect(d.then?.kind).toBe('checkout');
  });

  it('ends once everything is ticked', () => {
    expect(travelDay(steps, new Date('2026-12-01T08:30:00Z'), () => true)).toBeUndefined();
  });
});
