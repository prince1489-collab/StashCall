import { describe, expect, it } from 'vitest';

import { defaultFlight } from '../timeline';
import { pickupDue, pickupText, pickupUpdate, smsUrl } from '../rides';
import type { FlightLeg } from '../types';

const leg: FlightLeg = {
  ...defaultFlight('2026-12-06T12:00', 'Asia/Kolkata', false),
  airport: 'DEL',
  destination: 'PGH',
  flightNumber: '6E7415',
  lands: '2026-12-06T13:05',
};

describe('pickup update', () => {
  it('tells landing, airport and pickup time', () => {
    const u = pickupUpdate(leg, new Date('2026-12-06T04:00:00Z'), leg.lands)!;
    expect(pickupText(u)).toBe('Hi, my flight 6E7415 lands at Pantnagar airport (PGH) at 13:05. Please pick me up at about 13:35.');
  });

  it('says how late against the booked landing, with the live arrival terminal', () => {
    const live = { ...leg, lands: '2026-12-06T13:30', arrivalTerminal: 'T1' };
    const u = pickupUpdate(live, new Date('2026-12-06T04:00:00Z'), leg.lands)!;
    expect(pickupText(u)).toBe('Hi, my flight 6E7415 lands at Pantnagar airport (PGH), Terminal 1 at 13:30, 25 min late. Please pick me up at about 14:00.');
  });

  it('names the last flight of a connection', () => {
    const conn = { ...leg, flightNumber: '6E2008', connections: [{ departure: '2026-12-06T12:00', timeZone: 'Asia/Kolkata', flightNumber: '6E7415', airport: 'DEL' }] };
    expect(pickupUpdate(conn, new Date('2026-12-06T04:00:00Z'))!.flight).toBe('6E7415');
  });

  it('once landed, says so', () => {
    const u = pickupUpdate({ ...leg, liveStatus: 'Landed' }, new Date('2026-12-06T07:00:00Z'), leg.lands)!;
    expect(pickupText(u)).toBe("Hi, I've landed at Pantnagar airport (PGH). I'll be out in about 30 min, around 13:35.");
  });

  it('shows only around the travel day', () => {
    expect(pickupDue(leg, new Date('2026-12-05T12:00:00Z'))).toBe(false);
    expect(pickupDue(leg, new Date('2026-12-06T03:00:00Z'))).toBe(true);
    expect(pickupDue(leg, new Date('2026-12-06T09:00:00Z'))).toBe(false);
  });

  it('opens the messages app with the text', () => {
    expect(smsUrl('Hi there')).toBe('sms:?body=Hi%20there');
  });
});

describe('arrival terminal from live status', () => {
  it('comes from the last flight of the journey', async () => {
    const { withLive } = await import('../live');
    const conn = {
      ...leg,
      flightNumber: '6E100',
      connections: [{ departure: '2026-12-06T12:00', timeZone: 'Asia/Kolkata', flightNumber: '6E7415', airport: 'DEL', destination: 'PGH' }],
    };
    const live = {
      '6E100@2026-12-06': { status: 'scheduled' as const, arrivalTerminal: 'T2', checkedAt: '2026-12-06T00:00:00Z' },
      '6E7415@2026-12-06': { status: 'scheduled' as const, arrivalTerminal: 'T1', checkedAt: '2026-12-06T00:00:00Z' },
    };
    expect(withLive({ flight: conn, live }).flight!.arrivalTerminal).toBe('T1');
    expect(withLive({ flight: leg, live: { '6E7415@2026-12-06': live['6E7415@2026-12-06'] } }).flight!.arrivalTerminal).toBe('T1');
  });
});

describe('pickup update after landing time', () => {
  it("doesn't claim landed while live status says otherwise", () => {
    const after = new Date('2026-12-06T07:50:00Z');
    expect(pickupUpdate({ ...leg, liveStatus: 'In the air' }, after, leg.lands)!.landed).toBe(false);
    expect(pickupUpdate({ ...leg, liveStatus: 'Cancelled' }, after, leg.lands)!.landed).toBe(false);
    expect(pickupUpdate(leg, after, leg.lands)!.landed).toBe(true);
  });

  it('counts down to the pickup time once landed', () => {
    // Landed 13:05 IST (07:35Z); now 13:20, so out in 15 min.
    const u = pickupUpdate({ ...leg, liveStatus: 'Landed' }, new Date('2026-12-06T07:50:00Z'), leg.lands)!;
    expect(pickupText(u)).toBe("Hi, I've landed at Pantnagar airport (PGH). I'll be out in about 15 min, around 13:35.");
    const late = pickupUpdate({ ...leg, liveStatus: 'Landed' }, new Date('2026-12-06T08:10:00Z'), leg.lands)!;
    expect(pickupText(late)).toBe("Hi, I've landed at Pantnagar airport (PGH) and I'm on my way out now.");
  });
});
