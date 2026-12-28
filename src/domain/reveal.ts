import { AIRPORTS } from './airports';
import { DEFAULTS } from './defaults';
import { instantToZoned } from './time';
import type { TimelineStep, Trip } from './types';

/** How a leave time was worked out, last thing first: "Take-off 21:40", "At the airport 18:40 · 3 h early". */
export interface RevealRow {
  time: string;
  label: string;
  why?: string;
}

export interface Reveal {
  /** "Leave home at", "Leave for the airport at", "Check the room at". */
  lead: string;
  time: string;
  /** The day it's on, as local wall-clock time. */
  day: string;
  rows: RevealRow[];
}

const span = (m: number) => {
  const h = Math.floor(m / 60);
  const r = m % 60;
  return h === 0 ? `${r} min` : r === 0 ? `${h} h` : `${h} h ${r} min`;
};

/**
 * What a new trip shows the moment it's saved: the one time that matters,
 * and the sums behind it, so it can be trusted. The first leave time still
 * to come, else the first thing in the plan.
 */
export function reveal(trip: Pick<Trip, 'flight' | 'returnFlight' | 'stops'>, steps: TimelineStep[], now: Date): Reveal | undefined {
  const ahead = steps.filter((s) => s.at.getTime() > now.getTime());
  const leave = ahead.find((s) => s.kind === 'leave' || s.kind === 'stopLeave' || s.kind === 'returnLeave');
  if (!leave || leave.train) {
    const first = ahead.find((s) => s.notify) ?? ahead[0];
    return first && { lead: first.title, time: first.localTime, day: instantToZoned(first.at, first.timeZone), rows: [] };
  }
  const leg = leave.kind === 'leave' ? trip.flight : leave.kind === 'returnLeave' ? trip.returnFlight : trip.stops?.find((s) => s.id === leave.stop)?.flight;
  if (!leg) return undefined;
  const at = (kinds: string[]) => steps.find((s) => kinds.includes(s.kind) && s.stop === leave.stop && !!s.home === !!leave.home)?.localTime ?? '';
  const city = leg.airport ? (AIRPORTS[leg.airport]?.city ?? leg.airport) : undefined;
  const ready = leg.getReadyMinutes;
  return {
    lead: leave.kind === 'leave' ? 'Leave home at' : 'Leave for the airport at',
    time: leave.localTime,
    day: instantToZoned(leave.at, leave.timeZone),
    rows: [
      { time: at(['takeoff', 'stopTakeoff', 'returnTakeoff']), label: city ? `Take-off from ${city}` : 'Take-off' },
      { time: at(['airport', 'stopAirport', 'returnAirport']), label: 'At the airport', ...(!leg.busTo && { why: `${span(leg.bufferMinutes)} early` }) },
      ...(leg.busTo ? [{ time: leg.busTo.departure.slice(11), label: 'Bus to the airport' }] : []),
      { time: leave.localTime, label: 'Leave', why: leg.busTo ? 'time to get to the stop, and 15 min there' : `${span(leg.travelMinutes)} to get there` },
      {
        time: at(['wake', 'stopWake', 'returnWake']),
        label: 'Get ready',
        why: ready === DEFAULTS.getReadyMinutesWithChildren ? `${span(ready)}, with children to get out of the door` : span(ready),
      },
    ],
  };
}
