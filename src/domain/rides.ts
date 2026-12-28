import { AIRPORTS } from './airports';
import { addMinutes, timeLabel, zonedToInstant } from './time';
import { exitMinutes } from './timeline';
import { mapsLink, pinLabel, stayWords } from './places';
import { lastStay, stayBefore } from './stops';
import type { Place } from './places';
import type { FlightLeg, HotelCheckout, TimelineStep, Trip } from './types';

/**
 * Getting a ride to and from the airport: a message to send a driver, and a
 * link that opens Uber. Nothing is booked or sent without the person
 * pressing Send.
 */

/** "Mumbai airport (BOM), Terminal 2". */
export function airportLabel(code: string | undefined, terminal?: string): string {
  const a = code ? AIRPORTS[code] : undefined;
  const name = a ? `${a.city} airport (${a.code})` : code ? `the airport (${code})` : 'the airport';
  const t = terminal?.replace(/^T\s*/i, '');
  return t ? `${name}, Terminal ${t}` : name;
}

/** The blanks a driver message can use, and what each holds. */
export const BLANKS: { key: string; means: string }[] = [
  { key: 'day', means: 'pickup day, e.g. Sun 6 Dec' },
  { key: 'time', means: 'pickup time, e.g. 05:00' },
  { key: 'from', means: 'where to pick you up, e.g. home, or Delhi airport (DEL)' },
  { key: 'to', means: 'where you are going, e.g. Mumbai airport (BOM), Terminal 2' },
  { key: 'flight', means: 'flight number, e.g. QP1111' },
  { key: 'flightTime', means: 'when the flight leaves or lands, e.g. 07:00' },
  { key: 'map', means: 'a Google Maps link to your home or hotel, once you add its pin' },
];

export const DEFAULT_TO_AIRPORT =
  'Hi, could you pick me up from {from} on {day} at {time} for {to}? My flight {flight} leaves at {flightTime}. {map} Thanks!';
export const DEFAULT_FROM_AIRPORT =
  'Hi, could you pick me up from {from} on {day} at {time}? My flight {flight} lands at {flightTime}. Please take me to {to}. {map} Thanks!';

export interface Ride {
  day: string;
  time: string;
  from: string;
  to: string;
  flight?: string;
  flightTime: string;
  /** Google Maps link to the home or hotel end of the ride, when its pin is known. */
  map?: string;
}

/** Fills a message's blanks. A blank with nothing to put in goes, with any space before it. */
export function fillMessage(template: string, ride: Ride): string {
  const values: Record<string, string | undefined> = { ...ride };
  return template
    .replace(/\s?\{(\w+)\}/g, (m, k: string) => {
      const v = values[k];
      if (!(k in values) && !BLANKS.some((b) => b.key === k)) return m;
      return v ? `${m.startsWith(' ') ? ' ' : ''}${v}` : '';
    })
    .trim();
}

/** "home", or the hotel's name when the person gave one. */
const placeName = (kind: 'home' | 'hotel', place?: Place) => place?.name?.trim().replace(/^home$/i, 'home') || (kind === 'home' ? 'home' : stayWords(place).to);

/** The ride to the airport for a flight, from home or the hotel (`place`, when its pin is known). */
export function rideTo(f: FlightLeg, pickup: { day: string; time: string } | undefined, from: 'home' | 'hotel', place?: Place): Ride {
  return {
    day: pickup?.day ?? '',
    time: pickup?.time ?? '',
    from: placeName(from, place),
    map: place && mapsLink(place),
    to: airportLabel(f.airport, f.terminal),
    flight: f.flightNumber,
    flightTime: f.departure.slice(11, 16),
  };
}

/** A message for a driver: the person's own wording if they wrote one, else ours. */
export function driverMessage(ride: Ride, template: string | undefined, fromAirport = false): string {
  return fillMessage(template?.trim() || (fromAirport ? DEFAULT_FROM_AIRPORT : DEFAULT_TO_AIRPORT), ride);
}

/** WhatsApp with the message written; the person picks who to send it to. */
export const whatsappUrl = (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`;

/**
 * Opens Uber with the drop-off named when we know it. Pickup is where the
 * phone is, or `pickup` (home, the hotel) when its pin is known: the right
 * door even when booking ahead or for someone else.
 */
export function uberUrl(dropoff?: string, pin?: { lat: number; lng: number }, pickup?: Place): string {
  const q = new URLSearchParams({
    action: 'setPickup',
    ...(pickup
      ? {
          'pickup[latitude]': String(pickup.lat),
          'pickup[longitude]': String(pickup.lng),
          ...(pickup.name?.trim() && { 'pickup[nickname]': pickup.name.trim() }),
        }
      : { pickup: 'my_location' }),
    ...(dropoff && { 'dropoff[nickname]': dropoff }),
    // Uber only fills in "Where to?" from a point on the map.
    ...(pin && { 'dropoff[latitude]': String(pin.lat), 'dropoff[longitude]': String(pin.lng) }),
  });
  return `https://m.uber.com/ul/?${q.toString()}`;
}

/**
 * The ride from the airport after the journey's last flight lands: pickup
 * half an hour after landing, at the destination airport.
 */
export function rideFrom(f: FlightLeg, pickup: { day: string; time: string }, to: 'home' | 'hotel', place?: Place): Ride | undefined {
  if (!f.lands) return undefined;
  const last = f.connections?.length ? f.connections[f.connections.length - 1] : undefined;
  return {
    day: pickup.day,
    time: pickup.time,
    from: airportLabel(f.destination),
    to: placeName(to, place),
    map: place && mapsLink(place),
    flight: last ? last.flightNumber : f.flightNumber,
    flightTime: f.lands.slice(11, 16),
  };
}

/** Who's collecting you, told what they need: when, and where to wait. */
export interface PickupUpdate {
  /** The flight that lands, e.g. "6E7415". */
  flight?: string;
  /** "Pantnagar airport (PGH), Terminal 1". */
  where: string;
  /** Landing time, local to the airport: "12:55". */
  lands: string;
  /** When to be there: "13:25". */
  pickup: string;
  /** Minutes late, from live status. */
  late?: number;
  landed: boolean;
  /** Once landed: minutes until the pickup time, never below 0. */
  outIn?: number;
  /** Minutes from landing to being out: more after a flight from abroad. */
  exit: number;
  /** More than one person is travelling: the message says "we". */
  group?: boolean;
}

/**
 * The arrival side of a journey as a pickup update: lands, terminal and
 * pickup time, with the live delay and arrival terminal when known.
 * `f` is the live plan; `scheduledLands` the landing time as booked.
 * Undefined when there's no landing time to tell.
 */
export function pickupUpdate(f: FlightLeg, now: Date, scheduledLands?: string, group = false): PickupUpdate | undefined {
  if (!f.lands) return undefined;
  const tz = (f.destination && AIRPORTS[f.destination]?.timeZone) || f.timeZone;
  const lands = zonedToInstant(f.lands, tz);
  const last = f.connections?.length ? f.connections[f.connections.length - 1] : undefined;
  // Late against the landing time on the ticket, not the departure delay.
  const late = scheduledLands ? Math.round((lands.getTime() - zonedToInstant(scheduledLands, tz).getTime()) / 60000) : 0;
  const status = last ? last.liveStatus : f.liveStatus;
  return {
    flight: last ? last.flightNumber : f.flightNumber,
    where: airportLabel(f.destination, f.arrivalTerminal),
    lands: timeLabel(lands, tz),
    pickup: timeLabel(addMinutes(lands, exitMinutes(f)), tz),
    exit: exitMinutes(f),
    ...(group && { group }),
    ...(late >= 5 && { late }),
    // Live status wins: a flight still in the air, cancelled or diverted
    // hasn't landed, whatever the clock says.
    ...landedNow(status, lands, now, exitMinutes(f)),
  };
}

function landedNow(status: string | undefined, lands: Date, now: Date, exit: number): { landed: boolean; outIn?: number } {
  const landed = status === 'Landed' || (!status && now.getTime() >= lands.getTime());
  if (!landed) return { landed };
  const pickup = addMinutes(lands, exit).getTime();
  return { landed, outIn: Math.min(exit, Math.max(0, Math.round((pickup - now.getTime()) / 60000))) };
}

/** "Hi, my flight 6E7415 lands at Pantnagar airport (PGH) at 12:55, 25 min late. Please pick me up at about 13:25." */
export function pickupText(u: PickupUpdate): string {
  const late = u.late ? `, ${u.late >= 60 ? `${Math.floor(u.late / 60)} h${u.late % 60 ? ` ${u.late % 60} min` : ''}` : `${u.late} min`} late` : '';
  const w = u.group
    ? { my: 'our', landed: "we've", on: "we're", will: "We'll", me: 'us' }
    : { my: 'my', landed: "I've", on: "I'm", will: "I'll", me: 'me' };
  const way = u.group ? 'our way' : 'my way';
  const flight = u.flight ? `${w.my} flight ${u.flight}` : `${w.my} flight`;
  if (u.landed) {
    const out = u.outIn ?? u.exit;
    return out <= 5
      ? `Hi, ${w.landed} landed at ${u.where} and ${w.on} on ${way} out now.`
      : `Hi, ${w.landed} landed at ${u.where}. ${w.will} be out in about ${out} min, around ${u.pickup}.`;
  }
  return `Hi, ${flight} lands at ${u.where} at ${u.lands}${late}. Please pick ${w.me} up at about ${u.pickup}.`;
}

/** Android's and iPhone's messages app with the text written, for someone not on WhatsApp. */
export const smsUrl = (text: string, ios = false) => `sms:${ios ? '&' : '?'}body=${encodeURIComponent(text)}`;

/**
 * Whether the pickup update is worth showing: from the morning of travel
 * (12 hours before landing) until an hour after.
 */
export function pickupDue(f: FlightLeg, now: Date): boolean {
  if (!f.lands) return false;
  const tz = (f.destination && AIRPORTS[f.destination]?.timeZone) || f.timeZone;
  const lands = zonedToInstant(f.lands, tz).getTime();
  return now.getTime() >= lands - 12 * 3600_000 && now.getTime() <= lands + 3600_000;
}

/**
 * Google Maps, driving from wherever the phone is to the departure
 * terminal: live traffic and the drive time right now. Free, no key.
 */
export function trafficUrl(code: string, terminal?: string): string {
  const a = AIRPORTS[code];
  const t = terminal?.replace(/^T\s*/i, '');
  const place = [a ? `${a.city} airport ${code}` : `${code} airport`, t && `Terminal ${t}`].filter(Boolean).join(' ');
  const q = new URLSearchParams({ api: '1', destination: place, travelmode: 'driving' });
  return `https://www.google.com/maps/dir/?${q.toString()}`;
}

/**
 * Google Maps directions to a stay from wherever the phone is: to its pin,
 * else the address in its notes, else its name if that's a real one.
 */
export function directionsTo(pin: Place | undefined, stay: HotelCheckout | undefined): string | undefined {
  const address = stay?.notes?.trim().split('\n')[0];
  const name = stay?.hotelName?.trim();
  // "the Airbnb" finds nothing useful on a map.
  const to = pin ? pinLabel(pin) : address || (name && !/airbnb|apartment|flat|home/i.test(name) ? name : undefined);
  return to ? `https://www.google.com/maps/dir/?${new URLSearchParams({ api: '1', destination: to }).toString()}` : undefined;
}

/** This phone's home and the trip's hotel, where their pins are known. */
export interface Places {
  home?: Place;
  stay?: Place;
  /** On a multi-stop trip, the hotel a flight on goes to. */
  next?: Place;
}

/**
 * Taps on the timeline: "Check in" on check-in opening, "Check traffic"
 * when it's time to leave, "Message a driver" on booking the ride and on
 * landing.
 */
export function stepAction(
  s: TimelineStep,
  steps: TimelineStep[],
  plan: Pick<Trip, 'flight' | 'returnFlight' | 'stops' | 'stay'>,
  templates: { toAirport?: string; fromAirport?: string } | undefined,
  places: Places = {},
): { label: string; url: string } | undefined {
  const day = (d: Date, tz: string) => d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', timeZone: tz });
  // Which journey a step is on: there, on to a stop, or home, with the
  // places at each end. On a multi-stop trip each flight on leaves from the
  // last hotel and goes to the next; the flight home leaves from the last.
  const stops = plan.stops ?? [];
  const i = s.stop ? stops.findIndex((x) => x.id === s.stop) : -1;
  const journey =
    i >= 0
      ? { f: stops[i].flight, leaveKind: 'stopLeave' as const, from: i === 0 ? places.stay : stayBefore(plan, i), to: stops[i].stay, fromHotel: true, toHome: false }
      : s.home
        ? { f: plan.returnFlight, leaveKind: 'returnLeave' as const, from: stops.length ? lastStay(plan) : places.stay, to: places.home, fromHotel: true, toHome: true }
        : { f: plan.flight, leaveKind: 'leave' as const, from: places.home, to: places.stay, fromHotel: false, toHome: false };
  if (s.kind === 'moveOn' || (s.kind === 'stayIn' && i >= 0)) {
    const to = directionsTo(stops[i]?.stay, stops[i]?.checkout);
    return to ? { label: 'Directions', url: to } : undefined;
  }
  if (s.kind === 'checkin') return s.link ? { label: 'Check in', url: s.link } : undefined;
  if (s.kind === 'leave' || s.kind === 'returnLeave' || s.kind === 'stopLeave') {
    const f = journey.f;
    return f?.airport && !f.busTo ? { label: 'Check traffic', url: trafficUrl(f.airport, f.terminal) } : undefined;
  }
  if (s.kind === 'bookRide') {
    // Each journey's own booking step and leave time, even on the same day.
    const leave = steps.find((x) => x.kind === journey.leaveKind && x.stop === s.stop);
    const f = journey.f;
    if (!f || !leave) return undefined;
    const ride = rideTo(f, { day: day(leave.at, leave.timeZone), time: leave.localTime }, journey.fromHotel ? 'hotel' : 'home', journey.from);
    return { label: 'Message a driver', url: whatsappUrl(driverMessage(ride, templates?.toAirport)) };
  }
  if (s.kind === 'land') {
    const f = journey.f;
    // On a bus from here, there's no driver to tell.
    if (!f || f.bus) return undefined;
    const pickup = addMinutes(s.at, exitMinutes(f));
    const ride = rideFrom(f, { day: day(pickup, s.timeZone), time: timeLabel(pickup, s.timeZone) }, journey.toHome ? 'home' : 'hotel', journey.to);
    return ride ? { label: 'Message a driver', url: whatsappUrl(driverMessage(ride, templates?.fromAirport, true)) } : undefined;
  }
  return undefined;
}
