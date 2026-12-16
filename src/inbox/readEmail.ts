import type { SupabaseClient } from '@supabase/supabase-js';
import { Directory, File, Paths } from 'expo-file-system';

import { detailsFromBookings } from '../domain/reservations';
import { hasTripDetails, parseTicketText } from '../domain/ticketParse';
import type { Ticket } from '../domain/types';
import { keepTicket } from '../storage/photos';
import { newId } from '../storage/store';
import { pdfPages } from '../tickets/PdfPages';
import { readPdfTicket, readTicket, type TicketReading } from '../tickets/readTicket';
import { readWithAI } from './aiRead';
import { attachmentLink, type InboxEmail } from './api';

function downloads(): Directory {
  const dir = new Directory(Paths.cache, 'inbox');
  if (!dir.exists) dir.create({ intermediates: true });
  return dir;
}

async function download(sb: SupabaseClient, path: string, name: string): Promise<File | undefined> {
  try {
    const link = await attachmentLink(sb, path);
    if (!link) return undefined;
    const dest = new File(downloads(), `${Date.now().toString(36)}-${name}`);
    if (dest.exists) dest.delete();
    return await File.downloadFileAsync(link, dest);
  } catch {
    return undefined;
  }
}

/**
 * Reads a forwarded email: the booking the sender marked up for mail apps
 * if there is one, else the way a shared ticket is read: its PDF and
 * picture attachments first, kept with the trip as pictures, then the
 * email's own words if the attachments had no flight or stay in them.
 */
export async function readEmail(
  sb: SupabaseClient,
  email: InboxEmail,
): Promise<{ readings: TicketReading[]; tickets: Ticket[]; missing: number }> {
  const readings: TicketReading[] = [];
  const tickets: Ticket[] = [];
  // Attachments that couldn't be fetched: the email must stay for another try.
  let missing = 0;
  // The sender's own marked-up booking, when there is one, beats reading text.
  const marked = detailsFromBookings(email.bookings);
  if (marked) readings.push({ details: marked, blocks: email.bookings.length, text: email.body });
  const keep = (uri: string) => tickets.push({ id: newId(), uri, addedAt: new Date().toISOString() });

  for (const a of email.attachments) {
    const file = await download(sb, a.path, a.name);
    if (!file) {
      missing++;
      continue;
    }
    // Attachments are always kept as pictures for the gate; they're only
    // read when the email had no marked-up booking.
    if (a.type === 'application/pdf') {
      if (!marked) readings.push(await readPdfTicket(file.uri));
      for (const uri of await pdfPages(file.uri)) keep(uri);
    } else {
      const uri = await keepTicket(file.uri);
      keep(uri);
      if (!marked) readings.push(await readTicket(uri));
    }
    try {
      file.delete();
    } catch {
      // Only the cache: the phone clears it in time.
    }
  }

  if (!readings.some((r) => hasTripDetails(r.details)) && email.body.trim()) {
    const lines = email.body.split('\n').filter((l) => l.trim());
    readings.unshift({ details: parseTicketText(lines), blocks: lines.length, text: email.body });
  }

  // Still nothing: as a last try, the AI helper reads the email and its PDFs' text.
  if (!readings.some((r) => hasTripDetails(r.details))) {
    const text = [email.subject, ...new Set(readings.map((r) => r.text).filter(Boolean))].filter(Boolean).join('\n\n');
    const ai = await readWithAI(sb, text);
    if (ai) readings.unshift(ai);
  }
  return { readings, tickets, missing };
}
