import { describe, expect, it } from 'vitest';

import { AIRPORTS, CITY_NAMES } from '../airports';
import { labelAt, parseTicketText } from '../ticketParse';

const today = new Date('2026-12-16T10:00:00Z');

describe('Indian airports', () => {
  it('knows well over a hundred, all on India time', () => {
    const indian = Object.values(AIRPORTS).filter((a) => a.country === 'IN');
    expect(indian.length).toBeGreaterThan(110);
    expect(indian.every((a) => a.timeZone === 'Asia/Kolkata')).toBe(true);
  });

  it('points every other name at a known airport', () => {
    for (const [name, code] of Object.entries(CITY_NAMES)) expect([name, AIRPORTS[code]?.code]).toEqual([name, code]);
  });

  it('reads Rajkot as the new airport', () => {
    expect(parseTicketText(['Flight 6E 123 Rajkot to Delhi 05 Feb 2027 09:00'], today).from?.code).toBe('HSR');
  });

  it('prefers New Delhi over Delhi and reads old names', () => {
    const d = parseTicketText(['AI 501 New Delhi to Bombay', '07 Feb 2027 06:00'], today);
    expect([d.from?.code, d.to?.code]).toEqual(['DEL', 'BOM']);
  });

  it('labels each time on a shared line', () => {
    const d = parseTicketText(['QP 1101 Mumbai to Varanasi', '08 Feb 2027', 'Departure 06:20 Arrival 08:35'], today);
    expect(d.departure).toBe('2027-02-08T06:20');
    expect(d.arrival).toBe('2027-02-08T08:35');
  });

  it('reads "Goa (Mopa)" as one stop', () => {
    const d = parseTicketText(['IndiGo 6E 6123\nGoa (Mopa) to Mumbai\n18 Jan 2027\nDeparture 09:00 Arrival 10:15'], today);
    expect(d.from?.code).toBe('GOX');
    expect(d.to?.code).toBe('BOM');
  });

  it('keeps a label printed after the time', () => {
    const text = 'Delhi 11:00 Arrival\nDeparture 09:00';
    expect(labelAt(text, text.indexOf('11:00'))).toMatch(/Arrival/);
    expect(labelAt(text, text.indexOf('09:00'))).toMatch(/Departure/);
    const shared = 'Departure 06:20 Arrival 07:35';
    expect(labelAt(shared, shared.indexOf('07:35'))).not.toMatch(/Departure/);
  });
});

