import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { looksLikeEmail, tidyCode } from '../sync/backup';
import { useSync } from '../sync/SyncProvider';
import { PrimaryButton, Section } from '../ui/Form';
import { colors, fonts, space } from '../ui/theme';

type Mode = 'backup' | 'restore';

/**
 * Backup and new phone: add an email so trips survive a lost or new phone,
 * or bring a backup to this phone. A code is emailed each time; there's no
 * password to remember.
 */
export default function Backup() {
  const sync = useSync();
  const { mode: wanted } = useLocalSearchParams<{ mode?: string }>();
  const [mode, setMode] = useState<Mode>(wanted === 'restore' ? 'restore' : 'backup');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sentTo, setSentTo] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      const message = (e as { message?: unknown } | null)?.message;
      Alert.alert("That didn't work", typeof message === 'string' && message ? message : 'Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  const send = () =>
    run(async () => {
      if (mode === 'backup') await sync.sendBackupCode(email);
      else await sync.sendRestoreCode(email);
      setSentTo(email.trim());
      setCode('');
    });

  const confirm = () =>
    run(async () => {
      if (!sentTo) return;
      if (mode === 'backup') {
        await sync.confirmBackup(sentTo, code);
        setSentTo(undefined);
      } else {
        await sync.restore(sentTo, code);
        setSentTo(undefined);
        Alert.alert('Trips restored', 'Your trips are on this phone again. Reminders are set up as they arrive.', [
          { text: 'OK', onPress: () => router.replace('/') },
        ]);
      }
    });

  if (sync.status === 'not-set-up') {
    return (
      <View style={styles.container}>
        <Text style={styles.lead}>Backup isn't switched on in this build yet.</Text>
      </View>
    );
  }

  const toRestore = () => {
    setMode('restore');
    setSentTo(undefined);
    setCode('');
  };

  // The account keeps its email after "Stop sharing", but nothing is backed
  // up until this phone has a household again.
  if (sync.backupEmail && !sync.householdId && mode === 'backup' && !sentTo) {
    return (
      <ScrollView contentContainerStyle={styles.container}>
        <View style={styles.card}>
          <Text style={styles.cardLabel}>Backup is off</Text>
          <Text style={styles.cardEmail} selectable>
            {sync.backupEmail}
          </Text>
          <Text style={styles.cardNote}>It stopped when you stopped sharing on this phone.</Text>
        </View>
        <PrimaryButton
          label="Turn backup back on"
          onPress={() =>
            run(async () => {
              await sync.create();
            })
          }
          disabled={busy}
        />
        <Text style={styles.link} onPress={toRestore} accessibilityRole="button">
          Restore from a backup instead
        </Text>
        <Text style={styles.note}>{WHAT_IS_KEPT}</Text>
        {busy ? <ActivityIndicator color={colors.accent} /> : null}
      </ScrollView>
    );
  }

  if (sync.backupEmail && sync.householdId && mode === 'backup' && !sentTo) {
    return (
      <ScrollView contentContainerStyle={styles.container}>
        <View style={styles.card}>
          <Text style={styles.cardLabel}>Backed up to</Text>
          <Text style={styles.cardEmail} selectable>
            {sync.backupEmail}
          </Text>
          <Text style={styles.cardNote}>{STATUS[sync.status] ?? ''}</Text>
        </View>
        <Text style={styles.lead}>
          On a new phone, install StashCall, open Settings, Backup and new phone, and choose "Restore from a backup" with
          this email.
        </Text>
        <Text style={styles.link} onPress={toRestore} accessibilityRole="button">
          Restore a different backup
        </Text>
        <Text style={styles.note}>{WHAT_IS_KEPT}</Text>
      </ScrollView>
    );
  }

  const waiting = !!sentTo;
  const codeOk = tidyCode(code).length >= 6;

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <View style={styles.tabs}>
        {(['backup', 'restore'] as Mode[]).map((m) => (
          <Text
            key={m}
            style={[styles.tab, mode === m && styles.tabOn]}
            onPress={() => {
              setMode(m);
              setSentTo(undefined);
              setCode('');
            }}
            accessibilityRole="tab"
            accessibilityState={{ selected: mode === m }}
          >
            {m === 'backup' ? 'Back up this phone' : 'Restore from a backup'}
          </Text>
        ))}
      </View>

      <Text style={styles.lead}>
        {mode === 'backup'
          ? 'Keep your trips safe if this phone is lost or replaced. We email you a code; there is no password.'
          : 'Bring your trips to this phone. Use the email you backed up with; we send it a code.'}
      </Text>

      {!waiting ? (
        <>
          <Section title="Your email">
            <TextInput
              value={email}
              onChangeText={setEmail}
              placeholder="you@example.com"
              placeholderTextColor={colors.muted}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              autoComplete="email"
              style={styles.input}
              accessibilityLabel="Email"
            />
          </Section>
          <PrimaryButton label="Email me a code" onPress={send} disabled={busy || !looksLikeEmail(email)} />
          {mode === 'restore' ? (
            <Text style={styles.note}>
              Restoring adds the backed-up trips to this phone. Trips already here are kept and backed up too.
            </Text>
          ) : null}
        </>
      ) : (
        <>
          <Text style={styles.sent}>We sent a code to {sentTo}. It can take a minute; check spam too.</Text>
          <Section title="Code from the email">
            <TextInput
              value={code}
              onChangeText={setCode}
              placeholder="123456"
              placeholderTextColor={colors.muted}
              keyboardType="number-pad"
              autoComplete="one-time-code"
              textContentType="oneTimeCode"
              maxLength={12}
              style={[styles.input, styles.codeInput]}
              accessibilityLabel="Code"
            />
          </Section>
          <PrimaryButton
            label={mode === 'backup' ? 'Turn on backup' : 'Restore my trips'}
            onPress={confirm}
            disabled={busy || !codeOk}
          />
          <Text style={styles.link} onPress={send} accessibilityRole="button">
            Send a new code
          </Text>
          <Text style={styles.link} onPress={() => setSentTo(undefined)} accessibilityRole="button">
            Use a different email
          </Text>
        </>
      )}
      {mode === 'backup' ? <Text style={styles.note}>{WHAT_IS_KEPT}</Text> : null}
      {busy ? <ActivityIndicator color={colors.accent} /> : null}
    </ScrollView>
  );
}

const WHAT_IS_KEPT =
  'Backed up: trips, items and ticks, people, and ticket pictures. Your own passport date stays on this phone and isn’t backed up, so add it again on a new one. Also only on this phone: item and document photos, boarding passes, your home pin, check-in details and driver messages. Family sharing uses the same backup.';

const STATUS: Partial<Record<string, string>> = {
  syncing: 'Backing up…',
  synced: 'Up to date.',
  offline: "Can't reach the server. Changes are kept and backed up when you're online.",
};

const styles = StyleSheet.create({
  container: { padding: space.l, paddingBottom: 48, gap: space.m },
  lead: { fontSize: 15, color: colors.muted, lineHeight: 21 },
  note: { fontSize: 13, color: colors.muted, lineHeight: 19 },
  sent: { fontSize: 15, color: colors.text, lineHeight: 21 },
  tabs: { flexDirection: 'row', gap: space.s },
  tab: {
    flex: 1,
    textAlign: 'center',
    paddingVertical: space.m,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.accent,
    color: colors.accent,
    fontWeight: '600',
    fontSize: 14,
    overflow: 'hidden',
  },
  tabOn: { backgroundColor: colors.accent, color: '#fff' },
  input: { fontSize: 17, color: colors.text, padding: space.l },
  codeInput: { fontSize: 24, letterSpacing: 6, fontFamily: fonts.bold },
  link: { fontSize: 16, color: colors.accent, fontWeight: '600', paddingVertical: space.xs },
  card: { backgroundColor: colors.accent, borderRadius: 20, padding: space.xl, gap: space.xs, alignItems: 'center' },
  cardLabel: { color: colors.onAccentMuted, fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.8 },
  cardEmail: { color: '#fff', fontSize: 20, fontFamily: fonts.bold },
  cardNote: { color: colors.onAccentMuted, fontSize: 13, textAlign: 'center' },
});
