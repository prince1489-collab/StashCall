import { afterEach, describe, expect, it, vi } from 'vitest';

import { MAX_TEXT, SCHEMA, handle, toBookings } from '../../../supabase/functions/read-booking/index';
import { detailsFromBookings } from '../../domain/reservations';

// Made-up booking.
const answer = {
  flights: [
    { flightNumber: '6E 999', from: 'bom', to: 'DEL', departs: '2027-01-16T08:55', arrives: '2027-01-16T11:05', terminal: '2', reference: 'ABC123' },
    { flightNumber: '6E 999', from: 'BOM', to: 'DEL', departs: '2027-01-16T08:55', arrives: null, terminal: null, reference: null },
    { flightNumber: 'XX1', from: 'BOM', to: 'DEL', departs: 'next Tuesday', arrives: null, terminal: null, reference: null },
  ],
  hotels: [{ name: 'Made-up Inn', checkin: '2027-01-16', checkout: '2027-01-18T11:00', reference: null }],
};

const req = (body: unknown, method = 'POST') =>
  new Request('https://x.test/functions/v1/read-booking', { method, body: method === 'POST' ? JSON.stringify(body) : undefined, headers: { Authorization: 'Bearer t' } });

describe('read-booking (AI helper)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps only well-formed flights and stays from the answer', () => {
    const b = toBookings(answer);
    expect(b).toHaveLength(3);
    expect(b[0]).toEqual({ kind: 'flight', flightNumber: '6E999', from: 'BOM', to: 'DEL', departs: '2027-01-16T08:55', arrives: '2027-01-16T11:05', terminal: '2', reference: 'ABC123' });
    expect(b[2]).toMatchObject({ kind: 'hotel', name: 'Made-up Inn', checkout: '2027-01-18T11:00' });
    expect(toBookings(null)).toEqual([]);
    expect(toBookings({ flights: 'nope' })).toEqual([]);
  });

  it('turns into trip details the same way as marked-up bookings', () => {
    const d = detailsFromBookings(toBookings(answer))!;
    expect(d).toMatchObject({ flightNumber: '6E999', departure: '2027-01-16T08:55', terminal: 'T2', checkout: '2027-01-18T11:00' });
    expect(d.from?.code).toBe('BOM');
    expect(d.connections).toBeUndefined();
  });

  it('asks for every field, so the answer always has the same shape', () => {
    for (const list of ['flights', 'hotels'] as const) {
      const item = SCHEMA.properties[list].items;
      expect(item.required.sort()).toEqual(Object.keys(item.properties).sort());
    }
  });

  it('says not set up without the key, and refuses callers outside a household', async () => {
    const ask = vi.fn();
    vi.stubGlobal('Deno', { env: { get: () => undefined } });
    expect((await handle(req({ text: 'x' }), { ask, member: async () => true })).status).toBe(503);
    vi.stubGlobal('Deno', { env: { get: (k: string) => (k === 'ANTHROPIC_API_KEY' ? 'k' : undefined) } });
    expect((await handle(req({ text: 'x' }), { ask, member: async () => false })).status).toBe(403);
    expect(ask).not.toHaveBeenCalled();
  });

  it('sends the text, capped, and returns bookings; a failure is a 502', async () => {
    vi.stubGlobal('Deno', { env: { get: (k: string) => (k === 'ANTHROPIC_API_KEY' ? 'k' : undefined) } });
    const ask = vi.fn(async () => answer);
    const res = await handle(req({ text: 'a'.repeat(MAX_TEXT + 10) }), { ask, member: async () => true });
    expect(res.status).toBe(200);
    expect((await res.json()).bookings).toHaveLength(3);
    expect((ask.mock.calls[0] as unknown[])[0]).toHaveLength(MAX_TEXT);

    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const bad = await handle(req({ text: 'x' }), { ask: async () => { throw new Error('boom'); }, member: async () => true });
    expect(bad.status).toBe(502);
    err.mockRestore();
    expect(await (await handle(req({ text: '  ' }), { ask, member: async () => true })).json()).toEqual({ bookings: [] });
  });
});
