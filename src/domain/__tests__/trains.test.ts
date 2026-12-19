import { describe, expect, it } from 'vitest';

import { looksLikeTrainTicket, parseTrainText } from '../trains';

const today = new Date('2026-12-01T10:00:00Z');

// Made-up IRCTC e-ticket text, as the phone reads it.
const ERS = `IRCTC Electronic Reservation Slip (ERS)
PNR No. : 2345678901   Train No./Name : 12951/MUMBAI RAJDHANI   Class : THIRD AC (3A)
Quota : GENERAL (GN)   Distance : 1386 KM   Booking Date : 20-Nov-2026
From : MUMBAI CENTRAL (MMCT)   Date of Journey : 06-Dec-2026   To : NEW DELHI (NDLS)
Boarding At : MUMBAI CENTRAL (MMCT)   Reservation Upto : NEW DELHI (NDLS)
Departure* : 17:00 06-Dec-2026   Arrival* : 08:32 07-Dec-2026
1 JANE DOE 45 F CNF/B2/34/LOWER CNF/B2/34/LOWER`;

const SMS = 'PNR:2345678902,TRN:12015,DOJ:08-12-26,CC,NDLS-AII,DP:06:10,Boarding at NDLS only,\nJANE DOE,C3 41';

describe('reading IRCTC tickets', () => {
  it('tells a train ticket from a flight', () => {
    expect(looksLikeTrainTicket(ERS)).toBe(true);
    expect(looksLikeTrainTicket(SMS)).toBe(true);
    expect(looksLikeTrainTicket('PNR AB12CD Flight 6E 2008')).toBe(false);
  });

  it('reads the e-ticket', () => {
    expect(parseTrainText(ERS, today)).toEqual({
      pnr: '2345678901',
      number: '12951',
      name: 'Mumbai Rajdhani',
      from: 'MMCT',
      to: 'NDLS',
      travelClass: '3A',
      seat: 'B2 34',
      departure: '2026-12-06T17:00',
      arrives: '2026-12-07T08:32',
    });
  });

  it('reads times next to dotted dates', () => {
    const dotted = ERS.replace('17:00 06-Dec-2026', '06.12.2026 17:00').replace('08:32 07-Dec-2026', '07.12.2026 08:32');
    const t = parseTrainText(dotted, today);
    expect(t.departure).toBe('2026-12-06T17:00');
    expect(t.arrives).toBe('2026-12-07T08:32');
  });

  it('reads the booking SMS', () => {
    expect(parseTrainText(SMS, today)).toMatchObject({
      pnr: '2345678902',
      number: '12015',
      from: 'NDLS',
      to: 'AII',
      travelClass: 'CC',
      seat: 'C3 41',
      departure: '2026-12-08T06:10',
    });
  });
});

describe('a train on to a stop', () => {
  it('plans the day from the hotel to the station', async () => {
    const { stopSteps } = await import('../timeline');
    const { stopName } = await import('../stops');
    const stop = {
      id: 's1',
      train: {
        number: '12015',
        name: 'Ajmer Shatabdi',
        from: 'NDLS',
        to: 'AII',
        departure: '2026-12-08T06:10',
        arrives: '2026-12-08T12:45',
        timeZone: 'Asia/Kolkata',
        travelMinutes: 45,
        bufferMinutes: 30,
        pnr: '2345678902',
      },
    };
    const steps = stopSteps(stop);
    expect(steps.map((s) => [s.kind, s.localTime])).toEqual([
      ['stopPack', '20:00'],
      ['stopWake', '03:55'],
      ['stopLeaveCheck', '04:45'],
      ['stopLeave', '04:55'],
      ['stopAirport', '05:40'],
      ['stopTakeoff', '06:10'],
      ['land', '12:45'],
    ]);
    expect(steps.every((s) => s.train && s.stop === 's1')).toBe(true);
    expect(steps[3].title).toBe('Leave for the station');
    expect(steps[3].detail).toBe('New Delhi (NDLS)');
    expect(steps[5].title).toBe('Train 12015 Ajmer Shatabdi departs');
    expect(stopName(stop, 0)).toBe('Ajmer');
  });
});

describe('train reminders', () => {
  it('say station, not airport', async () => {
    const { planReminders } = await import('../../reminders/plan');
    const trip = {
      id: 't1',
      name: 'Rajasthan',
      itemIds: [],
      ticked: {},
      createdAt: '',
      stops: [
        {
          id: 's1',
          train: { number: '12015', from: 'NDLS', to: 'AII', departure: '2026-12-08T06:10', timeZone: 'Asia/Kolkata', travelMinutes: 45, bufferMinutes: 30 },
        },
      ],
    };
    const r = planReminders(trip as never, [], new Date('2026-12-01T00:00:00Z'));
    const leave = r.find((x) => x.kind === 'stopLeave')!;
    expect(leave.title).toBe('Time to leave for the station');
    expect(leave.body).toContain('Your train departs at 06:10');
    expect(r.find((x) => x.kind === 'stopWake')!.body).toBe('Leave for the station at 04:55.');
  });
});
