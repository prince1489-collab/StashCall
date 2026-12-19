import { describe, expect, it } from 'vitest';

import { pick } from '../../../supabase/functions/flight-status/index';

// The shape AeroDataBox gave for an evening flight running late: no new
// departure time, an early "revised" landing and a later "predicted" one.
// Made-up flight number.
const lateEvening = {
  number: '6E 999',
  status: 'Expected',
  departure: { airport: { iata: 'LKO' }, scheduledTime: { utc: '2026-12-01 15:15Z', local: '2026-12-01 20:45+05:30' }, terminal: '3', quality: ['Basic'] },
  arrival: {
    airport: { iata: 'BOM' },
    scheduledTime: { utc: '2026-12-01 17:35Z', local: '2026-12-01 23:05+05:30' },
    revisedTime: { utc: '2026-12-01 17:20Z', local: '2026-12-01 22:50+05:30' },
    predictedTime: { utc: '2026-12-01 17:52Z', local: '2026-12-01 23:22+05:30' },
    terminal: '1',
    quality: ['Basic', 'Live'],
  },
};

describe('flight-status answer', () => {
  it('takes the later landing guess and guesses leaving late from it', () => {
    expect(pick(lateEvening)).toMatchObject({
      status: 'scheduled',
      departs: '2026-12-01T15:15:00.000Z',
      likelyDeparts: '2026-12-01T15:32:00.000Z',
      lands: '2026-12-01T17:52:00.000Z',
      terminal: 'T3',
      arrivalTerminal: 'T1',
    });
  });

  it('trusts a real new departure time and makes no guess', () => {
    const f = { ...lateEvening, departure: { ...lateEvening.departure, revisedTime: { utc: '2026-12-01 16:05Z' } } };
    expect(pick(f)).toMatchObject({ departs: '2026-12-01T16:05:00.000Z', likelyDeparts: undefined });
  });

  it('plans by the airline\'s revised departure, not a later prediction', () => {
    const f = { ...lateEvening, departure: { ...lateEvening.departure, revisedTime: { utc: '2026-12-01 15:15Z' }, predictedTime: { utc: '2026-12-01 16:15Z' } } };
    expect(pick(f)).toMatchObject({ departs: '2026-12-01T15:15:00.000Z', likelyDeparts: '2026-12-01T16:15:00.000Z' });
  });

  it('makes no guess once the flight has left', () => {
    expect(pick({ ...lateEvening, status: 'EnRoute' }).likelyDeparts).toBeUndefined();
  });

  it('makes no guess for a landing under 10 minutes late', () => {
    const arrival = { ...lateEvening.arrival, predictedTime: { utc: '2026-12-01 17:40Z' } };
    expect(pick({ ...lateEvening, arrival }).likelyDeparts).toBeUndefined();
  });
});

describe('flight-status for filling in a trip', () => {
  it('gives the airports and their own clock times', () => {
    const f = {
      ...lateEvening,
      departure: { ...lateEvening.departure, airport: { iata: 'LKO', municipalityName: 'Lucknow', countryCode: 'IN', timeZone: 'Asia/Kolkata' } },
      arrival: { ...lateEvening.arrival, airport: { iata: 'BOM', municipalityName: 'Mumbai', countryCode: 'IN', timeZone: 'Asia/Kolkata' } },
    };
    expect(pick(f)).toMatchObject({
      from: { code: 'LKO', city: 'Lucknow', country: 'IN', timeZone: 'Asia/Kolkata' },
      to: { code: 'BOM' },
      departsLocal: '2026-12-01T20:45',
      landsLocal: '2026-12-01T23:05',
    });
  });
});

describe('how far to trust it', () => {
  it('says where each time came from and when the service last heard', () => {
    const f = { ...lateEvening, lastUpdatedUtc: '2026-12-01 14:50Z' };
    expect(pick(f)).toMatchObject({
      source: 'AeroDataBox',
      departsBasis: 'timetable',
      landsBasis: 'estimate',
      updatedAt: '2026-12-01T14:50:00.000Z',
      liveFeed: true,
    });
  });

  it("calls an airline's revised departure the airline's time", () => {
    const f = { ...lateEvening, departure: { ...lateEvening.departure, revisedTime: { utc: '2026-12-01 16:05Z' } } };
    expect(pick(f).departsBasis).toBe('airline');
  });

  it('knows a flight with only the timetable', () => {
    const f = { ...lateEvening, arrival: { ...lateEvening.arrival, quality: ['Basic'] } };
    expect(pick(f).liveFeed).toBe(false);
  });
});
