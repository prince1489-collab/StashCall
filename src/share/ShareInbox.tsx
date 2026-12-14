import { useShareIntentContext } from 'expo-share-intent';
import { useEffect } from 'react';
import { Alert } from 'react-native';

import type { Ticket } from '../domain/types';
import { useAppData } from '../state/AppData';
import { keepTicket } from '../storage/photos';
import { newId } from '../storage/store';
import { pdfPages } from '../tickets/PdfPages';
import { readPdfTicket, readTicket } from '../tickets/readTicket';
import { routeBooking } from './routeBooking';

/**
 * Receives images and PDFs shared to StashCall from another app (Gallery,
 * WhatsApp, Gmail, an airline app). Each is read on the phone: a ticket for a new flight or
 * stay opens a filled-in new trip; otherwise the images are kept with the
 * current trip. Renders nothing.
 */
export function ShareInbox() {
  const { hasShareIntent, shareIntent, resetShareIntent } = useShareIntentContext();
  const { ready, currentTrip, update, data, viewTrip } = useAppData();

  useEffect(() => {
    if (!ready || !hasShareIntent) return;
    const files = shareIntent.files ?? [];
    const images = files.filter((f) => f.mimeType?.startsWith('image/'));
    // A PDF fills in the trip from its own text, and its first pages are
    // kept with the tickets as pictures, which open at the gate without signal.
    const pdfs = files.filter((f) => f.mimeType === 'application/pdf' || /\.pdf$/i.test(f.fileName ?? f.path ?? ''));
    resetShareIntent();

    if (images.length === 0 && pdfs.length === 0) {
      Alert.alert('Share a ticket', 'StashCall reads screenshots and PDFs of tickets and bookings. Share one of those instead.');
      return;
    }

    (async () => {
      const kept: Ticket[] = [];
      for (const f of images) {
        try {
          kept.push({ id: newId(), uri: await keepTicket(f.path), addedAt: new Date().toISOString() });
        } catch {
          // Skip a file we couldn't read; keep the rest.
        }
      }
      if (kept.length === 0 && pdfs.length === 0) {
        Alert.alert("Couldn't save that", 'Try again, or add the screenshot from the Trip tab.');
        return;
      }

      const readings = [];
      for (const f of pdfs) readings.push(await readPdfTicket(f.path));
      for (const t of kept) readings.push(await readTicket(t.uri));
      // Each PDF's first pages, drawn as pictures and kept with the tickets
      // (not read again: its own text was read above).
      const pages: Ticket[] = [];
      for (const f of pdfs) for (const uri of await pdfPages(f.path)) pages.push({ id: newId(), uri, addedAt: new Date().toISOString() });
      await routeBooking({ data, currentTrip, update, viewTrip }, readings, [...kept, ...pages]);
    })();
  }, [ready, hasShareIntent, shareIntent, resetShareIntent, currentTrip, update, data, viewTrip]);

  return null;
}
