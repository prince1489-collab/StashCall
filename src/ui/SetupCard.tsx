import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { setupSteps, type SetupKey } from '../domain/setup';
import { NATIVE_ALARMS, setFullScreenAlarms, useFullScreenAlarms } from '../reminders/nativeAlarm';
import { useReminders } from '../reminders/Reminders';
import { useAppData } from '../state/AppData';
import { colors, fonts, space } from './theme';

/**
 * "Finish setting up" on Today: the few things that make StashCall work
 * best, each ticked off when done. Gone once all are done or it's hidden.
 */
export function SetupCard() {
  const { data, update } = useAppData();
  const fullScreen = useFullScreenAlarms();
  const reminders = useReminders();
  if (data.setupHidden) return null;
  const steps = setupSteps(data, { available: NATIVE_ALARMS, on: fullScreen });
  const left = steps.filter((s) => !s.done).length;
  if (left === 0) return null;

  const open = async (key: SetupKey) => {
    if (key === 'items') router.navigate('/items');
    else if (key === 'passports') {
      // Your own passport first, opened ready to fill in.
      const me = data.owners.find((p) => p.id === data.meId);
      if (data.owners.length === 0) router.push('/settings');
      else router.push({ pathname: '/people', params: me && !(me.passportCountry && me.passportExpires) ? { open: me.id } : {} });
    }
    else if (key === 'home') router.push({ pathname: '/place', params: { kind: 'home' } });
    else {
      await setFullScreenAlarms(true);
      reminders.refresh();
    }
  };

  return (
    <View style={styles.card}>
      <View style={styles.head}>
        <Text style={styles.title}>Finish setting up</Text>
        <Text style={styles.count}>
          {steps.length - left} of {steps.length} done
        </Text>
      </View>
      {/* Only what's left: the count says how much is already done. */}
      {steps
        .filter((s) => !s.done)
        .map((s) => (
          <Pressable key={s.key} onPress={() => void open(s.key)} style={styles.row} accessibilityRole="button">
            <View style={styles.tick} />
            <View style={{ flex: 1 }}>
              <Text style={styles.step}>{s.title}</Text>
              <Text style={styles.why}>{s.why}</Text>
            </View>
            <Text style={styles.chevron}>›</Text>
          </Pressable>
        ))}
      <Text style={styles.hide} onPress={() => update((d) => ({ ...d, setupHidden: true }))} accessibilityRole="button">
        Hide
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.card,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    paddingHorizontal: space.l,
    paddingTop: space.l,
    paddingBottom: space.s,
    marginTop: space.l,
  },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: space.s },
  title: { fontSize: 18, fontFamily: fonts.bold, color: colors.text },
  count: {
    backgroundColor: colors.amberSoft,
    color: colors.warn,
    fontSize: 13,
    fontWeight: '700',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
    overflow: 'hidden',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.m, paddingVertical: space.s },
  tick: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: colors.amber, alignItems: 'center', justifyContent: 'center' },
  step: { fontSize: 16, color: colors.text, fontWeight: '600' },
  why: { fontSize: 14, color: colors.muted, marginTop: 1 },
  chevron: { fontSize: 22, color: colors.muted },
  hide: { fontSize: 15, color: colors.muted, textAlign: 'right', padding: space.s },
});
