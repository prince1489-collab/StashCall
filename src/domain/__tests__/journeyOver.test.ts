import { describe, expect, it } from 'vitest';

import { journeyOver } from '../journeys';
import { defaultFlight } from '../timeline';

const ist = (local: string) => new Date(`${local}:00+05:30`);
// Made-up flight: Mumbai to Kanpur.
const leg = { ...defaultFlight('2026-12-01T11:40', 'Asia/Kolkata', false), airport: 'BOM', destination: 'KNU' };

describe('a finished way there', () => {
  it('is over an hour after landing', () => {
    const f = { ...leg, lands: '2026-12-01T13:40' };
    expect(journeyOver(f, ist('2026-12-01T14:30'))).toBe(false);
    expect(journeyOver(f, ist('2026-12-01T14:50'))).toBe(true);
  });

  it('without a landing time, is over three hours after the last flight leaves', () => {
    expect(journeyOver(leg, ist('2026-12-01T14:30'))).toBe(false);
    expect(journeyOver(leg, ist('2026-12-01T14:50'))).toBe(true);
    const connecting = { ...leg, connections: [{ departure: '2026-12-01T15:00', timeZone: 'Asia/Kolkata' }] };
    expect(journeyOver(connecting, ist('2026-12-01T17:30'))).toBe(false);
  });
});
