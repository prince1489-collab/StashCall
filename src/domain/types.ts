import type { Place } from './places';

/**
 * Core data model for StashCall phase 1.
 *
 * Everything lives on the device. Times the user types are kept as local
 * wall-clock strings ("YYYY-MM-DDTHH:mm") plus the IANA time zone they belong
 * to, so a trip still reads correctly if the phone changes zone mid-trip.
 */

/** A wall-clock date and time with no zone, e.g. "2026-11-27T10:00". */
export type LocalDateTime = string;

/** A wall-clock time of day, e.g. "20:00". */
export type LocalTime = string;

/** When an item needs remembering. */
export type ItemMoment = 'home' | 'checkout' | 'both';

/**
 * A person in the household. Items can belong to them, trips list who is
 * going, and each has their own passport date.
 */
export interface Owner {
  id: string;
  name: string;
  /**
   * Full name as printed on their passport and tickets, e.g. "Bajrang Singh".
   * Helps match tickets and booking emails to them when `name` is a nickname
   * like "Dad", and gives check-in their surname.
   */
  fullName?: string;
  /** Children don't get their own reminders; an adult's phone covers them. */
  child?: boolean;
  /** When this person's passport runs out, if known. */
  passportExpires?: LocalDate;
  /** Which country's passport they travel on, as an ISO code like "IN" or "GB". */
  passportCountry?: string;
  /** Holds an Overseas Citizen of India card: enters India without a visa. */
  oci?: boolean;
  /** True once they use StashCall on their own phone, so others' phones stop covering their items. */
  ownPhone?: boolean;
  /**
   * Their passport is theirs to keep: set by their own phone, which keeps
   * the expiry date to itself and shares only whether it's long enough for
   * each trip they're on (`passportChecks`).
   */
  passportPrivate?: boolean;
  /** From their own phone, per trip id: is the passport valid long enough? */
  passportChecks?: Record<string, 'ok' | 'short'>;
  /** Where they are on a travel day, as they last said: shared with the household. */
  status?: TravelStatus;
}

/** A travel-day update: "Left for the airport" at 05:10. */
export interface TravelStatus {
  tripId: string;
  step: StatusStep;
  /** When they said so, as an ISO instant. */
  at: string;
}

export type StatusStep = 'left' | 'airport' | 'security' | 'boarded' | 'landed' | 'arrived';

/** Friendlier name for the same thing: the household's people. */
export type Person = Owner;

export interface Item {
  id: string;
  name: string;
  moment: ItemMoment;
  /** Optional: who the item belongs to. */
  ownerId?: string;
  /**
   * Optional: who packs it. Only their phone reminds about it, so two
   * parents can split the list. Unset: whoever's phone covers the owner.
   */
  packerId?: string;
  /** Optional: local file URI of a photo kept on the device. */
  photoUri?: string;
  /** Optional free text, e.g. "lens case is by the sink". */
  note?: string;
  /** Id of the preset this came from, if any. */
  presetId?: string;
  /** How many trips it nearly got left behind on: those come first in lists and reminders. */
  nearlyLeft?: number;
  /** Set for a one-off item that belongs to this trip only, not the saved list. */
  tripId?: string;
  createdAt: string;
}

export interface FlightLeg {
  /** Scheduled departure in the home time zone. */
  departure: LocalDateTime;
  timeZone: string;
  international: boolean;
  /** Door-to-terminal travel time. */
  travelMinutes: number;
  /** How early to be at the airport before departure. */
  bufferMinutes: number;
  /** Time between waking up and leaving home. */
  getReadyMinutes: number;
  /** Evening-before packing reminder time. */
  packTime: LocalTime;
  /** IATA code of the departure airport, e.g. "LHR". */
  airport?: string;
  /** IATA code of the arrival airport, when known. */
  destination?: string;
  /** For a flight home: true once the user has confirmed its zone. */
  timeZoneConfirmed?: boolean;
  /** e.g. "6E2008", when read from a ticket. */
  flightNumber?: string;
  /** Departure terminal, e.g. "T2". */
  terminal?: string;
  /** Later flights the same journey connects to, in order. */
  connections?: Connection[];
  /** When the journey's last flight lands, in the destination's time zone. */
  lands?: LocalDateTime;
  /** With connections: when this first flight lands at the connecting airport, in its time. */
  arrives?: LocalDateTime;
  /** Airport to the hotel (on the way there) or home (on the way back). */
  onwardMinutes?: number;
  /** Landing to being out of the airport with the bags. Unset: 30 min, or 75 min from abroad. */
  exitMinutes?: number;
  /** The bus or coach on from the airport after landing, instead of a car. */
  bus?: BusLeg;
  /** The bus or coach that gets you to the airport for this flight. */
  busTo?: BusLeg;
  /** Shown only, never saved: minutes this flight is running late, from live flight status. */
  late?: number;
  /** Shown only, never saved: the live status word, like "Cancelled" or "Landed". */
  liveStatus?: string;
  /** Shown only, never saved: when live status was last checked, and whether the service knew the flight. */
  liveChecked?: LiveChecked;
  /** Shown only, never saved: live drive time to the airport and when it was checked. */
  traffic?: { minutes: number; at: string };
  /** The ride on after landing, checked with live traffic: for showing only. */
  onwardTraffic?: { minutes: number; at: string };
  /** Shown only, never saved: the terminal the journey's last flight lands at, from live status. */
  arrivalTerminal?: string;
}

/**
 * A bus or coach to or from an airport. Its times are on the clock of the
 * airport it serves. No booking reference: flights are shared with whoever
 * follows a trip, and the ticket itself is kept with the trip's tickets.
 */
export interface BusLeg {
  departure: LocalDateTime;
  arrives?: LocalDateTime;
  /** The stops, as on the ticket: "Heathrow Airport T5", "Solihull, Station Approach". */
  from?: string;
  to?: string;
  /** "National Express". */
  operator?: string;
  /** "777". */
  service?: string;
  seat?: string;
  /** Between its stop and where you're staying or live. Unset: 15 min. */
  rideMinutes?: number;
}

/** A connecting flight: Delhi → Pantnagar after Udaipur → Delhi. */
export interface Connection {
  /** Scheduled departure, in the connecting airport's zone. */
  departure: LocalDateTime;
  timeZone: string;
  flightNumber?: string;
  /** IATA code of the airport it leaves from. */
  airport?: string;
  destination?: string;
  terminal?: string;
  /** When this flight lands, in its arrival airport's time. */
  arrives?: LocalDateTime;
  /** Shown only, never saved: minutes late, from live flight status. */
  late?: number;
  /** Shown only, never saved: the live status word. */
  liveStatus?: string;
  /** Shown only, never saved: when live status was last checked. */
  liveChecked?: LiveChecked;
}

export interface HotelCheckout {
  checkout: LocalDateTime;
  timeZone: string;
  /** How long before checkout to send the room sweep reminder. */
  sweepMinutesBefore: number;
  /** True once the user has picked the hotel's zone themselves. */
  timeZoneConfirmed?: boolean;
  hotelName?: string;
  /** When you can check in, in the hotel's zone: "2027-01-13T13:00". */
  checkIn?: LocalDateTime;
  /** The address, host's number, door code: whatever you'll want on arrival. */
  notes?: string;
}

export interface Ticket {
  id: string;
  /** Local file URI of the image. Empty while a ticket added on another family phone is still on its way. */
  uri: string;
  addedAt: string;
}

export interface Trip {
  id: string;
  name: string;
  /** A trip may have a flight, a hotel checkout, or both. */
  flight?: FlightLeg;
  checkout?: HotelCheckout;
  /** The flight home, planned from the hotel rather than from home. */
  returnFlight?: FlightLeg;
  /**
   * Further stops on a multi-stop trip, in order, after the first stay
   * (`checkout` and `stay` above): fly on to each and stay there. The
   * flight home then leaves from the last one. The same for everyone going.
   */
  stops?: Stop[];
  /**
   * Flights for people who travel differently from the trip's own, keyed by
   * person id: Dad flies Udaipur to Delhi and joins the Delhi flight there.
   * Each person's phone plans their day from their own flights.
   */
  personFlights?: Record<string, PersonFlights>;
  /** Who is going, as person ids. Unset means everyone in the household. */
  travellerIds?: string[];
  /** Items chosen for this trip (ids into the household item list). */
  itemIds: string[];
  /** Screenshots of tickets, boarding passes or bookings, kept on the phone. */
  tickets?: Ticket[];
  /**
   * Tickets already read for landing times, by id: each is read once, so a
   * landing time the user removed stays removed.
   */
  landsRead?: string[];
  /** This phone's own boarding passes: kept on the phone for the gate, never shared. */
  passes?: Ticket[];
  /** Things sorted before travel day, such as insurance and visas. */
  prep?: Partial<Record<PrepKind, PrepStatus>>;
  /** Photos of this trip's insurance policy or visa. */
  docs?: Partial<Record<'insurance' | 'visa', Ticket[]>>;
  /** The passport ("person:date") the passport answer was given for. */
  passportCheckedFor?: string;
  /** How far each person's visa has got, by "personId:country" (see domain/visas). */
  visas?: Record<string, { state: VisaState; at: string }>;
  /** When the visa for this trip runs out, if the user told us. */
  visaExpires?: LocalDate;
  /** Countries picked by hand for flights that don't say where they land (ISO codes), added to the flights' own. */
  entryCountries?: string[];
  /** Item ids ticked off, keyed by timeline step (see tickKey: the kind, plus the stop on a multi-stop trip). */
  ticked: Partial<Record<string, string[]>>;
  /** Where everyone is staying, with its map pin: rides from the airport go here. */
  stay?: Place;
  /** Over, and "Did anything nearly get left behind?" has been answered. */
  reviewed?: boolean;
  /** The answer was no. */
  nothingLeft?: boolean;
  /** Timeline steps ticked off, keyed by "personId|step" (see domain/stepsDone). */
  stepsDone?: Record<string, StepDone>;
  /** Live status of the trip's flights, keyed by "6E2008@2026-12-06": shared, so every phone sees a delay. */
  live?: Record<string, FlightLive>;
  createdAt: string;
}

/**
 * A further stop on a multi-stop trip: Delhi, then on to Jaipur. The flight
 * there is planned from the hotel you leave, like the flight home.
 */
export interface Stop {
  id: string;
  /** How you get there. Unset for a stop reached by train or road. */
  flight?: FlightLeg;
  /** The train there, when it's a train (and not a flight). */
  train?: TrainLeg;
  /** Leaving this stop's hotel. */
  checkout?: HotelCheckout;
  /** Where you stay here, with its map pin. */
  stay?: Place;
}

/** An Indian Railways train on to a stop: 12951 Mumbai Rajdhani, MMCT → NDLS. */
export interface TrainLeg {
  /** Five-digit train number. */
  number: string;
  name?: string;
  /** Ten-digit PNR. */
  pnr?: string;
  /** Station codes: "MMCT", "NDLS". */
  from?: string;
  to?: string;
  /** Scheduled departure, in `timeZone`. */
  departure: LocalDateTime;
  /** Scheduled arrival, in `timeZone`. */
  arrives?: LocalDateTime;
  timeZone: string;
  /** "3A", "SL", "CC". */
  travelClass?: string;
  /** "B2 34", as on the ticket. */
  seat?: string;
  /** Hotel to the station. */
  travelMinutes: number;
  /** At the station before departure. */
  bufferMinutes: number;
}

/** One flight's live status, as the flight-status service last gave it. */
export interface FlightLive {
  status: LiveStatus;
  /** Expected (or actual, once it has happened) departure, as an ISO instant. */
  departs?: string;
  /**
   * A guess at leaving late, from a later predicted landing, while there's
   * no new departure time yet. Told, but never moves the plan.
   */
  likelyDeparts?: string;
  /** Expected (or actual) landing, as an ISO instant. */
  lands?: string;
  /** The schedule the service had, as ISO instants, to tell how late it is. */
  scheduledDeparts?: string;
  scheduledLands?: string;
  terminal?: string;
  gate?: string;
  arrivalTerminal?: string;
  /** When it was checked, as an ISO instant. */
  checkedAt: string;
  /** Where the departure and landing times came from. Unset from older servers. */
  departsBasis?: TimeBasis;
  landsBasis?: TimeBasis;
  /** When the flight service last heard anything about this flight, as an ISO instant. */
  updatedAt?: string;
  /** The service has live tracking for this flight, not only the timetable. */
  liveFeed?: boolean;
}

/** actual: off the runway; airline: the airline's own new time; estimate: the service's guess; timetable: the schedule. */
export type TimeBasis = 'actual' | 'airline' | 'estimate' | 'timetable';

/** Shown only, never saved: when live status was checked and how far to trust it. */
export interface LiveChecked {
  at: string;
  /** The service knew the flight. */
  known: boolean;
  /** When the service last heard about the flight. */
  updatedAt?: string;
  /** Where the departure time shown came from. */
  basis?: TimeBasis;
  /** Only the timetable: the service has no live tracking for it. */
  timetableOnly?: boolean;
}

export type LiveStatus = 'scheduled' | 'delayed' | 'boarding' | 'departed' | 'landed' | 'cancelled' | 'diverted' | 'unknown';

/** A step ticked off: who tapped it and when. */
export interface StepDone {
  /** Person id of whoever ticked it, if this phone knows who it is. */
  by?: string;
  /** ISO instant of the last tap, ticking or unticking. */
  at: string;
  /** Unticked again. Kept so it beats an older tick from another phone. */
  undone?: true;
}

/**
 * One person's own flights on a shared trip. Unset: same as the trip's.
 * null: they don't take that flight.
 */
export interface PersonFlights {
  flight?: FlightLeg | null;
  returnFlight?: FlightLeg | null;
}

/** Things to sort out in the weeks before a trip. */
export type PrepKind = 'insurance' | 'visa' | 'passport';

/** A calendar date with no time, e.g. "2027-01-23". */
export type LocalDate = string;

/** How the household is insured for travel. */
export type InsuranceCover = 'annual' | 'card' | 'perTrip';

export type PrepStatus = 'done' | 'notNeeded';

/** One person's visa: still to apply for, applied and waiting, or in hand. */
export type VisaState = 'needed' | 'applied' | 'got';

export type StepKind =
  | 'pack'
  | 'wake'
  | 'leaveCheck'
  | 'leave'
  | 'airport'
  | 'takeoff'
  | 'sweep'
  | 'checkout'
  | 'returnPack'
  | 'returnWake'
  | 'returnLeaveCheck'
  | 'returnLeave'
  | 'returnAirport'
  | 'returnTakeoff'
  | 'connection'
  | 'returnConnection'
  | 'stopPack'
  | 'stopWake'
  | 'stopLeaveCheck'
  | 'stopLeave'
  | 'stopAirport'
  | 'stopTakeoff'
  | 'stopConnection'
  | 'checkin'
  | 'bookRide'
  | 'land'
  | 'busTo'
  | 'bus'
  | 'busArrive'
  | 'midLand'
  | 'arrive'
  | 'stayIn'
  | 'moveOn';

export interface TimelineStep {
  kind: StepKind;
  title: string;
  /** Absolute instant of the step. */
  at: Date;
  /** Wall-clock label in the step's own time zone, e.g. "05:15". */
  localTime: LocalTime;
  timeZone: string;
  /** True for times we worked out, false for times the user gave us. */
  estimate: boolean;
  /** Whether this step sends a reminder notification. */
  notify: boolean;
  /** Which items this step reminds about. */
  itemMoment?: 'home' | 'checkout';
  /** When its reminder goes off, if not at the step itself. */
  remindAt?: Date;
  /** A line of detail, e.g. "6E7415 to Pantnagar from T1". */
  detail?: string;
  /** A web page for the step, like the airline's check-in. */
  link?: string;
  /** True for steps of the journey home. */
  home?: boolean;
  /** The stop this step belongs to on a multi-stop trip: the flight there, or its hotel checkout. */
  stop?: string;
  /** A step of a train journey, not a flight. */
  train?: boolean;
  /** A wake step late enough in the day that nobody is asleep: a reminder, not an alarm. */
  gentle?: boolean;
}
