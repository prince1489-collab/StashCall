import { describe, expect, it } from 'vitest';

import { pinPrompts } from '../pinPrompts';
import { defaultFlight } from '../timeline';
import type { Trip } from '../types';

const trip: Trip = {
  id: 't1',
  name: 'Delhi',
  flight: { ...defaultFlight('2026-12-06T07:00', 'Asia/Kolkata', false), airport: 'BOM', destination: 'DEL' },
  returnFlight: { ...defaultFlight('2026-12-08T18:00', 'Asia/Kolkata', false), airport: 'DEL', destination: 'BOM', lands: '2026-12-08T20:10' },
  itemIds: [],
  ticked: {},
  createdAt: '',
};
const soon = new Date('2026-12-01T10:00:00Z');
const pin = { lat: 19.1, lng: 72.9 };

describe('pinPrompts', () => {
  it('asks for home and the stay a few days before', () => {
    const p = pinPrompts(trip, {}, soon);
    expect(p.map((x) => x.key)).toEqual(['home', 'stay:t1']);
    expect(p[1].title).toBe('Where are you staying in Delhi?');
  });

  it('names the hotel when the booking has one', () => {
    const t = { ...trip, checkout: { checkout: '2026-12-08T11:00', timeZone: 'Asia/Kolkata', sweepMinutesBefore: 60, hotelName: 'The Lalit' } };
    expect(pinPrompts(t, { home: pin }, soon)[0].title).toBe("Add The Lalit's pin");
  });

  it('stays quiet once saved or waved away', () => {
    expect(pinPrompts({ ...trip, stay: pin }, { home: pin }, soon)).toEqual([]);
    expect(pinPrompts(trip, { pinPromptsDismissed: ['home', 'stay:t1'] }, soon)).toEqual([]);
  });

  it('waits until a fortnight before, and stops after the trip', () => {
    expect(pinPrompts(trip, {}, new Date('2026-11-10T10:00:00Z'))).toEqual([]);
    expect(pinPrompts(trip, {}, new Date('2026-12-10T10:00:00Z'))).toEqual([]);
  });

  it('asks only for home on a one-way flight with no hotel', () => {
    expect(pinPrompts({ ...trip, returnFlight: undefined }, {}, soon).map((x) => x.key)).toEqual(['home']);
  });
});
