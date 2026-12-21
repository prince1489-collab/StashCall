import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, TextInput } from 'react-native';

import { cleanCode } from '../domain/follow';
import type { FollowedTrip } from '../domain/follow';
import { fetchFollowed } from '../follow/api';
import { useReminders } from '../reminders/Reminders';
import { useAppData } from '../state/AppData';
import { PrimaryButton, Section, SwitchRow } from '../ui/Form';
import { colors, fonts, space } from '../ui/theme';

/**
 * Follow someone else's trip with the code they sent: their flights, live
 * status and updates, without joining their family. Opened from the trip
 * list, or from a stashcall://follow?code= link.
 */
export default function Follow() {
  const { data, update } = useAppData();
  const { askPermission } = useReminders();
  const params = useLocalSearchParams<{ code?: string }>();
  const [code, setCode] = useState(params.code ?? '');
  const [pickup, setPickup] = useState(true);
  const [busy, setBusy] = useState(false);

  const follow = async () => {
    const c = cleanCode(code);
    const had = data.following?.find((f) => f.code === c);
    if (had && !had.gone) {
      router.replace({ pathname: '/followed', params: { code: c } });
      return;
    }
    setBusy(true);
    try {
      const got = await fetchFollowed(c);
      if (got === undefined) {
        Alert.alert("Can't reach StashCall", 'Check your connection and try again.');
        return;
      }
      if (got === 'gone') {
        Alert.alert('Code not found', 'Check the code and try again. It has 8 letters and numbers. They may also have stopped sharing.');
        return;
      }
      const entry: FollowedTrip = { code: c, trip: got.trip, people: got.people, fetchedAt: new Date().toISOString(), pickup };
      await update((d) => ({ ...d, following: [...(d.following ?? []).filter((f) => f.code !== c), entry] }));
      // Updates and the leave alarm are notifications: ask now, while it's clear why.
      const perm = await askPermission().catch(() => 'denied' as const);
      if (perm !== 'granted')
        Alert.alert(
          'Notifications are off',
          "You'll see their updates when you open StashCall, but no alerts or leave-home alarm. Turn on notifications for StashCall in your phone's settings.",
        );
      router.replace({ pathname: '/followed', params: { code: c } });
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <Text style={styles.lead}>
        Enter the code someone sent you to follow their trip: their flights, live flight status, and updates like
        "Through security" and "Landed". You don't join their family, and they don't see your trips.
      </Text>
      <Section title="Follow code">
        <TextInput
          value={code}
          onChangeText={setCode}
          placeholder="8-letter code"
          placeholderTextColor={colors.muted}
          autoCapitalize="characters"
          autoCorrect={false}
          style={styles.input}
          accessibilityLabel="Follow code"
        />
      </Section>
      <Section>
        <SwitchRow
          label="I'm collecting them at the airport"
          hint="An alarm when to leave home, from their live landing time and traffic"
          value={pickup}
          onChange={setPickup}
        />
      </Section>
      <PrimaryButton label="Follow" onPress={() => void follow()} disabled={busy || cleanCode(code).length < 6} />
      {busy ? <ActivityIndicator color={colors.accent} /> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: space.l, paddingBottom: 48, gap: space.m },
  lead: { fontSize: 15, color: colors.muted, lineHeight: 21 },
  input: { fontSize: 20, color: colors.text, padding: space.l, letterSpacing: 3, fontFamily: fonts.bold },
});
