import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { leftOnTime, saveReview } from '../domain/afterTrip';
import type { TimelineStep, Trip } from '../domain/types';
import { newId } from '../storage/store';
import { useAppData } from '../state/AppData';
import { PrimaryButton } from './Form';
import { colors, fonts, space } from './theme';

/** Once a trip is over: did anything nearly get left behind? The answer leads the next list. */
export function AfterTrip({ trip, steps }: { trip: Trip; steps: TimelineStep[] }) {
  const { data, update } = useAppData();
  const [picked, setPicked] = useState<string[]>([]);
  const [another, setAnother] = useState('');
  const items = data.items.filter((i) => trip.itemIds.includes(i.id));
  const onTime = leftOnTime(trip, steps, data.meId);
  const some = picked.length > 0 || !!another.trim();
  return (
    <View style={styles.card}>
      {onTime ? <Text style={styles.onTime}>{onTime}</Text> : null}
      <Text style={styles.title}>Did anything nearly get left behind?</Text>
      <Text style={styles.text}>It goes to the top of your next list.</Text>
      <View style={styles.chips}>
        {items.map((i) => {
          const on = picked.includes(i.id);
          return (
            <Pressable
              key={i.id}
              style={[styles.chip, on && styles.chipOn]}
              onPress={() => setPicked((p) => (on ? p.filter((x) => x !== i.id) : [...p, i.id]))}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
            >
              <Text style={[styles.chipText, on && styles.chipTextOn]}>{i.name}</Text>
            </Pressable>
          );
        })}
      </View>
      <TextInput
        style={styles.input}
        value={another}
        onChangeText={setAnother}
        placeholder="Something else"
        placeholderTextColor={colors.muted}
        accessibilityLabel="Something else that nearly got left behind"
      />
      <PrimaryButton label={some ? 'Save for next time' : 'No, all good'} onPress={() => update((d) => saveReview(d, trip.id, picked, another, newId))} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.card, borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, padding: space.xl, gap: space.m },
  onTime: { fontSize: 16, fontWeight: '600', color: colors.done },
  title: { fontSize: 22, lineHeight: 28, fontFamily: fonts.display, color: colors.text },
  text: { fontSize: 15, color: colors.muted },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s },
  chip: { minHeight: 44, justifyContent: 'center', borderRadius: 999, borderWidth: 1, borderColor: colors.border, paddingHorizontal: space.l },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { fontSize: 15, color: colors.text },
  chipTextOn: { color: '#fff', fontWeight: '600' },
  input: { fontSize: 16, color: colors.text, borderBottomWidth: 1, borderColor: colors.border, paddingVertical: space.m },
});
