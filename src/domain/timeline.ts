import { DEFAULTS } from './defaults';
import { addMinutes, dayBefore, timeLabel, zonedToInstant } from './time';
import { AIRPORTS } from './airports';
import { journeyCheckIns } from './checkin';
import { driveMinutes } from './mapDistance';
import { BUS_EARLY_MINUTES, BUS_REMINDER_MINUTES, BUS_RIDE_MINUTES, busDetail, landingZone, shortStop } from './bus';
import { stayWords } from './places';
import type { Place } from './places';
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
export function buildTimeline(trip: Pick<Trip, 'flight' | 'checkout' | 'returnFlight' | 'stops'> & Partial<Pick<Trip, 'stay'>>): TimelineStep[] {
  const steps: TimelineStep[] = [];
  if (trip.flight) steps.push(...flightSteps(trip.flight, trip.stay));
  if (trip.checkout) steps.push(...checkoutSteps(trip.checkout), ...stayInSteps(trip.checkout, undefined, trip.stay?.name));
  (trip.stops ?? []).forEach((stop, i) => steps.push(...stopSteps(stop, i === 0 ? trip.stay : trip.stops![i - 1].stay), ...roadSteps(trip, i)));
  const last = trip.stops?.length ? trip.stops[trip.stops.length - 1].stay : trip.stay;
  if (trip.returnFlight) steps.push(...returnFlightSteps(trip.returnFlight, last));
  return earlyArrival(dropCheckoutsAfterLeaving(trip, steps)).sort((a, b) => a.at.getTime() - b.at.getTime() || Number(a.kind === 'moveOn') - Number(b.kind === 'moveOn'));
}

/** What a stay is called in the plan: "the Airbnb", "ITC Grand Central". */
const stayName = (c?: HotelCheckout, pinName?: string) => c?.hotelName?.trim() || pinName?.trim() || undefined;

/**
 * Moving on by road, with no flight or train: across town to the Airbnb.
 * Pack the evening before, then set off when you check out. The sweep and
 * checkout are the last hotel's own; checking in is the next one's.
 */
function roadSteps(trip: Pick<Trip, 'checkout' | 'stops'> & Partial<Pick<Trip, 'stay'>>, i: number): TimelineStep[] {
  const stops = trip.stops ?? [];
  const stop = stops[i];
  const before = i === 0 ? trip.checkout : stops[i - 1].checkout;
  if (stop.flight || stop.train || !before) return [];
  const tz = before.timeZone;
  const leave = zonedToInstant(before.checkout, tz);
  const name = stayName(stop.checkout, stop.stay?.name);
  const from = i === 0 ? trip.stay : stops[i - 1].stay;
  const drive = from && stop.stay ? driveMinutes(from, stop.stay) : undefined;
  const opens = stop.checkout?.checkIn ? zonedToInstant(stop.checkout.checkIn, stop.checkout.timeZone) : undefined;
  // Time to kill between the two: say so, rather than arrive to a locked door.
  const gap = opens ? Math.round((opens.getTime() - leave.getTime()) / 60000) - (drive ?? 0) : 0;
  const address = stop.checkout?.notes?.trim().split('\n')[0];
  const detail = [
    drive && `About ${duration(drive)} by car`,
    gap >= 60 && gap < 12 * 60 && `${duration(gap)} to spare before check-in at ${timeLabel(opens!, stop.checkout!.timeZone)}`,
    address,
  ]
    .filter(Boolean)
    .join(' · ');
  return [
    step('stopPack', name ? `Pack to move to ${name}` : 'Pack to move on', zonedToInstant(`${dayBefore(before.checkout)}T${DEFAULTS.packTime}`, tz), tz, {
      notify: true,
      itemMoment: 'checkout',
    }),
    step('moveOn', name ? `Travel to ${name}` : 'Travel to your next stay', leave, tz, { notify: true, ...(detail && { detail }) }),
  ].map((s) => ({ ...s, stop: stop.id }));
}

/** "Check in at the Airbnb", when the stay says when you can, with its notes. */
function stayInSteps(c: HotelCheckout, stopId?: string, pinName?: string): TimelineStep[] {
  if (!c.checkIn) return [];
  const at = zonedToInstant(c.checkIn, c.timeZone);
  const name = stayName(c, pinName);
  const s = step('stayIn', name ? `Check in at ${name}` : 'Check in', at, c.timeZone, {
    estimate: false,
    ...(c.notes?.trim() && { detail: c.notes.trim().split('\n')[0] }),
  });
  return [stopId ? { ...s, stop: stopId } : s];
}

/**
 * Landing at 11:15 and at the hotel by 13:30, but check-in is from 15:00:
 * the arrival says so, so nobody is stuck in the lobby with tired children.
 */
function earlyArrival(steps: TimelineStep[]): TimelineStep[] {
  const notes = new Map<TimelineStep, string>();
  // Each stay against its own arrival: the first stay has no stop, later ones share the stop's id.
  for (const checkIn of steps.filter((s) => s.kind === 'stayIn')) {
    const arrive = steps.find((s) => s.kind === 'arrive' && !s.home && s.stop === checkIn.stop);
    if (!arrive || arrive.at.getTime() >= checkIn.at.getTime()) continue;
    // Only on the same visit: a check-in days later is a different stay.
    if (checkIn.at.getTime() - arrive.at.getTime() > 12 * 3600_000) continue;
    notes.set(arrive, `Check-in from ${checkIn.localTime}: ask for early check-in, or leave the bags`);
  }
  if (!notes.size) return steps;
  return steps.map((s) => {
    const note = notes.get(s);
    return note ? { ...s, detail: s.detail ? `${s.detail} · ${note}` : note } : s;
  });
}

/**
 * A booking gives the latest checkout, but a 02:15 flight home means
 * leaving the night before. Once you've left a hotel for the airport or
 * station, its room sweep and checkout are no use: the "last check of the
 * room" before leaving already covers the sweep. Drops the sweep when it
 * would come after that last check, and the checkout when it comes after
 * leaving.
 */
function dropCheckoutsAfterLeaving(trip: Pick<Trip, 'checkout' | 'returnFlight' | 'stops'>, steps: TimelineStep[]): TimelineStep[] {
  const stops = trip.stops ?? [];
  // The journey away from each hotel: the next stop's flight or train, else the flight home.
  const leaving = (i: number): { leave?: TimelineStep; check?: TimelineStep } => {
    const next = stops[i + 1];
    if (next && (next.flight || next.train)) {
      return {
        leave: steps.find((s) => s.kind === 'stopLeave' && s.stop === next.id),
        check: steps.find((s) => s.kind === 'stopLeaveCheck' && s.stop === next.id),
      };
    }
    if (next) return {}; // Moving on by road: you leave at checkout.
    return { leave: steps.find((s) => s.kind === 'returnLeave'), check: steps.find((s) => s.kind === 'returnLeaveCheck') };
  };
  const drop = new Set<TimelineStep>();
  // -1 is the trip's own first hotel; 0.. are the stops' hotels.
  for (let i = -1; i < stops.length; i++) {
    const stopId = i < 0 ? undefined : stops[i].id;
    if (i < 0 ? !trip.checkout : !stops[i].checkout) continue;
    const { leave, check } = leaving(i);
    if (!leave) continue;
    const sweep = steps.find((s) => s.kind === 'sweep' && s.stop === stopId);
    const checkout = steps.find((s) => s.kind === 'checkout' && s.stop === stopId);
    if (sweep && sweep.at.getTime() >= (check ?? leave).at.getTime()) drop.add(sweep);
    if (checkout && checkout.at.getTime() > leave.at.getTime()) drop.add(checkout);
  }
  return drop.size > 0 ? steps.filter((s) => !drop.has(s)) : steps;
}

/**
 * Before 11 in the morning it's a real "Wake up" alarm. Later than that
 * (an evening flight, or leaving the night before a 02:15 flight) nobody
 * is asleep: it's a gentle "Get ready" instead of an alarm.
 */
function wakeStep(kind: StepKind, wake: Date, tz: string): TimelineStep {
  const hour = Number(timeLabel(wake, tz).slice(0, 2));
  const gentle = hour >= 11;
  return { ...step(kind, gentle ? 'Get ready' : 'Wake up', wake, tz, { notify: true }), ...(gentle && { gentle: true }) };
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

/** `stay` is where the ride after landing goes. */
export function flightSteps(f: FlightLeg, stay?: Place): TimelineStep[] {
  const tz = f.timeZone;
  const takeoff = zonedToInstant(f.departure, tz);
  const airport = airportAt(f);
  const leave = leaveAt(f);
  const leaveCheck = addMinutes(leave, -DEFAULTS.leaveCheckMinutesBefore);
  const wake = addMinutes(leave, -f.getReadyMinutes);

  let pack = zonedToInstant(`${dayBefore(f.departure)}T${f.packTime}`, tz);
  // Very early or late flights: never ask to pack after waking up.
  if (pack.getTime() >= wake.getTime()) pack = addMinutes(wake, -60);

  return [
    step('pack', 'Pack your items', pack, tz, { notify: true, itemMoment: 'home' }),
    wakeStep('wake', wake, tz),
    step('leaveCheck', 'Last check before you leave', leaveCheck, tz, {
      notify: true,
      itemMoment: 'home',
    }),
    step('leave', 'Leave home', leave, tz, {
      notify: true,
      ...(f.busTo && { detail: `For the ${f.busTo.departure.slice(11)} bus${f.busTo.from ? ` from ${f.busTo.from}` : ''}` }),
      ...(!f.busTo && f.traffic && { detail: `Traffic: about ${duration(f.traffic.minutes)} to the airport, checked ${timeLabel(new Date(f.traffic.at), tz)}` }),
    }),
    ...busToSteps(f),
    step('airport', 'Arrive at the airport', airport, tz, { ...(airport.getTime() > addMinutes(takeoff, -60).getTime() && f.busTo && { detail: 'Tight: less than an hour before take-off' }) }),
    step('takeoff', 'Flight departs', takeoff, tz, {
      estimate: false,
      detail: [f.flightNumber && [f.flightNumber, f.terminal && `from ${f.terminal}`].filter(Boolean).join(' '), liveNote(f)].filter(Boolean).join(' · ') || undefined,
    }),
    ...connectionSteps(f),
    ...checkInSteps(f),
    // The bus is the ride.
    ...(f.busTo ? [] : [step('bookRide', 'Book a ride to the airport', pack, tz, { detail: `Leave at ${timeLabel(leave, tz)}` })]),
    ...landingSteps(f, stay),
  ];
}

/** "Web check-in opens", one per airline on the journey. */
function checkInSteps(f: FlightLeg): TimelineStep[] {
  return journeyCheckIns(f).map((c) =>
    step('checkin', 'Web check-in opens', c.at, f.timeZone, { estimate: false, detail: `${c.flightNumbers.join(' and ')} · ${c.airline}`, link: c.url }),
  );
}

/** When to be at the airport: when the bus gets there, else the time to spare before take-off. */
function airportAt(f: FlightLeg): Date {
  if (f.busTo?.arrives) return zonedToInstant(f.busTo.arrives, f.timeZone);
  const planned = addMinutes(zonedToInstant(f.departure, f.timeZone), -f.bufferMinutes);
  // No arrival on the ticket: never before the bus has even left.
  return f.busTo ? new Date(Math.max(planned.getTime(), zonedToInstant(f.busTo.departure, f.timeZone).getTime())) : planned;
}

/** When to leave for a flight. A bus leaves when it leaves, however late the flight is. */
export function leaveAt(f: FlightLeg): Date {
  if (f.busTo) return addMinutes(zonedToInstant(f.busTo.departure, f.timeZone), -(BUS_EARLY_MINUTES + (f.busTo.rideMinutes ?? BUS_RIDE_MINUTES)));
  return addMinutes(zonedToInstant(f.departure, f.timeZone), -(f.bufferMinutes + f.travelMinutes));
}

/** The bus to the airport, as a step of its own. */
function busToSteps(f: FlightLeg): TimelineStep[] {
  const b = f.busTo;
  if (!b) return [];
  return [step('busTo', 'Bus to the airport leaves', zonedToInstant(b.departure, f.timeZone), f.timeZone, { estimate: false, detail: busDetail(b) })];
}

/** When you're where you're going after landing: by bus, or by car straight from the airport. */
export function thereAt(f: FlightLeg): Date | undefined {
  if (!f.lands) return undefined;
  const tz = landingZone(f);
  if (f.bus?.arrives) return addMinutes(zonedToInstant(f.bus.arrives, tz), f.bus.rideMinutes ?? BUS_RIDE_MINUTES);
  const onward = f.onwardMinutes ?? DEFAULTS.travelMinutes;
  // No arrival on the bus ticket: about as long as the drive.
  if (f.bus) return addMinutes(zonedToInstant(f.bus.departure, tz), onward + (f.bus.rideMinutes ?? BUS_RIDE_MINUTES));
  return addMinutes(zonedToInstant(f.lands, tz), exitMinutes(f) + onward);
}

/** Landing, then the ride on: "Land in Pantnagar", "At the hotel". */
function landingSteps(f: FlightLeg, stay?: Place): TimelineStep[] {
  const words = stayWords(stay);
  const ride = words.to === 'home' ? 'Ride home' : `Ride to ${words.to}`;
  if (!f.lands) return [];
  const tz = (f.destination && AIRPORTS[f.destination]?.timeZone) || f.timeZone;
  const lands = zonedToInstant(f.lands, tz);
  const onward = f.onwardMinutes ?? DEFAULTS.travelMinutes;
  const city = f.destination ? (AIRPORTS[f.destination]?.city ?? f.destination) : undefined;
  const b = f.bus;
  if (b) {
    const departs = zonedToInstant(b.departure, tz);
    const out = addMinutes(lands, exitMinutes(f));
    const to = shortStop(b.to);
    // Through the airport after the bus has gone, or nearly: said where the bus is.
    const tight = out.getTime() > departs.getTime() ? `Tight: you're out of the airport about ${timeLabel(out, tz)}` : undefined;
    return [
      step('land', city ? `Land in ${city}` : 'Land', lands, tz, { estimate: false, detail: `Out of the airport about ${timeLabel(out, tz)}` }),
      step('bus', to ? `Bus to ${to} leaves` : 'Bus leaves', departs, tz, {
        estimate: false,
        notify: true,
        remindAt: addMinutes(departs, -BUS_REMINDER_MINUTES),
        detail: [busDetail(b), tight].filter(Boolean).join(' · ') || undefined,
      }),
      ...(b.arrives
        ? [
            step('busArrive', to ? `Arrive in ${to}` : 'Bus arrives', zonedToInstant(b.arrives, tz), tz, {
              estimate: false,
              detail: `${ride}: about ${duration(b.rideMinutes ?? BUS_RIDE_MINUTES)}`,
            }),
          ]
        : []),
      step('arrive', words.at, thereAt(f)!, tz),
    ];
  }
  return [
    step('land', city ? `Land in ${city}` : 'Land', lands, tz, {
      estimate: false,
      detail: f.onwardTraffic
        ? `${ride}: about ${duration(onward)} with traffic, checked ${timeLabel(new Date(f.onwardTraffic.at), tz)}`
        : `${ride}: about ${duration(onward)}`,
    }),
    // Off the plane, through immigration and out with the bags.
    step('arrive', words.at, addMinutes(lands, exitMinutes(f) + onward), tz),
  ];
}

/** Time from landing to sitting in a car after a domestic flight: off the plane, bags. */
export const EXIT_MINUTES = 30;

/** After an international flight: immigration and customs too, often with a queue. */
export const EXIT_MINUTES_INTERNATIONAL = 75;

/**
 * Time from landing to being out of the airport. The traveller's own
 * figure if they set one; else longer when the journey's last flight lands
 * from another country (immigration), judged from its airports. London to
 * Mumbai through Dubai still lands from abroad; Delhi to Pantnagar after
 * flying in from London doesn't (immigration was in Delhi).
 */
export function exitMinutes(f: Pick<FlightLeg, 'exitMinutes' | 'international' | 'connections' | 'airport' | 'destination'>): number {
  if (f.exitMinutes !== undefined) return f.exitMinutes;
  const conns = f.connections ?? [];
  const from = conns.length > 0 ? conns[conns.length - 1].airport : f.airport;
  const a = from ? AIRPORTS[from]?.country : undefined;
  const b = f.destination ? AIRPORTS[f.destination]?.country : undefined;
  const abroad = a && b ? a !== b : f.international && conns.length === 0;
  return abroad ? EXIT_MINUTES_INTERNATIONAL : EXIT_MINUTES;
}

const duration = (m: number) => (m % 60 === 0 ? `${m / 60} h` : m > 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`);

/** A hotel has a room to check; a home, or a friend's, is simply left. */
const lastCheck = (from?: Place) => (from?.kind ? 'Last check before you leave' : 'Last check of the room');

/**
 * The flight home: the same backwards plan, but from the hotel, so the
 * reminders name the items to collect there ("checkout" items).
 */
export function returnFlightSteps(f: FlightLeg, from?: Place): TimelineStep[] {
  const map: Record<string, { kind: StepKind; title: string }> = {
    pack: { kind: 'returnPack', title: 'Pack to go home' },
    wake: { kind: 'returnWake', title: '' },
    leaveCheck: { kind: 'returnLeaveCheck', title: lastCheck(from) },
    leave: { kind: 'returnLeave', title: 'Leave for the airport' },
    airport: { kind: 'returnAirport', title: 'Arrive at the airport' },
    takeoff: { kind: 'returnTakeoff', title: 'Flight home departs' },
    connection: { kind: 'returnConnection', title: 'Next flight home departs' },
    arrive: { kind: 'arrive', title: 'Home' },
  };
  return flightSteps(f).map((s) => ({
    ...s,
    ...map[s.kind],
    // Wake up or get ready, as the flight's own plan said.
    ...(s.kind === 'wake' && { title: s.title }),
    ...((s.kind === 'land' || s.kind === 'busArrive') && s.detail && { detail: s.detail.replace('Ride to the hotel', 'Ride home') }),
    itemMoment: s.itemMoment ? 'checkout' : undefined,
    home: true,
  }));
}

/**
 * A further stop: the flight on, planned from the hotel you leave like the
 * flight home, then this stop's own checkout. Every step names the stop,
 * so its ticks and reminders are its own.
 */
export function stopSteps(stop: Stop, from?: Place): TimelineStep[] {
  const f = stop.flight;
  const city = f?.destination ? (AIRPORTS[f.destination]?.city ?? f.destination) : undefined;
  const map: Record<string, { kind: StepKind; title: string }> = {
    pack: { kind: 'stopPack', title: city ? `Pack to move on to ${city}` : 'Pack to move on' },
    wake: { kind: 'stopWake', title: '' },
    leaveCheck: { kind: 'stopLeaveCheck', title: lastCheck(from) },
    leave: { kind: 'stopLeave', title: 'Leave for the airport' },
    airport: { kind: 'stopAirport', title: 'Arrive at the airport' },
    takeoff: { kind: 'stopTakeoff', title: city ? `Flight to ${city} departs` : 'Flight on departs' },
    connection: { kind: 'stopConnection', title: 'Next flight departs' },
  };
  const flight = f
    ? flightSteps(f, stop.stay).map((s) => ({
        ...s,
        ...map[s.kind],
        ...(s.kind === 'wake' && { title: s.title }),
        ...(s.kind === 'bookRide' && { detail: s.detail?.replace('Leave at', `Leave ${stayWords(from).to} at`) }),
        itemMoment: s.itemMoment ? ('checkout' as const) : undefined,
        stop: stop.id,
      }))
    : [];
  const train = !f && stop.train?.number && stop.train.departure ? trainSteps(stop.train).map((s) => ({ ...s, stop: stop.id })) : [];
  const checkout = stop.checkout ? [...checkoutSteps(stop.checkout).map((s) => ({ ...s, stop: stop.id })), ...stayInSteps(stop.checkout, stop.id, stop.stay?.name)] : [];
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
    wakeStep('stopWake', wake, tz),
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
    step('checkout', c.hotelName?.trim() ? `Check out of ${c.hotelName.trim()}` : 'Check out', checkout, tz, { estimate: false }),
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
