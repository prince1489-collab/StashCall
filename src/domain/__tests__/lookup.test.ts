import { describe, expect, it } from 'vitest';

import { AIRPORTS } from '../airports';
import { withLookup } from '../ticketDraft';
import { defaultFlight } from '../timeline';

// Made-up flight.
const found = { flightNumber: '6E123', from: AIRPORTS.BOM, to: AIRPORTS.DEL, departure: '2026-12-06T07:00', arrival: '2026-12-06T09:10', terminal: 'T2' };

describe('filling a flight in from its number', () => {
  it('takes airports, times and terminal, and keeps the person\'s own minutes', () => {
    const typed = { ...defaultFlight('2026-12-06T10:00', 'Europe/London', true), travelMinutes: 75, getReadyMinutes: 30 };
    const leg = withLookup(typed, found);
    expect(leg).toMatchObject({
      flightNumber: '6E123',
      airport: 'BOM',
      destination: 'DEL',
      departure: '2026-12-06T07:00',
      lands: '2026-12-06T09:10',
      terminal: 'T2',
      timeZone: 'Asia/Kolkata',
      international: false,
      travelMinutes: 75,
      getReadyMinutes: 30,
    });
    // The default buffer follows domestic.
    expect(leg.bufferMinutes).toBe(defaultFlight(found.departure, 'Asia/Kolkata', false).bufferMinutes);
  });

  it('keeps a buffer the person chose', () => {
    const typed = { ...defaultFlight('2026-12-06T10:00', 'Asia/Kolkata', true), bufferMinutes: 200 };
    expect(withLookup(typed, found).bufferMinutes).toBe(200);
  });
});
