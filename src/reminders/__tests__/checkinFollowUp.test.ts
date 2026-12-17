import { describe, expect, it } from 'vitest';

import { stepKey } from '../../domain/stepsDone';
import { buildTimeline, defaultFlight } from '../../domain/timeline';
import type { Trip } from '../../domain/types';
import { planCheckInFollowUps } from '../plan';

const t: Trip = {
  id: 't1',
  name: 'Delhi',
  flight: { ...defaultFlight('2026-12-06T07:00', 'Asia/Kolkata', false), flightNumber: 'QP1111', airport: 'BOM' },
  itemIds: [],
  ticked: {},
  createdAt: '',
};

describe('check-in follow-up', () => {
  it('nudges once at 19:00 the evening before, opening Akasa check-in', () => {
    const [r] = planCheckInFollowUps(t, new Date('2026-12-01T00:00:00Z'));
    expect(r.at.toISOString()).toBe('2026-12-05T13:30:00.000Z');
    expect(r.title).toBe('Still to check in for QP1111');
    expect(r.url).toBe('https://www.akasaair.com/check-in/web-check-in');
    expect(r.critical).toBe(false);
  });

  it('stays quiet once ticked off', () => {
    const steps = buildTimeline(t);
    const step = steps.find((s) => s.kind === 'checkin')!;
    const done = { ...t, stepsDone: { [`me|${stepKey(step, steps)}`]: { by: 'me', at: '' } } };
    expect(planCheckInFollowUps(done, new Date('2026-12-01T00:00:00Z'), 'me')).toEqual([]);
  });

  it('skips it when check-in only opens that evening', () => {
    // A 24-hour airline for a 20:00 flight opens at 20:00 the day before.
    const late: Trip = { ...t, flight: { ...t.flight!, departure: '2026-12-06T20:00', flightNumber: 'XY123' } };
    expect(planCheckInFollowUps(late, new Date('2026-12-01T00:00:00Z'))).toEqual([]);
  });
});
