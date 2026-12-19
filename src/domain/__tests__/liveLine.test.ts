import { describe, expect, it } from 'vitest';

import { liveLine } from '../live';

const clock = (iso: string) => iso.slice(11, 16);
const departs = new Date('2026-12-06T06:30:00Z');

describe('the Live line', () => {
  it("names the airline's time and how fresh it is", () => {
    const now = new Date('2026-12-06T05:00:00Z');
    const line = liveLine(
      { departure: '2026-12-06T12:00', late: 20, liveChecked: { at: '2026-12-06T04:58:00Z', known: true, updatedAt: '2026-12-06T04:40:00Z', basis: 'airline' } },
      departs,
      now,
      clock,
    );
    expect(line).toEqual({ text: "Live: 20 min late (airline's new time) · info from 04:40 · checked 04:58", stale: false });
  });

  it('warns when the info is old close to take-off', () => {
    const now = new Date('2026-12-06T05:30:00Z');
    const line = liveLine(
      { departure: '2026-12-06T12:00', liveChecked: { at: '2026-12-06T05:29:00Z', known: true, updatedAt: '2026-12-06T03:00:00Z', basis: 'timetable' } },
      departs,
      now,
      clock,
    );
    expect(line?.stale).toBe(true);
    expect(line?.text).toMatch(/may be behind, check the airline app$/);
  });

  it('says timetable only when there is no live tracking', () => {
    const now = new Date('2026-12-06T05:30:00Z');
    const line = liveLine({ departure: 'x', liveChecked: { at: '2026-12-06T05:29:00Z', known: true, timetableOnly: true } }, departs, now, clock);
    expect(line?.text).toMatch(/timetable only/);
  });

  it("doesn't warn days ahead, or once it has landed", () => {
    const old = { at: '2026-12-01T05:29:00Z', known: true, updatedAt: '2026-12-01T01:00:00Z' };
    expect(liveLine({ departure: 'x', liveChecked: old }, departs, new Date('2026-12-01T06:00:00Z'), clock)?.stale).toBe(false);
    expect(liveLine({ departure: 'x', liveStatus: 'Landed', liveChecked: old }, departs, new Date('2026-12-06T06:40:00Z'), clock)?.stale).toBe(false);
  });

  it('marks a guessed delay as an estimate', () => {
    const line = liveLine(
      { departure: 'x', liveStatus: 'Likely about 25 min late, no new time yet', liveChecked: { at: '2026-12-06T05:00:00Z', known: true, basis: 'estimate' } },
      departs,
      new Date('2026-12-06T05:01:00Z'),
      clock,
    );
    expect(line?.text).toContain('(estimate)');
  });

  it('keeps warning past the planned time while take-off is unconfirmed', () => {
    const old = { at: '2026-12-06T07:29:00Z', known: true, updatedAt: '2026-12-06T05:00:00Z', basis: 'timetable' as const };
    expect(liveLine({ departure: 'x', liveChecked: old }, departs, new Date('2026-12-06T07:30:00Z'), clock)?.stale).toBe(true);
    expect(liveLine({ departure: 'x', liveStatus: 'Departed', liveChecked: old }, departs, new Date('2026-12-06T07:30:00Z'), clock)?.stale).toBe(false);
  });
});
