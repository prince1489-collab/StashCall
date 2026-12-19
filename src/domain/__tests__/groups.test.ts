import { describe, expect, it } from 'vitest';

import { EMPTY_DATA } from '../../storage/store';
import type { AppData } from '../../storage/store';
import { surnameFrom } from '../bookingRef';
import { goingChoices, matchingChoice, newTripGoing, removeGroup, saveGroup } from '../groups';
import { namedOn } from '../journeys';
import { removePerson } from '../people';

const base: AppData = {
  ...EMPTY_DATA,
  owners: [
    { id: 'm', name: 'Mahiman' },
    { id: 'p', name: 'Priya' },
    { id: 'd', name: 'Dad', fullName: 'Bajrang Singh' },
  ],
  meId: 'm',
};

describe('travel groups', () => {
  it('offers Just me, Everyone and saved groups', () => {
    const data = saveGroup(base, { id: 'g1', name: 'Me and Priya', personIds: ['m', 'p'] });
    expect(goingChoices(data).map((c) => [c.id, c.label, c.ids])).toEqual([
      ['me', 'Just me', ['m']],
      ['everyone', 'Everyone', ['m', 'p', 'd']],
      ['g1', 'Me and Priya', ['m', 'p']],
    ]);
  });

  it('has no Just me until this phone knows who it is', () => {
    expect(goingChoices({ ...base, meId: undefined }).map((c) => c.id)).toEqual(['everyone']);
  });

  it('matches the picked people to a choice in any order', () => {
    const data = saveGroup(base, { id: 'g1', name: 'Me and Priya', personIds: ['m', 'p'] });
    expect(matchingChoice(goingChoices(data), ['p', 'm'])?.id).toBe('g1');
    expect(matchingChoice(goingChoices(data), ['p', 'd'])).toBeUndefined();
  });

  it('starts a new trip with the chosen default, or everyone', () => {
    expect(newTripGoing(base)).toEqual(['m', 'p', 'd']);
    expect(newTripGoing({ ...base, newTripGoing: 'me' })).toEqual(['m']);
    const data = saveGroup({ ...base, newTripGoing: 'g1' }, { id: 'g1', name: 'Me and Priya', personIds: ['m', 'p'] });
    expect(newTripGoing(data)).toEqual(['m', 'p']);
    // A default that's gone falls back to everyone.
    expect(newTripGoing(removeGroup(data, 'g1'))).toEqual(['m', 'p', 'd']);
    expect(removeGroup(data, 'g1').newTripGoing).toBeUndefined();
  });

  it('drops removed people from groups, and hides an empty group', () => {
    let data = saveGroup(base, { id: 'g1', name: 'Me and Priya', personIds: ['m', 'p'] });
    data = saveGroup(data, { id: 'g2', name: 'Dad', personIds: ['d'] });
    data = removePerson(data, 'p');
    data = removePerson(data, 'd');
    const g1 = goingChoices(data).find((c) => c.id === 'g1');
    expect(g1?.ids).toEqual(['m']);
    expect(goingChoices(data).some((c) => c.id === 'g2')).toBe(false);
  });

  it('renames a group in place', () => {
    let data = saveGroup(base, { id: 'g1', name: 'Us', personIds: ['m', 'p'] });
    data = saveGroup(data, { id: 'g1', name: 'Me and Priya', personIds: ['m', 'p'] });
    expect(data.groups).toEqual([{ id: 'g1', name: 'Me and Priya', personIds: ['m', 'p'] }]);
  });
});

describe('full names', () => {
  it('matches a ticket by the passport name when the app name is a nickname', () => {
    expect(namedOn('Passenger: MR BAJRANG SINGH  Seat 12C', base.owners).map((p) => p.id)).toEqual(['d']);
    expect(namedOn('SINGH/BAJRANG MR', base.owners).map((p) => p.id)).toEqual(['d']);
  });

  it('takes the surname from a full name', () => {
    expect(surnameFrom('Bajrang Singh')).toBe('Singh');
    expect(surnameFrom(' Mahiman  Kumar Singh ')).toBe('Singh');
    expect(surnameFrom('Mahiman')).toBeUndefined();
    expect(surnameFrom(undefined)).toBeUndefined();
  });
});
