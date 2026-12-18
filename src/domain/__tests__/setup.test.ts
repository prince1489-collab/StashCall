import { describe, expect, it } from 'vitest';

import { setupSteps } from '../setup';
import type { Item } from '../types';

const item = { id: 'i1', name: 'Passports', moment: 'home' } as Item;

describe('setup card', () => {
  it('lists what is left, with alarms only where they exist', () => {
    const steps = setupSteps({ items: [], owners: [] }, { available: false, on: false });
    expect(steps.map((s) => [s.key, s.done])).toEqual([['items', false], ['passports', false], ['home', false]]);
  });

  it('ticks off each step', () => {
    const steps = setupSteps(
      {
        items: [item],
        owners: [{ id: 'm', name: 'Mahiman', passportCountry: 'GB', passportExpires: '2030-01-01' }],
        home: { name: 'Home', lat: 1, lng: 2 } as never,
      },
      { available: true, on: true },
    );
    expect(steps.every((s) => s.done)).toBe(true);
    expect(steps.find((s) => s.key === 'passports')?.title).toBe('Add passports');
  });

  it('wants every person going to have a passport', () => {
    const steps = setupSteps(
      { items: [], owners: [{ id: 'm', name: 'M', passportCountry: 'GB', passportExpires: '2030-01-01' }, { id: 'd', name: 'D' }] },
      { available: false, on: false },
    );
    expect(steps.find((s) => s.key === 'passports')?.done).toBe(false);
  });
});
