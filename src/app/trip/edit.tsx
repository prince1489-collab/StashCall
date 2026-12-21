import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { DEFAULTS, withChildrenTime } from '../../domain/defaults';
import { savedItems } from '../../domain/household';
import { setPersonFlights, travellers, tripFor } from '../../domain/people';
import { addTickets } from '../../domain/tickets';
import { draftFromTicket, joinLegs, flightLeg, isReturnOf, withHotelCheckout, withLookup } from '../../domain/ticketDraft';
import { lookupFlight } from '../../live/api';
import { describeTicket, hasTripDetails, isFlightNumber, type FlightDetails, type TicketDetails } from '../../domain/ticketParse';
import { buildTimeline, defaultFlight, exitMinutes } from '../../domain/timeline';
import { autoTripName, isAutoName } from '../../domain/trips';
import { journeyFlights, namedOn, sortJourneys } from '../../domain/journeys';
import { AIRPORTS } from '../../domain/airports';
import { countryName } from '../../domain/countries';
import { CountryPicker } from '../../ui/CountryPicker';
import { WhoGoing } from '../../ui/WhoGoing';
import { newTripGoing } from '../../domain/groups';
import type { FlightLeg, HotelCheckout, Stop, Ticket, Trip } from '../../domain/types';
import { blankStop, checkoutStop, stopName, withReadStops } from '../../domain/stops';
import { deletePhoto, pickTickets } from '../../storage/photos';
import { newId } from '../../storage/store';
import { readProblem, readTicket } from '../../tickets/readTicket';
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
} from '../../ui/Form';
import { Timeline } from '../../ui/Timeline';
import { colors, space } from '../../ui/theme';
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
  const [hasCheckout, setHasCheckout] = useState(!!existing?.checkout);
  const [checkout, setCheckout] = useState<HotelCheckout>(existing?.checkout ?? newCheckout());
  // Further stops on a multi-stop trip: the same for everyone going.
  const [stops, setStops] = useState<Stop[]>(existing?.stops ?? []);
  // Countries picked by hand, for visa and entry rules when no flight says where it lands.
  const [entryCountries, setEntryCountries] = useState<string[]>(existing?.entryCountries ?? []);
  const [pickingCountry, setPickingCountry] = useState(false);
  const setStop = (id: string, patch: Partial<Stop>) => setStops((all) => all.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  const addStop = () =>
    setStops((all) => {
      const last = all[all.length - 1];
      const before = last
        ? { flight: last.flight, checkout: last.checkout }
        : { flight: hasFlight ? flight : undefined, checkout: hasCheckout ? checkout : undefined };
      return [...all, blankStop(newId(), before, defaultFlight, deviceZone())];
    });
  const [hasReturn, setHasReturn] = useState(!!startFlights?.returnFlight);
  const [returnFlight, setReturnFlight] = useState<FlightLeg>(
    startFlights?.returnFlight ?? existing?.returnFlight ?? defaultFlight(localDaysFromNow(14, 10), deviceZone(), true),
  );

  // Ticket screenshots added on this screen. They're deleted again if the
  // trip isn't saved, so a cancelled form leaves nothing behind.
  // Who is going: everyone unless the trip says otherwise. A new trip starts
  // with the choice set in People (Just me, a group), or everyone.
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
  const addedRef = useRef(added);
  addedRef.current = added;
  useEffect(
    () => () => {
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
  const putStopCheckout = (stopId: string, proposed: HotelCheckout) =>
    setStops((all) =>
      all.map((x) => {
        if (x.id !== stopId) return x;
        const code = x.flight?.destination;
        const zone = (code && AIRPORTS[code]?.timeZone) || proposed.timeZone;
        return { ...x, checkout: { ...x.checkout, ...proposed, sweepMinutesBefore: x.checkout?.sweepMinutesBefore ?? proposed.sweepMinutesBefore, timeZone: zone, timeZoneConfirmed: !!code } };
      }),
    );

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
    const outbound = hasFlight && (existing?.flight || flightTouched.current) ? flight : undefined;
    if (outbound && !d.returnFlight && !d.checkout && isReturnOf(outbound, d)) {
      fromTicket.current.returnFlight = true;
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
      setHasReturn(true);
      setReturnFlight(read(personId, 'returnFlight', draft.returnFlight));
      setReadNote(`Added your flight home: ${describeTicket(d.returnFlight!, formatLocalDate)}. Check the times before saving.`);
      return;
    }
    setName((n) => n.trim() || draft.name);
    if (draft.flight) {
      fromTicket.current.flight = true;
      flightTouched.current = true;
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
      setHasCheckout(true);
      setCheckout(hotelCheckout(draft.checkout, !!draft.flight));
    }
    if (draft.returnFlight) {
      fromTicket.current.returnFlight = true;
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
    const auto = autoTripName(flight, cityOf);
    if (auto) setName(auto);
  }, [personMode, hasFlight, flight]);

  // Picking someone else shows their flights, except a leg read from the
  // screenshot, which is what the user is assigning to them.
  const shownFor = personMode ? personId : '';
  const firstPerson = useRef(shownFor);
  useEffect(() => {
    if (!editing || shownFor === firstPerson.current) return;
    firstPerson.current = shownFor;
    const theirs = shownFor ? tripFor(currentTrip!, shownFor) : currentTrip!;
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
  }, [shownFor]); // eslint-disable-line react-hooks/exhaustive-deps

  // Screenshots and PDFs shared to StashCall arrive already read. PDFs are
  // read but not kept, so a PDF-only share has details and no tickets.
  useEffect(() => {
    const shared = fromJson<Ticket[]>(params.tickets) ?? [];
    const details = fromJson<TicketDetails | TicketDetails[]>(params.details);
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
    const outbound = hasFlight && (existing?.flight || flightTouched.current) ? flight : undefined;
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
      setHasFlight(true);
      setFlight(read(personId, 'flight', s.flight));
    } else if (!existing && !flightTouched.current) {
      // Hotel bookings only: drop the blank form's made-up flight.
      setHasFlight(false);
    }
    if (firstCheckout) {
      setHasCheckout(true);
      setCheckout(hotelCheckout(draftFromTicket(firstCheckout, deviceZone()).checkout!, !!s.flight));
    }
    if (s.returnFlight) {
      fromTicket.current.returnFlight = true;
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

  const fillFromScreenshot = async () => {
    const uris = await pickTickets();
    if (uris.length === 0) return;
    setAdded((a) => [...a, ...uris.map((uri) => ({ id: newId(), uri, addedAt: new Date().toISOString() }))]);
    setReading(true);
    try {
      const readings = [];
      for (const uri of uris) readings.push(await readTicket(uri));
      noteReading('form', readings);
      applyTickets(
        readings.map((r) => r.details),
        readings.map(readProblem).find(Boolean),
      );
      const text = readings.map((r) => r.text).filter(Boolean).join('\n\n—\n\n');
      setReadText(text || null);
      setShowText(false);
      followPassenger(text);
    } finally {
      setReading(false);
    }
  };

  const draft = {
    flight: hasFlight ? flight : undefined,
    checkout: hasCheckout ? checkout : undefined,
    stops: stops.length > 0 ? stops : undefined,
    returnFlight: hasReturn ? returnFlight : undefined,
  };
  const preview = useMemo(() => buildTimeline(draft), [hasFlight, flight, hasCheckout, checkout, stops, hasReturn, returnFlight]); // eslint-disable-line react-hooks/exhaustive-deps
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
  const zoneUnset = hasCheckout && hasFlight && flight.international && !checkout.timeZoneConfirmed;
  // Same for the flight home: it leaves from wherever you are staying.
  const returnZoneUnset = hasReturn && hasFlight && flight.international && !returnFlight.timeZoneConfirmed;
  // Each stop abroad: where its flight leaves from, and where its hotel is.
  // Abroad anywhere on the trip: a domestic first flight can still go on abroad later.
  const abroad = [hasFlight ? flight : undefined, ...stops.map((s) => s.flight), hasReturn ? returnFlight : undefined].some((f) => f?.international);
  const stopZoneUnset = (s: Stop) => abroad && ((!!s.flight && !s.flight.timeZoneConfirmed) || (!!s.checkout && !s.checkout.timeZoneConfirmed));
  const stopsUnset = stops.filter(stopZoneUnset);
  const stopsZoneAlert = () =>
    Alert.alert('Choose the time zones for each stop', 'Pick where each stop’s flight leaves from and where its hotel is, so those reminders arrive on time.');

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
    const out = hasFlight ? flight : undefined;
    const home = hasReturn ? returnFlight : undefined;
    const refs = findBookingRefs(readText);
    await update((d) => {
      // The shared part first: the trip's own flights stay as they are.
      const shared = (t: Trip): Trip => ({
        ...t,
        name: name.trim() || t.name,
        checkout: hasCheckout ? checkout : undefined,
        stops: stops.length > 0 ? stops : undefined,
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
    if (!hasFlight && !hasCheckout && !hasReturn && !stops.some((s) => s.flight || s.checkout)) {
      Alert.alert('Add a flight or a hotel checkout', 'StashCall needs at least one time to plan around.');
      return;
    }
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
    // A new trip with small children going: longer to get ready.
    const kids = !existing && data.owners.some((p) => p.child && going.includes(p.id));
    const trip: Trip = {
      // Keep everything else the trip holds (insurance and visa answers,
      // document photos, visa expiry); the fields below are what this form edits.
      ...existing,
      id: existing?.id ?? newId(),
      name: name.trim() || 'My trip',
      flight: withChildrenTime(draft.flight, kids),
      checkout: draft.checkout,
      stops: kids ? draft.stops?.map((s) => (s.flight ? { ...s, flight: withChildrenTime(s.flight, true) } : s)) : draft.stops,
      returnFlight: withChildrenTime(draft.returnFlight, kids),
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
    router.back();
    // First trip and nothing saved yet: go straight to picking items, or the
    // reminders have nothing to name.
    if (savedItems(data.items).length === 0) router.navigate('/items');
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
            <Text style={styles.fillHint}>Reading your screenshots… The first time can take up to a minute.</Text>
          </View>
        ) : (
          <Text style={styles.fillLink} onPress={fillFromScreenshot} accessibilityRole="button">
            Add screenshots
          </Text>
        )}
        <Text style={styles.fillHint}>
          {readNote ??
            (existing
              ? 'Another booking for this trip? StashCall reads it on your phone.'
              : 'One booking or all of them. StashCall reads them on your phone and plans the way there and back.')}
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

      {data.owners.length > 0 ? (
        <Section title="Who's going?">
          <WhoGoing going={going} onChange={setGoing} />
        </Section>
      ) : null}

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
              onChange={(departure) => setF({ departure })}
            />
            <FlightNumberRow key={`out-${personId}`} leg={flight} onChange={setF} onFound={(d) => { flightTouched.current = true; setFlight((f) => withLookup(f, d)); }} />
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
            <Landing leg={flight} place="hotel" onChange={setF} />
          </>
        ) : null}
      </Section>

      <Section title={stops.length > 0 ? `Hotel checkout${hasFlight && flight.destination ? `, ${AIRPORTS[flight.destination]?.city ?? flight.destination}` : ', first stop'}` : 'Hotel checkout'}>
        <SwitchRow
          label="Remind me before checkout"
          hint="A room sweep for your items"
          value={hasCheckout}
          onChange={setHasCheckout}
        />
        {hasCheckout ? (
          <>
            <DateTimeRow label="Checkout" value={checkout.checkout} onChange={(v) => setC({ checkout: v })} />
            <ZoneRow
              label="Hotel time zone"
              hint="Where the hotel is"
              value={checkout.timeZone}
              unset={zoneUnset}
              onChange={(timeZone) => setC({ timeZone, timeZoneConfirmed: true })}
            />
            <FoldedRows label="Room sweep" summary={`${formatMinutes(checkout.sweepMinutesBefore)} before checkout`}>
              <MinutesStepper
                label="Sweep the room"
                hint="Before checkout"
                value={checkout.sweepMinutesBefore}
                onChange={(sweepMinutesBefore) => setC({ sweepMinutesBefore })}
                min={15}
                max={180}
              />
            </FoldedRows>
            <StayDetails c={checkout} startDay={(hasFlight ? (flight.lands ?? flight.departure) : checkout.checkout).slice(0, 10)} onChange={setC} />
          </>
        ) : null}
      </Section>

      {stops.map((s, i) => (
        <StopSection
          key={s.id}
          stop={s}
          index={i}
          where={stopName(s, i, draft)}
          abroad={abroad}
          onChange={(patch) => setStop(s.id, patch)}
          onRemove={() => setStops((all) => all.filter((x) => x.id !== s.id))}
        />
      ))}
      <Text style={styles.addStop} onPress={addStop} accessibilityRole="button">
        + Add a stop
      </Text>
      <Text style={styles.addStopHint}>Going somewhere else before home?</Text>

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
              onChange={(departure) => setR({ departure })}
            />
            <FlightNumberRow key={`home-${personId}`} leg={returnFlight} onChange={setR} onFound={(d) => setReturnFlight((f) => ({ ...withLookup(f, d), timeZoneConfirmed: true }))} />
            <Connections leg={returnFlight} onChange={(connections) => setR({ connections })} />
            <ZoneRow
              label="Flying home from"
              title="Flying home from"
              value={returnFlight.timeZone}
              unset={returnZoneUnset}
              onChange={(timeZone) => setR({ timeZone, timeZoneConfirmed: true })}
            />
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
            <Landing leg={returnFlight} place="home" onChange={setR} />
          </>
        ) : null}
      </Section>

      {preview.length > 0 ? (
        <View style={formStyles.section}>
          <Text style={formStyles.sectionTitle}>Your plan</Text>
          {inPast ? <Text style={styles.warn}>These times are in the past.</Text> : null}
          {zoneUnset ? <Text style={styles.warn}>Checkout times will show once you choose the hotel's time zone.</Text> : null}
          {returnZoneUnset ? (
            <Text style={styles.warn}>Your flight home will show once you choose where you fly home from.</Text>
          ) : null}
          {stopsUnset.length > 0 ? <Text style={styles.warn}>Each stop will show once you choose its time zones.</Text> : null}
          {!showPlan ? (
            <Text style={styles.addLanding} onPress={() => setShowPlan(true)} accessibilityRole="button">
              Show the plan with these changes ›
            </Text>
          ) : null}
          {showPlan ? (
            <Timeline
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

      <PrimaryButton label="Save trip" onPress={save} />
      {existing ? (
        <Text style={styles.delete} onPress={remove} accessibilityRole="button">
          Delete trip
        </Text>
      ) : null}
    </ScrollView>
  );
}

/**
 * A further stop on a multi-stop trip: the flight there, planned from the
 * hotel before it like the flight home, then its own hotel checkout.
 */
function StopSection({
  stop,
  index,
  where,
  abroad,
  onChange,
  onRemove,
}: {
  stop: Stop;
  index: number;
  /** "Jaipur", or the hotel's name. */
  where: string;
  abroad: boolean;
  onChange: (patch: Partial<Stop>) => void;
  onRemove: () => void;
}) {
  const f = stop.flight;
  const setF = (patch: Partial<FlightLeg>) => f && onChange({ flight: { ...f, ...patch } });
  const c = stop.checkout;
  const setC = (patch: Partial<HotelCheckout>) => c && onChange({ checkout: { ...c, ...patch } });
  // Where the hotel is: where the flight lands, when known.
  const landZone = (f?.destination && AIRPORTS[f.destination]?.timeZone) || f?.timeZone || deviceZone();
  const startFlight = () =>
    onChange({ flight: defaultFlight(`${(c?.checkout ?? localDaysFromNow(9, 10)).slice(0, 10)}T10:00`, c?.timeZone ?? deviceZone(), abroad) });
  const startCheckout = () =>
    onChange({
      checkout: {
        checkout: `${(f?.lands ?? f?.departure ?? localDaysFromNow(11, 11)).slice(0, 10)}T11:00`,
        timeZone: landZone,
        timeZoneConfirmed: !!f?.destination,
        sweepMinutesBefore: DEFAULTS.sweepMinutesBefore,
      },
    });
  return (
    <Section title={where === `Stop ${index + 2}` ? where : `Stop ${index + 2}: ${where}`}>
      <SwitchRow
        label="Flying there"
        hint="Off for a train or a drive"
        value={!!f}
        onChange={(on) => (on ? startFlight() : onChange({ flight: undefined }))}
      />
      {f ? (
        <>
          <DateTimeRow
            label="Departs"
            hint={f.airport ? `${f.airport}, ${zoneLabel(f.timeZone)} time` : undefined}
            value={f.departure}
            onChange={(departure) => setF({ departure })}
          />
          <FlightNumberRow key={`stop-${stop.id}`} leg={f} onChange={setF} onFound={(d) => onChange({ flight: { ...withLookup(f, d), timeZoneConfirmed: true } })} />
          <Connections leg={f} onChange={(connections) => setF({ connections })} />
          <ZoneRow
            label="Flying from"
            title="Flying from"
            value={f.timeZone}
            unset={abroad && !f.timeZoneConfirmed}
            onChange={(timeZone) => setF({ timeZone, timeZoneConfirmed: true })}
          />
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
          <Landing leg={f} place="hotel" onChange={setF} />
        </>
      ) : null}
      <SwitchRow
        label="Remind me before checkout"
        hint="A room sweep for your items"
        value={!!c}
        onChange={(on) => (on ? startCheckout() : onChange({ checkout: undefined }))}
      />
      {c ? (
        <>
          <DateTimeRow label="Checkout" value={c.checkout} onChange={(checkout) => setC({ checkout })} />
          <ZoneRow
            label="Hotel time zone"
            hint="Where the hotel is"
            value={c.timeZone}
            unset={abroad && !c.timeZoneConfirmed}
            onChange={(timeZone) => setC({ timeZone, timeZoneConfirmed: true })}
          />
          <FoldedRows label="Room sweep" summary={`${formatMinutes(c.sweepMinutesBefore)} before checkout`}>
            <MinutesStepper
              label="Sweep the room"
              hint="Before checkout"
              value={c.sweepMinutesBefore}
              onChange={(sweepMinutesBefore) => setC({ sweepMinutesBefore })}
              min={15}
              max={180}
            />
          </FoldedRows>
          <StayDetails c={c} startDay={(f?.lands ?? f?.departure ?? stop.train?.departure ?? c.checkout).slice(0, 10)} onChange={setC} />
        </>
      ) : null}
      {!f ? (
        <TrainFields
          train={stop.train}
          startDay={`${(c?.checkout ?? localDaysFromNow(9, 10)).slice(0, 10)}T10:00`}
          onChange={(train) => onChange({ train })}
        />
      ) : null}
      <Text style={styles.removeStop} onPress={onRemove} accessibilityRole="button">
        Remove this stop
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
function FlightNumberRow({ leg, onChange, onFound }: { leg: FlightLeg; onChange: (patch: Partial<FlightLeg>) => void; onFound: (d: FlightDetails) => void }) {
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
          placeholder="6E2008"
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
  addStopHint: { fontSize: 13, color: colors.muted, marginBottom: space.l },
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
  fillLink: { fontSize: 16, color: colors.accent, fontWeight: '600' },
  fillHint: { fontSize: 14, color: colors.muted, lineHeight: 20 },
  textLink: { fontSize: 14, color: colors.accent, fontWeight: '600', marginTop: space.xs },
  rawText: { fontSize: 12, color: colors.muted, fontFamily: 'monospace', marginTop: space.xs },
  readingRow: { flexDirection: 'row', alignItems: 'center', gap: space.s },
  warn: { color: colors.warn, marginBottom: space.s },
  delete: { color: colors.danger, textAlign: 'center', fontSize: 16, marginTop: space.xl, padding: space.s },
});

/**
 * When you can check in, and what you'll want on arrival: the address, the
 * host's number, the door code. Both optional; an Airbnb usually needs them.
 */
function StayDetails({ c, startDay, onChange }: { c: HotelCheckout; startDay: string; onChange: (patch: Partial<HotelCheckout>) => void }) {
  return (
    <>
      {c.checkIn ? (
        <>
          <DateTimeRow label="Check-in from" hint="Hotel time" value={c.checkIn} onChange={(checkIn) => onChange({ checkIn })} />
          <Text style={styles.addLanding} onPress={() => onChange({ checkIn: undefined })} accessibilityRole="button">
            Remove check-in time
          </Text>
        </>
      ) : (
        <Text style={styles.addLanding} onPress={() => onChange({ checkIn: `${startDay}T14:00` })} accessibilityRole="button">
          + Check-in time, so arriving early is planned for
        </Text>
      )}
      <TextInput
        value={c.notes ?? ''}
        onChangeText={(notes) => onChange({ notes: notes || undefined })}
        placeholder="Notes: address, host's number, door code"
        placeholderTextColor={colors.muted}
        style={styles.stayNotes}
        accessibilityLabel="Stay notes"
        multiline
      />
    </>
  );
}

/**
 * When the journey lands, and how long from that airport to the hotel or
 * home: plans the ride from the airport. Optional; a ticket fills it in
 * when it shows the arrival time.
 */
function Landing({ leg, place, onChange }: { leg: FlightLeg; place: 'hotel' | 'home'; onChange: (patch: Partial<FlightLeg>) => void }) {
  const last = leg.connections?.length ? leg.connections[leg.connections.length - 1].departure : leg.departure;
  if (!leg.lands) {
    return (
      <Text
        style={styles.addLanding}
        onPress={() => onChange({ lands: addLocalMinutes(last, 120) })}
        accessibilityRole="button"
      >
        + When you land, to plan the ride to {place === 'hotel' ? 'the hotel' : 'home'}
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
      <MinutesStepper
        label={place === 'hotel' ? 'Airport to hotel' : 'Airport to home'}
        value={leg.onwardMinutes ?? DEFAULTS.travelMinutes}
        onChange={(onwardMinutes) => onChange({ onwardMinutes })}
        min={15}
      />
      <Text style={styles.addLanding} onPress={() => onChange({ lands: undefined, onwardMinutes: undefined, exitMinutes: undefined })} accessibilityRole="button">
        Remove landing time
      </Text>
    </>
  );
}

/** "1 h to the airport · there 2 h early · 1 h to get ready · pack at 20:00". */
function timingSummary(f: FlightLeg, full = false): string {
  return (
    [
      `${formatMinutes(f.travelMinutes)} to the airport`,
      `there ${formatMinutes(f.bufferMinutes)} early`,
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
