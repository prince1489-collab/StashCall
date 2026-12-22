import { Pressable, StyleSheet, Text, View } from 'react-native';

import { packedWords } from '../domain/checklist';
import { travellers } from '../domain/people';
import { setStatus, showStatus, STATUS_STEPS, statusOn } from '../domain/status';
import { buildTimeline } from '../domain/timeline';
import type { Trip } from '../domain/types';
import { useAppData } from '../state/AppData';
import { colors, fonts, space } from './theme';

/** Short chip words, so they fit on two lines. */
const CHIP: Partial<Record<string, string>> = {
  left: 'On my way',
  airport: 'At the airport',
  security: 'Through security',
  boarded: 'Boarded',
  landed: 'Landed',
  arrived: 'Arrived',
};

const list = (names: string[]) =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

const time = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/**
 * "Where everyone is" on a travel day: each person's last update, and
 * buttons for this phone's person to send theirs. Shows around the trip
 * dates when more than one person is going.
 */
export function FamilyStatus({ trip, now }: { trip: Trip; now: Date }) {
  const { data, update } = useAppData();
  const going = travellers(trip, data.owners);
  if (going.length < 2 || !showStatus(trip, going, now)) return null;
  const steps = buildTimeline(trip);
  const packing = going.flatMap((p) => {
    const words = p.id !== data.meId && !p.child ? packedWords(trip, data.items, steps, data.owners, p.id, now) : undefined;
    return words ? [{ p, words }] : [];
  });
  const me = going.find((p) => p.id === data.meId);
  const mine = me && statusOn(me, trip.id, now);
  // Only people with the app can send one: nobody waits for news from the baby.
  // Your own news is the chips below, so only the others are listed.
  const quiet = going.filter((p) => p.id !== data.meId && p.ownPhone && !statusOn(p, trip.id, now) && !packing.some((x) => x.p.id === p.id)).map((p) => p.name);
  return (
    <View style={styles.box}>
      <Text style={styles.title}>Where everyone is</Text>
      {going.map((p) => {
        const s = statusOn(p, trip.id, now);
        return s ? (
          <Text key={p.id} style={styles.line}>
            <Text style={styles.name}>{p.id === data.meId ? 'You' : p.name}</Text>
            {`: ${s.label} · ${time(s.at)}`}
          </Text>
        ) : null;
      })}
      {/* From the evening of packing: how the others are getting on with theirs. */}
      {packing.map(({ p, words }) => (
        <Text key={`pack:${p.id}`} style={styles.line}>
          <Text style={styles.name}>{p.name}</Text>
          {`: ${words}`}
        </Text>
      ))}
      {/* Everyone without news on one line, not a line each. */}
      {quiet.length > 0 ? <Text style={styles.quiet}>No update yet from {list(quiet)}</Text> : null}
      {me ? (
        <>
          <View style={styles.chips} accessibilityLabel="Tell the others where you are">
            {STATUS_STEPS.map(({ step, label }) => {
              const short = CHIP[step] ?? label;
              const on = mine?.step === step;
              return (
                <Pressable
                  key={step}
                  style={[styles.chip, on && styles.chipOn]}
                  onPress={() => update((d) => setStatus(d, me.id, trip.id, step, new Date()))}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={label}
                >
                  <Text style={[styles.chipText, on && styles.chipTextOn]}>{short}</Text>
                </Pressable>
              );
            })}
          </View>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { backgroundColor: colors.card, borderRadius: 16, padding: space.l, marginVertical: space.m },
  title: { fontSize: 16, fontFamily: fonts.bold, color: colors.text, marginBottom: space.xs },
  line: { fontSize: 15, color: colors.text, marginTop: space.xs },
  name: { fontWeight: '600' },
  quiet: { fontSize: 14, color: colors.muted, marginTop: space.xs },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: space.m },
  chip: { backgroundColor: colors.accentSoft, borderRadius: 16, paddingVertical: 6, paddingHorizontal: 12 },
  chipOn: { backgroundColor: colors.accent },
  chipText: { color: colors.accent, fontSize: 13, fontWeight: '600' },
  chipTextOn: { color: '#fff' },
});
