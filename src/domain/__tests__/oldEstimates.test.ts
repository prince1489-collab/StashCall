import { describe, expect, it } from 'vitest';

import type { AppData } from '../../storage/store';
import { airportPoint } from '../airportPins';
import { driveMinutes } from '../mapDistance';
import { oldDriveMinutes, replaceOldEstimates } from '../oldEstimates';
import type { FlightLeg, Trip } from '../types';

const stay = { name: 'A house', kind: 'home' as const, lat: 52.4118, lng: -1.7776 };
const old = oldDriveMinutes(airportPoint('LHR')!, stay);
const leg = (o: Partial<FlightLeg>): FlightLeg => ({
  departure: '2027-02-19T02:15', timeZone: 'Asia/Kolkata', international: true, travelMinutes: 60, bufferMinutes: 180,
  getReadyMinutes: 60, packTime: '20:00', airport: 'BOM', destination: 'LHR', lands: '2027-02-19T07:05', ...o,
});
const back = (travelMinutes: number) => leg({ departure: '2027-02-27T21:00', timeZone: 'Europe/London', airport: 'LHR', destination: 'BOM', travelMinutes });
const trip = (o: Partial<Trip>): Trip => ({ id: 't', name: 'London', itemIds: [], ticked: {}, createdAt: '', stay, flight: leg({ onwardMinutes: old }), ...o });
const data = (t: Trip) => ({ version: 1, owners: [], meId: 'm', items: [], trips: [t] }) as unknown as AppData;
const fixed = (t: Trip) => replaceOldEstimates(data(t), driveMinutes).trips[0];

describe('drive times saved with the old estimate', () => {
  it('is the 7 h 45 that was saved for Heathrow to Solihull', () => {
    // 7 h 45 from one side of town, 7 h 30 from the other: both came from it.
    expect(old).toBe(450);
    const better = driveMinutes(airportPoint('LHR')!, stay);
    expect(fixed(trip({})).flight?.onwardMinutes).toBe(better);
    expect(fixed(trip({ flight: leg({ onwardMinutes: 465 }) })).flight?.onwardMinutes).toBe(better);
  });

  it('fixes the way back, stops, and each person’s own flights', () => {
    const t = fixed(trip({ returnFlight: back(old), personFlights: { x: { flight: leg({ onwardMinutes: old }) } } }));
    expect(t.returnFlight?.travelMinutes).toBeLessThan(200);
    expect(t.personFlights?.x.flight?.onwardMinutes).toBeLessThan(200);
    const stop = { id: 's', flight: leg({ onwardMinutes: old }), stay } as unknown as NonNullable<Trip['stops']>[number];
    expect(fixed(trip({ stay: undefined, stops: [stop] })).stops?.[0].flight?.onwardMinutes).toBeLessThan(200);
  });

  it('leaves times someone chose, and short drives, as they are', () => {
    const typed = data(trip({ flight: leg({ onwardMinutes: 300 }) }));
    expect(replaceOldEstimates(typed, driveMinutes)).toBe(typed);
    const near = { lat: 51.5, lng: -0.3 };
    const short = data(trip({ stay: near, flight: leg({ onwardMinutes: oldDriveMinutes(airportPoint('LHR')!, near) }) }));
    expect(replaceOldEstimates(short, () => 1)).toBe(short);
  });

  it('settles: a second look changes nothing, nor does no answer', () => {
    const once = replaceOldEstimates(data(trip({})), driveMinutes);
    expect(replaceOldEstimates(once, () => 1)).toBe(once);
    const d = data(trip({}));
    expect(replaceOldEstimates(d, () => undefined)).toBe(d);
  });
});
