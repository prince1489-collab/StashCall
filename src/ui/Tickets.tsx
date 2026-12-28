import { useState } from 'react';
import { Alert, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { addTickets, removeTicket } from '../domain/tickets';
import type { Ticket, Trip } from '../domain/types';
import { NO_FLIGHT_FOR_BUS, saveBuses } from '../share/busTickets';
import { useAppData } from '../state/AppData';
import { deletePhoto, pickTicketPdfs, pickTickets } from '../storage/photos';
import { newId } from '../storage/store';
import { pdfPages } from '../tickets/PdfPages';
import { readPdfTicket, readTicket, type TicketReading } from '../tickets/readTicket';
import { PhotoViewer } from './PhotoViewer';
import { colors, fonts, space } from './theme';

/**
 * The trip's ticket screenshots: a row of thumbnails, tap one to see it full
 * screen. `compact` hides the add button and the hint, for the Today tab.
 */
export function Tickets({ trip, compact = false }: { trip: Trip; compact?: boolean }) {
  const { data, update, viewTrip } = useAppData();
  const [reading, setReading] = useState(false);
  const [open, setOpen] = useState<Ticket | null>(null);
  const tickets = trip.tickets ?? [];
  if (compact && tickets.length === 0) return null;

  const kept = (uris: string[]): Ticket[] => uris.map((uri) => ({ id: newId(), uri, addedAt: new Date().toISOString() }));

  /** Kept straight away, then read: a bus ticket goes into the plan beside its flight. */
  const keepAndRead = async (tickets: Ticket[], read: () => Promise<TicketReading[]>) => {
    if (tickets.length > 0) await update((d) => addTickets(d, trip.id, tickets));
    setReading(true);
    try {
      const buses = (await read()).flatMap((r) => r.buses ?? []);
      if (buses.length > 0 && !(await saveBuses(data, update, buses, [], trip, viewTrip)))
        Alert.alert('Ticket kept, but not in the plan', NO_FLIGHT_FOR_BUS);
    } finally {
      setReading(false);
    }
  };

  const addPhotos = async () => {
    const uris = await pickTickets();
    if (uris.length === 0) return;
    await keepAndRead(kept(uris), async () => {
      const out = [];
      for (const uri of uris) out.push(await readTicket(uri));
      return out;
    });
  };

  const addPdfs = async () => {
    const paths = await pickTicketPdfs().catch(() => []);
    if (paths.length === 0) return;
    const pages: string[] = [];
    for (const path of paths) pages.push(...(await pdfPages(path)));
    await keepAndRead(kept(pages), async () => {
      const out = [];
      for (const path of paths) out.push(await readPdfTicket(path));
      return out;
    });
  };

  const add = () =>
    Alert.alert('Add a ticket', 'It opens here without signal. A bus or coach ticket goes into your plan too.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'PDF', onPress: () => void addPdfs() },
      { text: 'Photos', onPress: () => void addPhotos() },
    ]);

  const remove = (t: Ticket) =>
    Alert.alert('Remove this ticket?', 'The screenshot is deleted from StashCall. Your gallery keeps its copy.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          setOpen(null);
          deletePhoto(t.uri);
          await update((d) => removeTicket(d, trip.id, t.id));
        },
      },
    ]);

  return (
    <View style={styles.box}>
      <View style={styles.header}>
        <Text style={styles.title}>Tickets</Text>
        {!compact ? (
          <Text style={styles.link} onPress={reading ? undefined : add} accessibilityRole="button">
            {reading ? 'Reading…' : 'Add'}
          </Text>
        ) : null}
      </View>
      {tickets.length === 0 ? (
        <Text style={styles.hint}>
          Bookings for everyone on the trip. Add a screenshot or share one in.
        </Text>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
          {tickets.map((t) => (
            t.uri ? (
              <Pressable key={t.id} onPress={() => setOpen(t)} accessibilityRole="imagebutton" accessibilityLabel="Ticket">
                <Image source={{ uri: t.uri }} style={styles.thumb} />
              </Pressable>
            ) : (
              // Added on another family phone; the screenshot is still on its way.
              <View key={t.id} style={[styles.thumb, styles.waiting]} accessibilityLabel="Ticket on its way">
                <Text style={styles.waitingText}>On its way</Text>
              </View>
            )
          ))}
        </ScrollView>
      )}

      <PhotoViewer
        photos={tickets.filter((t) => t.uri)}
        openId={open?.id ?? null}
        onClose={() => setOpen(null)}
        onRemove={remove}
        label="Ticket"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  waiting: { alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accentSoft },
  waitingText: { fontSize: 12, color: colors.muted, textAlign: 'center' },
  box: {
    backgroundColor: colors.card,
    borderRadius: 12,
    padding: space.l,
    marginVertical: space.s,
  },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { fontSize: 16, fontFamily: fonts.bold, color: colors.text },
  link: { fontSize: 16, color: colors.accent, fontWeight: '600' },
  hint: { fontSize: 14, color: colors.muted, marginTop: space.xs, lineHeight: 20 },
  row: { gap: space.m, marginTop: space.m },
  thumb: { width: 72, height: 120, borderRadius: 8, backgroundColor: colors.bg },
});
