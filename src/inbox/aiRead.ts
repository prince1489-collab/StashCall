import type { SupabaseClient } from '@supabase/supabase-js';

import { detailsFromBookings, type Booking } from '../domain/reservations';
import type { TicketReading } from '../tickets/readTicket';

/** Set once the AI helper is found not set up, so this run doesn't keep asking. */
let off = false;

/**
 * Asks StashCall's AI helper (supabase/functions/read-booking) to read a
 * booking the app's own rules couldn't follow. Only called when nothing
 * else found a flight or stay; the person still checks the trip form.
 * Undefined when it isn't set up, fails, or finds nothing either.
 */
export async function readWithAI(sb: SupabaseClient, text: string): Promise<TicketReading | undefined> {
  if (off || !text.trim()) return undefined;
  try {
    const { data, error } = await sb.functions.invoke('read-booking', { body: { text } });
    if (error) {
      // Not deployed (404) or no key saved yet (503): stop asking until the app restarts.
      const status = (error as { context?: { status?: number } }).context?.status;
      if (status === 404 || status === 503) off = true;
      return undefined;
    }
    const bookings = (data as { bookings?: Booking[] } | null)?.bookings;
    const details = Array.isArray(bookings) ? detailsFromBookings(bookings) : undefined;
    return details ? { details, blocks: bookings!.length, text, ai: true } : undefined;
  } catch {
    return undefined;
  }
}
