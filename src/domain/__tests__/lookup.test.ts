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

describe('filling in the first flight of a connecting journey', () => {
  it('keeps the later flights, the final airport and the landing', () => {
    const typed = {
      ...defaultFlight('2026-12-06T07:00', 'Asia/Kolkata', false),
      flightNumber: '6E123',
      destination: 'PGH',
      lands: '2026-12-06T13:05',
      connections: [{ departure: '2026-12-06T12:00', timeZone: 'Asia/Kolkata', flightNumber: '6E456', airport: 'DEL', destination: 'PGH' }],
    };
    const leg = withLookup(typed, found);
    expect(leg).toMatchObject({ airport: 'BOM', destination: 'PGH', lands: '2026-12-06T13:05', arrives: '2026-12-06T09:10', terminal: 'T2' });
    expect(leg.connections).toHaveLength(1);
  });
});
