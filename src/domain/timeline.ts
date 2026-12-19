import { DEFAULTS } from './defaults';
import { addMinutes, dayBefore, timeLabel, zonedToInstant } from './time';
import { AIRPORTS } from './airports';
import { journeyCheckIns } from './checkin';
import { stationCity, stationLabel } from './stations';
import type { Connection, FlightLeg, HotelCheckout, StepKind, Stop, TimelineStep, TrainLeg, Trip } from './types';

/** How long before a connecting flight its reminder goes off: time to find the gate, or change terminal. */
const CONNECTION_REMIND_MINUTES = 90;

/**
 * Builds the travel-day timeline by working backwards from the fixed points
 * the user gave us (flight departure, hotel checkout).
 *
 * Deterministic on purpose: no AI, no live data. Every derived time is
 * flagged `estimate: true` so the UI can label it and the user can adjust
 * the assumptions behind it.
 */
export function buildTimeline(trip: Pick<Trip, 'flight' | 'checkout' | 'returnFlight' | 'stops'>): TimelineStep[] {
  const steps: TimelineStep[] = [];
  if (trip.flight) steps.push(...flightSteps(trip.flight));
  if (trip.checkout) steps.push(...checkoutSteps(trip.checkout));
  for (const stop of trip.stops ?? []) steps.push(...stopSteps(stop));
  if (trip.returnFlight) steps.push(...returnFlightSteps(trip.returnFlight));
  return steps.sort((a, b) => a.at.getTime() - b.at.getTime());
}

function step(
  kind: StepKind,
  title: string,
  at: Date,
  timeZone: string,
  opts: Partial<Pick<TimelineStep, 'estimate' | 'notify' | 'itemMoment' | 'remindAt' | 'detail' | 'link'>> = {},
): TimelineStep {
  return {
    kind,
    title,
    at,
    timeZone,
    localTime: timeLabel(at, timeZone),
    estimate: opts.estimate ?? true,
    notify: opts.notify ?? false,
    itemMoment: opts.itemMoment,
    ...(opts.remindAt && { remindAt: opts.remindAt }),
    ...(opts.detail && { detail: opts.detail }),
    ...(opts.link && { link: opts.link }),
  };
}

/** "6E7415 to Pantnagar from T1". */
export function connectionDetail(c: Connection): string {
  const to = c.destination ? (AIRPORTS[c.destination]?.city ?? c.destination) : undefined;
  const base = [c.flightNumber, to && `to ${to}`, c.terminal && `from ${c.terminal}`].filter(Boolean).join(' ');
  return [base, liveNote(c)].filter(Boolean).join(' · ');
}

/** "40 min late", "Cancelled": live status for a flight, when there is any. */
function liveNote(f: { late?: number; liveStatus?: string }): string | undefined {
  return [f.liveStatus, f.late ? `${duration(f.late)} late` : undefined].filter(Boolean).join(', ') || undefined;
}

function connectionSteps(f: FlightLeg): TimelineStep[] {
  const flights = f.connections ?? [];
  return flights.flatMap((c, i) => {
    const at = zonedToInstant(c.departure, c.timeZone);
    // Landing before this connection: "Land in Delhi, 2 h 50 min to change".
    const before = i === 0 ? f.arrives : flights[i - 1].arrives;
    const landed = before ? zonedToInstant(before, c.timeZone) : undefined;
    const city = c.airport ? (AIRPORTS[c.airport]?.city ?? c.airport) : undefined;
    const gap = landed ? Math.round((at.getTime() - landed.getTime()) / 60000) : 0;
    return [
      ...(landed && gap > 0
        ? [
            step('midLand', city ? `Land in ${city}` : 'Land', landed, c.timeZone, {
              estimate: false,
              detail: [`${duration(gap)} to change`, c.flightNumber, c.terminal && `from ${c.terminal}`].filter(Boolean).join(' · '),
            }),
          ]
        : []),
      step('connection', 'Next flight departs', at, c.timeZone, {
        estimate: false,
        notify: true,
        remindAt: addMinutes(at, -CONNECTION_REMIND_MINUTES),
        detail: connectionDetail(c) || undefined,
      }),
    ];
  });
}

export function flightSteps(f: FlightLeg): TimelineStep[] {
  const tz = f.timeZone;
  const takeoff = zonedToInstant(f.departure, tz);
  const airport = addMinutes(takeoff, -f.bufferMinutes);
  const leave = addMinutes(airport, -f.travelMinutes);
  const leaveCheck = addMinutes(leave, -DEFAULTS.leaveCheckMinutesBefore);
  const wake = addMinutes(leave, -f.getReadyMinutes);

  let pack = zonedToInstant(`${dayBefore(f.departure)}T${f.packTime}`, tz);
  // Very early or late flights: never ask to pack after waking up.
  if (pack.getTime() >= wake.getTime()) pack = addMinutes(wake, -60);

  return [
    step('pack', 'Pack your items', pack, tz, { notify: true, itemMoment: 'home' }),
    step('wake', 'Wake up', wake, tz, { notify: true }),
    step('leaveCheck', 'Last check before you leave', leaveCheck, tz, {
      notify: true,
      itemMoment: 'home',
    }),
    step('leave', 'Leave home', leave, tz, {
      notify: true,
      ...(f.traffic && { detail: `Traffic: about ${duration(f.traffic.minutes)} to the airport, checked ${timeLabel(new Date(f.traffic.at), tz)}` }),
    }),
    step('airport', 'Arrive at the airport', airport, tz),
    step('takeoff', 'Flight departs', takeoff, tz, {
      estimate: false,
      detail: [f.flightNumber && [f.flightNumber, f.terminal && `from ${f.terminal}`].filter(Boolean).join(' '), liveNote(f)].filter(Boolean).join(' · ') || undefined,
    }),
    ...connectionSteps(f),
    ...checkInSteps(f),
    step('bookRide', 'Book a ride to the airport', pack, tz, { detail: `Leave at ${timeLabel(leave, tz)}` }),
    ...landingSteps(f, 'the hotel'),
  ];
}

/** "Web check-in opens", one per airline on the journey. */
function checkInSteps(f: FlightLeg): TimelineStep[] {
  return journeyCheckIns(f).map((c) =>
    step('checkin', 'Web check-in opens', c.at, f.timeZone, { estimate: false, detail: `${c.flightNumbers.join(' and ')} · ${c.airline}`, link: c.url }),
  );
}

/** Landing, then the ride on: "Land in Pantnagar", "At the hotel". */
function landingSteps(f: FlightLeg, place: string): TimelineStep[] {
  if (!f.lands) return [];
  const tz = (f.destination && AIRPORTS[f.destination]?.timeZone) || f.timeZone;
  const lands = zonedToInstant(f.lands, tz);
  const onward = f.onwardMinutes ?? DEFAULTS.travelMinutes;
  const city = f.destination ? (AIRPORTS[f.destination]?.city ?? f.destination) : undefined;
  return [
    step('land', city ? `Land in ${city}` : 'Land', lands, tz, {
      estimate: false,
      detail: f.onwardTraffic
        ? `Ride to ${place}: about ${duration(onward)} with traffic, checked ${timeLabel(new Date(f.onwardTraffic.at), tz)}`
        : `Ride to ${place}: about ${duration(onward)}`,
    }),
    // Half an hour to leave the plane and collect bags.
    step('arrive', place === 'home' ? 'Home' : 'At the hotel', addMinutes(lands, EXIT_MINUTES + onward), tz),
  ];
}

/** Time from landing to sitting in a car: off the plane, bags. */
export const EXIT_MINUTES = 30;

const duration = (m: number) => (m % 60 === 0 ? `${m / 60} h` : m > 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`);

/**
 * The flight home: the same backwards plan, but from the hotel, so the
 * reminders name the items to collect there ("checkout" items).
 */
export function returnFlightSteps(f: FlightLeg): TimelineStep[] {
  const map: Record<string, { kind: StepKind; title: string }> = {
    pack: { kind: 'returnPack', title: 'Pack to go home' },
    wake: { kind: 'returnWake', title: 'Wake up' },
    leaveCheck: { kind: 'returnLeaveCheck', title: 'Last check of the room' },
    leave: { kind: 'returnLeave', title: 'Leave for the airport' },
    airport: { kind: 'returnAirport', title: 'Arrive at the airport' },
    takeoff: { kind: 'returnTakeoff', title: 'Flight home departs' },
    connection: { kind: 'returnConnection', title: 'Next flight home departs' },
    arrive: { kind: 'arrive', title: 'Home' },
  };
  return flightSteps(f).map((s) => ({
    ...s,
    ...map[s.kind],
    ...(s.kind === 'land' && s.detail && { detail: s.detail.replace('the hotel', 'home') }),
    itemMoment: s.itemMoment ? 'checkout' : undefined,
    home: true,
  }));
}

/**
 * A further stop: the flight on, planned from the hotel you leave like the
 * flight home, then this stop's own checkout. Every step names the stop,
 * so its ticks and reminders are its own.
 */
export function stopSteps(stop: Stop): TimelineStep[] {
  const f = stop.flight;
  const city = f?.destination ? (AIRPORTS[f.destination]?.city ?? f.destination) : undefined;
  const map: Record<string, { kind: StepKind; title: string }> = {
    pack: { kind: 'stopPack', title: city ? `Pack to move on to ${city}` : 'Pack to move on' },
    wake: { kind: 'stopWake', title: 'Wake up' },
    leaveCheck: { kind: 'stopLeaveCheck', title: 'Last check of the room' },
    leave: { kind: 'stopLeave', title: 'Leave for the airport' },
    airport: { kind: 'stopAirport', title: 'Arrive at the airport' },
    takeoff: { kind: 'stopTakeoff', title: city ? `Flight to ${city} departs` : 'Flight on departs' },
    connection: { kind: 'stopConnection', title: 'Next flight departs' },
  };
  const flight = f
    ? flightSteps(f).map((s) => ({
        ...s,
        ...map[s.kind],
        ...(s.kind === 'bookRide' && { detail: s.detail?.replace('Leave at', 'Leave the hotel at') }),
        itemMoment: s.itemMoment ? ('checkout' as const) : undefined,
        stop: stop.id,
      }))
    : [];
  const train = !f && stop.train?.number && stop.train.departure ? trainSteps(stop.train).map((s) => ({ ...s, stop: stop.id })) : [];
  const checkout = stop.checkout ? checkoutSteps(stop.checkout).map((s) => ({ ...s, stop: stop.id })) : [];
  return [...flight, ...train, ...checkout];
}

/**
 * A train on to a stop, planned backwards from the hotel like a flight but
 * with station times: pack, wake, last check, leave for the station, be on
 * the platform, the train, and arriving.
 */
export function trainSteps(t: TrainLeg): TimelineStep[] {
  const tz = t.timeZone;
  const departs = zonedToInstant(t.departure, tz);
  const station = addMinutes(departs, -t.bufferMinutes);
  const leave = addMinutes(station, -t.travelMinutes);
  const leaveCheck = addMinutes(leave, -DEFAULTS.leaveCheckMinutesBefore);
  const wake = addMinutes(leave, -DEFAULTS.getReadyMinutes);
  let pack = zonedToInstant(`${dayBefore(t.departure)}T${DEFAULTS.packTime}`, tz);
  if (pack.getTime() >= wake.getTime()) pack = addMinutes(wake, -60);
  const city = stationCity(t.to);
  const train = [t.number, t.name].filter(Boolean).join(' ');
  const seat = [t.travelClass, t.seat && `seat ${t.seat}`, t.pnr && `PNR ${t.pnr}`].filter(Boolean).join(' · ');
  const steps: TimelineStep[] = [
    step('stopPack', city ? `Pack to move on to ${city}` : 'Pack to move on', pack, tz, { notify: true, itemMoment: 'checkout' }),
    step('stopWake', 'Wake up', wake, tz, { notify: true }),
    step('stopLeaveCheck', 'Last check of the room', leaveCheck, tz, { notify: true, itemMoment: 'checkout' }),
    step('stopLeave', 'Leave for the station', leave, tz, { notify: true, ...(t.from && { detail: stationLabel(t.from) }) }),
    step('stopAirport', 'At the station', station, tz, { detail: 'Check your coach and platform on the station board' }),
    step('stopTakeoff', train ? `Train ${train} departs` : 'Train departs', departs, tz, { estimate: false, ...(seat && { detail: seat }) }),
  ];
  if (t.arrives) {
    const arrives = zonedToInstant(t.arrives, tz);
    if (arrives.getTime() > departs.getTime())
      steps.push(step('land', city ? `Arrive in ${city}` : 'Train arrives', arrives, tz, { estimate: false, ...(t.to && { detail: stationLabel(t.to) }) }));
  }
  return steps.map((x) => ({ ...x, train: true }));
}

export function checkoutSteps(c: HotelCheckout): TimelineStep[] {
  const tz = c.timeZone;
  const checkout = zonedToInstant(c.checkout, tz);
  const sweep = addMinutes(checkout, -c.sweepMinutesBefore);
  return [
    step('sweep', 'Sweep the room', sweep, tz, { notify: true, itemMoment: 'checkout' }),
    step('checkout', 'Hotel checkout', checkout, tz, { estimate: false }),
  ];
}

/** Sensible starting values for a new flight, all editable. */
export function defaultFlight(
  departure: string,
  timeZone: string,
  international: boolean,
): FlightLeg {
  return {
    departure,
    timeZone,
    international,
    travelMinutes: DEFAULTS.travelMinutes,
    bufferMinutes: international
      ? DEFAULTS.bufferMinutesInternational
      : DEFAULTS.bufferMinutesDomestic,
    getReadyMinutes: DEFAULTS.getReadyMinutes,
    packTime: DEFAULTS.packTime,
  };
}
