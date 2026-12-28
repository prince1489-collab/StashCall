import { router } from 'expo-router';
import { Alert } from 'react-native';

import { findBookingRefs, keepRefs } from '../domain/bookingRef';
import { hotelTripFor, isReturnOf, joinsTrip, withHotelCheckout } from '../domain/ticketDraft';
import { hasTripDetails, type TicketDetails } from '../domain/ticketParse';
import { addTickets } from '../domain/tickets';
import { buildTimeline } from '../domain/timeline';
import type { Ticket, Trip } from '../domain/types';
import type { AppData } from '../storage/store';
import { readProblem, type TicketReading } from '../tickets/readTicket';
import { deletePhoto } from '../storage/photos';
import { formatLocalDate } from '../ui/Form';
import { busesSaid, NO_FLIGHT_FOR_BUS, putBuses, saveBuses } from './busTickets';
import { noteReading } from '../reports/reports';

/** True when the booking is about the trip we already have. */
function sameTrip(trip: Trip, d: TicketDetails): boolean {
  return (
    (!!d.departure && trip.flight?.departure === d.departure) ||
    (!!d.checkout && trip.checkout?.checkout === d.checkout) ||
    (!!d.departure && trip.returnFlight?.departure === d.departure)
  );
}

function tripIsOver(trip: Trip): boolean {
  const steps = buildTimeline(trip);
  return steps.length === 0 || steps[steps.length - 1].at.getTime() < Date.now();
}

export interface RouteContext {
  data: AppData;
  currentTrip?: Trip;
  update: (fn: (d: AppData) => AppData) => Promise<void>;
  viewTrip: (id: string | undefined) => void;
}

/**
 * What happened to a booking: saved straight onto a trip, opened in the
 * trip form for the person to check and save, or nothing found to use.
 */
export type RouteResult = 'saved' | 'opened' | 'nothing';

/**
 * Sends a booking that has been read (shared screenshots and PDFs, or a
 * forwarded email) to the right place. A ticket for a new flight or stay
 * opens a filled-in new trip; one for a trip already planned goes with it.
 * `inboxId` is passed to the trip form, which clears that email once saved.
 */
export async function routeBooking(
  ctx: RouteContext,
  readings: TicketReading[],
  tickets: Ticket[],
  inboxId?: string,
): Promise<RouteResult> {
  const { data, currentTrip, update, viewTrip } = ctx;
  noteReading(inboxId ? 'email' : 'share', readings);
  // Read by the AI helper: the trip form says so, so the person checks it closely.
  const buses = readings.flatMap((r) => r.buses ?? []);
  const byAI = readings.some((r) => r.ai && hasTripDetails(r.details));
  const from = { ...(inboxId && { inboxId }), ...(byAI && { ai: '1' }), ...(buses.length > 0 && { buses: JSON.stringify(buses) }) };
  // Read them all: the trip form sorts several bookings into the way there
  // and the way home. The first one with a flight or stay decides where they go.
  const all = readings.map((r) => r.details).filter(hasTripDetails);
  const details: TicketDetails = all[0] ?? readings[0]?.details ?? {};
  const problem = all.length > 0 ? undefined : readings.map(readProblem).find(Boolean);
  const text = readings.map((r) => r.text).filter(Boolean).join('\n\n—\n\n') || undefined;
  const detailsParam = JSON.stringify(all.length > 1 ? all : details);

  // A bus or coach ticket goes into the plan beside the flight it's for.
  if (buses.length > 0 && all.length === 0) {
    const tripId = await saveBuses(data, update, buses, tickets, currentTrip, viewTrip);
    if (tripId) {
      viewTrip(tripId);
      router.navigate('/trip');
      return 'saved';
    }
    // Kept with the trip being looked at, if there is one, so it's still there to show the driver.
    const keep = !inboxId && currentTrip && tickets.length > 0;
    if (keep) await update((d) => addTickets(d, currentTrip.id, tickets));
    else if (!inboxId) for (const t of tickets) deletePhoto(t.uri);
    Alert.alert('No flight for that bus', `${NO_FLIGHT_FOR_BUS}${keep ? `\n\nThe ticket is kept with ${currentTrip.name}.` : ''}`);
    return 'nothing';
  }

  // An email with nothing in it to use: say so, and keep it.
  if (inboxId && all.length === 0) {
    Alert.alert(
      'No flight or hotel found',
      problem ?? "StashCall couldn't find a flight or hotel in that email. Try forwarding the airline's own confirmation, or share a screenshot of it.",
    );
    return 'nothing';
  }

  // A hotel booking for a trip already planned: its checkout and pages go
  // with that trip, rather than starting a new one.
  const hotelOnly = all.length > 0 && all.every((d) => d.checkout && !d.departure);
  const hotelTrip = hotelOnly ? hotelTripFor(data.trips, details, data.meId) : undefined;
  if (hotelTrip && byAI) {
    // Read by the AI helper: open that trip's form with the new checkout,
    // so the person checks it before anything changes.
    viewTrip(hotelTrip.id);
    router.push({
      pathname: '/trip/edit',
      params: { tickets: JSON.stringify(tickets), details: detailsParam, ...(text && { text }), ...from },
    });
    return 'opened';
  }
  if (hotelTrip) {
    const checkout = details.checkout!;
    const had = hotelTrip.checkout?.checkout;
    await update((d) => {
      const trips = d.trips.map((t) => (t.id === hotelTrip.id ? withHotelCheckout(t, checkout, d.meId) : t));
      return keepRefs(addTickets(putBuses({ ...d, trips }, buses, hotelTrip), hotelTrip.id, tickets), hotelTrip.id, findBookingRefs(text), d.meId);
    });
    viewTrip(hotelTrip.id);
    router.navigate('/trip');
    const when = `${formatLocalDate(checkout)}, ${checkout.slice(11)}`;
    Alert.alert(
      'Hotel booking added',
      (had && had !== checkout
        ? `Kept with ${hotelTrip.name}. Checkout moved from ${formatLocalDate(had)}, ${had.slice(11)} to ${when}. Change it under Edit trip.`
        : `Kept with ${hotelTrip.name}, with checkout ${when}. Your room check and checkout reminders now follow it.`) + busesSaid(data, buses, hotelTrip),
    );
    return 'saved';
  }

  // The flight home for the current trip, on its own or in the whole
  // round-trip booking: add it to that trip.
  const homeOnly = !details.returnFlight && !details.checkout && !!currentTrip?.flight && isReturnOf(currentTrip.flight, details);
  const fullBooking = !!details.returnFlight && !!details.departure && currentTrip?.flight?.departure === details.departure;
  if (currentTrip?.flight && !currentTrip.returnFlight && (homeOnly || fullBooking)) {
    router.push({
      pathname: '/trip/edit',
      params: { tickets: JSON.stringify(tickets), details: detailsParam, ...(text && { text }), ...from },
    });
    return 'opened';
  }

  // A household member's own flights for this trip: pick whose, then save
  // them on the trip instead of starting a new one.
  if (currentTrip && data.owners.length > 1 && joinsTrip(currentTrip, details)) {
    router.push({
      pathname: '/trip/edit',
      params: { person: 'ask', tickets: JSON.stringify(tickets), details: detailsParam, ...(text && { text }), ...from },
    });
    return 'opened';
  }

  const keepWithCurrent = currentTrip && (hasTripDetails(details) ? sameTrip(currentTrip, details) : !tripIsOver(currentTrip));
  if (!currentTrip || !keepWithCurrent) {
    // A new flight or stay, or nothing current to keep it with: start a
    // new trip, filled in from the booking, for the user to check and save.
    router.push({
      pathname: '/trip/edit',
      params: {
        new: '1',
        tickets: JSON.stringify(tickets),
        details: detailsParam,
        ...(problem && { problem }),
        ...(text && { text }),
        ...from,
      },
    });
    return 'opened';
  }

  if (tickets.length === 0) {
    // Only PDFs, and none could be drawn. Nothing read from them: say why, rather than claim a match.
    if (all.length === 0) {
      Alert.alert('No flight or hotel found', problem ?? "StashCall couldn't find a flight or hotel in that PDF. Share a screenshot of it instead.");
      return 'nothing';
    }
    // They match this trip as it is. Keep their PNRs for check-in.
    await update((d) => keepRefs(putBuses(d, buses, currentTrip), currentTrip.id, findBookingRefs(text), d.meId));
    const said = busesSaid(data, buses, currentTrip);
    Alert.alert('Already in your trip', said ? `That booking matches ${currentTrip.name}.${said}` : `That booking matches ${currentTrip.name}, so nothing needed changing.`);
    return 'saved';
  }
  await update((d) => keepRefs(addTickets(putBuses(d, buses, currentTrip), currentTrip.id, tickets), currentTrip.id, findBookingRefs(text), d.meId));
  viewTrip(currentTrip.id);
  router.navigate('/trip');
  Alert.alert(
    tickets.length === 1 ? 'Ticket saved' : `${tickets.length} tickets saved`,
    `Kept with ${currentTrip.name}. It's on the Trip tab, and on Today too.${busesSaid(data, buses, currentTrip)}`,
  );
  return 'saved';
}
