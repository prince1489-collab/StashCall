import { router } from 'expo-router';
import { Alert } from 'react-native';

import { addBuses, describeBus } from '../domain/bus';
import { myTrips, plannedTrips } from '../domain/people';
import { addTickets } from '../domain/tickets';
import type { BusLeg, Ticket, Trip } from '../domain/types';
import type { AppData } from '../storage/store';

/** The trips a bus could be for, the one being looked at first. */
function candidates(data: AppData, first?: Trip): Trip[] {
  const all = [...myTrips(data), ...plannedTrips(data)];
  const now = first && all.find((t) => t.id === first.id);
  return now ? [now, ...all.filter((t) => t !== now)] : all;
}

/** The data with these buses beside the flights they go with. */
export function putBuses(data: AppData, buses: BusLeg[], first?: Trip): AppData {
  if (buses.length === 0) return data;
  const next = addBuses(candidates(data, first), data.meId, buses).trips;
  return { ...data, trips: data.trips.map((t) => next.find((x) => x.id === t.id) ?? t) };
}

/** What `putBuses` did, for the message about the booking they came with. Empty with no buses. */
export function busesSaid(data: AppData, buses: BusLeg[], first?: Trip): string {
  const { added, left } = addBuses(candidates(data, first), data.meId, buses);
  return [
    added.length > 0 && `\n\nAlso in your plan: the ${added.map((a) => describeBus(a.bus)).join(' and the ')}.`,
    left.length > 0 && `\n\nNot in your plan: the ${left.map(describeBus).join(' and the ')}. ${NO_FLIGHT_FOR_BUS}`,
  ].filter(Boolean).join('');
}

/**
 * Puts the buses on a ticket into the plan, beside the flights they go
 * with, and keeps the ticket on that trip. Says what it did. False when
 * none fits a flight.
 */
export async function saveBuses(
  data: AppData,
  update: (fn: (d: AppData) => AppData) => Promise<void>,
  buses: BusLeg[],
  tickets: Ticket[],
  first: Trip | undefined,
  viewTrip: (id: string) => void,
): Promise<string | undefined> {
  const planned = addBuses(candidates(data, first), data.meId, buses);
  if (planned.added.length === 0) return undefined;
  const tripId = planned.added[0].tripId;
  // Worked out again on the trips as they are now.
  await update((d) => addTickets(putBuses(d, buses, first), tripId, tickets));
  const name = data.trips.find((t) => t.id === tripId)?.name ?? 'your trip';
  const lines = planned.added.map((a) => `${describeBus(a.bus)}, ${a.fit.way === 'from' ? 'after you land' : 'to get you to your flight'}.`);
  if (planned.left.length > 0) lines.push(`${planned.left.map(describeBus).join(' and ')} doesn't fit any flight, so it's only on the ticket.`);
  Alert.alert(planned.added.length === 1 ? 'Bus added to your plan' : 'Buses added to your plan', `${name}: ${lines.join('\n')}\n\nCheck the times against your ticket.`, [
    { text: 'Change', onPress: () => {
      viewTrip(tripId);
      router.push('/trip/edit');
    } },
    { text: 'OK', style: 'cancel' },
  ]);
  return tripId;
}

/** Why a bus isn't in the plan, and what to do. */
export const NO_FLIGHT_FOR_BUS =
  "No flight on your trips lands just before that bus, or takes off just after it. Check the flight has its landing time under Edit trip, then add the ticket again.";
