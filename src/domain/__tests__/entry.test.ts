import { describe, expect, it } from 'vitest';

import { entryStatus, tripCountries, tripEntry } from '../entry';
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
    // Picked by hand when the flight doesn't say where it lands.
    expect(tripCountries({ ...trip('BOM', 'SGN'), entryCountries: ['TH'] })).toEqual(['TH']);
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
