import { AIRPORTS } from './airports';
import { tripSpan } from './trips';
import type { Place } from './places';
import type { Trip } from './types';

/**
 * Gentle prompts to save the two pins that make travel day smoother: home
 * (live traffic to the airport, Uber pickup at the door, a map link for
 * the driver) and where the trip stays (the ride from the airport goes
 * straight there). Shown on Today in the fortnight before a trip, until
 * saved or waved away with "Not now".
 */

export interface PinPrompt {
  /** "home", "stay:<trip id>" or "stay:<trip id>:<stop id>": also what "Not now" remembers. */
  key: string;
  kind: 'home' | 'stay';
  /** A further stop's hotel, on a multi-stop trip. */
  stop?: string;
  title: string;
  text: string;
}

/** How soon before a trip the prompts appear. */
const AHEAD_DAYS = 14;

export function pinPrompts(
  trip: Trip,
  prefs: { home?: Place; pinPromptsDismissed?: string[] },
  now: Date,
): PinPrompt[] {
  const span = tripSpan(trip);
  if (!span || span.start.getTime() - now.getTime() > AHEAD_DAYS * 86400_000 || span.end.getTime() < now.getTime()) return [];
  const dismissed = prefs.pinPromptsDismissed ?? [];
  const out: PinPrompt[] = [];
  // Home matters for leaving on the way out, and for the ride back at the end.
  if (!prefs.home && (trip.flight?.airport || trip.returnFlight?.lands) && !dismissed.includes('home')) {
    out.push({
      key: 'home',
      kind: 'home',
      title: 'Save your home pin',
      text: 'Then StashCall checks live traffic to the airport, Uber picks you up at your door, and your driver gets a map link.',
    });
  }
  // Somewhere to stay: a hotel checkout, or a flight home from the place you went.
  const staying = !!trip.checkout || !!(trip.flight && trip.returnFlight);
  const key = `stay:${trip.id}`;
  if (staying && !trip.stay && !dismissed.includes(key)) {
    const code = trip.flight?.destination;
    const city = code ? (AIRPORTS[code]?.city ?? code) : undefined;
    const hotel = trip.checkout?.hotelName?.trim();
    out.push({
      key,
      kind: 'stay',
      title: hotel ? `Add ${hotel}'s pin` : city ? `Where are you staying in ${city}?` : 'Where are you staying?',
      text: 'Add its pin, and the ride from the airport goes straight there, with a live drive time after you land.',
    });
  }
  // Each further stop's hotel, on a multi-stop trip.
  for (const s of trip.stops ?? []) {
    const k = `stay:${trip.id}:${s.id}`;
    if (s.stay || dismissed.includes(k)) continue;
    const code = s.flight?.destination;
    const place = code ? (AIRPORTS[code]?.city ?? code) : undefined;
    const name = s.checkout?.hotelName?.trim();
    out.push({
      key: k,
      kind: 'stay',
      stop: s.id,
      title: name ? `Add ${name}'s pin` : place ? `Where are you staying in ${place}?` : 'Where are you staying next?',
      text: 'Add its pin, and the rides to and from that hotel go straight there.',
    });
  }
  return out;
}
