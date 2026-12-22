import { describe, expect, it } from 'vitest';

import { planEntryFormReminders, planPrepReminders } from '../../reminders/plan';
import { entryStatus, tripCountries, tripEntry, unknownLegs } from '../entry';
import { allRules, entryRule } from '../entryRules';
import { prepTasks } from '../prep';
import { defaultFlight } from '../timeline';
import type { Person, Trip } from '../types';

function trip(from: string, to: string, departure = '2027-02-05T09:40', extra: Partial<Trip> = {}): Trip {
  return {
    id: 't1',
    name: 'Trip',
    flight: { ...defaultFlight(departure, 'Asia/Kolkata', true), airport: from, destination: to },
    itemIds: [],
    ticked: {},
    createdAt: '2026-11-01T09:00:00Z',
    ...extra,
  };
}

const mahiman: Person = { id: 'm', name: 'Mahiman', passportCountry: 'GB', oci: true };
const dad: Person = { id: 'd', name: 'Bajrang', passportCountry: 'IN' };

describe('visa and entry rules', () => {
  it('finds the countries a trip lands in, leaving out home', () => {
    expect(tripCountries(trip('BOM', 'SGN'))).toEqual(['VN']);
    expect(tripCountries(trip('BOM', 'DEL'))).toEqual([]);
    const stops = trip('BOM', 'SIN', '2027-02-05T09:40', {
      stops: [{ id: 's1', flight: { ...defaultFlight('2027-02-09T10:00', 'Asia/Singapore', true), airport: 'SIN', destination: 'KUL' } }],
    } as Partial<Trip>);
    expect(tripCountries(stops)).toEqual(['SG', 'MY']);
    // Picked by hand when a flight doesn't say where it lands.
    const unsaid = { ...trip('BOM', 'SGN'), flight: { ...trip('BOM', 'SGN').flight!, destination: undefined } };
    expect(tripCountries({ ...unsaid, entryCountries: ['TH'] })).toEqual(['TH']);
    expect(unknownLegs(unsaid)).toBe(1);
    expect(unknownLegs({ ...unsaid, entryCountries: ['TH'] })).toBe(0);
  });

  it('tells an Indian passport going to Vietnam to get an e-visa', () => {
    const e = tripEntry(trip('BOM', 'SGN'), { passportCountry: 'IN' });
    expect(e.checks).toHaveLength(1);
    expect(e.checks[0].rule?.need).toBe('evisa');
    expect(e.checks[0].rule?.apply?.url).toBe('https://evisa.gov.vn');
    expect(entryStatus(e)).toBe('needed');
    const visa = prepTasks(trip('BOM', 'SGN'), { insurance: 'annual', passportCountry: 'IN' }).find((t) => t.kind === 'visa')!;
    expect(visa.status).toBe('todo');
  });

  it('lets a British passport with an OCI card into India without a visa, with the arrival forms', () => {
    const e = tripEntry(trip('LHR', 'DEL'), { owners: [mahiman] });
    const rule = e.checks[0].rule!;
    expect(rule.need).toBe('none');
    expect(rule.forms?.map((f) => f.name)).toEqual(['India e-Arrival card', 'Air Suvidha health self-declaration']);
    expect(entryStatus(e)).toBe('clear');
    const visa = prepTasks(trip('LHR', 'DEL'), { insurance: 'annual', owners: [mahiman] }).find((t) => t.kind === 'visa')!;
    expect(visa.status).toBe('covered');
    // Without the OCI card it's an e-visa.
    expect(entryRule('GB', 'IN')?.need).toBe('evisa');
  });

  it('skips the passport of someone going home, and groups by passport', () => {
    // Dad is Indian: flying into Delhi is going home.
    const home = tripEntry(trip('LHR', 'DEL'), { owners: [mahiman, dad] });
    expect(home.checks.map((c) => c.passport)).toEqual(['GB']);
    // Both going to Paris: one rule each.
    const paris = tripEntry(trip('BOM', 'CDG'), { owners: [mahiman, dad] });
    expect(paris.checks.map((c) => [c.passport, c.rule?.need, c.names])).toEqual([
      ['GB', 'visaFree', ['Mahiman']],
      ['IN', 'visa', ['Bajrang']],
    ]);
    expect(entryStatus(paris)).toBe('needed');
  });

  it('uses one rule for every Schengen country', () => {
    expect(entryRule('IN', 'FR')).toBe(entryRule('IN', 'ES'));
    expect(entryRule('GB', 'CH')?.headline).toMatch(/90 days/);
  });

  it('stops trusting a temporary rule after it ends', () => {
    expect(tripEntry(trip('BOM', 'KUL', '2026-12-20T09:00'), { passportCountry: 'IN' }).checks[0].rule?.need).toBe('visaFree');
    const later = tripEntry(trip('BOM', 'KUL', '2027-01-10T09:00'), { passportCountry: 'IN' });
    expect(later.checks[0].rule).toBeUndefined();
    expect(later.checks[0].lapsed).toBe(true);
    expect(entryStatus(later)).toBe('unknown');
  });

  it('keeps the task open while a later stop\'s country is unknown', () => {
    const stops = trip('LHR', 'SIN', '2027-02-05T09:40', {
      stops: [{ id: 's1', flight: { ...defaultFlight('2027-02-09T10:00', 'Asia/Singapore', true), airport: 'SIN' } }],
    } as Partial<Trip>);
    const e = tripEntry(stops, { passportCountry: 'GB' });
    expect(e.countries).toEqual(['SG']);
    expect(e.unknownLegs).toBe(1);
    expect(entryStatus(e)).toBe('unknown');
    expect(entryStatus(tripEntry({ ...stops, entryCountries: ['TH'] }, { passportCountry: 'GB' }))).toBe('clear');
  });

  it('keeps the task open when the stay is longer than visa-free entry allows', () => {
    const long = trip('LHR', 'SGN', '2027-02-01T09:00', { returnFlight: { ...defaultFlight('2027-04-01T10:00', 'Asia/Ho_Chi_Minh', true), airport: 'SGN', destination: 'LHR' } } as Partial<Trip>);
    const e = tripEntry(long, { passportCountry: 'GB' });
    expect(e.checks[0].overstay).toBe(59);
    expect(entryStatus(e)).toBe('unknown');
    const short = { ...long, returnFlight: { ...long.returnFlight!, departure: '2027-02-20T10:00' } };
    expect(entryStatus(tripEntry(short, { passportCountry: 'GB' }))).toBe('clear');
  });

  it('judges a temporary rule by the day the trip gets to that country', () => {
    // Singapore before Malaysia's trial ends, Kuala Lumpur after it.
    const t = trip('BOM', 'SIN', '2026-12-20T09:00', {
      stops: [{ id: 's1', flight: { ...defaultFlight('2027-01-10T10:00', 'Asia/Singapore', true), airport: 'SIN', destination: 'KUL' } }],
    } as Partial<Trip>);
    const my = tripEntry(t, { passportCountry: 'IN' }).checks.find((c) => c.country === 'MY')!;
    expect(my.rule).toBeUndefined();
    expect(my.lapsed).toBe(true);
  });

  it('asks when the passport or the country is unknown', () => {
    expect(tripEntry(trip('BOM', 'SGN'), {}).missing).toEqual([{}]);
    expect(tripEntry(trip('BOM', 'SGN'), { owners: [{ id: 'x', name: 'Asha' }] }).missing).toEqual([{ personId: 'x', name: 'Asha' }]);
    expect(entryStatus(tripEntry(trip('BOM', 'SGN'), {}))).toBe('unknown');
    const noWhere = { ...trip('BOM', 'SGN'), flight: { ...trip('BOM', 'SGN').flight!, destination: undefined } };
    expect(entryStatus(tripEntry(noWhere, { passportCountry: 'IN' }))).toBe('unknown');
    // A passport StashCall hasn't checked yet.
    const us = tripEntry(trip('BOM', 'SGN'), { passportCountry: 'US' });
    expect(us.checks[0].rule).toBeUndefined();
  });

  it('gives every rule an official source, a check date and a lead time when there is something to apply for', () => {
    for (const [key, r] of Object.entries(allRules())) {
      expect(r.source, key).toMatch(/^https?:\/\//);
      expect(r.checked, key).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      if (['eta', 'evisa', 'visa'].includes(r.need)) expect(r.apply?.leadDays, key).toBeGreaterThan(0);
      for (const f of r.forms ?? []) expect(f.url, key).toMatch(/^https:\/\//);
    }
    expect(Object.keys(allRules()).filter((k) => k.startsWith('IN:')).length).toBeGreaterThanOrEqual(20);
    expect(Object.keys(allRules()).filter((k) => k.startsWith('GB:')).length).toBeGreaterThanOrEqual(20);
  });
});

describe('visa and form reminders', () => {
  it('works back from how long the visa takes', () => {
    const t = trip('BOM', 'SGN', '2027-02-05T09:40');
    const visa = prepTasks(t, { insurance: 'annual', passportCountry: 'IN' }).find((x) => x.kind === 'visa')!;
    // The evening it's added, then from 21 days before every 3 days, at 20:00 in Mumbai.
    const days = ['2026-11-01', '2027-01-15', '2027-01-18', '2027-01-21', '2027-01-24', '2027-01-27', '2027-01-30', '2027-02-02'];
    expect(visa.remindAt.map((d) => d.toISOString())).toEqual(days.map((d) => `${d}T14:30:00.000Z`));
    const [r] = planPrepReminders(t, { insurance: 'annual', passportCountry: 'IN' }, new Date('2026-12-20T00:00:00Z')).filter((x) => x.kind === 'visa');
    expect(r.title).toBe('Get your Vietnam e-visa');
    expect(r.body).toBe('Apply at evisa.gov.vn. It takes about 3 working days. Open StashCall for the link and tick it off once you have it.');
  });

  it('reminds about a US visa a year ahead, or straight away when booked later', () => {
    const t = trip('BOM', 'JFK', '2027-06-01T02:00', { createdAt: '2026-12-17T09:00:00Z' });
    const visa = prepTasks(t, { insurance: 'annual', passportCountry: 'IN' }).find((x) => x.kind === 'visa')!;
    expect(visa.remindAt[0].toISOString()).toBe('2026-12-17T14:30:00.000Z');
  });

  it("uses the destination's passport rule", () => {
    // Japan only needs the passport valid for the stay.
    const t = trip('LHR', 'HND', '2027-02-05T09:40');
    const pass = prepTasks(t, { insurance: 'annual', passportCountry: 'GB', passportExpires: '2027-04-01' }).find((x) => x.kind === 'passport')!;
    expect(pass.months).toBe(0);
    expect(pass.status).toBe('covered');
    const vn = prepTasks(trip('BOM', 'SGN'), { insurance: 'annual', passportCountry: 'IN', passportExpires: '2027-04-01' }).find((x) => x.kind === 'passport')!;
    expect(vn.months).toBe(6);
    expect(vn.problem).toBe('passportShort');
  });

  it('counts some passport rules from leaving', () => {
    // Schengen wants 3 months left after you leave: a 1-20 February trip
    // needs the passport until 20 May, so 10 May is too short.
    const t = trip('LHR', 'CDG', '2027-02-01T09:40', { returnFlight: { ...defaultFlight('2027-02-20T12:00', 'Europe/Paris', false), airport: 'CDG', destination: 'LHR' } });
    t.flight = { ...t.flight!, timeZone: 'Europe/London' };
    const pass = prepTasks(t, { insurance: 'annual', passportCountry: 'GB', passportExpires: '2027-05-10' }).find((x) => x.kind === 'passport')!;
    expect(pass.months).toBe(3);
    expect(pass.fromLeaving).toBe(true);
    expect(pass.problem).toBe('passportShort');
    const ok = prepTasks(t, { insurance: 'annual', passportCountry: 'GB', passportExpires: '2027-05-21' }).find((x) => x.kind === 'passport')!;
    expect(ok.status).toBe('covered');
  });

  it("opens New Zealand's declaration 24 hours before take-off", () => {
    // London 21:00 on 5 Feb, landing in Auckland 09:00 on 7 Feb.
    const t = trip('LHR', 'AKL', '2027-02-05T21:00');
    t.flight = { ...t.flight!, timeZone: 'Europe/London', lands: '2027-02-07T09:00' };
    const plan = planEntryFormReminders(t, { owners: [{ id: 'x', name: 'Sam', passportCountry: 'GB' }] }, new Date('2027-01-01T00:00:00Z'));
    expect(plan.map((r) => r.at.toISOString())).toEqual(['2027-02-04T21:30:00.000Z']);
  });

  it('reminds about arrival forms the evening before, or once their window opens', () => {
    // London 10:00 on 20 Jan, landing in Delhi 23:30 the same day.
    const t = trip('LHR', 'DEL', '2027-01-20T10:00');
    t.flight = { ...t.flight!, timeZone: 'Europe/London', lands: '2027-01-20T23:30' };
    const plan = planEntryFormReminders(t, { owners: [mahiman] }, new Date('2027-01-01T00:00:00Z'));
    expect(plan.map((r) => [r.title, r.at.toISOString(), r.url])).toEqual([
      ['Fill in the India e-Arrival card', '2027-01-19T20:00:00.000Z', 'https://indianvisaonline.gov.in/earrival/'],
      // Opens 24 hours before landing (18:00 UTC the day before), so the evening works too.
      ['Fill in the Air Suvidha health self-declaration', '2027-01-19T20:00:00.000Z', 'https://airsuvidha.civilaviation.gov.in'],
    ]);
    // Without a landing time, the 24-hour form comes 2 hours before take-off.
    const noLanding = { ...t, flight: { ...t.flight!, lands: undefined } };
    expect(planEntryFormReminders(noLanding, { owners: [mahiman] }, new Date('2027-01-01T00:00:00Z'))[1].at.toISOString()).toBe('2027-01-20T08:00:00.000Z');
    // Nothing for Bajrang, going home.
    expect(planEntryFormReminders(t, { owners: [dad] }, new Date('2027-01-01T00:00:00Z'))).toEqual([]);
  });
});
