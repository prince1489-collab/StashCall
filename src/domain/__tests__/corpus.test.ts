import { describe, expect, it } from 'vitest';

import { htmlToText } from '../../../supabase/functions/inbound-email/index';
import { parseTicketText } from '../ticketParse';

/**
 * Made-up bookings in the layouts airlines, travel sites and hotels use.
 * Every name, PNR and booking number is invented. Add each real layout that
 * fails here, with its details changed, and keep the rate at 90% or more.
 */
const today = new Date('2026-12-16T10:00:00Z');

interface Sample {
  name: string;
  text?: string;
  html?: string;
  want: { flightNumber?: string; departure?: string; from?: string; to?: string; checkout?: string };
}

const SAMPLES: Sample[] = [
  {
    name: 'IndiGo email, side-by-side table',
    html: `<table><tr><td>PNR</td><td>QWE123</td></tr><tr><td>Flight</td><td>6E 5242</td></tr>
      <tr><td>Mumbai (BOM)</td><td>Lucknow (LKO)</td></tr><tr><td>Fri, 08 Jan 2027</td><td>Fri, 08 Jan 2027</td></tr>
      <tr><td>21:15</td><td>23:05</td></tr></table>`,
    want: { flightNumber: '6E5242', departure: '2027-01-08T21:15', from: 'BOM', to: 'LKO' },
  },
  {
    name: 'Akasa boarding pass PDF text',
    text: 'DOE / JANE PNR: ABC123\nFrom: Mumbai (Terminal 2)\nTo: Delhi (Terminal 1)\nFlight QP1111\nBoarding Time 06:15\nDate: 06 Jan 2027 Departure Time: 07:00',
    want: { flightNumber: 'QP1111', departure: '2027-01-06T07:00' },
  },
  {
    name: 'Air India e-ticket, labels over values',
    html: `<table><tr><th>Flight</th><th>From</th><th>To</th><th>Date</th><th>Departure</th><th>Arrival</th></tr>
      <tr><td>AI 665</td><td>Mumbai BOM</td><td>Delhi DEL</td><td>12 Jan 2027</td><td>10:00</td><td>12:15</td></tr></table>`,
    want: { flightNumber: 'AI665', departure: '2027-01-12T10:00', from: 'BOM', to: 'DEL' },
  },
  {
    name: 'British Airways confirmation',
    text: 'Your booking reference is XYZ9AB\nFlight BA138\nLondon Heathrow (LHR) to Mumbai (BOM)\nDeparts Mon 01 Feb 2027 21:30\nArrives Tue 02 Feb 2027 11:45',
    want: { flightNumber: 'BA138', departure: '2027-02-01T21:30', from: 'LHR', to: 'BOM' },
  },
  {
    name: 'Emirates itinerary, 12-hour clock',
    text: 'Booking reference: EKREF1\nEK 501\nMumbai (BOM) 4:45 am 20 Feb 2027\nDubai (DXB) 6:30 am 20 Feb 2027',
    want: { flightNumber: 'EK501', departure: '2027-02-20T04:45', from: 'BOM', to: 'DXB' },
  },
  {
    name: 'MakeMyTrip, numeric date',
    text: 'Booking ID NF7A1B2C3D\nSpiceJet SG 8169\nDelhi (DEL) → Goa (GOI)\nDeparture: 15/03/2027 06:05\nArrival: 15/03/2027 08:40',
    want: { flightNumber: 'SG8169', departure: '2027-03-15T06:05', from: 'DEL', to: 'GOI' },
  },
  {
    name: 'Vistara-style boarding pass text, boarding first',
    text: 'UK 955 BOM DEL\nBoarding 18:20 Gate 42\n20 Jan 2027\nDeparture 19:00',
    want: { flightNumber: 'UK955', departure: '2027-01-20T19:00' },
  },
  {
    name: 'Booking.com hotel',
    text: 'Booking confirmation 4021.123.456\nHotel Example, Jaipur\nCheck-in Fri 22 Jan 2027 from 14:00\nCheck-out Sun 24 Jan 2027 until 11:00',
    want: { checkout: '2027-01-24T11:00' },
  },
];

function passes(s: Sample): boolean {
  const lines = s.html ? htmlToText(s.html).split('\n') : s.text!.split('\n');
  const d = parseTicketText(lines, today);
  const w = s.want;
  return (
    (!w.flightNumber || d.flightNumber === w.flightNumber) &&
    (!w.departure || d.departure === w.departure) &&
    (!w.from || d.from?.code === w.from) &&
    (!w.to || d.to?.code === w.to) &&
    (!w.checkout || d.checkout === w.checkout)
  );
}

describe('forwarded booking layouts', () => {
  for (const s of SAMPLES) it(s.name, () => expect(passes(s)).toBe(true));

  it('reads at least 90% of them correctly', () => {
    const failed = SAMPLES.filter((s) => !passes(s)).map((s) => s.name);
    const rate = (SAMPLES.length - failed.length) / SAMPLES.length;
    expect({ rate, failed }).toEqual({ rate: expect.any(Number), failed: [] });
    expect(rate).toBeGreaterThanOrEqual(0.9);
  });
});
