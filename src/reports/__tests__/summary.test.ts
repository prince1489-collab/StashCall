import { describe, expect, it } from 'vitest';

import { AIRPORTS } from '../../domain/airports';
import { changedFromReading, readingReport, savedTimes } from '../summary';

const BOM = AIRPORTS.BOM;
const DEL = AIRPORTS.DEL;

describe('readingReport', () => {
  it('lists the fields, airlines and airports found, never the text', () => {
    const r = readingReport('share', [
      {
        details: { flightNumber: '6E328', from: BOM, to: DEL, departure: '2026-12-06T06:00', terminal: 'T2' },
        blocks: 12,
        pdf: true,
        text: 'PNR ABC123 Mr Mahiman',
      } as never,
    ]);
    expect(r).toEqual({
      source: 'share',
      outcome: 'found',
      fields: ['departure', 'flightNumber', 'from', 'terminal', 'to'],
      airlines: ['6E'],
      airports: ['BOM', 'DEL'],
      readings: 1,
      pdfs: 1,
      ai: false,
    });
    expect(JSON.stringify(r)).not.toContain('ABC123');
  });

  it('includes connections and the flight home', () => {
    const r = readingReport('email', [
      {
        details: {
          flightNumber: '6E2008',
          departure: '2026-12-06T07:00',
          connections: [{ flightNumber: '6E7415', departure: '2026-12-06T12:00' }],
          returnFlight: { flightNumber: 'QP1111', departure: '2026-12-08T13:20' },
        },
        blocks: 3,
      },
    ]);
    expect(r.fields).toEqual(['connections', 'departure', 'flightNumber', 'returnFlight']);
    expect(r.airlines).toEqual(['6E', 'QP']);
  });

  it('tells nothing found from a reader error', () => {
    expect(readingReport('form', [{ details: {}, blocks: 4 }]).outcome).toBe('nothing');
    const failed = readingReport('form', [{ details: {}, blocks: 0, error: 'x'.repeat(500) }]);
    expect(failed.outcome).toBe('error');
    expect(failed.error).toHaveLength(200);
  });

  it('counts the AI helper only when it found something', () => {
    expect(readingReport('email', [{ details: {}, blocks: 0, ai: true }]).ai).toBe(false);
    expect(readingReport('email', [{ details: { checkout: '2026-12-08T11:00' }, blocks: 0, ai: true }]).ai).toBe(true);
  });
});

describe('changedFromReading', () => {
  const read = [{ flightNumber: '6E328', departure: '2026-12-06T06:00' }];

  it('is empty when the trip was saved as read', () => {
    const saved = savedTimes({ flight: { departure: '2026-12-06T06:00', flightNumber: '6e328' } });
    expect(changedFromReading(read, saved)).toEqual([]);
  });

  it('names the fields the person corrected', () => {
    const saved = savedTimes({ flight: { departure: '2026-12-06T06:30', flightNumber: '6E329' } });
    expect(changedFromReading(read, saved)).toEqual(['departure', 'flightNumber']);
  });

  it('finds a read leg wherever it was saved: a stop, a connection or the flight home', () => {
    const saved = savedTimes({
      flight: { departure: '2026-12-01T09:00', connections: [{ departure: '2026-12-06T06:00', flightNumber: '6E328', timeZone: 'Asia/Kolkata' }] },
      stops: [{ checkout: { checkout: '2026-12-08T11:00' } }],
    });
    expect(changedFromReading([...read, { checkout: '2026-12-08T11:00' }], saved)).toEqual([]);
    expect(changedFromReading([{ checkout: '2026-12-09T11:00' }], saved)).toEqual(['checkout']);
  });
});
