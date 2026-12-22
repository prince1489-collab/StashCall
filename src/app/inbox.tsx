import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Alert, Linking, Platform, Pressable, RefreshControl, ScrollView, Share, StyleSheet, Text, View } from 'react-native';

import { updatePerson } from '../domain/people';
import type { InboxEmail } from '../inbox/api';
import { forwardingConfirmation } from '../inbox/confirmation';
import { useInbox } from '../inbox/InboxProvider';
import { readEmail } from '../inbox/readEmail';
import { routeBooking } from '../share/routeBooking';
import { useAppData } from '../state/AppData';
import { supabase } from '../sync/client';
import { useSync } from '../sync/SyncProvider';
import { PrimaryButton } from '../ui/Form';
import { colors, fonts, space } from '../ui/theme';

/** "Today, 09:41", "Yesterday, 18:02" or "3 Dec, 07:15", in the phone's time. */
function received(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  const days = Math.round((new Date(now.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 864e5);
  if (days === 0) return `Today, ${time}`;
  if (days === 1) return `Yesterday, ${time}`;
  return `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${time}`;
}

/**
 * Forwarded booking emails: the household's own address to forward to, and
 * the emails waiting to be added. Each one is read like a shared ticket and
 * opens in the trip form to check before it's saved.
 */
export default function Inbox() {
  const ctx = useAppData();
  const sync = useSync();
  const inbox = useInbox();
  const [busyId, setBusyId] = useState<string>();
  const [starting, setStarting] = useState(false);
  const [filterTip, setFilterTip] = useState(false);
  const [openId, setOpenId] = useState<string>();

  const start = async () => {
    setStarting(true);
    try {
      await sync.create();
      const me = ctx.data.meId;
      if (me) await ctx.update((d) => ({ ...updatePerson(d, me, { ownPhone: true }), meId: me }));
    } catch {
      Alert.alert("That didn't work", 'Check your connection and try again.');
    } finally {
      setStarting(false);
    }
  };

  const share = () =>
    inbox.address &&
    Share.share({
      message: `Forward flight and hotel booking emails to ${inbox.address} and they'll show up in StashCall to check and add.`,
    }).catch(() => {});

  const add = async (email: InboxEmail) => {
    const sb = supabase();
    if (!sb) return;
    setBusyId(email.id);
    try {
      const { readings, tickets, missing } = await readEmail(sb, email);
      if (missing > 0) {
        // Never add half an email: the clearing that follows would lose the missing file.
        Alert.alert("Couldn't fetch the attachments", 'Check your connection and try again. The email is kept until then.');
        return;
      }
      const result = await routeBooking(ctx, readings, tickets, email.id);
      // Saved straight onto a trip: done with the email. The trip form clears it when saved.
      if (result === 'saved') await inbox.remove(email);
    } finally {
      setBusyId(undefined);
    }
  };

  const clear = (email: InboxEmail) =>
    Alert.alert('Delete this email?', 'It is removed from StashCall on every phone. Your own copy stays in your mailbox.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void inbox.remove(email) },
    ]);

  if (!inbox.setUp || sync.status === 'not-set-up') {
    return (
      <View style={styles.container}>
        <Text style={styles.lead}>Forwarding booking emails isn't switched on in this build yet.</Text>
      </View>
    );
  }

  if (!sync.householdId) {
    return (
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.lead}>
          Forward airline and hotel emails to your own StashCall address, and they show up here to check and add to a trip.
        </Text>
        <Text style={styles.note}>
          Your address belongs to your household, so anyone you share trips with can add the bookings too. If someone in your
          family already uses StashCall, join them on the Family screen first.
        </Text>
        <PrimaryButton label="Get my forwarding address" onPress={() => void start()} disabled={starting} />
        <Text style={styles.link} onPress={() => router.push('/family')} accessibilityRole="button">
          Join my family instead
        </Text>
        {starting ? <ActivityIndicator color={colors.accent} /> : null}
      </ScrollView>
    );
  }

  return (
    <ScrollView
      contentContainerStyle={styles.container}
      refreshControl={<RefreshControl refreshing={inbox.loading} onRefresh={() => void inbox.refresh()} tintColor={colors.accent} />}
    >
      <View style={styles.addressCard}>
        <Text style={styles.addressLabel}>Forward bookings to</Text>
        {inbox.address ? (
          <Text style={styles.address} selectable>
            {inbox.address}
          </Text>
        ) : (
          <ActivityIndicator color="#fff" />
        )}
        <Text style={styles.addressNote}>Press and hold to copy. Your household's own address: keep it to yourselves.</Text>
      </View>
      {inbox.address ? <PrimaryButton label="Send the address to myself" onPress={() => void share()} /> : null}
      {inbox.address ? (
        <Text style={styles.link} onPress={() => setFilterTip((v) => !v)} accessibilityRole="button">
          {filterTip ? 'Hide' : 'Forward airline emails automatically'}
        </Text>
      ) : null}
      {filterTip && inbox.address ? (
        <View style={styles.tip}>
          <Text style={styles.note}>
            In Gmail on a computer, first add your StashCall address under Settings, Forwarding. Gmail sends a confirmation
            code, which shows up in this list with the code to type in. Then search for the line below, choose Create filter, tick Forward it to and
            pick your StashCall address. New bookings then arrive here by themselves.
          </Text>
          <Text style={styles.filter} selectable>
            {GMAIL_FILTER}
          </Text>
        </View>
      ) : null}

      <Text style={styles.heading}>{inbox.emails.length > 0 ? 'To check' : 'Nothing waiting'}</Text>
      {inbox.emails.length === 0 ? (
        <Text style={styles.note}>
          Forward a booking email, then pull down here. It usually arrives within a minute. Emails are kept for 30 days.
        </Text>
      ) : null}

      {inbox.emails.map((e) => {
        const confirm = forwardingConfirmation(e);
        return (
          <View key={e.id} style={styles.card}>
            <Text style={styles.subject} numberOfLines={2}>
              {e.subject || '(no subject)'}
            </Text>
            <Text style={styles.meta} numberOfLines={1}>
              {[e.sender, received(e.receivedAt)].filter(Boolean).join(' · ')}
            </Text>
            {e.attachments.length > 0 ? (
              <Text style={styles.meta} numberOfLines={1}>
                📎 {e.attachments.map((a) => a.name.replace(/^\d+-/, '')).join(', ')}
              </Text>
            ) : null}
            {confirm ? (
              <View style={styles.tip}>
                <Text style={styles.note}>Gmail's forwarding confirmation. Type this code in Gmail, or open the link.</Text>
                {confirm.code ? (
                  <Text style={styles.code} selectable>
                    {confirm.code}
                  </Text>
                ) : null}
                {confirm.link ? (
                  <Text style={styles.link} onPress={() => void Linking.openURL(confirm.link!)} accessibilityRole="link">
                    Open the confirmation link
                  </Text>
                ) : null}
              </View>
            ) : openId === e.id ? (
              <Text style={styles.body} selectable>
                {e.body.trim().slice(0, 4000) || '(no text)'}
              </Text>
            ) : null}
            <View style={styles.actions}>
              {confirm ? null : (
                <Pressable
                  style={[styles.addButton, busyId === e.id && { opacity: 0.6 }]}
                  onPress={() => void add(e)}
                  disabled={!!busyId}
                  accessibilityRole="button"
                >
                  {busyId === e.id ? <ActivityIndicator color="#fff" /> : <Text style={styles.addText}>Add to StashCall</Text>}
                </Pressable>
              )}
              {confirm ? null : (
                <Text style={styles.show} onPress={() => setOpenId(openId === e.id ? undefined : e.id)} accessibilityRole="button">
                  {openId === e.id ? 'Hide' : 'Show'}
                </Text>
              )}
              <Text style={styles.delete} onPress={() => clear(e)} accessibilityRole="button">
                Delete
              </Text>
            </View>
          </View>
        );
      })}
    </ScrollView>
  );
}

/** Airline and travel-site senders, for a Gmail filter that forwards bookings. */
const GMAIL_FILTER =
  'from:(goindigo.in OR akasaair.com OR airindia.com OR airindiaexpress.com OR spicejet.com OR allianceair.in OR makemytrip.com OR cleartrip.com OR ixigo.com OR easemytrip.com OR goibibo.com OR yatra.com)';

const styles = StyleSheet.create({
  container: { padding: space.l, paddingBottom: 48, gap: space.m },
  lead: { fontSize: 15, color: colors.muted, lineHeight: 21 },
  tip: { backgroundColor: colors.accentSoft, borderRadius: 12, padding: space.m, gap: space.s },
  filter: { fontSize: 13, color: colors.text, fontFamily: Platform.OS === 'android' ? 'monospace' : 'Menlo' },
  note: { fontSize: 13, color: colors.muted, lineHeight: 19 },
  code: { fontSize: 24, letterSpacing: 4, color: colors.text, fontFamily: fonts.bold },
  body: { fontSize: 13, color: colors.text, lineHeight: 19 },
  link: { fontSize: 16, color: colors.accent, fontWeight: '600', paddingVertical: space.s },
  heading: { fontSize: 18, fontFamily: fonts.bold, color: colors.text, marginTop: space.s },
  addressCard: { backgroundColor: colors.accent, borderRadius: 20, padding: space.xl, gap: space.s, alignItems: 'center' },
  addressLabel: { color: colors.onAccentMuted, fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.8 },
  address: { color: '#fff', fontSize: 16, fontFamily: fonts.bold, textAlign: 'center' },
  addressNote: { color: colors.onAccentMuted, fontSize: 12, textAlign: 'center' },
  card: { backgroundColor: colors.card, borderRadius: 16, padding: space.l, gap: space.xs, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  subject: { fontSize: 16, fontWeight: '600', color: colors.text },
  meta: { fontSize: 13, color: colors.muted },
  actions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: space.s },
  addButton: { backgroundColor: colors.accent, borderRadius: 999, paddingHorizontal: space.l, paddingVertical: 10, minWidth: 150, alignItems: 'center' },
  addText: { color: '#fff', fontWeight: '600', fontSize: 15 },
  delete: { color: colors.danger, fontSize: 15, fontWeight: '600', padding: space.s },
  show: { color: colors.accent, fontSize: 15, fontWeight: '600', padding: space.s },
});
