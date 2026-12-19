import { describe, expect, it } from 'vitest';

import { dayNotice, dayStatus } from '../dayStatus';
import { defaultFlight } from '../timeline';
import type { Trip } from '../types';

// Made-up flight: 10:00 from London, leave 06:00, wake 05:00.
const trip = {
  id: 't1',
  name: 'Paris',
  flight: { ...defaultFlight('2026-11-27T10:00', 'Europe/London', true), flightNumber: 'BA304', lands: '2026-11-27T12:15', destination: 'CDG' },
  itemIds: [],
  ticked: {},
  createdAt: '2026-11-01T00:00:00Z',
} as unknown as Trip;

describe('travel-day status outside the app', () => {
  it('is nothing on other days', () => {
    expect(dayStatus({ trips: [trip] }, new Date('2026-11-26T20:00:00Z'))).toBeUndefined();
  });

  it('says what to do now and next', () => {
    const d = dayStatus({ trips: [trip] }, new Date('2026-11-27T04:10:00Z'))!;
    expect(d).toMatchObject({ tripId: 't1', tripName: 'Paris', time: '05:00', position: 1 });
    expect(d.then).toBeDefined();
    expect(d.upcoming[0].title).toBe(d.title);
    expect(d.upcoming.length).toBe(d.total);
    const words = dayNotice(d);
    expect(words.title).toBe(`05:00 · ${d.title}`);
    expect(words.body).toContain(`Then ${d.then!.time} ${d.then!.title}`);
    expect(words.body).toContain(`step 1 of ${d.total}`);
  });

  it('moves on as the day goes', () => {
    const later = dayStatus({ trips: [trip] }, new Date('2026-11-27T10:45:00Z'))!;
    expect(later.position).toBeGreaterThan(1);
    expect(later.upcoming.length).toBeLessThan(later.total);
  });
});

describe('home-screen widget state', () => {
  it('gives the coming travel day with its window and steps', async () => {
    const { widgetState } = await import('../dayStatus');
    const w = widgetState({ trips: [trip] }, new Date('2026-11-26T20:00:00Z'));
    expect(w.graceMinutes).toBe(30);
    expect(w.days).toHaveLength(1);
    const d = w.days[0];
    expect(d.label).toBe('Travel day · Paris');
    expect(d.steps[0]).toMatchObject({ time: '05:00' });
    // An hour before the first step.
    expect(d.from).toBe(d.steps[0].at - 3600_000);
    expect(w.idle.title).toBe('Paris');
    expect(w.idle.text).toMatch(/^Next: /);
  });

  it('says so when there are no trips', async () => {
    const { widgetState } = await import('../dayStatus');
    expect(widgetState({ trips: [] }, new Date())).toEqual({ graceMinutes: 30, days: [], idle: { title: 'No trips yet', text: 'Add one in StashCall' } });
  });
});
