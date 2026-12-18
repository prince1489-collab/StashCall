import { afterEach, describe, expect, it, vi } from 'vitest';

import { SCHEMA, handle, toRule } from '../../../supabase/functions/entry-rules/index';
import { aiKey, entryStatus, tripEntry } from '../entry';
import type { EntryRule } from '../entryRules';
import { defaultFlight } from '../timeline';
import type { Trip } from '../types';

// A made-up answer.
const answer = {
  need: 'evisa',
  maxDays: 30,
  headline: 'e-visa needed',
  detail: 'Apply online before you go.',
  apply: { url: 'https://evisa.example.gov', how: null, cost: 'US$20', takes: '3 days', leadDays: 14 },
  forms: [
    { name: 'Arrival card', url: 'https://arrival.example.gov', when: 'Within 3 days before you land.', hoursBefore: 72, fromDeparture: false },
    { name: 'Health form', url: 'https://health.example.gov', when: 'From 24 hours before your flight.', hoursBefore: 24, fromDeparture: true },
    { name: 'Bad link', url: 'javascript:alert(1)', when: 'Never', hoursBefore: null, fromDeparture: false },
  ],
  passport: 'At least 6 months left when you arrive.',
  passportMonths: 6,
  notes: ['Bring a return ticket.'],
  until: null,
  source: 'https://immigration.example.gov',
};

const req = (body: unknown) =>
  new Request('https://x.test/functions/v1/entry-rules', { method: 'POST', body: JSON.stringify(body), headers: { Authorization: 'Bearer t' } });
const withKey = () => vi.stubGlobal('Deno', { env: { get: (k: string) => (k === 'ANTHROPIC_API_KEY' ? 'k' : undefined) } });

describe('entry-rules (AI helper)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps only a well-formed answer, with safe links', () => {
    const r = toRule(answer)!;
    expect(r.need).toBe('evisa');
    expect(r.apply).toEqual({ url: 'https://evisa.example.gov', cost: 'US$20', takes: '3 days', leadDays: 14 });
    expect(r.maxDays).toBe(30);
    expect(r.forms).toEqual([
      { name: 'Arrival card', url: 'https://arrival.example.gov', when: 'Within 3 days before you land.', hoursBefore: 72 },
      { name: 'Health form', url: 'https://health.example.gov', when: 'From 24 hours before your flight.', hoursBefore: 24, fromDeparture: true },
    ]);
    expect(toRule({ ...answer, need: 'maybe' })).toBeUndefined();
    expect(toRule({ ...answer, source: 'http://not-secure.example' })).toBeUndefined();
    expect(toRule(null)).toBeUndefined();
  });

  it('asks for every field', () => {
    expect([...SCHEMA.required].sort()).toEqual(Object.keys(SCHEMA.properties).sort());
  });

  it('sends only the two countries and the OCI card, and checks who is asking', async () => {
    vi.stubGlobal('Deno', { env: { get: () => undefined } });
    const ask = vi.fn(async () => answer);
    expect((await handle(req({ passport: 'US', country: 'VN' }), { ask, member: async () => true })).status).toBe(503);
    withKey();
    expect((await handle(req({ passport: 'US', country: 'VN' }), { ask, member: async () => false })).status).toBe(403);
    expect((await handle(req({ passport: 'USA', country: 'VN' }), { ask, member: async () => true })).status).toBe(400);
    expect((await handle(req({ passport: 'IN', country: 'IN' }), { ask, member: async () => true })).status).toBe(400);
    expect(ask).not.toHaveBeenCalled();
    const res = await handle(req({ passport: 'us', country: 'in', oci: true }), { ask, member: async () => true });
    expect(res.status).toBe(200);
    expect((await res.json()).rule.headline).toBe('e-visa needed');
    expect((ask.mock.calls[0] as unknown[])[0]).toMatch(/^Passport: US, holding an OCI card\. Destination: IN\. Today's date: \d{4}-\d{2}-\d{2}\.$/);
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await handle(req({ passport: 'US', country: 'VN' }), { ask: async () => { throw new Error('boom'); }, member: async () => true })).status).toBe(502);
    err.mockRestore();
  });
});

describe('AI summaries in the app', () => {
  const trip: Trip = {
    id: 't1',
    name: 'Trip',
    flight: { ...defaultFlight('2027-02-05T09:40', 'America/New_York', true), airport: 'JFK', destination: 'SGN' },
    itemIds: [],
    ticked: {},
    createdAt: '2026-11-01T09:00:00Z',
  };
  const ai: EntryRule = { ...(toRule(answer) as unknown as EntryRule), checked: '2026-12-17', ai: true };

  it('fills a gap StashCall hasn\u2019t checked, but never ticks the visa off', () => {
    const now = new Date('2026-12-20T00:00:00Z');
    const e = tripEntry(trip, { passportCountry: 'US', entryAI: { [aiKey('US', 'VN')]: ai } }, now);
    expect(e.checks[0].rule?.ai).toBe(true);
    expect(entryStatus(e)).toBe('needed');
    const free = { ...ai, need: 'visaFree' as const };
    expect(entryStatus(tripEntry(trip, { passportCountry: 'US', entryAI: { [aiKey('US', 'VN')]: free } }, now))).toBe('unknown');
  });

  it('asks again after 60 days', () => {
    const e = tripEntry(trip, { passportCountry: 'US', entryAI: { [aiKey('US', 'VN')]: ai } }, new Date('2027-03-01T00:00:00Z'));
    expect(e.checks[0].rule).toBeUndefined();
  });

  it("doesn't let a summary bring back a temporary rule that has ended", () => {
    // Malaysia's visa-free trial for Indians ends 31 December 2026.
    const my: Trip = { ...trip, flight: { ...trip.flight!, timeZone: 'Asia/Kolkata', airport: 'BOM', destination: 'KUL', departure: '2027-01-20T09:40' } };
    const free = { ...ai, need: 'visaFree' as const, headline: 'No visa for up to 30 days' };
    const asked = (r: EntryRule, now: string) => tripEntry(my, { passportCountry: 'IN', entryAI: { [aiKey('IN', 'MY')]: r } }, new Date(now)).checks[0];
    // Asked in December, the answer still describes the trial.
    const early = asked(free, '2026-12-20T00:00:00Z');
    expect(early.rule).toBeUndefined();
    expect(early.lapsed).toBe(true);
    // Asked after it ended, it counts.
    expect(asked({ ...ai, checked: '2027-01-02' }, '2027-01-03T00:00:00Z').rule?.ai).toBe(true);
    // A summary's own temporary rule must still apply on arrival.
    const own = asked({ ...free, checked: '2027-01-02', until: '2027-01-10' }, '2027-01-03T00:00:00Z');
    expect(own.rule).toBeUndefined();
    expect(own.lapsed).toBe(true);
  });

  it('keeps OCI summaries apart', () => {
    expect(aiKey('US', 'IN', true)).toBe('US:IN:oci');
    expect(aiKey('US', 'VN', true)).toBe('US:VN');
  });
});
