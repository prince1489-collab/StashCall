import { router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { pinPrompts } from '../domain/pinPrompts';
import type { Trip } from '../domain/types';
import { useAppData } from '../state/AppData';
import { colors, space } from './theme';

/** Today's nudges to save the home and hotel pins before a trip. */
export function PinPrompts({ trip, now }: { trip: Trip; now: Date }) {
  const { data, update } = useAppData();
  const prompts = pinPrompts(trip, data, now);
  if (prompts.length === 0) return null;
  return (
    <View style={styles.list}>
      {prompts.map((p) => (
        <View key={p.key} style={styles.card}>
          <Text style={styles.title}>{p.title}</Text>
          <Text style={styles.text}>{p.text}</Text>
          <View style={styles.links}>
            <Text
              style={styles.link}
              onPress={() =>
                router.push({ pathname: '/place', params: p.kind === 'home' ? { kind: 'home' } : { kind: 'stay', trip: trip.id, ...(p.stop && { stop: p.stop }) } })
              }
              accessibilityRole="button"
            >
              {p.kind === 'home' ? 'Add home pin' : 'Add the pin'}
            </Text>
            <Text
              style={styles.later}
              onPress={() => update((d) => ({ ...d, pinPromptsDismissed: [...(d.pinPromptsDismissed ?? []), p.key] }))}
              accessibilityRole="button"
            >
              Not now
            </Text>
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: space.m, marginTop: space.l },
  card: { backgroundColor: colors.accentSoft, borderRadius: 12, padding: space.l, gap: space.xs },
  title: { fontSize: 16, fontWeight: '600', color: colors.text },
  text: { fontSize: 14, color: colors.muted, lineHeight: 20 },
  links: { flexDirection: 'row', gap: space.xl, marginTop: space.xs },
  link: { fontSize: 16, color: colors.accent, fontWeight: '600' },
  later: { fontSize: 16, color: colors.muted, fontWeight: '600' },
});
