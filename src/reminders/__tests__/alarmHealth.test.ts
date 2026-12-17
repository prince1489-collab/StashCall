import { describe, expect, it } from 'vitest';

import { alarmProblem } from '../alarmHealth';

describe('alarmProblem', () => {
  it('is fine for the channel as StashCall makes it', () => {
    expect(alarmProblem({ importance: 7, sound: 'custom' })).toBeUndefined();
    expect(alarmProblem({ importance: 6, sound: 'default' })).toBeUndefined();
  });

  it('says nothing when there is no channel to check', () => {
    expect(alarmProblem(null)).toBeUndefined();
    expect(alarmProblem({ importance: 0, sound: null })).toBeUndefined();
  });

  it('finds the worst problem first', () => {
    expect(alarmProblem({ importance: 2, sound: null })).toBe('off');
    expect(alarmProblem({ importance: 3, sound: 'custom' })).toBe('silent');
    expect(alarmProblem({ importance: 4, sound: 'custom' })).toBe('silent');
    expect(alarmProblem({ importance: 7, sound: null })).toBe('no-sound');
    expect(alarmProblem({ importance: 5, sound: 'custom' })).toBe('no-popup');
  });
});
