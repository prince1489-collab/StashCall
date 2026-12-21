import { useEffect, useState } from 'react';
import { Alert, Share, StyleSheet, Text, View } from 'react-native';

import type { Trip } from '../domain/types';
import { followCode, hasFollowCode, stopFollowCode } from '../follow/api';
import { useSync } from '../sync/SyncProvider';
import { colors, space } from './theme';

/**
 * "Let someone follow this trip": a code for whoever is collecting you, so
 * they see your flights, live status and travel-day updates without
 * joining the family. Stop it any time.
 */
export function FollowShare({ trip }: { trip: Trip }) {
  const sync = useSync();
  const [code, setCode] = useState<string>();
  const [busy, setBusy] = useState(false);
  // Sharing was just turned on: make the code once the household is there.
  const [pending, setPending] = useState(false);
  const household = sync.householdId;

  useEffect(() => {
    let live = true;
    setCode(undefined);
    if (household) hasFollowCode(household, trip.id).then((c) => live && setCode(c)).catch(() => {});
    return () => {
      live = false;
    };
  }, [household, trip.id]);

  useEffect(() => {
    if (pending && household) {
      setPending(false);
      void make();
    }
    // make reads the latest household; only the household's arrival matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, household]);

  if (sync.status === 'not-set-up') return null;

  const send = (c: string) =>
    Share.share({
      message: `Follow our trip "${trip.name}" on StashCall to see our flights and when we land. Open this link on your phone: stashcall://follow?code=${c}\n\nOr open StashCall, go to Trips, tap "Follow someone's trip" and enter the code ${c}.`,
    }).catch(() => {});

  const make = async () => {
    setBusy(true);
    try {
      const h = household;
      if (!h) {
        await sync.create();
        setPending(true);
        return;
      }
      // The trip must be on the server before anyone can follow it.
      await sync.syncNow();
      const c = await followCode(h, trip.id);
      setCode(c);
      await send(c);
    } catch {
      Alert.alert("Couldn't make a follow code", 'Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  const start = () => {
    if (household) return void make();
    Alert.alert(
      'Turn on sharing?',
      'Following works through StashCall’s server, like family sharing. Your trips are kept there so the people you choose can see them.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Turn on', onPress: () => void make() },
      ],
    );
  };

  const stop = () =>
    Alert.alert('Stop sharing this trip?', 'Whoever follows it stops getting updates.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Stop',
        style: 'destructive',
        onPress: () => {
          if (!household) return;
          stopFollowCode(household, trip.id)
            .then(() => setCode(undefined))
            .catch(() => Alert.alert("Couldn't stop it", 'Check your connection and try again.'));
        },
      },
    ]);

  if (!code) {
    return (
      <Text style={styles.link} onPress={busy ? undefined : start} accessibilityRole="button">
        {busy ? 'Making a code…' : 'Let someone follow this trip ›'}
      </Text>
    );
  }
  return (
    <View style={styles.row}>
      <Text style={styles.text}>Followers can see this trip (code {code})</Text>
      <Text style={styles.link} onPress={() => void send(code)} accessibilityRole="button">
        Send
      </Text>
      <Text style={[styles.link, { color: colors.danger }]} onPress={stop} accessibilityRole="button">
        Stop
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.m },
  text: { fontSize: 14, color: colors.muted },
  link: { fontSize: 14, color: colors.accent, fontWeight: '600', paddingVertical: space.xs },
});
