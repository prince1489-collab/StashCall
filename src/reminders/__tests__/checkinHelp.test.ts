import { describe, expect, it } from 'vitest';

import { checkIns } from '../../domain/checkin';
import { defaultFlight } from '../../domain/timeline';
import type { Person, Trip } from '../../domain/types';
import { fellowsByFlight, planBoardingPassWarnings, planCheckInReminders } from '../plan';

// Made-up IndiGo flight, 07:00 from Mumbai.
const t: Trip = {
  id: 't1',
  name: 'Delhi',
  flight: { ...defaultFlight('2026-12-06T07:00', 'Asia/Kolkata', false), flightNumber: '6E2008', airport: 'BOM' },
  itemIds: [],
  ticked: {},
  createdAt: '',
};
const before = new Date('2026-12-01T00:00:00Z');

describe('check-in help', () => {
  it('knows when online check-in closes, and Air India Express opens two weeks ahead', () => {
    expect(checkIns(t)[0].closesAt.toISOString()).toBe('2026-12-06T00:30:00.000Z');
    const aix: Trip = { ...t, flight: { ...t.flight!, flightNumber: 'IX1234' } };
    expect(checkIns(aix)[0].at.toISOString()).toBe('2026-11-22T01:30:00.000Z');
  });

  it('asks to check in together and says what IndiGo does by itself', () => {
    const people: Person[] = [
      { id: 'me', name: 'Mahi' },
      { id: 'dad', name: 'Dad' },
    ] as Person[];
    const fellows = fellowsByFlight(t, people, 'me');
    expect(fellows).toEqual({ '6E2008': ['Dad'] });
    const [r] = planCheckInReminders(t, before, 'me', fellows);
    expect(r.body).toContain('Check in Dad at the same time, so you can sit together.');
    expect(r.body).toContain('IndiGo often checks you in by itself');
  });

  it('warns about a missing boarding pass two hours before check-in closes', () => {
    const [w] = planBoardingPassWarnings(t, before);
    // Leave is well before 04:00 IST for a 07:00 flight, so half an hour before leaving wins.
    expect(w.title).toBe('No boarding pass yet for 6E2008');
    expect(w.body).toContain('closes at 06:00');
    expect(w.at.getTime()).toBeLessThan(checkIns(t)[0].closesAt.getTime());
    expect(w.url).toBe('https://www.goindigo.in/web-check-in.html');
  });

  it('stays quiet once a boarding pass is saved', () => {
    const withPass = { ...t, passes: [{ id: 'p', uri: 'file://p.jpg', addedAt: '2026-12-05T10:00:00Z' }] } as Trip;
    expect(planBoardingPassWarnings(withPass, before)).toEqual([]);
  });

  it("doesn't let the outbound pass hide the return flight's warning", () => {
    const round: Trip = {
      ...t,
      returnFlight: { ...defaultFlight('2026-12-10T18:00', 'Asia/Kolkata', false), flightNumber: '6E2009', airport: 'DEL' },
      passes: [{ id: 'p', uri: 'file://p.jpg', addedAt: '2026-12-05T10:00:00Z' }],
    };
    const titles = planBoardingPassWarnings(round, before).map((w) => w.title);
    expect(titles).toEqual(['No boarding pass yet for 6E2009']);
  });
});
