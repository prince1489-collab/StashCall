import { describe, expect, it } from 'vitest';

import { EMPTY_DATA } from '../../storage/store';
import { addMe, addPerson, linkThisPhone, setMe } from '../people';
import { reveal } from '../reveal';
import { buildTimeline, defaultFlight } from '../timeline';
import { BLANK, childrenTime, chosen, countryZone, fillZones, isSet, missing } from '../tripDraft';
import type { HotelCheckout } from '../types';

const LON = 'Europe/London';
const IND = 'Asia/Kolkata';
const out = { ...defaultFlight('2027-01-06T21:40', LON, true), airport: 'LHR', destination: 'BOM' };
const home = { ...defaultFlight('2027-02-01T13:20', LON, true), airport: 'BOM', destination: 'LHR' };
// As the form makes them: in the phone's own zone, not confirmed.
const stay = (checkout: string, hotelName?: string): HotelCheckout => ({ checkout, timeZone: LON, sweepMinutesBefore: 60, hotelName });
const none = { hasFlight: true, hasCheckout: false, stops: [], hasReturn: false };

describe('what is still missing', () => {
  it('never saves a form nobody has touched', () => {
    expect(missing(none, { flight: BLANK })).toMatch(/Add a flight or a place/);
  });

  it('wants both the date and the time of a flight', () => {
    const date = chosen({ flight: BLANK }, 'flight', 'date');
    expect(missing(none, date)).toBe('Choose the time you fly out.');
    expect(isSet(date, 'flight')).toBe(false);
    const both = chosen(date, 'flight', 'time');
    expect(isSet(both, 'flight')).toBe(true);
    expect(missing(none, both)).toBeUndefined();
  });

  it('asks for the date when only a flight number was typed', () => {
    expect(missing({ ...none, flightNumber: 'BA138' }, { flight: BLANK })).toBe('Choose the date you fly out.');
  });

  it('saves a stay on its own once its checkout is chosen', () => {
    const form = { ...none, hasCheckout: true };
    expect(missing(form, { flight: BLANK, checkout: { date: true } })).toMatch(/Choose the date you leave/);
    expect(missing(form, { flight: BLANK })).toBeUndefined();
  });

  it('names the place whose checkout is missing', () => {
    const stops = [{ id: 'a', checkout: stay('2027-02-01T12:00', 'Airbnb') }];
    expect(missing({ ...none, stops }, { 'a:checkout': { date: true } })).toBe('Choose the date you leave Airbnb.');
  });

  it('does not let a flight home through on a placeholder', () => {
    expect(missing({ ...none, hasReturn: true }, { returnFlight: BLANK })).toMatch(/fly home, or turn off/);
  });
});

describe('time zones worked out', () => {
  it('puts the hotel and a second place across town in the landing city', () => {
    const t = fillZones({ flight: out, checkout: stay('2027-01-13T12:00'), stops: [{ id: 'a', checkout: stay('2027-02-01T12:00') }], returnFlight: undefined });
    expect(t.checkout).toMatchObject({ timeZone: IND, timeZoneConfirmed: true });
    expect(t.stops![0].checkout).toMatchObject({ timeZone: IND, timeZoneConfirmed: true });
  });

  it('uses the last place for a flight home with no airport', () => {
    const t = fillZones({ flight: out, checkout: stay('2027-01-13T12:00'), stops: undefined, returnFlight: { ...home, airport: undefined } });
    expect(t.returnFlight).toMatchObject({ timeZone: IND, timeZoneConfirmed: true });
  });

  it('keeps a zone picked by hand', () => {
    const c = { ...stay('2027-01-13T12:00'), timeZone: 'Asia/Dubai', timeZoneConfirmed: true };
    expect(fillZones({ flight: out, checkout: c, stops: undefined, returnFlight: undefined }).checkout).toBe(c);
  });

  it('goes by the country when no airport says', () => {
    expect(countryZone('IN')).toBe(IND);
    const t = fillZones({ flight: { ...out, airport: undefined, destination: undefined }, checkout: stay('2027-01-13T12:00'), stops: undefined, returnFlight: undefined }, ['IN']);
    expect(t.checkout!.timeZone).toBe(IND);
  });

  it('does not guess for a stop flown to an unknown airport', () => {
    const t = fillZones({
      flight: out,
      checkout: stay('2027-01-13T12:00'),
      stops: [{ id: 'a', flight: defaultFlight('2027-01-13T15:00', LON, true), checkout: stay('2027-01-20T12:00') }],
      returnFlight: undefined,
    });
    expect(t.stops![0].flight).toMatchObject({ timeZone: IND });
    expect(t.stops![0].checkout!.timeZoneConfirmed).toBeUndefined();
  });
});

it('gives families longer to get ready, but keeps a time changed by hand', () => {
  const t = childrenTime({ flight: out, checkout: undefined, stops: undefined, returnFlight: { ...home, getReadyMinutes: 45 } });
  expect(t.flight!.getReadyMinutes).toBe(90);
  expect(t.returnFlight!.getReadyMinutes).toBe(45);
});

describe('who this phone is', () => {
  it('links whoever this phone belongs to, once', () => {
    const d = addMe(EMPTY_DATA, { id: 'a', name: 'Asha' });
    const linked = linkThisPhone(d);
    expect(linked.owners[0].ownPhone).toBe(true);
    expect(linkThisPhone(linked)).toBe(linked);
  });

  it('does not take the first person added after joining a family for the phone’s owner', () => {
    const joined = { ...EMPTY_DATA, owners: [{ id: 'k', name: 'Kabir', ownPhone: true }] };
    expect(addPerson(joined, { id: 'n', name: 'Nana' }).meId).toBeUndefined();
    expect(addPerson(EMPTY_DATA, { id: 'k', name: 'Kabir' }).meId).toBe('k');
  });

  it('frees the person picked by mistake', () => {
    const d = { ...EMPTY_DATA, meId: 'a', owners: [{ id: 'a', name: 'A', ownPhone: true }, { id: 'b', name: 'B' }] };
    const next = linkThisPhone(setMe(d, 'b'));
    expect(next.owners.map((p) => !!p.ownPhone)).toEqual([false, true]);
  });
});

describe('the plan reveal', () => {
  it('shows the leave time and the sums behind it', () => {
    const trip = { flight: { ...out, getReadyMinutes: 90 }, returnFlight: home, stops: undefined };
    const r = reveal(trip, buildTimeline(trip), new Date('2026-12-22T09:00:00Z'))!;
    expect(r).toMatchObject({ lead: 'Leave home at', time: '17:40' });
    expect(r.rows.map((x) => x.time)).toEqual(['21:40', '18:40', '17:40', '16:10']);
    expect(r.rows[3].why).toMatch(/children/);
  });

  it('shows the way home once the way there is past', () => {
    const trip = { flight: out, returnFlight: { ...home, timeZone: IND }, stops: undefined };
    expect(reveal(trip, buildTimeline(trip), new Date('2027-01-20T09:00:00Z'))).toMatchObject({ lead: 'Leave for the airport at', time: '09:20' });
  });
});
