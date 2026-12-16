import { describe, expect, it } from 'vitest';

import { findBookings } from '../../../supabase/functions/inbound-email/index';
import { detailsFromBookings, wallClock } from '../../domain/reservations';

// Made-up bookings, marked up the way airlines send them to mail apps.
const jsonLd = `<html><head><script type="application/ld+json">
[{"@context":"http://schema.org","@type":"FlightReservation","reservationNumber":"ABC123",
  "underName":{"@type":"Person","name":"Jane Doe"},
  "reservationFor":{"@type":"Flight","flightNumber":"999","airline":{"@type":"Airline","iataCode":"6E"},
    "departureAirport":{"@type":"Airport","iataCode":"BOM"},"departureTime":"2027-01-16T08:55:00+05:30","departureTerminal":"2",
    "arrivalAirport":{"@type":"Airport","iataCode":"DEL"},"arrivalTime":"2027-01-16T11:05:00+05:30"}},
 {"@context":"http://schema.org","@type":"FlightReservation","reservationNumber":"ABC123",
  "reservationFor":{"@type":"Flight","flightNumber":"6E998","airline":{"iataCode":"6E"},
    "departureAirport":{"iataCode":"DEL"},"departureTime":"2027-01-20T18:00:00+05:30",
    "arrivalAirport":{"iataCode":"BOM"},"arrivalTime":"2027-01-20T20:10:00+05:30"}}]
</script></head><body>Your booking</body></html>`;

const micro = `<div itemscope itemtype="http://schema.org/FlightReservation">
  <meta itemprop="reservationNumber" content="XYZ789"/>
  <div itemprop="reservationFor" itemscope itemtype="http://schema.org/Flight">
    <meta itemprop="flightNumber" content="BA138"/>
    <div itemprop="departureAirport" itemscope itemtype="http://schema.org/Airport"><span itemprop="iataCode">LHR</span></div>
    <time itemprop="departureTime" datetime="2027-02-01T21:30:00Z"></time>
    <div itemprop="arrivalAirport" itemscope itemtype="http://schema.org/Airport"><meta itemprop="iataCode" content="BOM"/></div>
  </div>
</div>
<div itemscope itemtype="http://schema.org/LodgingReservation">
  <meta itemprop="checkoutDate" content="2027-02-05"/>
  <div itemprop="reservationFor" itemscope itemtype="http://schema.org/LodgingBusiness"><span itemprop="name">Hotel Example</span></div>
</div>`;

describe('marked-up bookings in emails', () => {
  it('reads JSON-LD flights, joining airline and number, into a trip with a flight home', () => {
    const b = findBookings(jsonLd);
    expect(b).toHaveLength(2);
    expect(b[0]).toMatchObject({ kind: 'flight', flightNumber: '6E999', from: 'BOM', to: 'DEL', departs: '2027-01-16T08:55:00+05:30', terminal: '2' });
    const d = detailsFromBookings(b)!;
    expect(d).toMatchObject({ flightNumber: '6E999', departure: '2027-01-16T08:55', arrival: '2027-01-16T11:05', terminal: 'T2' });
    expect(d.from?.code).toBe('BOM');
    expect(d.returnFlight).toMatchObject({ flightNumber: '6E998', departure: '2027-01-20T18:00' });
  });

  it('reads microdata, moving a UTC time into the airport zone, and the hotel checkout', () => {
    const b = findBookings(micro);
    expect(b).toEqual([
      expect.objectContaining({ kind: 'flight', flightNumber: 'BA138', from: 'LHR', to: 'BOM', departs: '2027-02-01T21:30:00Z' }),
      expect.objectContaining({ kind: 'hotel', name: 'Hotel Example', checkout: '2027-02-05' }),
    ]);
    const d = detailsFromBookings(b)!;
    expect(d.departure).toBe('2027-02-01T21:30'); // London is on UTC in February
    expect(d.checkout).toBe('2027-02-05T11:00');
  });

  it('finds nothing in an ordinary email', () => {
    expect(findBookings('<p>Hello</p>')).toEqual([]);
    expect(detailsFromBookings([])).toBeUndefined();
  });

  it('keeps local digits for times with an offset', () => {
    expect(wallClock('2027-01-16T08:55:00+05:30', 'Europe/London')).toBe('2027-01-16T08:55');
    expect(wallClock('2027-07-01T09:00:00Z', 'Europe/London')).toBe('2027-07-01T10:00');
  });
});
