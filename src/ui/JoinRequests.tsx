import { useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { couldBe } from '../domain/door';
import type { JoinRequest } from '../domain/door';
import { useAppData } from '../state/AppData';
import { useSync } from '../sync/SyncProvider';
import { PrimaryButton } from './Form';
import { colors, fonts, space } from './theme';

/** Whoever used the invite code and is waiting: nobody gets in until someone here says yes. */
export function JoinRequests() {
  const { door } = useSync();
  return (
    <>
      {(door?.asking ?? []).map((r) => (
        <Request key={r.id} request={r} />
      ))}
    </>
  );
}

function Request({ request }: { request: JoinRequest }) {
  const { data } = useAppData();
  const { door, answer } = useSync();
  const listed = couldBe(data.owners, data.meId, door?.phones ?? []);
  // The same name on the list is most likely them.
  const [who, setWho] = useState<string | undefined>(
    () => listed.find((p) => p.name.trim().toLowerCase() === request.name.trim().toLowerCase())?.id,
  );
  const [busy, setBusy] = useState(false);

  const say = async (ok: boolean) => {
    setBusy(true);
    try {
      await answer(request.id, ok, ok ? who : undefined);
      if (ok && !who) Alert.alert(`${request.name} can join now`, `They aren't on any of your trips yet. To add them to one, open it, tap Edit trip and choose who's going.`);
    } catch (e) {
      const message = (e as { message?: unknown } | null)?.message;
      Alert.alert("That didn't work", typeof message === 'string' && message ? message : 'Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.card}>
      <Text style={styles.title}>{request.name} wants to join your family</Text>
      <Text style={styles.text}>They used your invite code. Approve only someone you know: phones in your family share trips, tickets and packing lists.</Text>
      {listed.length > 0 ? (
        <>
          <Text style={styles.label}>Who is this?</Text>
          <View style={styles.people}>
            {[...listed.map((p) => ({ id: p.id as string | undefined, name: p.name })), { id: undefined, name: 'Someone new' }].map((p) => (
              <Pressable
                key={p.id ?? 'new'}
                style={[styles.person, who === p.id && styles.personOn]}
                onPress={() => setWho(p.id)}
                accessibilityRole="radio"
                accessibilityState={{ checked: who === p.id }}
              >
                <Text style={[styles.personText, who === p.id && styles.personTextOn]}>{p.name}</Text>
              </Pressable>
            ))}
          </View>
        </>
      ) : null}
      {data.meId ? null : <Text style={styles.text}>First say which person you are, below.</Text>}
      <PrimaryButton label={`Approve ${request.name}`} onPress={() => void say(true)} disabled={busy || !data.meId} />
      <Text style={styles.decline} onPress={() => !busy && void say(false)} accessibilityRole="button">
        Decline
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.amberSoft, borderRadius: 20, padding: space.l, gap: space.m, marginBottom: space.l },
  title: { fontSize: 18, fontFamily: fonts.bold, color: colors.text },
  text: { fontSize: 15, color: colors.muted, lineHeight: 21 },
  label: { fontSize: 15, fontWeight: '600', color: colors.text },
  people: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s },
  person: { minHeight: 44, justifyContent: 'center', borderRadius: 999, borderWidth: 1, borderColor: colors.accent, paddingHorizontal: 16 },
  personOn: { backgroundColor: colors.accent },
  personText: { fontSize: 15, color: colors.accent, fontWeight: '600' },
  personTextOn: { color: '#fff' },
  decline: { fontSize: 16, color: colors.danger, fontWeight: '600', textAlign: 'center', paddingVertical: space.m },
});
