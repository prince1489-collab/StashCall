import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { DEFAULTS, withChildrenTime } from '../../domain/defaults';
import { addBuses, describeBus, keepFittingBuses } from '../../domain/bus';
import { BLANK, chosen, fillZones, isSet, missing, type Blank, type Blanks } from '../../domain/tripDraft';
import { lastDrive } from '../../domain/afterTrip';
import { savedItems } from '../../domain/household';
import { addPerson, notePlanned, setPersonFlights, travellers, tripFor } from '../../domain/people';
import { addTickets } from '../../domain/tickets';
import { draftFromTicket, joinLegs, flightLeg, isReturnOf, withHotelCheckout, withLookup } from '../../domain/ticketDraft';
import { lookupFlight } from '../../live/api';
import { describeTicket, hasTripDetails, isFlightNumber, type FlightDetails, type TicketDetails } from '../../domain/ticketParse';
import { buildTimeline, defaultFlight, exitMinutes } from '../../domain/timeline';
import { autoTripName, isAutoName, namingLeg } from '../../domain/trips';
import { journeyFlights, namedOn, sortJourneys } from '../../domain/journeys';
import { AIRPORTS } from '../../domain/airports';
import { countryName } from '../../domain/countries';
import { CountryPicker } from '../../ui/CountryPicker';
import { WhoGoing } from '../../ui/WhoGoing';
import { newTripGoing } from '../../domain/groups';
import { stayWords } from '../../domain/places';
import type { Place } from '../../domain/places';
import type { BusLeg, FlightLeg, HotelCheckout, Stop, Ticket, Trip } from '../../domain/types';
import { defaultTrain } from '../../domain/trains';
import { blankStop, checkoutStop, stopName, withReadStops, zoneCity } from '../../domain/stops';
import { deletePhoto, pickTicketPdfs, pickTickets } from '../../storage/photos';
import { pdfPages } from '../../tickets/PdfPages';
import { newId } from '../../storage/store';
import { readPdfTicket, readProblem, readTicket, warmReader, type TicketReading } from '../../tickets/readTicket';
import { noteChecked, noteReading } from '../../reports/reports';
import { savedTimes } from '../../reports/summary';
import { removeEmailById } from '../../inbox/api';
import { supabase } from '../../sync/client';
import { findBookingRefs, keepRefs } from '../../domain/bookingRef';
import { useReminders } from '../../reminders/Reminders';
import { useAppData } from '../../state/AppData';
import {
  DateTimeRow,
  FoldedRows,
  MinutesStepper,
  Row,
  PillButton,
  PrimaryButton,
  Section,
  SwitchRow,
  TimeRow,
  ZoneRow,
  deviceZone,
  formatLocalDate,
  formatMinutes,
  styles as formStyles,
  zoneLabel,
  type DatePart,
} from '../../ui/Form';
import { Timeline } from '../../ui/Timeline';
import { colors, space } from '../../ui/theme';
import { BusFields } from '../../ui/BusFields';
import { TrainFields } from '../../ui/TrainFields';

const pad = (n: number) => String(n).padStart(2, '0');
/** "YYYY-MM-DDTHH:mm" for `days` from today at the given hour, device time. */
function localDaysFromNow(days: number, hour: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(hour)}:00`;
}

/** Route params: `new=1` starts a blank trip; `tickets` and `details` come from a shared screenshot. */
type Params = {
  new?: string;
  tickets?: string;
  details?: string;
  problem?: string;
  text?: string;
  /** Edit one person's own flights on the current trip; "ask" lets the user pick whose. */
  person?: string;
  /** A forwarded email this booking came from: cleared once the trip is saved. */
  inboxId?: string;
  /** "1" when StashCall's AI helper read the booking. */
  ai?: string;
  /** Buses read from tickets that came with this booking. */
  buses?: string;
};

function fromJson<T>(s?: string): T | undefined {
  try {
    return s ? (JSON.parse(s) as T) : undefined;
  } catch {
    return undefined;
  }
}

function newCheckout(): HotelCheckout {
  return {
    checkout: localDaysFromNow(11, 11),
    timeZone: deviceZone(),
    sweepMinutesBefore: DEFAULTS.sweepMinutesBefore,
  };
}

const monthOf = (local: string) => new Date(`${local.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' });
const cityOf = (code: string) => AIRPORTS[code]?.city;

export default function EditTrip() {
  const { data, currentTrip, saveTrip, deleteTrip, update } = useAppData();
  const { askPermission } = useReminders();
  const params = useLocalSearchParams<Params>();
  const editing = !!currentTrip && params.new !== '1';
  // Whose flights this edit is for: nobody picked means everyone, the trip's
  // own flights. Picking people edits just their flights (person mode);
  // everything else on the trip is shared either way.
  const [whose, setWhose] = useState<string[]>(() =>
    editing && params.person ? [params.person === 'ask' ? (data.meId ?? data.owners[0]?.id ?? '') : params.person].filter(Boolean) : [],
  );
  const personMode = editing && whose.length > 0;
  const personId = whose[0] ?? '';
  const setPersonId = (id: string) => setWhose([id]);
  const person = data.owners.find((p) => p.id === personId);
  const existing = editing ? currentTrip : undefined;
  // The flights the form starts with: the picked person's, or the trip's.
  const startFlights = existing && personMode ? tripFor(existing, personId) : existing;

  const [name, setName] = useState(existing?.name ?? '');
  // A name StashCall made up follows the journey: add the Delhi → Pantnagar
  // leg and "Delhi in December" becomes "Pantnagar in December". A name the
  // user typed stays.
  const nameTouched = useRef(!!existing && !isAutoName(existing.name, existing.flight, cityOf));
  const typeName = (n: string) => {
    nameTouched.current = true;
    setName(n);
  };
  const [hasFlight, setHasFlight] = useState(startFlights ? !!startFlights.flight : true);
  const [flight, setFlight] = useState<FlightLeg>(
    startFlights?.flight ?? existing?.flight ?? defaultFlight(localDaysFromNow(7, 10), deviceZone(), true),
  );
  // Dates nobody has chosen yet. They show as "Choose", and never reach the plan.
  const [blanks, setBlanks] = useState<Blanks>(() => ({
    ...(!startFlights?.flight && !existing?.flight && { flight: BLANK }),
    ...(!startFlights?.returnFlight && !existing?.returnFlight && { returnFlight: BLANK }),
    ...(!existing?.checkout && { checkout: { date: true } }),
  }));
  const choose = (key: string, part?: DatePart) => setBlanks((b) => chosen(b, key, part));
  const [hasCheckout, setHasCheckout] = useState(!!existing?.checkout);
  const [checkout, setCheckout] = useState<HotelCheckout>(existing?.checkout ?? newCheckout());
  // Further stops on a multi-stop trip: the same for everyone going.
  const [stops, setStops] = useState<Stop[]>(existing?.stops ?? []);
  // Countries picked by hand, for visa and entry rules when no flight says where it lands.
  const [entryCountries, setEntryCountries] = useState<string[]>(existing?.entryCountries ?? []);
  const [pickingCountry, setPickingCountry] = useState(false);
  const setStop = (id: string, patch: Partial<Stop>) => setStops((all) => all.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  /** The next place to stay: across town by default, so no flight is made up. */
  const addPlace = () => {
    const id = newId();
    const before = stops[stops.length - 1]?.checkout ?? (hasCheckout ? checkout : undefined);
    const beforeSet = stops.length > 0 ? isSet(blanks, `${stops[stops.length - 1].id}:checkout`) : isSet(blanks, 'checkout');
    const from = before && beforeSet ? before.checkout.slice(0, 10) : undefined;
    setBlanks((b) => ({ ...b, [`${id}:checkout`]: { date: true } }));
    setStops((all) => [
      ...all,
      {
        id,
        checkout: {
          ...newCheckout(),
          // The picker opens on the day they leave the last place.
          ...(from && { checkout: `${from}T11:00` }),
        },
      },
    ]);
  };
  const [hasReturn, setHasReturn] = useState(!!startFlights?.returnFlight);
  const [returnFlight, setReturnFlight] = useState<FlightLeg>(
    startFlights?.returnFlight ?? existing?.returnFlight ?? defaultFlight(localDaysFromNow(14, 10), deviceZone(), true),
  );

  // Ticket screenshots added on this screen. They're deleted again if the
  // trip isn't saved, so a cancelled form leaves nothing behind.
  // Who is going: everyone unless the trip says otherwise. A new trip starts
  // with the choice set in Family (Just me, a group), or last trip's people.
  const [going, setGoing] = useState<string[]>(() =>
    existing ? (existing.travellerIds ?? data.owners.map((p) => p.id)) : newTripGoing(data),
  );
  const [added, setAdded] = useState<Ticket[]>([]);
  const [reading, setReading] = useState(false);
  const [readNote, setReadNote] = useState<string | null>(null);
  // What the text reader saw, so testers can show us when a read goes wrong.
  const [readText, setReadText] = useState<string | null>(null);
  const [showText, setShowText] = useState(false);
  // An existing trip's plan is on the Trip tab already; here it waits behind a tap.
  const [showPlan, setShowPlan] = useState(!existing);
  const saved = useRef(false);
  // Which legs came from a screenshot, so picking a different person keeps them.
  const fromTicket = useRef({ flight: false, returnFlight: false });
  // The legs exactly as read, so a time the user then corrects is kept as typed.
  // Every leg read on this screen, in order, so later screenshots add to earlier ones.
  const readLegs = useRef<{ flight: FlightLeg[]; returnFlight: FlightLeg[] }>({ flight: [], returnFlight: [] });
  // False while the flight is still the blank form's placeholder.
  const flightTouched = useRef(false);

  // Children going need longer to get ready: applied to flights already on
  // the form and any a ticket adds, unless the time was changed by hand.
  const kidsGoing = data.owners.some((p) => p.child && going.includes(p.id));
  const hadKids = useRef(!!existing && kidsGoing);
  useEffect(() => {
    if (!kidsGoing || hadKids.current) return;
    setFlight((f) => withChildrenTime(f, true)!);
    setReturnFlight((f) => withChildrenTime(f, true)!);
    setStops((all) => (all.some((x) => x.flight) ? all.map((x) => (x.flight ? { ...x, flight: withChildrenTime(x.flight, true) } : x)) : all));
  }, [kidsGoing, readNote]);
  // The drive to an airport they've left from before starts from last time's, not a guess.
  const fromAirport = flight.airport;
  useEffect(() => {
    const last = existing ? undefined : lastDrive(data.trips, fromAirport);
    if (last) setFlight((f) => (f.travelMinutes === DEFAULTS.travelMinutes ? { ...f, travelMinutes: last } : f));
  }, [fromAirport]); // eslint-disable-line react-hooks/exhaustive-deps
  // Google's text reader downloads on first use: start that while the person looks at the form.
  useEffect(() => {
    if (!existing) void warmReader();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * The flights a booking read now joins, when it's for the same day: the
   * trip's own, or in person mode that person's. On their own phone a person
   * with none of their own flies the trip's (they made it); never someone else's.
   */
  const baseFor = (pid: string, k: 'flight' | 'returnFlight'): FlightLeg | null | undefined => {
    if (onlyRead.current[k]) return undefined;
    if (!personMode) return existing?.[k];
    const own = currentTrip!.personFlights?.[pid];
    if (own && own[k] !== undefined) return own[k];
    return pid === data.meId ? currentTrip![k] : undefined;
  };
  /**
   * Records a leg read from a ticket and returns the journey: the saved
   * flights joined with every leg read on this screen so far (Udaipur → Delhi,
   * then Delhi → Pantnagar).
   */
  /**
   * The saved flights, unless a ticket just read puts one of their flights
   * the other way: a misread left Bajrang's 6E2008 out as his flight home.
   */
  const cleanBase = (pid: string, k: 'flight' | 'returnFlight') => {
    const base = baseFor(pid, k);
    const other = readLegs.current[k === 'flight' ? 'returnFlight' : 'flight'];
    const numbers = new Set(other.flatMap(journeyFlights).map((f) => f.flightNumber).filter(Boolean));
    return base && journeyFlights(base).some((f) => f.flightNumber && numbers.has(f.flightNumber)) ? undefined : base;
  };
  const read = (pid: string, k: 'flight' | 'returnFlight', leg?: FlightLeg): FlightLeg => {
    if (leg) readLegs.current[k].push(leg);
    const legs = readLegs.current[k];
    const journey = legs.reduce<FlightLeg | null | undefined>((had, l) => joinLegs(had, l), cleanBase(pid, k))!;
    // Joined onto a flight that was already there: let the user undo that.
    if (leg && cleanBase(pid, k)) {
      const alone = legs.reduce<FlightLeg | undefined>((had, l) => joinLegs(had, l), undefined)!;
      if (JSON.stringify(alone) !== JSON.stringify(journey)) setJoined((j) => ({ ...j, [k]: true }));
    }
    return journey;
  };
  /** Flights that ignore what was saved before and keep only what was read here. */
  const onlyRead = useRef({ flight: false, returnFlight: false });
  // Which directions a ticket joined onto flights already there.
  const [joined, setJoined] = useState<{ flight?: boolean; returnFlight?: boolean }>({});
  const keepOnlyRead = () => {
    if (joined.flight) {
      onlyRead.current.flight = true;
      setFlight(read(personId, 'flight'));
    }
    if (joined.returnFlight) {
      onlyRead.current.returnFlight = true;
      setReturnFlight(read(personId, 'returnFlight'));
    }
    setJoined({});
  };
  /** The form was closed while a PDF was still being drawn. */
  const gone = useRef(false);
  const addedRef = useRef(added);
  addedRef.current = added;
  useEffect(
    () => () => {
      gone.current = true;
      if (!saved.current) for (const t of addedRef.current) deletePhoto(t.uri);
    },
    [],
  );

  /** True when what was shared was only PDFs, which aren't kept with the trip. */
  const keptNothing = useRef(false);
  /** Every booking read into this form, to report on saving which of it the person corrected. */
  const readBookings = useRef<TicketDetails[]>([]);
  const readFrom = useRef<'share' | 'form' | 'email'>('form');
  const noteSavedReading = () =>
    noteChecked(readFrom.current, readBookings.current, savedTimes(draft), params.ai === '1');

  /**
   * The checkout a booking proposes. For a hotel booking on a trip already
   * planned (no new flight read with it), only the time changes: the hotel's
   * name and settings stay, and its zone comes from the trip, not the phone.
   */
  const hotelCheckout = (proposed: HotelCheckout, newFlight: boolean): HotelCheckout =>
    existing && !newFlight ? withHotelCheckout(existing, proposed.checkout, data.meId).checkout! : proposed;

  /**
   * A hotel booking's checkout on a later stop: the time from the booking,
   * the zone of the airport the stop's flight lands at, the stop's own
   * sweep setting if it had one.
   */
  const putStopCheckout = (stopId: string, proposed: HotelCheckout) => {
    choose(`${stopId}:checkout`);
    setStops((all) =>
      all.map((x) => {
        if (x.id !== stopId) return x;
        const code = x.flight?.destination;
        const zone = (code && AIRPORTS[code]?.timeZone) || proposed.timeZone;
        return { ...x, checkout: { ...x.checkout, ...proposed, sweepMinutesBefore: x.checkout?.sweepMinutesBefore ?? proposed.sweepMinutesBefore, timeZone: zone, timeZoneConfirmed: !!code } };
      }),
    );
  };

  /** `problem` says why nothing was read, when the reader itself failed. */
  const applyTicket = (d: TicketDetails, problem?: string) => {
    if (!hasTripDetails(d)) {
      setReadNote(
        keptNothing.current
          ? `${problem ?? "Couldn't find a flight or checkout time in that PDF."} Fill in the times below.`
          : `${problem ?? "Couldn't find a flight or checkout time in that screenshot."} It's kept with the trip; fill in the times below.`,
      );
      return;
    }
    // A screenshot of just the flight home, for a trip that already has its
    // outbound flight: fill in the flight home and leave the rest alone.
    const outbound = hasFlight && (existing?.flight || flightTouched.current) && isSet(blanks, 'flight') ? flight : undefined;
    if (outbound && !d.returnFlight && !d.checkout && isReturnOf(outbound, d)) {
      fromTicket.current.returnFlight = true;
      choose('returnFlight');
      setHasReturn(true);
      setReturnFlight(read(personId, 'returnFlight', flightLeg(d, hasCheckout ? checkout.timeZone : deviceZone(), hasCheckout && !!checkout.timeZoneConfirmed)));
      setReadNote(`Added your flight home: ${describeTicket(d, formatLocalDate)}. Check the times before saving.`);
      return;
    }
    const draft = draftFromTicket(d, deviceZone());
    // The whole round-trip booking, for a trip that already has this outbound
    // flight: add the flight home and keep the user's outbound settings.
    if (outbound && draft.returnFlight && d.departure === outbound.departure) {
      fromTicket.current.returnFlight = true;
      choose('returnFlight');
      setHasReturn(true);
      setReturnFlight(read(personId, 'returnFlight', draft.returnFlight));
      setReadNote(`Added your flight home: ${describeTicket(d.returnFlight!, formatLocalDate)}. Check the times before saving.`);
      return;
    }
    setName((n) => n.trim() || draft.name);
    if (draft.flight) {
      fromTicket.current.flight = true;
      flightTouched.current = true;
      choose('flight');
      setHasFlight(true);
      setFlight(read(personId, 'flight', draft.flight));
    } else if (!existing && !flightTouched.current) {
      // A hotel-only booking: don't keep the made-up flight from a blank form,
      // but keep a flight the user typed or read from an earlier screenshot.
      setHasFlight(false);
    }
    // A hotel booking for a later stop on a multi-stop trip goes with that stop.
    const laterStop =
      draft.checkout && !draft.flight && stops.length > 0
        ? checkoutStop({ flight: hasFlight ? flight : undefined, stops, returnFlight: hasReturn ? returnFlight : undefined }, draft.checkout.checkout)
        : undefined;
    if (draft.checkout && laterStop) {
      putStopCheckout(laterStop, draft.checkout);
    } else if (draft.checkout) {
      choose('checkout');
      setHasCheckout(true);
      setCheckout(hotelCheckout(draft.checkout, !!draft.flight));
    }
    if (draft.returnFlight) {
      fromTicket.current.returnFlight = true;
      choose('returnFlight');
      setHasReturn(true);
      setReturnFlight(read(personId, 'returnFlight', draft.returnFlight));
    }
    const source = params.inboxId ? 'email' : keptNothing.current ? 'PDF' : 'screenshot';
    setReadNote(
      params.ai === '1'
        ? `StashCall's AI helper read your ${source}: ${describeTicket(d, formatLocalDate)}. It can make mistakes, so check every date and time against your booking before saving.`
        : `Filled in from your ${source}: ${describeTicket(d, formatLocalDate)}. Check the times before saving.`,
    );
  };

  useEffect(() => {
    if (personMode || nameTouched.current || !hasFlight) return;
    const country = entryCountries.length > 0 ? countryName(entryCountries[0]) : undefined;
    // A trip already saved keeps its name once it's under way.
    const leg = !existing && hasReturn && isSet(blanks, 'returnFlight') ? namingLeg(flight, returnFlight, new Date()) : flight;
    const auto = autoTripName(leg, cityOf) || (country && isSet(blanks, 'flight') ? `${country} in ${monthOf(flight.departure)}` : undefined);
    if (auto) setName(auto);
  }, [personMode, hasFlight, flight, hasReturn, returnFlight, entryCountries, blanks]);

  // Picking someone else shows their flights, except a leg read from the
  // screenshot, which is what the user is assigning to them.
  const shownFor = personMode ? personId : '';
  const firstPerson = useRef(shownFor);
  useEffect(() => {
    if (!editing || shownFor === firstPerson.current) return;
    firstPerson.current = shownFor;
    const theirs = shownFor ? tripFor(currentTrip!, shownFor) : currentTrip!;
    // Their saved flights are chosen dates; with none, the form's date is still a placeholder.
    setBlanks((b) => ({
      ...b,
      ...(!fromTicket.current.flight && { flight: theirs.flight ? undefined : BLANK }),
      ...(!fromTicket.current.returnFlight && { returnFlight: theirs.returnFlight ? undefined : BLANK }),
    }));
    if (!fromTicket.current.flight) {
      setHasFlight(!!theirs.flight);
      if (theirs.flight) setFlight(theirs.flight);
    } else if (readLegs.current.flight.length > 0) {
      // The screenshot's flight now joins this person's flights instead.
      setFlight(read(personId, 'flight'));
    }
    if (!fromTicket.current.returnFlight) {
      setHasReturn(!!theirs.returnFlight);
      if (theirs.returnFlight) setReturnFlight(theirs.returnFlight);
    } else if (readLegs.current.returnFlight.length > 0) {
      setReturnFlight(read(personId, 'returnFlight'));
    }
    // The buses go with whoever's flights are showing now.
    if (ticketBuses.current.length > 0) setReadBuses(ticketBuses.current);
  }, [shownFor]); // eslint-disable-line react-hooks/exhaustive-deps

  // Screenshots and PDFs shared to StashCall arrive already read. PDFs are
  // read but not kept, so a PDF-only share has details and no tickets.
  useEffect(() => {
    const shared = fromJson<Ticket[]>(params.tickets) ?? [];
    const details = fromJson<TicketDetails | TicketDetails[]>(params.details);
    // Set along with the shared flights, so both are in the form when the buses look for theirs.
    joinBuses(fromJson<BusLeg[]>(params.buses) ?? []);
    if (shared.length === 0 && !details) return;
    setAdded(shared);
    keptNothing.current = shared.length === 0;
    readFrom.current = params.inboxId ? 'email' : 'share';
    applyTickets(Array.isArray(details) ? details : [details ?? {}], params.problem);
    if (params.text) setReadText(params.text);
    followPassenger(params.text);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Several screenshots at once, in any order: every flight on them is
   * sorted into the way there and the way home.
   */
  const applyTickets = (list: TicketDetails[], problem?: string) => {
    const useful = list.filter(hasTripDetails);
    readBookings.current = [...readBookings.current, ...useful];
    if (useful.length <= 1) return applyTicket(useful[0] ?? list[0] ?? {}, problem);
    const s = sortJourneys(useful, deviceZone());
    // Only the way home, for a trip that already has its way there.
    const outbound = hasFlight && (existing?.flight || flightTouched.current) && isSet(blanks, 'flight') ? flight : undefined;
    const one = s.flight;
    if (one && !s.returnFlight && outbound) {
      const airport = (code?: string) => (code ? AIRPORTS[code] : undefined);
      if (isReturnOf(outbound, { departure: one.departure, from: airport(one.airport), to: airport(one.destination) })) {
        s.returnFlight = one;
        s.flight = undefined;
      }
    }
    const checkouts = useful.filter((d) => d.checkout);
    const withCheckout = checkouts[0];
    // Journeys in between (Delhi → Jaipur, after flying to Delhi) become stops.
    const nextStops = s.between.length > 0 ? withReadStops(stops, s.between, newId) : stops;
    if (s.between.length > 0) setStops(nextStops);
    // Each hotel booking goes with the stay its checkout falls in.
    const shape = { flight: s.flight ?? (hasFlight ? flight : undefined), stops: nextStops, returnFlight: s.returnFlight ?? (hasReturn ? returnFlight : undefined) };
    const firstCheckout = nextStops.length > 0 ? checkouts.find((d) => !checkoutStop(shape, d.checkout!)) : withCheckout;
    if (nextStops.length > 0) {
      for (const d of checkouts) {
        const at = checkoutStop(shape, d.checkout!);
        if (!at) continue;
        putStopCheckout(at, draftFromTicket(d, deviceZone()).checkout!);
      }
    }
    setName((n) => n.trim() || draftFromTicket(useful[0], deviceZone()).name);
    if (s.flight) {
      fromTicket.current.flight = true;
      flightTouched.current = true;
      choose('flight');
      setHasFlight(true);
      setFlight(read(personId, 'flight', s.flight));
    } else if (!existing && !flightTouched.current) {
      // Hotel bookings only: drop the blank form's made-up flight.
      setHasFlight(false);
    }
    if (firstCheckout) {
      choose('checkout');
      setHasCheckout(true);
      setCheckout(hotelCheckout(draftFromTicket(firstCheckout, deviceZone()).checkout!, !!s.flight));
    }
    if (s.returnFlight) {
      fromTicket.current.returnFlight = true;
      choose('returnFlight');
      setHasReturn(true);
      setReturnFlight(read(personId, 'returnFlight', s.returnFlight));
    }
    const route = (f: FlightLeg) =>
      [f.airport, ...(f.connections ?? []).map((c) => c.airport), f.destination].filter((x, i, a) => x && x !== a[i - 1]).join(' → ');
    const parts = [
      s.flight && `there ${route(s.flight)}`,
      ...s.between.map((b) => `on ${route(b)}`),
      s.returnFlight && `home ${route(s.returnFlight)}`,
    ].filter(Boolean);
    const between = s.between.length > 0 ? ` The ${s.between.length === 1 ? 'flight' : 'flights'} in between ${s.between.length === 1 ? 'is a stop' : 'are stops'} below; add each hotel's checkout there.` : '';
    setReadNote(`Read ${useful.length} bookings: ${parts.join(', ')}.${between} Check the times before saving.`);
  };

  /**
   * In person mode, a ticket that names only someone else: offer to put it
   * on their plan. Not done unasked, since family often share one booking.
   */
  const [namedPerson, setNamedPerson] = useState<{ id: string; name: string } | null>(null);
  const followPassenger = (text: string | undefined) => {
    if (!personMode) return;
    const named = namedOn(text, travellers(currentTrip!, data.owners));
    setNamedPerson(named.length === 1 && named[0].id !== personId ? { id: named[0].id, name: named[0].name } : null);
  };

  /** Flights and hotels fill in the form; buses join the flights they go with. */
  const applyReadings = (readings: TicketReading[]) => {
    const buses = readings.flatMap((r) => r.buses ?? []);
    const others = readings.filter((r) => !r.buses?.length);
    if (others.length > 0) applyTickets(others.map((r) => r.details), others.map(readProblem).find(Boolean));
    joinBuses(buses);
  };

  const fillFromScreenshot = async () => {
    const uris = await pickTickets();
    if (uris.length === 0) return;
    setAdded((a) => [...a, ...uris.map((uri) => ({ id: newId(), uri, addedAt: new Date().toISOString() }))]);
    setReading(true);
    try {
      const readings = [];
      for (const uri of uris) readings.push(await readTicket(uri));
      noteReading('form', readings);
      applyReadings(readings);
      const text = readings.map((r) => r.text).filter(Boolean).join('\n\n—\n\n');
      setReadText(text || null);
      setShowText(false);
      followPassenger(text);
    } finally {
      setReading(false);
    }
  };

  /**
   * Buses read from tickets, put on the flight each goes with. Done on the
   * next render, once flights read at the same time are in the form.
   */
  const [readBuses, setReadBuses] = useState<BusLeg[]>([]);
  /** Every bus read so far, to join again when someone else's flights are shown. */
  const ticketBuses = useRef<BusLeg[]>([]);
  const joinBuses = (buses: BusLeg[]) => {
    if (buses.length === 0) return;
    ticketBuses.current = [...ticketBuses.current, ...buses];
    setReadBuses(buses);
  };
  useEffect(() => {
    if (readBuses.length === 0) return;
    setReadBuses([]);
    const form: Trip = {
      id: 'form',
      name: '',
      itemIds: [],
      ticked: {},
      createdAt: '',
      flight: hasFlight && isSet(blanks, 'flight') ? flight : undefined,
      returnFlight: hasReturn && isSet(blanks, 'returnFlight') ? returnFlight : undefined,
      stops,
    };
    const { trips, added: joined, left } = addBuses([form], undefined, readBuses);
    if (joined.length > 0) {
      const [t] = trips;
      if (t.flight) setFlight(t.flight);
      if (t.returnFlight) setReturnFlight(t.returnFlight);
      if (t.stops) setStops(t.stops);
    }
    const said = [
      joined.length > 0 && `Added the ${joined.map((j) => describeBus(j.bus)).join(' and the ')}.`,
      left.length > 0 && `The ${left.map(describeBus).join(' and the ')} doesn't fit a flight here: check the flight's date and landing time.`,
    ].filter(Boolean);
    setReadNote((n) => [joined.length > 0 && /couldn|nothing|no /i.test(n ?? '') ? undefined : n, ...said].filter(Boolean).join(' '));
  }, [readBuses]); // eslint-disable-line react-hooks/exhaustive-deps

  // What's really been filled in, with each place's time zone worked out from
  // its airport or the place before it.
  const fillFromPdf = async () => {
    const paths = await pickTicketPdfs().catch(() => []);
    if (paths.length === 0) return;
    setReading(true);
    try {
      const readings = [];
      for (const path of paths) readings.push(await readPdfTicket(path));
      noteReading('form', readings);
      // Its first pages are kept as pictures, to open at the gate without signal.
      const pages: Ticket[] = [];
      for (const path of paths) for (const uri of await pdfPages(path)) pages.push({ id: newId(), uri, addedAt: new Date().toISOString() });
      if (gone.current) return pages.forEach((t) => deletePhoto(t.uri));
      setAdded((a) => [...a, ...pages]);
      keptNothing.current = true;
      applyReadings(readings);
      const text = readings.map((r) => r.text).filter(Boolean).join('\n\n—\n\n');
      setReadText(text || null);
      setShowText(false);
      followPassenger(text);
    } finally {
      keptNothing.current = false;
      setReading(false);
    }
  };

  const addTicket = () =>
    Alert.alert('Add my ticket', 'One booking or several. StashCall reads them on your phone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'PDF', onPress: () => void fillFromPdf() },
      { text: 'Photos', onPress: () => void fillFromScreenshot() },
    ]);

  const draft = fillZones(
    {
      flight: hasFlight && isSet(blanks, 'flight') ? keepFittingBuses(flight) : undefined,
      checkout: hasCheckout && isSet(blanks, 'checkout') ? checkout : undefined,
      stops:
        stops.length > 0
          ? stops.map((s) => ({
              ...s,
              flight: isSet(blanks, `${s.id}:flight`) ? keepFittingBuses(s.flight) : undefined,
              checkout: isSet(blanks, `${s.id}:checkout`) ? s.checkout : undefined,
            }))
          : undefined,
      returnFlight: hasReturn && isSet(blanks, 'returnFlight') ? keepFittingBuses(returnFlight) : undefined,
    },
    entryCountries,
  );
  const todo = missing({ hasFlight, flightNumber: flight.flightNumber, hasCheckout, stops, hasReturn }, blanks);
  const preview = useMemo(() => buildTimeline(draft), [blanks, hasFlight, flight, hasCheckout, checkout, stops, hasReturn, returnFlight, entryCountries]); // eslint-disable-line react-hooks/exhaustive-deps
  const setR = (patch: Partial<FlightLeg>) => setReturnFlight((f) => ({ ...f, ...patch }));

  const setF = (patch: Partial<FlightLeg>) => {
    flightTouched.current = true;
    setFlight((f) => ({ ...f, ...patch }));
  };
  const setC = (patch: Partial<HotelCheckout>) => setCheckout((c) => ({ ...c, ...patch }));

  const setInternational = (international: boolean) => {
    const wasDefault =
      flight.bufferMinutes ===
      (flight.international ? DEFAULTS.bufferMinutesInternational : DEFAULTS.bufferMinutesDomestic);
    setF({
      international,
      ...(wasDefault && {
        bufferMinutes: international ? DEFAULTS.bufferMinutesInternational : DEFAULTS.bufferMinutesDomestic,
      }),
    });
  };

  // Abroad, the phone's zone is usually the wrong guess for the hotel, and a
  // wrong zone moves the sweep and checkout reminders by hours. Make it a choice.
  const zoneUnset = !!draft.checkout && !!draft.flight?.international && !draft.checkout.timeZoneConfirmed;
  // Same for the flight home: it leaves from wherever you are staying.
  const returnZoneUnset = !!draft.returnFlight && !!draft.flight?.international && !draft.returnFlight.timeZoneConfirmed;
  // Each stop abroad: where its flight leaves from, and where its hotel is.
  // Abroad anywhere on the trip: a domestic first flight can still go on abroad later.
  const abroad = [draft.flight, ...stops.map((s) => s.flight), draft.returnFlight].some((f) => f?.international);
  const stopZoneUnset = (s: Stop) => abroad && ((!!s.flight && !s.flight.timeZoneConfirmed) || (!!s.checkout && !s.checkout.timeZoneConfirmed));
  const stopsUnset = (draft.stops ?? []).filter(stopZoneUnset);
  const zonesLeft = zoneUnset || returnZoneUnset || stopsUnset.length > 0;
  const stopsZoneAlert = () =>
    Alert.alert('Choose the time zones for each stop', 'Pick where each stop’s flight leaves from and where its hotel is, so those reminders arrive on time.');

  // Saying which country answers every time zone at once, so ask that first.
  const needWhere = zonesLeft && hasFlight && flight.international && !flight.destination && entryCountries.length === 0;
  const zonesHint = needWhere ? 'Choose where you’re going under “Where to?”, so the times are right.' : 'Choose the time zones marked “Choose” above.';

  /** Flights for the people picked; the rest of the trip (name, who's going, checkout) as for everyone. */
  const savePerson = async () => {
    if (!currentTrip || whose.length === 0) {
      Alert.alert('Whose flights are these?', 'Pick a person first.');
      return;
    }
    if (zoneUnset) {
      Alert.alert("Choose the hotel's time zone", 'Pick where the hotel is, so the checkout reminders arrive on time.');
      return;
    }
    if (returnZoneUnset) {
      Alert.alert('Where do you fly home from?', 'Pick the time zone of the flight home, so those reminders arrive on time.');
      return;
    }
    if (stopsUnset.length > 0) return stopsZoneAlert();
    const tripId = currentTrip.id;
    saved.current = true;
    noteSavedReading();
    const out = draft.flight;
    const home = draft.returnFlight;
    const refs = findBookingRefs(readText);
    await update((d) => {
      // The shared part first: the trip's own flights stay as they are.
      const shared = (t: Trip): Trip => ({
        ...t,
        name: name.trim() || t.name,
        checkout: draft.checkout,
        stops: draft.stops,
        entryCountries: entryCountries.length > 0 ? entryCountries : undefined,
        travellerIds: data.owners.length > 0 && data.owners.some((p) => !going.includes(p.id)) ? going : undefined,
      });
      let next = { ...d, trips: d.trips.map((t) => (t.id === tripId ? shared(t) : t)) };
      for (const pid of whose) {
        next = keepRefs(setPersonFlights(next, tripId, pid, { flight: out, returnFlight: home }), tripId, refs, pid);
        // Their own flights mean they're going.
        const t = next.trips.find((x) => x.id === tripId);
        if (t?.travellerIds && !t.travellerIds.includes(pid))
          next = { ...next, trips: next.trips.map((x) => (x.id === tripId ? { ...x, travellerIds: [...x.travellerIds!, pid] } : x)) };
      }
      next = notePlanned(next, tripId);
      return added.length > 0 ? addTickets(next, tripId, added) : next;
    });
    clearEmail();
    await askPermission();
    router.back();
  };

  /** The forwarded email is done with once its booking is saved. */
  const clearEmail = () => {
    const sb = params.inboxId ? supabase() : null;
    if (sb && params.inboxId) void removeEmailById(sb, params.inboxId).catch(() => false);
  };

  const save = async () => {
    if (personMode) return savePerson();
    if (todo) return;
    if (zoneUnset) {
      Alert.alert("Choose the hotel's time zone", 'Pick where the hotel is, so the checkout reminders arrive on time.');
      return;
    }
    if (returnZoneUnset) {
      Alert.alert(
        'Where do you fly home from?',
        'Pick the time zone you fly home from, so those reminders arrive on time.',
      );
      return;
    }
    if (stopsUnset.length > 0) return stopsZoneAlert();
    const trip: Trip = {
      // Keep everything else the trip holds (insurance and visa answers,
      // document photos, visa expiry); the fields below are what this form edits.
      ...existing,
      id: existing?.id ?? newId(),
      name: name.trim() || 'My trip',
      flight: draft.flight,
      checkout: draft.checkout,
      stops: draft.stops,
      returnFlight: draft.returnFlight,
      entryCountries: entryCountries.length > 0 ? entryCountries : undefined,
      // A new trip starts with every saved item; the Items tab can take some off.
      itemIds: existing?.itemIds ?? savedItems(data.items).map((i) => i.id),
      // Everyone going is stored as unset, so people added later join by default.
      travellerIds: data.owners.length > 0 && data.owners.some((p) => !going.includes(p.id)) ? going : undefined,
      ticked: existing?.ticked ?? {},
      prep: existing?.prep,
      tickets: [...(existing?.tickets ?? []), ...added],
      createdAt: existing?.createdAt ?? new Date().toISOString(),
    };
    saved.current = true;
    await saveTrip(trip);
    noteSavedReading();
    // The PNRs on the tickets, so check-in can fill them in. On this phone only.
    const refs = findBookingRefs(readText);
    if (refs.length > 0) await update((d) => keepRefs(d, trip.id, refs, data.meId));
    clearEmail();
    // Ask at the moment it obviously matters: right after planning a trip.
    await askPermission();
    // A new trip shows what it worked out: when to leave, and whether the phone will ring.
    if (existing) router.back();
    else router.replace({ pathname: '/ready', params: { trip: trip.id } });
  };

  const remove = () => {
    if (!existing) return;
    Alert.alert('Delete this trip?', 'Its reminders will be cancelled. Your saved items stay.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          await deleteTrip(existing.id);
          router.back();
        },
      },
    ]);
  };

  // Who the flights can be for, and what picking them means.
  const goingPeople = editing ? travellers(currentTrip!, data.owners) : [];
  const names = (ids: string[]) => {
    const ns = ids.map((id) => data.owners.find((p) => p.id === id)?.name ?? 'Someone');
    return ns.length <= 1 ? (ns[0] ?? '') : `${ns.slice(0, -1).join(', ')} and ${ns[ns.length - 1]}`;
  };
  const ownFlights = goingPeople.filter((p) => currentTrip?.personFlights?.[p.id]).map((p) => p.id);
  const differ =
    personMode && whose.length > 1 && new Set(whose.map((id) => JSON.stringify([tripFor(currentTrip!, id).flight ?? null, tripFor(currentTrip!, id).returnFlight ?? null]))).size > 1;
  const whoseHint = !personMode
    ? ownFlights.length > 0
      ? `The trip's flights. ${names(ownFlights)} ${ownFlights.length === 1 ? 'has' : 'have'} their own flights, which stay as they are. Pick ${ownFlights.length === 1 ? names(ownFlights) : 'them'} above to change those.`
      : "The trip's flights, for everyone going."
    : `Flights for ${names(whose)}.${differ ? ` Their flights are different now; saving gives ${whose.length === 2 ? 'both' : 'all'} of them these.` : ''} Everything else on the trip is shared.`;

  const inPast = preview.length > 0 && preview[preview.length - 1].at.getTime() < Date.now();

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <CountryPicker
        visible={pickingCountry}
        title="Where to?"
        onPick={(code) => {
          setEntryCountries((cs) => (cs.includes(code) ? cs : [...cs, code]));
          setPickingCountry(false);
        }}
        onClose={() => setPickingCountry(false)}
      />
      <View style={styles.fillBox}>
        {reading ? (
          <View style={styles.readingRow}>
            <ActivityIndicator color={colors.accent} />
            <Text style={styles.fillHint}>Reading your ticket… The first time can take up to a minute.</Text>
          </View>
        ) : (
          <PrimaryButton label={existing ? 'Add another ticket' : 'Add my ticket'} onPress={addTicket} />
        )}
        <Text style={styles.fillHint}>
          {readNote ??
            (existing
              ? 'Another booking for this trip? StashCall reads it on your phone.'
              : 'A screenshot, photo or PDF. StashCall fills in the rest, or you can type it in below.')}
        </Text>
        {namedPerson && namedPerson.id !== personId ? (
          <Text
            style={styles.textLink}
            onPress={() => {
              setPersonId(namedPerson.id);
              setNamedPerson(null);
            }}
            accessibilityRole="button"
          >
            This ticket names {namedPerson.name}. Put these flights on {namedPerson.name}'s plan instead?
          </Text>
        ) : null}
        {joined.flight || joined.returnFlight ? (
          <Text style={styles.textLink} onPress={keepOnlyRead} accessibilityRole="button">
            {joined.flight && joined.returnFlight ? 'Joined to the flights that were already there' : joined.flight ? 'Joined to the flight that was already there' : 'Joined to the flight home that was already there'}. Not
            one journey? Tap to use only this ticket.
          </Text>
        ) : null}
        {readText ? (
          <>
            <Text style={styles.textLink} onPress={() => setShowText((v) => !v)} accessibilityRole="button">
              {showText ? 'Hide what StashCall read' : 'Show what StashCall read'}
            </Text>
            {showText ? (
              <Text style={styles.rawText} selectable>
                {readText}
              </Text>
            ) : null}
          </>
        ) : null}
      </View>

      <Section title="Who's travelling?">
        {data.owners.length > 0 ? <WhoGoing going={going} onChange={setGoing} /> : null}
        <AddTraveller first={data.owners.length === 0} onAdded={(id) => setGoing((g) => [...g, id])} />
      </Section>

      {editing && goingPeople.length > 1 ? (
        <Section title="Whose flights?">
          <View style={styles.people}>
            <Pressable
              onPress={() => setWhose([])}
              style={[styles.person, !personMode && styles.personOn]}
              accessibilityRole="radio"
              accessibilityState={{ checked: !personMode }}
            >
              <Text style={[styles.personText, !personMode && styles.personTextOn]}>Everyone</Text>
            </Pressable>
            {goingPeople.map((p) => {
              const on = whose.includes(p.id);
              return (
                <Pressable
                  key={p.id}
                  onPress={() => setWhose((w) => (on ? w.filter((x) => x !== p.id) : [...w, p.id]))}
                  style={[styles.person, on && styles.personOn]}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on }}
                >
                  <Text style={[styles.personText, on && styles.personTextOn]}>{on ? '✓ ' : ''}{p.name}</Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={styles.personHint}>{whoseHint}</Text>
        </Section>
      ) : null}

      <Section title="Flight">
        <SwitchRow label="I'm flying" value={hasFlight} onChange={setHasFlight} />
        {hasFlight ? (
          <>
            <DateTimeRow
              label="Departs"
              hint={
                flight.timeZone !== deviceZone()
                  ? `${flight.airport ? `${flight.airport}, ` : ''}${zoneLabel(flight.timeZone)} time`
                  : undefined
              }
              value={flight.departure}
              blank={blanks.flight}
              onChange={(departure, part) => {
                choose('flight', part);
                setF({ departure });
              }}
            />
            <FlightNumberRow key={`out-${personId}`} leg={flight} noDate={!!blanks.flight?.date} onChange={setF} onFound={(d) => { flightTouched.current = true; choose('flight'); setFlight((f) => withLookup(f, d)); }} />
            <Connections leg={flight} onChange={(connections) => setF({ connections })} />
            <SwitchRow label="International" value={flight.international} onChange={setInternational} />
            {flight.international ? (
              <WhereTo
                landing={flight.destination ? AIRPORTS[flight.destination]?.country : undefined}
                picked={entryCountries}
                onAdd={() => setPickingCountry(true)}
                onRemove={(code) => setEntryCountries((cs) => cs.filter((c) => c !== code))}
              />
            ) : null}
            <FoldedRows label="Timings" summary={timingSummary(flight, true)}>
              <MinutesStepper
                label="Home to airport"
                value={flight.travelMinutes}
                onChange={(travelMinutes) => setF({ travelMinutes })}
                min={15}
              />
              <MinutesStepper
                label="At the airport early"
                hint="Before departure"
                value={flight.bufferMinutes}
                onChange={(bufferMinutes) => setF({ bufferMinutes })}
                min={30}
              />
              <MinutesStepper
                label="Getting ready"
                hint="Wake-up to leaving home"
                value={flight.getReadyMinutes}
                onChange={(getReadyMinutes) => setF({ getReadyMinutes })}
                min={15}
              />
              <TimeRow
                label="Packing reminder"
                hint="The evening before"
                value={flight.packTime}
                onChange={(packTime) => setF({ packTime })}
              />
            </FoldedRows>
            {isSet(blanks, 'flight') ? <BusTo leg={flight} from="home" onChange={setF} /> : null}
            {isSet(blanks, 'flight') ? <Landing leg={flight} place="hotel" stay={existing?.stay} onChange={setF} /> : null}
          </>
        ) : null}
      </Section>

      <Text style={formStyles.sectionTitle}>Where are you staying?</Text>
      {hasCheckout ? (
        <PlaceCard
          c={checkout}
          blank={blanks.checkout}
          unsetZone={zoneUnset && !needWhere}
          zone={draft.checkout?.timeZone ?? checkout.timeZone}
          startDay={hasFlight && isSet(blanks, 'flight') ? (flight.lands ?? flight.departure).slice(0, 10) : undefined}
          onChange={setC}
          onChoose={(part) => choose('checkout', part)}
          onRemove={() => setHasCheckout(false)}
        />
      ) : (
        <Text style={styles.addStop} onPress={() => setHasCheckout(true)} accessibilityRole="button">
          + Add a hotel or Airbnb
        </Text>
      )}
      {stops.map((s, i) => {
        const before = i > 0 ? stops[i - 1].checkout : hasCheckout ? checkout : undefined;
        const beforeSet = isSet(blanks, i > 0 ? `${stops[i - 1].id}:checkout` : 'checkout');
        const filled = draft.stops?.[i];
        return (
          <StopCard
            key={s.id}
            stop={s}
            where={stopName(s, i, draft)}
            blanks={blanks}
            abroad={abroad}
            unsetZones={!!filled && !needWhere && stopZoneUnset(filled)}
            filled={filled}
            leftBefore={before && beforeSet ? before.checkout.slice(0, 10) : undefined}
            onChoose={choose}
            onFly={() => {
              const from = before && beforeSet ? before.checkout : localDaysFromNow(9, 10);
              const blank = blankStop(s.id, { flight: hasFlight ? flight : undefined, checkout: before }, defaultFlight, deviceZone()).flight!;
              setBlanks((b) => ({ ...b, [`${s.id}:flight`]: BLANK }));
              // Its zone is worked out from the place before, not guessed here.
              setStop(s.id, { train: undefined, flight: { ...withChildrenTime(blank, kidsGoing)!, departure: `${from.slice(0, 10)}T10:00`, timeZoneConfirmed: undefined } });
            }}
            onChange={(patch) => setStop(s.id, patch)}
            onAddStay={() => {
              setBlanks((b) => ({ ...b, [`${s.id}:checkout`]: { date: true } }));
              setStop(s.id, { checkout: newCheckout() });
            }}
            onRemove={() => setStops((all) => all.filter((x) => x.id !== s.id))}
          />
        );
      })}
      {hasCheckout || stops.length > 0 ? (
        <Text style={styles.addStop} onPress={addPlace} accessibilityRole="button">
          + Add another place
        </Text>
      ) : null}
      <View style={{ height: space.l }} />

      <Section title="Flight home">
        <SwitchRow
          label="I'm flying home"
          hint="Plans the day you leave, from the hotel"
          value={hasReturn}
          onChange={setHasReturn}
        />
        {hasReturn ? (
          <>
            <DateTimeRow
              label="Departs"
              hint={returnFlight.airport ? `${returnFlight.airport}, ${zoneLabel(returnFlight.timeZone)} time` : undefined}
              value={returnFlight.departure}
              blank={blanks.returnFlight}
              onChange={(departure, part) => {
                choose('returnFlight', part);
                setR({ departure });
              }}
            />
            <FlightNumberRow key={`home-${personId}`} leg={returnFlight} noDate={!!blanks.returnFlight?.date} onChange={setR} onFound={(d) => { choose('returnFlight'); setReturnFlight((f) => ({ ...withLookup(f, d), timeZoneConfirmed: true })); }} />
            <Connections leg={returnFlight} onChange={(connections) => setR({ connections })} />
            {(returnZoneUnset && !needWhere) || (returnFlight.timeZoneConfirmed && !returnFlight.airport) ? (
            <ZoneRow
              label="Flying home from"
              title="Flying home from"
              value={returnFlight.timeZone}
              unset={returnZoneUnset}
              onChange={(timeZone) => setR({ timeZone, timeZoneConfirmed: true })}
            />
            ) : null}
            <FoldedRows label="Timings" summary={timingSummary(returnFlight)}>
              <MinutesStepper
                label="Hotel to airport"
                value={returnFlight.travelMinutes}
                onChange={(travelMinutes) => setR({ travelMinutes })}
                min={15}
              />
              <MinutesStepper
                label="At the airport early"
                hint="Before departure"
                value={returnFlight.bufferMinutes}
                onChange={(bufferMinutes) => setR({ bufferMinutes })}
                min={30}
              />
            </FoldedRows>
            {isSet(blanks, 'returnFlight') ? <BusTo leg={returnFlight} from="where you stay" onChange={setR} /> : null}
            {isSet(blanks, 'returnFlight') ? <Landing leg={returnFlight} place="home" onChange={setR} /> : null}
          </>
        ) : null}
      </Section>

      <Section title="Trip name">
        <TextInput
          value={name}
          onChangeText={typeName}
          placeholder="Milan in December"
          placeholderTextColor={colors.muted}
          style={[styles.input, styles.name]}
          accessibilityLabel="Trip name"
          multiline
          submitBehavior="blurAndSubmit"
          returnKeyType="done"
        />
      </Section>

      {preview.length > 0 ? (
        <View style={formStyles.section}>
          <Text style={formStyles.sectionTitle}>Your plan</Text>
          {inPast ? <Text style={styles.warn}>These times are in the past.</Text> : null}
          {zonesLeft ? <Text style={styles.warn}>The rest of your plan shows here once StashCall knows where you’re going.</Text> : null}
          {!showPlan ? (
            <Text style={styles.addLanding} onPress={() => setShowPlan(true)} accessibilityRole="button">
              Show the plan with these changes ›
            </Text>
          ) : null}
          {showPlan ? (
            <Timeline
              cityOf={(z) => zoneCity(draft, z)}
              steps={preview.filter(
                (s) =>
                  !(zoneUnset && (s.kind === 'sweep' || s.kind === 'checkout')) &&
                  !(returnZoneUnset && ['returnPack', 'returnWake', 'returnLeaveCheck', 'returnLeave', 'returnAirport', 'returnTakeoff'].includes(s.kind)) &&
                  !(s.stop && stopsUnset.some((x) => x.id === s.stop)),
              )}
            />
          ) : null}
        </View>
      ) : null}

      {todo ? <Text style={styles.todo}>{todo}</Text> : zonesLeft ? <Text style={styles.todo}>{zonesHint}</Text> : null}
      <PrimaryButton label="Save trip" onPress={save} disabled={!!todo || zonesLeft} />
      {existing ? (
        <Text style={styles.delete} onPress={remove} accessibilityRole="button">
          Delete trip
        </Text>
      ) : null}
    </ScrollView>
  );
}

/** Someone new going on the trip, added without leaving the form. */
function AddTraveller({ first, onAdded }: { first: boolean; onAdded: (id: string) => void }) {
  const { update } = useAppData();
  const [open, setOpen] = useState(first);
  const [name, setName] = useState('');
  const [child, setChild] = useState(false);
  const add = async () => {
    const clean = name.trim();
    if (!clean) return;
    const id = newId();
    await update((d) => addPerson(d, { id, name: clean, ...(child && !first && { child: true }) }));
    onAdded(id);
    setName('');
    setChild(false);
  };
  if (!open)
    return (
      <Text style={styles.addLanding} onPress={() => setOpen(true)} accessibilityRole="button">
        + Add someone
      </Text>
    );
  return (
    <>
      <View style={styles.addPerson}>
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder={first ? 'Your name' : 'Name'}
          placeholderTextColor={colors.muted}
          style={styles.addPersonInput}
          onSubmitEditing={add}
          returnKeyType="done"
          accessibilityLabel={first ? 'Your name' : 'Name of someone else going'}
        />
        <PillButton label="Add" onPress={() => void add()} todo={!!name.trim()} />
      </View>
      {first ? (
        <Text style={styles.personHint}>Then add anyone going with you. Children get their own packing ideas and more time to get ready.</Text>
      ) : (
        <SwitchRow label="A child" hint="More time to get ready, and nappies, milk and toys on the list" value={child} onChange={setChild} />
      )}
    </>
  );
}

/** One place you're staying: its name, when you arrive and when you leave. The rest is folded away. */
function PlaceFields({
  c,
  blank,
  unsetZone,
  zone,
  startDay,
  onChange,
  onChoose,
}: {
  c: HotelCheckout;
  blank?: Blank;
  /** Nothing says where this is, so the time zone has to be picked. */
  unsetZone: boolean;
  /** The zone worked out for it, to show. */
  zone: string;
  /** The day you're likely to arrive, to open the calendar on. */
  startDay?: string;
  onChange: (patch: Partial<HotelCheckout>) => void;
  onChoose: (part?: DatePart) => void;
}) {
  const day = startDay ?? (blank?.date ? localDaysFromNow(7, 15) : c.checkout).slice(0, 10);
  return (
    <>
      <TextInput
        value={c.hotelName ?? ''}
        onChangeText={(hotelName) => onChange({ hotelName: hotelName || undefined })}
        placeholder="Name, like “City Hotel” or “Airbnb”"
        placeholderTextColor={colors.muted}
        style={styles.stayNotes}
        accessibilityLabel="Name of the place"
      />
      <DateTimeRow
        label="Check in"
        value={c.checkIn ?? `${day}T15:00`}
        blank={c.checkIn ? undefined : { date: true, time: true }}
        onChange={(checkIn) => onChange({ checkIn })}
      />
      <DateTimeRow
        label="Check out"
        // The calendar opens on the day you arrive, not on a guess.
        value={blank?.date && c.checkIn ? `${c.checkIn.slice(0, 10)}T${c.checkout.slice(11)}` : c.checkout}
        blank={blank}
        onChange={(checkout, part) => {
          onChoose(part);
          onChange({ checkout });
        }}
      />
      {unsetZone ? (
        <ZoneRow label="Time zone" hint="Where this place is" value={c.timeZone} unset onChange={(timeZone) => onChange({ timeZone, timeZoneConfirmed: true })} />
      ) : null}
      <FoldedRows label="Address and reminders" summary={c.notes?.trim().split('\n')[0] || `Room check ${formatMinutes(c.sweepMinutesBefore)} before checkout`}>
        <TextInput
          value={c.notes ?? ''}
          onChangeText={(notes) => onChange({ notes: notes || undefined })}
          placeholder="Address, host's number, door code"
          placeholderTextColor={colors.muted}
          style={styles.stayNotes}
          accessibilityLabel="Address and notes"
          multiline
        />
        <MinutesStepper
          label="Check the room"
          hint="Before checkout"
          value={c.sweepMinutesBefore}
          onChange={(sweepMinutesBefore) => onChange({ sweepMinutesBefore })}
          min={15}
          max={180}
        />
        {!unsetZone ? (
          <ZoneRow label="Time zone" hint="Where this place is" value={zone} onChange={(timeZone) => onChange({ timeZone, timeZoneConfirmed: true })} />
        ) : null}
      </FoldedRows>
    </>
  );
}

function PlaceCard({ onRemove, ...fields }: Parameters<typeof PlaceFields>[0] & { onRemove: () => void }) {
  return (
    <Section>
      <PlaceFields {...fields} />
      <Text style={styles.removeStop} onPress={onRemove} accessibilityRole="button">
        Remove this place
      </Text>
    </Section>
  );
}

/**
 * The next place on the trip, and how you get there. Across town needs
 * nothing more; a flight or train is planned from the place you leave.
 */
function StopCard({
  stop,
  where,
  blanks,
  abroad,
  unsetZones,
  filled,
  leftBefore,
  onChoose,
  onFly,
  onChange,
  onAddStay,
  onRemove,
}: {
  stop: Stop;
  /** "Jaipur", or the hotel's name. */
  where: string;
  blanks: Blanks;
  abroad: boolean;
  unsetZones: boolean;
  /** The stop with its time zones worked out. */
  filled?: Stop;
  /** The day the place before is left. */
  leftBefore?: string;
  onChoose: (key: string, part?: DatePart) => void;
  onFly: () => void;
  onChange: (patch: Partial<Stop>) => void;
  onAddStay: () => void;
  onRemove: () => void;
}) {
  const f = stop.flight;
  const flightKey = `${stop.id}:flight`;
  const setF = (patch: Partial<FlightLeg>) => f && onChange({ flight: { ...f, ...patch } });
  const c = stop.checkout;
  const day = f && isSet(blanks, flightKey) ? (f.lands ?? f.departure).slice(0, 10) : (stop.train?.departure.slice(0, 10) ?? leftBefore);
  const ways = [
    { key: 'road', label: 'Taxi or drive', on: !f && !stop.train, pick: () => onChange({ flight: undefined, train: undefined }) },
    { key: 'fly', label: 'Fly', on: !!f, pick: onFly },
    { key: 'train', label: 'Train', on: !!stop.train, pick: () => onChange({ flight: undefined, train: defaultTrain(`${leftBefore ?? localDaysFromNow(9, 10).slice(0, 10)}T10:00`) }) },
  ];
  return (
    <Section title={/^Stop \d+$/.test(where) ? 'Then' : `Then: ${where}`}>
      <Text style={styles.wayLabel}>How are you getting there?</Text>
      <View style={styles.ways}>
        {ways.map((w) => (
          <Pressable
            key={w.key}
            onPress={() => !w.on && w.pick()}
            style={[styles.person, w.on && styles.personOn]}
            accessibilityRole="radio"
            accessibilityState={{ checked: w.on }}
          >
            <Text style={[styles.personText, w.on && styles.personTextOn]}>{w.label}</Text>
          </Pressable>
        ))}
      </View>
      {f ? (
        <>
          <DateTimeRow
            label="Departs"
            hint={f.airport ? `${f.airport}, ${zoneLabel(f.timeZone)} time` : undefined}
            value={f.departure}
            blank={blanks[flightKey]}
            onChange={(departure, part) => {
              onChoose(flightKey, part);
              setF({ departure });
            }}
          />
          <FlightNumberRow
            key={`stop-${stop.id}`}
            leg={f}
            noDate={!!blanks[flightKey]?.date}
            onChange={setF}
            onFound={(d) => {
              onChoose(flightKey);
              onChange({ flight: { ...withLookup(f, d), timeZoneConfirmed: true } });
            }}
          />
          <Connections leg={f} onChange={(connections) => setF({ connections })} />
          {unsetZones && !filled?.flight?.timeZoneConfirmed ? (
            <ZoneRow label="Flying from" title="Flying from" value={f.timeZone} unset onChange={(timeZone) => setF({ timeZone, timeZoneConfirmed: true })} />
          ) : null}
          <FoldedRows label="Timings" summary={timingSummary(f)}>
            <MinutesStepper label="Hotel to airport" value={f.travelMinutes} onChange={(travelMinutes) => setF({ travelMinutes })} min={15} />
            <MinutesStepper
              label="At the airport early"
              hint="Before departure"
              value={f.bufferMinutes}
              onChange={(bufferMinutes) => setF({ bufferMinutes })}
              min={30}
            />
          </FoldedRows>
          {isSet(blanks, flightKey) ? <BusTo leg={f} from="where you stay" onChange={setF} /> : null}
          {isSet(blanks, flightKey) ? <Landing leg={f} place="hotel" onChange={setF} /> : null}
        </>
      ) : null}
      {stop.train ? <TrainFields train={stop.train} startDay={stop.train.departure} onChange={(train) => onChange({ train })} /> : null}
      {c ? (
        <PlaceFields
          c={c}
          blank={blanks[`${stop.id}:checkout`]}
          unsetZone={abroad && unsetZones && !!filled?.checkout && !filled.checkout.timeZoneConfirmed}
          zone={filled?.checkout?.timeZone ?? c.timeZone}
          startDay={day}
          onChange={(patch) => onChange({ checkout: { ...c, ...patch } })}
          onChoose={(part) => onChoose(`${stop.id}:checkout`, part)}
        />
      ) : (
        <Text style={styles.addLanding} onPress={onAddStay} accessibilityRole="button">
          + Add where you’re staying there
        </Text>
      )}
      <Text style={styles.removeStop} onPress={onRemove} accessibilityRole="button">
        Remove this place
      </Text>
    </Section>
  );
}

/**
 * The flights a journey connects to that day, read from a second booking.
 * Shown under the first flight; each can be taken off.
 */
/**
 * Where an international trip goes, for visa and entry rules. A flight with
 * a known airport says it already; any other country can be picked by hand.
 */
function WhereTo(props: { landing?: string; picked: string[]; onAdd: () => void; onRemove: (code: string) => void }) {
  const extra = props.picked.filter((c) => c !== props.landing);
  const none = !props.landing && extra.length === 0;
  return (
    <>
      <Row
        label="Where to?"
        hint={props.landing ? `Landing in ${countryName(props.landing)}. Add any other country you'll visit.` : 'For the visa and entry rules'}
      >
        <PillButton label={none ? 'Choose' : 'Add'} onPress={props.onAdd} />
      </Row>
      {extra.map((code) => (
        <View key={code} style={styles.countryRow}>
          <Text style={formStyles.label}>{countryName(code)}</Text>
          <Text style={formStyles.link} onPress={() => props.onRemove(code)} accessibilityRole="button" accessibilityLabel={`Remove ${countryName(code)}`}>
            Remove
          </Text>
        </View>
      ))}
    </>
  );
}

/**
 * The flight number, and a button that fills in the rest (airports, times,
 * terminal) for the day set above, so a trip works without a ticket.
 */
function FlightNumberRow({ leg, noDate, onChange, onFound }: { leg: FlightLeg; /** No day to look it up on yet. */ noDate: boolean; onChange: (patch: Partial<FlightLeg>) => void; onFound: (d: FlightDetails) => void }) {
  const [text, setText] = useState(leg.flightNumber ?? '');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => setText(leg.flightNumber ?? ''), [leg.flightNumber]);
  const number = text.replace(/[\s-]/g, '').toUpperCase();
  const valid = isFlightNumber(number);
  // A lookup answers only the number and day it was asked for: changing
  // either, or leaving this row, makes a slow answer stale.
  const asked = useRef(0);
  const day = leg.departure.slice(0, 10);
  useEffect(() => {
    asked.current++;
  }, [number, day]);
  useEffect(() => () => {
    asked.current++;
  }, []);
  const keep = () => onChange({ flightNumber: valid ? number : undefined });
  const fill = async () => {
    if (!valid || busy) return;
    keep();
    if (noDate) {
      setNote('Choose the date above, then tap Fill in for the airports and times.');
      return;
    }
    setBusy(true);
    setNote(null);
    const mine = ++asked.current;
    const got = await lookupFlight(number, day);
    setBusy(false);
    if (mine !== asked.current) return;
    if (got === undefined) setNote("Couldn't look it up just now. Check you're online, or fill in the times yourself.");
    else if (got === 'none') setNote(`No ${number} found on ${formatLocalDate(leg.departure)}. Check the date above, or fill in the times yourself.`);
    else {
      onFound(got);
      const where = [got.from?.code, got.to?.code].filter(Boolean).join(' → ');
      setNote(`Filled in ${where}, leaving ${got.departure!.slice(11)}${got.terminal ? ` from ${got.terminal}` : ''}. Check it matches your ticket.`);
    }
  };
  return (
    <>
      <Row label="Flight number">
        <TextInput
          value={text}
          onChangeText={setText}
          onBlur={keep}
          onSubmitEditing={fill}
          placeholder={deviceZone() === 'Asia/Kolkata' ? '6E2008' : 'BA138'}
          placeholderTextColor={colors.muted}
          autoCapitalize="characters"
          autoCorrect={false}
          returnKeyType="search"
          style={styles.numberInput}
          accessibilityLabel="Flight number"
        />
        <Pressable onPress={fill} disabled={!valid || busy} accessibilityRole="button" accessibilityLabel="Fill in from the flight number" style={styles.fillButton}>
          {busy ? <ActivityIndicator /> : <Text style={[styles.fillText, !valid && styles.fillTextOff]}>Fill in</Text>}
        </Pressable>
      </Row>
      {note ? <Text style={styles.lookupNote}>{note}</Text> : null}
    </>
  );
}

function Connections({ leg, onChange }: { leg: FlightLeg; onChange: (c: FlightLeg['connections']) => void }) {
  const list = leg.connections ?? [];
  if (list.length === 0) return null;
  return (
    <View style={styles.connections}>
      {list.map((c, i) => (
        <View key={`${c.departure}-${i}`} style={styles.connection}>
          <Text style={styles.connectionText}>
            Then {c.departure.slice(11)} · {[c.airport, c.destination].filter(Boolean).join(' → ') || 'next flight'}
            {c.flightNumber ? ` · ${c.flightNumber}` : ''}
            {c.terminal ? ` · ${c.terminal}` : ''}
          </Text>
          <Text
            style={styles.connectionRemove}
            onPress={() => {
              const rest = list.filter((_, j) => j !== i);
              onChange(rest.length > 0 ? rest : undefined);
            }}
            accessibilityRole="button"
            accessibilityLabel={`Remove the ${c.departure.slice(11)} flight`}
          >
            Remove
          </Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  countryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: space.l,
    paddingVertical: space.m,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  addStop: { fontSize: 16, color: colors.accent, fontWeight: '600', paddingVertical: space.s, marginTop: space.s },
  wayLabel: { fontSize: 15, color: colors.muted, paddingHorizontal: space.l, paddingTop: space.m },
  ways: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s, paddingHorizontal: space.l, paddingVertical: space.m },
  addPerson: { flexDirection: 'row', alignItems: 'center', gap: space.m, paddingHorizontal: space.l, paddingVertical: space.s, minHeight: 52 },
  addPersonInput: { flex: 1, fontSize: 16, color: colors.text, paddingVertical: 8 },
  todo: { fontSize: 15, color: colors.warn, textAlign: 'center', marginBottom: space.s },
  removeStop: { fontSize: 15, color: colors.danger, fontWeight: '600', paddingHorizontal: space.l, paddingVertical: space.m },
  stayNotes: { fontSize: 15, color: colors.text, paddingHorizontal: space.l, paddingVertical: space.m, minHeight: 44 },
  addLanding: { fontSize: 15, color: colors.accent, fontWeight: "600", paddingHorizontal: space.l, paddingVertical: space.m },
  connections: { paddingHorizontal: space.l, paddingBottom: space.m, gap: space.s },
  connection: { flexDirection: 'row', alignItems: 'center', gap: space.m },
  connectionText: { flex: 1, fontSize: 14, color: colors.text },
  connectionRemove: { fontSize: 14, fontWeight: '600', color: colors.danger },
  container: { padding: space.l, paddingBottom: 48 },
  people: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s, padding: space.l },
  person: { borderRadius: 999, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 14, paddingVertical: 8 },
  personOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  personText: { fontSize: 15, color: colors.text },
  personTextOn: { color: '#fff', fontWeight: '600' },
  personHint: { fontSize: 13, color: colors.muted, paddingHorizontal: space.l, paddingBottom: space.m },
  input: { flex: 1, fontSize: 16, color: colors.text, textAlign: 'right' },
  numberInput: { width: 96, flexShrink: 0, fontSize: 16, color: colors.text, textAlign: 'right', paddingVertical: 4 },
  fillButton: { flexShrink: 0, minWidth: 56, alignItems: 'center' },
  fillText: { fontSize: 15, fontWeight: '600', color: colors.accent },
  fillTextOff: { color: colors.muted },
  lookupNote: { fontSize: 13, color: colors.muted, paddingHorizontal: space.l, paddingBottom: space.m },
  name: { textAlign: 'left', paddingHorizontal: space.l, paddingVertical: 14 },
  fillBox: {
    backgroundColor: colors.card,
    borderRadius: 12,
    padding: space.l,
    marginBottom: space.l,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    gap: space.xs,
  },
  fillHint: { fontSize: 14, color: colors.muted, lineHeight: 20 },
  textLink: { fontSize: 14, color: colors.accent, fontWeight: '600', marginTop: space.xs },
  rawText: { fontSize: 12, color: colors.muted, fontFamily: 'monospace', marginTop: space.xs },
  readingRow: { flexDirection: 'row', alignItems: 'center', gap: space.s },
  warn: { color: colors.warn, marginBottom: space.s },
  delete: { color: colors.danger, textAlign: 'center', fontSize: 16, marginTop: space.xl, padding: space.s },
});

/** The bus that gets you to a flight, if that's how you're going. */
function BusTo({ leg, from, onChange }: { leg: FlightLeg; from: string; onChange: (patch: Partial<FlightLeg>) => void }) {
  return <BusFields bus={leg.busTo} way="to" start={addLocalMinutes(leg.departure, -(leg.bufferMinutes + 120))} endLabel={from} onChange={(busTo) => onChange({ busTo })} />;
}

/**
 * When the journey lands, and how long from that airport to the hotel or
 * home: plans the ride from the airport. Optional; a ticket fills it in
 * when it shows the arrival time.
 */
function Landing({ leg, place, stay, onChange }: { leg: FlightLeg; place: 'hotel' | 'home'; /** Where the ride goes, when it's a saved place. */ stay?: Place; onChange: (patch: Partial<FlightLeg>) => void }) {
  const last = leg.connections?.length ? leg.connections[leg.connections.length - 1].departure : leg.departure;
  if (!leg.lands) {
    return (
      <Text
        style={styles.addLanding}
        onPress={() => onChange({ lands: addLocalMinutes(last, 120) })}
        accessibilityRole="button"
      >
        + When you land, to plan the ride to {place === 'hotel' ? stayWords(stay).to : 'home'}
      </Text>
    );
  }
  const city = leg.destination ? AIRPORTS[leg.destination]?.city : undefined;
  return (
    <>
      <DateTimeRow
        label="Lands"
        hint={city ? `${city} time` : 'Local time where you land'}
        value={leg.lands}
        onChange={(lands) => onChange({ lands })}
      />
      <MinutesStepper
        label="Landing to out of the airport"
        hint={leg.international ? 'Immigration, bags and customs' : 'Off the plane and bags'}
        value={exitMinutes(leg)}
        onChange={(exitMinutes) => onChange({ exitMinutes })}
        min={15}
      />
      {leg.bus ? null : (
        <MinutesStepper
          label={place === 'home' ? 'Airport to home' : stay?.kind || stay?.name ? `Airport to ${stayWords(stay).to}` : 'Airport to hotel'}
          value={leg.onwardMinutes ?? DEFAULTS.travelMinutes}
          onChange={(onwardMinutes) => onChange({ onwardMinutes })}
          min={15}
        />
      )}
      <BusFields
        bus={leg.bus}
        way="from"
        start={addLocalMinutes(leg.lands, exitMinutes(leg) + 30)}
        endLabel={place === 'hotel' ? stayWords(stay).to : 'home'}
        onChange={(bus) => onChange({ bus })}
      />
      <Text style={styles.addLanding} onPress={() => onChange({ lands: undefined, onwardMinutes: undefined, exitMinutes: undefined, bus: undefined })} accessibilityRole="button">
        Remove landing time
      </Text>
    </>
  );
}

/** "1 h to the airport · there 2 h early · 1 h to get ready · pack at 20:00". */
function timingSummary(f: FlightLeg, full = false): string {
  return (
    [
      f.busTo ? `${f.busTo.departure.slice(11)} bus to the airport` : `${formatMinutes(f.travelMinutes)} to the airport`,
      f.busTo ? undefined : `there ${formatMinutes(f.bufferMinutes)} early`,
      full ? `${formatMinutes(f.getReadyMinutes)} to get ready` : undefined,
      full ? `pack at ${f.packTime}` : undefined,
    ]
      .filter(Boolean)
      .join(' · ')
      // "1 h" never splits over two lines.
      .replace(/ (h|min)\b/g, '\u00a0$1')
  );
}

/** "2026-12-06T12:00" plus 120 minutes, as wall-clock time. */
function addLocalMinutes(local: string, minutes: number): string {
  const d = new Date(`${local}:00Z`);
  return new Date(d.getTime() + minutes * 60000).toISOString().slice(0, 16);
}
