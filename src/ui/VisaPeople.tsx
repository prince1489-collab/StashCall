import { Pressable, StyleSheet, Text, View } from 'react-native';

import { countryName } from '../domain/countries';
import type { VisaRow } from '../domain/visas';
import type { VisaState } from '../domain/types';
import { colors, space } from './theme';

const STATES: { state: VisaState; label: string }[] = [
  { state: 'needed', label: 'Needed' },
  { state: 'applied', label: 'Applied' },
  { state: 'got', label: 'Got it' },
];

/** One row for each person who needs a visa: needed, applied, got it. */
export function VisaPeople({ rows, onSet }: { rows: VisaRow[]; onSet: (key: string, state: VisaState) => void }) {
  const several = new Set(rows.map((r) => r.country)).size > 1;
  return (
    <View style={styles.list}>
      {rows.map((r) => (
        <View key={r.key} style={styles.row}>
          <Text style={styles.name}>{several ? `${r.name}, ${countryName(r.country)}` : r.name}</Text>
          <View style={styles.states}>
            {STATES.map((s) => {
              const on = r.state === s.state;
              return (
                <Pressable
                  key={s.state}
                  onPress={() => onSet(r.key, s.state)}
                  style={[styles.state, on && (s.state === 'got' ? styles.got : styles.on)]}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on }}
                  accessibilityLabel={`${r.name}: ${s.label}`}
                >
                  <Text style={[styles.text, on && styles.textOn]}>{s.label}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: space.m },
  row: { gap: space.xs },
  name: { fontSize: 15, fontWeight: '600', color: colors.text },
  states: { flexDirection: 'row', gap: space.xs },
  state: { flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: colors.accentSoft },
  on: { backgroundColor: colors.accent },
  got: { backgroundColor: colors.done },
  text: { fontSize: 14, fontWeight: '600', color: colors.accent },
  textOn: { color: '#fff' },
});
