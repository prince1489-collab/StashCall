import { describe, expect, it } from 'vitest';

import { applyRemote, changesToPush, localRecords, markPushed } from '../../sync/records';
import { EMPTY_DATA } from '../../storage/store';
import type { AppData } from '../../storage/store';
import { remindsHere } from '../people';
import { prepTasks, setPrep } from '../prep';
import { setupSteps } from '../setup';
import { defaultFlight } from '../timeline';
import type { Item, Person, Trip } from '../types';

/** London to Mumbai in January: India wants 6 months left on arrival. */
const trip: Trip = {
  id: 't',
  name: 'Mumbai',
  flight: { ...defaultFlight('2027-01-06T21:40', 'Europe/London', true), airport: 'LHR', destination: 'BOM', flightNumber: 'BA199', lands: '2027-01-07T11:15' },
  returnFlight: { ...defaultFlight('2027-02-01T14:00', 'Asia/Kolkata', true), airport: 'BOM', destination: 'LHR' },
  itemIds: [],
  ticked: {},
  createdAt: '',
};

const priya: Person = { id: 'p', name: 'Priya', passportCountry: 'GB', passportExpires: '2027-03-01', ownPhone: true };
const kabir: Person = { id: 'k', name: 'Kabir', passportCountry: 'GB', oci: true, passportExpires: '2031-05-01', ownPhone: true };
const baby: Person = { id: 'b', name: 'Baby', child: true, passportCountry: 'GB', passportExpires: '2031-01-01' };

const priyaPhone: AppData = { ...EMPTY_DATA, owners: [priya, kabir, baby], meId: 'p', trips: [trip] };

describe('a passport kept on its own phone', () => {
  const shared = localRecords(priyaPhone).get('person:p')!.data as Person;

  it('shares only whether it is long enough for each trip, never the date', () => {
    expect(shared.passportExpires).toBeUndefined();
    expect(shared.passportPrivate).toBe(true);
    // Runs out in March 2027: less than 6 months after arriving in January.
    expect(shared.passportChecks).toEqual({ t: 'short' });
    expect(shared.passportCountry).toBe('GB');
  });

  it('keeps the date on its own phone when the household sends the person back', () => {
    const state = markPushed({}, changesToPush(priyaPhone, {}));
    const back = { kind: 'person' as const, id: 'p', data: { ...shared, name: 'Priya S' }, deleted: false, updated_at: '' };
    const { data } = applyRemote(priyaPhone, state, [back]);
    const me = data.owners.find((o) => o.id === 'p')!;
    expect(me.name).toBe('Priya S');
    expect(me.passportExpires).toBe('2027-03-01');
  });

  it("warns the others without showing them the date", () => {
    const kabirPhone: AppData = { ...EMPTY_DATA, owners: [shared, { ...kabir }, baby], meId: 'k', trips: [trip] };
    const t = prepTasks(trip, kabirPhone).find((x) => x.kind === 'passport')!;
    expect(t.problem).toBe('passportShort');
    expect(t.whose).toBe('Priya');
    expect(t.private).toBe(true);
    expect(t.date).toBeUndefined();
  });

  it('takes "Checked, it\'s fine" for a passport it only has a verdict for', () => {
    const kabirPhone: AppData = { ...EMPTY_DATA, owners: [shared, kabir, baby], meId: 'k', trips: [trip] };
    const after = setPrep(kabirPhone, 't', 'passport', 'done', () => 'x');
    expect(after.trips[0].passportCheckedFor).toBe('p:short');
    expect(prepTasks(after.trips[0], after).find((x) => x.kind === 'passport')!.status).toBe('done');
  });

  it('never puts the date in what the trip shares', () => {
    const own = setPrep(priyaPhone, 't', 'passport', 'done', () => 'x');
    const sharedTrip = localRecords(own).get('trip:t')!.data as Trip;
    expect(JSON.stringify(sharedTrip)).not.toContain('2027-03-01');
    const old = { ...priyaPhone, trips: [{ ...trip, passportCheckedFor: 'p:2027-03-01' }] };
    expect((localRecords(old).get('trip:t')!.data as Trip).passportCheckedFor).toBe('p:seen');
  });

  it("is fine when everyone's own phone says so", () => {
    const ok = { ...shared, passportChecks: { t: 'ok' as const } };
    const other: Person = { id: 'k', name: 'Kabir', passportPrivate: true, passportChecks: { t: 'ok' }, passportCountry: 'GB' };
    const t = prepTasks({ ...trip, travellerIds: ['p', 'k'] }, { ...EMPTY_DATA, owners: [ok, other] }).find((x) => x.kind === 'passport')!;
    expect(t.status).toBe('covered');
  });

  it('names who has not added theirs yet', () => {
    const waiting: Person = { id: 'k', name: 'Kabir', passportPrivate: true, passportCountry: 'GB' };
    const t = prepTasks({ ...trip, travellerIds: ['b', 'k'] }, { ...EMPTY_DATA, owners: [baby, waiting] }).find((x) => x.kind === 'passport')!;
    expect(t.waiting).toEqual(['Kabir']);
    expect(t.status).toBe('covered');
  });

  it('leaves the setup card asking only for your own, and the children', () => {
    const steps = setupSteps({ items: [], owners: [{ ...priya, passportExpires: undefined }, kabir, baby], meId: 'p' }, { available: false, on: false });
    const step = steps.find((s) => s.key === 'passports')!;
    expect(step.done).toBe(false);
    expect(step.title).toBe('Add passports');
    const done = setupSteps({ items: [], owners: [priya, { id: 'k', name: 'Kabir', ownPhone: true }, baby], meId: 'p' }, { available: false, on: false });
    expect(done.find((s) => s.key === 'passports')!.done).toBe(true);
    const alone = setupSteps({ items: [], owners: [{ ...priya, passportExpires: undefined }, kabir], meId: 'p' }, { available: false, on: false });
    expect(alone.find((s) => s.key === 'passports')!.title).toBe('Add your passport');
  });
});

describe('splitting the packing', () => {
  const nappies = { id: 'n', name: 'Nappies', moment: 'home', ownerId: 'b', createdAt: '' } as Item;
  const people = [priya, kabir, baby];

  it("reminds both parents about the baby's things until someone takes them", () => {
    expect(remindsHere(nappies, people, 'p')).toBe(true);
    expect(remindsHere(nappies, people, 'k')).toBe(true);
  });

  it('reminds only whoever packs it', () => {
    const mine = { ...nappies, packerId: 'p' };
    expect(remindsHere(mine, people, 'p')).toBe(true);
    expect(remindsHere(mine, people, 'k')).toBe(false);
    // Kabir packing his own charger, Priya's phone keeps quiet.
    expect(remindsHere({ id: 'c', name: 'Charger', moment: 'home', ownerId: 'k', packerId: 'k', createdAt: '' }, people, 'p')).toBe(false);
    // Priya packing Kabir's passport: her phone reminds her.
    expect(remindsHere({ id: 'x', name: 'Passport', moment: 'home', ownerId: 'k', packerId: 'p', createdAt: '' }, people, 'p')).toBe(true);
  });

  it("falls back to everyone when the packer isn't going", () => {
    const kabirsTrip = { travellerIds: ['k', 'b'] };
    expect(remindsHere({ ...nappies, packerId: 'p' }, people, 'k', kabirsTrip)).toBe(true);
  });

  it('falls back to the usual phones when the packer has no app', () => {
    const gran: Person = { id: 'g', name: 'Gran' };
    expect(remindsHere({ ...nappies, packerId: 'g' }, [...people, gran], 'k')).toBe(true);
  });
});
