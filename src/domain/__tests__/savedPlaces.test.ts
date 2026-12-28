import { describe, expect, it } from 'vitest';

import { EMPTY_DATA } from '../../storage/store';
import type { AppData } from '../../storage/store';
import { rideFrom } from '../rides';
import { asStay, dropPlace, homeFor, putPlace, savedPlaces } from '../savedPlaces';
import type { SavedPlace } from '../savedPlaces';
import { defaultFlight } from '../timeline';
import { buildTimeline } from '../timeline';
import { drives, trafficAlert } from '../traffic';
import type { Trip } from '../types';

const mumbai = { name: 'Mumbai home', lat: 19.06, lng: 72.83 };
const london: SavedPlace = { id: 'l', name: 'London home', lat: 51.51, lng: -0.3, kind: 'home' };
const parents: SavedPlace = { id: 'p', name: "Mum's house", lat: 24.58, lng: 73.71, kind: 'other' };
const data: AppData = { ...EMPTY_DATA, home: mumbai, places: [london, parents] };

const toLondon: Trip = {
  id: 't',
  name: 'London in February',
  flight: { ...defaultFlight('2027-02-19T02:15', 'Asia/Kolkata', true), airport: 'BOM', destination: 'LHR', flightNumber: 'BA138', lands: '2027-02-19T07:05' },
  itemIds: [],
  ticked: {},
  createdAt: '2026-12-26T00:00:00Z',
};
const back: Trip = {
  ...toLondon,
  id: 'b',
  flight: { ...defaultFlight('2027-03-01T21:00', 'Europe/London', true), airport: 'LHR', destination: 'BOM', lands: '2027-03-02T11:15' },
};

describe('saved places', () => {
  it('lists the main home first', () => {
    expect(savedPlaces(data).map((p) => p.name)).toEqual(['Mumbai home', 'London home', "Mum's house"]);
    expect(savedPlaces({ home: { lat: 1, lng: 1 } })[0].name).toBe('Home');
  });

  it('starts a trip from the home near its airport, unless another is picked', () => {
    expect(homeFor(data, toLondon)?.name).toBe('Mumbai home');
    expect(homeFor(data, back)?.name).toBe('London home');
    expect(homeFor({ ...data, startFrom: { b: 'main' } }, back)?.name).toBe('Mumbai home');
    // Never somewhere that isn't a home; the main home when nothing is near.
    const udaipur = { ...toLondon, flight: { ...toLondon.flight!, airport: 'UDR' } };
    expect(homeFor(data, udaipur)?.name).toBe('Mumbai home');
  });

  it('says home, not hotel, when a trip goes to one', () => {
    const steps = buildTimeline({ ...toLondon, stay: asStay(london) });
    expect(steps.find((s) => s.kind === 'land')?.detail).toMatch(/^Ride to London home: about/);
    expect(steps.find((s) => s.kind === 'arrive')?.title).toBe('At London home');
    const plain = buildTimeline({ ...toLondon, stay: { lat: 51.5, lng: -0.3, name: 'Home', kind: 'home' } });
    expect(plain.find((s) => s.kind === 'land')?.detail).toMatch(/^Ride home: about/);
    expect(plain.find((s) => s.kind === 'arrive')?.title).toBe('Home');
    // A hotel goes by its name too.
    const hotel = buildTimeline({ ...toLondon, stay: { lat: 51.5, lng: -0.3, name: 'Hotel Lakeview' } });
    expect(hotel.find((s) => s.kind === 'arrive')?.title).toBe('At Hotel Lakeview');
  });

  it('has no room to check when leaving a home', () => {
    const trip = { ...toLondon, stay: asStay(london), returnFlight: back.flight };
    const steps = buildTimeline(trip);
    expect(steps.find((s) => s.kind === 'returnLeaveCheck')?.title).toBe('Last check before you leave');
    expect(steps.find((s) => s.kind === 'land' && s.home)?.detail).toMatch(/^Ride home: about/);
  });

  it('names the place to the driver and in traffic news', () => {
    expect(rideFrom(toLondon.flight!, { day: 'Fri 19 Feb', time: '08:20' }, 'hotel', asStay(london))?.to).toBe('London home');
    const d = drives({ ...toLondon, stay: asStay(london) }, { home: mumbai, stay: asStay(london) }).find((x) => x.landed)!;
    expect(trafficAlert(d, undefined, 40, 'Europe/London')).toMatch(/^Traffic to London home: about 40 min from the airport\. At London home by/);
  });

  it('moves trips when a place is corrected, and leaves them alone when it is removed', () => {
    const withTrip: AppData = { ...data, trips: [{ ...toLondon, stay: asStay(london) }], startFrom: { b: 'l' } };
    const moved = putPlace(withTrip, { ...london, lat: 51.6 });
    expect(moved.trips[0].stay?.lat).toBe(51.6);
    expect(moved.places).toHaveLength(2);
    const gone = dropPlace(withTrip, 'l');
    expect(gone.places?.map((p) => p.id)).toEqual(['p']);
    expect(gone.trips[0].stay?.name).toBe('London home');
    expect(gone.startFrom).toEqual({});
  });
});
