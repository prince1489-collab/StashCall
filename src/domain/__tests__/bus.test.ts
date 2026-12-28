import { describe, expect, it } from 'vitest';

import { addBuses, airportsAt, busFit, keepFittingBuses, looksLikeBusTicket, parseBusText } from '../bus';
import { journeyOver } from '../journeys';
import { buildTimeline, leaveAt } from '../timeline';
import { drives, withTraffic } from '../traffic';
import type { FlightLeg, Trip } from '../types';

const today = new Date('2026-12-28T12:00:00');

/** The layout National Express prints, with made-up names and numbers. */
const COACH = `TICKET NUMBER: ABCD1234
National Express
Please print your ticket and show it to the driver when boarding your coach.
Lead passenger: Sam Taylor
Passengers: 1 Adult
Ticket type: Return
Journey Ref Outbound: QWER-01-1A2B3
Leaving: Heathrow Airport T5 to Solihull, Station Approach
Service: 777
Date of travel Departure Arrive From To
Fri 19 Feb 2027 09:30 (9:30 AM) 12:10 (12:10 PM) Heathrow Airport T5 Solihull, Station Approach
Returning: Solihull, Station Approach to Heathrow Airport T5
Service: 777
Date of travel Departure Arrive From To
Sat 27 Feb 2027 14:00 (2:00 PM) 16:45 (4:45 PM) Solihull, Station Approach Heathrow Airport T5
Please arrive 10 minutes before departure.`;

const leg = (o: Partial<FlightLeg>): FlightLeg => ({
  departure: '2027-02-19T02:15',
  timeZone: 'Asia/Kolkata',
  international: true,
  travelMinutes: 60,
  bufferMinutes: 180,
  getReadyMinutes: 60,
  packTime: '20:00',
  airport: 'BOM',
  destination: 'LHR',
  flightNumber: 'BA138',
  lands: '2027-02-19T07:05',
  onwardMinutes: 465,
  ...o,
});
const home = leg({ departure: '2027-02-27T21:00', timeZone: 'Europe/London', airport: 'LHR', destination: 'BOM', flightNumber: 'BA139', lands: '2027-02-28T11:30' });
const trip: Trip = { id: 't', name: 'London', itemIds: [], ticked: {}, createdAt: '', flight: leg({}), returnFlight: home, stay: { name: '12 Hill Road, Solihull', lat: 52.41, lng: -1.78 } };

describe('reading a bus ticket', () => {
  it('reads a National Express ticket, there and back', () => {
    const [out, back] = parseBusText(COACH, today);
    expect(out).toEqual({
      departure: '2027-02-19T09:30',
      arrives: '2027-02-19T12:10',
      from: 'Heathrow Airport T5',
      to: 'Solihull, Station Approach',
      operator: 'National Express',
      service: '777',
    });
    expect(back).toMatchObject({ departure: '2027-02-27T14:00', arrives: '2027-02-27T16:45', from: 'Solihull, Station Approach', to: 'Heathrow Airport T5' });
  });

  it('reads one with a label on every line, on a 12-hour clock', () => {
    const text = `National Express e-ticket\nTicket number: WXYZ9876\nDate: 19 February\nFrom: Heathrow Airport Terminal 5\nTo: Solihull\nDeparts: 9:30am\nArrives: 12:10pm\nService number: 777\nSeat: 12`;
    expect(parseBusText(text, today)).toEqual([
      { departure: '2027-02-19T09:30', arrives: '2027-02-19T12:10', from: 'Heathrow Airport Terminal 5', to: 'Solihull', operator: 'National Express', service: '777', seat: '12' },
    ]);
  });

  it('reads one whose columns were read one at a time', () => {
    const text = `National Express\nDate of travel\nFri 19 Feb 2027\nDeparture\n09:30 (9:30 AM)\nArrive\n12:10 (12:10 PM)\nFrom\nHeathrow Airport T5\nTo\nSolihull, Station Approach\nService: 777`;
    expect(parseBusText(text, today)).toEqual([parseBusText(COACH, today)[0]]);
  });

  it('reads an app screenshot with stops beside the times', () => {
    const text = `FlixBus\nBooking number 300 123 4567\nFri, 19 Feb 2027\n09:30 Heathrow Airport T5\n2h 40min\n12:10 Solihull (Homer Road)\nBus 045`;
    expect(parseBusText(text, today)[0]).toMatchObject({ departure: '2027-02-19T09:30', arrives: '2027-02-19T12:10', from: 'Heathrow Airport T5', to: 'Solihull (Homer Road)', operator: 'FlixBus' });
  });

  it('reads an Indian bus ticket that arrives the next morning', () => {
    const text = `redBus\nBooked on 02 Jan 2027 10:15\nBoarding Point: Borivali East\nDropping Point: Udaipur Bus Stand\nReporting time: 20:45\nBoarding time: 21:00\nDropping time: 09:30\nDate of journey: 10 Jan 2027\nSeat No: L4`;
    expect(parseBusText(text, today)[0]).toMatchObject({ departure: '2027-01-10T21:00', arrives: '2027-01-11T09:30', from: 'Borivali East', to: 'Udaipur Bus Stand', seat: 'L4' });
  });

  it('leaves flights alone, even ones that mention a coach', () => {
    expect(looksLikeBusTicket('IndiGo\nFlight No 6E 2008\nDEL 10:00 BOM 12:10\nCoach to Terminal 1 free')).toBe(false);
    expect(looksLikeBusTicket('British Airways\nBA138 Mumbai to London\nNational Express coach offers')).toBe(false);
    expect(parseBusText('National Express\nThanks for your booking', today)).toEqual([]);
  });
});

describe('a bus in the plan', () => {
  const buses = parseBusText(COACH, today);
  const { trips, added, left } = addBuses([trip], undefined, buses);
  const t = trips[0];

  it('goes with the flight before it, or the one it gets you to', () => {
    expect(added.map((a) => a.fit)).toEqual([
      { leg: 'flight', way: 'from' },
      { leg: 'returnFlight', way: 'to' },
    ]);
    expect(left).toEqual([]);
    expect(busFit(trip, undefined, { ...buses[0], departure: '2027-02-22T09:30', arrives: '2027-02-22T12:10' })).toBeUndefined();
  });

  it('stays off a flight at a different airport', () => {
    expect(busFit({ ...trip, flight: leg({ destination: 'DEL' }) }, undefined, buses[0])).toBeUndefined();
    expect(busFit({ ...trip, flight: leg({ destination: 'LGW' }) }, undefined, buses[0])).toBeUndefined();
    expect(busFit({ ...trip, returnFlight: { ...home, airport: 'BHX' } }, undefined, buses[1])).toBeUndefined();
    // Nothing to compare: the times decide.
    expect(busFit({ ...trip, flight: leg({ destination: undefined }) }, undefined, buses[0])).toMatchObject({ way: 'from' });
    expect(busFit(trip, undefined, { ...buses[0], from: 'Hatton Cross' })).toMatchObject({ way: 'from' });
  });

  it('knows which airport a stop is at', () => {
    expect(airportsAt('Heathrow Airport T5')).toEqual(['LHR']);
    expect(airportsAt('LONDON GATWICK North Terminal')).toEqual(['LGW']);
    expect(airportsAt('Navi Mumbai Airport')).toEqual(['NMI']);
    expect(airportsAt('Goa Airport')?.sort()).toEqual(['GOI', 'GOX']);
    expect(airportsAt('London City Airport')).toEqual(['LCY']);
    expect(airportsAt('DEL Airport T3')).toEqual(['DEL']);
    expect(airportsAt('Airport Road, Bangalore')).toBeUndefined();
    expect(airportsAt('London Victoria Coach Station')).toBeUndefined();
  });

  it('goes on this person’s own flight when they have one', () => {
    const own = { ...trip, personFlights: { me: { flight: leg({ flightNumber: 'AI129' }) } } };
    const next = addBuses([own], 'me', [buses[0]]).trips[0];
    expect(next.personFlights?.me.flight?.bus?.service).toBe('777');
    expect(next.flight?.bus).toBeUndefined();
  });

  it('replaces the ride after landing', () => {
    const day = buildTimeline(t).filter((s) => s.timeZone === 'Europe/London' && !s.home);
    expect(day.map((s) => `${s.localTime} ${s.title}`)).toEqual(['07:05 Land in London', '09:30 Bus to Solihull leaves', '12:10 Arrive in Solihull', '12:25 At 12 Hill Road']);
    expect(day.map((s) => s.detail).join('\n')).not.toMatch(/7 h 45|Tight/);
  });

  it('plans leaving for a flight home from the bus, however late the flight is', () => {
    const steps = buildTimeline(t).filter((s) => s.home);
    const at = (k: string) => steps.find((s) => s.kind === k)?.localTime;
    expect([at('returnLeave'), at('busTo'), at('returnAirport')]).toEqual(['13:30', '14:00', '16:45']);
    expect(steps.some((s) => s.kind === 'bookRide')).toBe(false);
    expect(leaveAt({ ...t.returnFlight!, departure: '2027-02-27T23:00' })).toEqual(leaveAt(t.returnFlight!));
  });

  it('warns when a late landing makes it tight', () => {
    const late = buildTimeline({ ...t, flight: { ...t.flight!, lands: '2027-02-19T08:40' } });
    expect(late.find((s) => s.kind === 'bus')?.detail).toMatch(/Tight: you're out of the airport about 09:55/);
  });

  it('asks for no drives, and ignores traffic checked before the bus was added', () => {
    expect(drives(t, { home: { lat: 19, lng: 72.8 }, stay: trip.stay }).map((d) => d.key)).toEqual(['t:out', 't:homeLanded']);
    const now = new Date('2027-02-19T07:30:00Z');
    const old = { 't:outLanded': { minutes: 200, at: now.toISOString(), departure: '2027-02-19T02:15' } };
    expect(withTraffic(t, old, now).flight?.onwardMinutes).toBe(465);
  });

  it('keeps the journey open until the bus is there', () => {
    expect(journeyOver(t.flight!, new Date('2027-02-19T11:00:00Z'))).toBe(false);
    expect(journeyOver(t.flight!, new Date('2027-02-19T12:30:00Z'))).toBe(true);
  });

  it('comes off when the flight moves to another day, not when it lands late', () => {
    expect(keepFittingBuses({ ...t.flight!, lands: '2027-02-19T10:00' }).bus).toBeDefined();
    expect(keepFittingBuses({ ...t.flight!, departure: '2027-02-21T02:15', lands: '2027-02-21T07:05' }).bus).toBeUndefined();
    expect(keepFittingBuses({ ...t.returnFlight!, departure: '2027-03-02T21:00' }).busTo).toBeUndefined();
  });
});
