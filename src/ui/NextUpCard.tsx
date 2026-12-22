import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { NEXT_UP_MAX } from '../domain/nextUp';
import type { NextUp } from '../domain/nextUp';
import { childrenTime } from '../domain/tripDraft';
import type { Trip } from '../domain/types';
import { useAppData } from '../state/AppData';
import { colors, fonts, space } from './theme';

/** Today's one to-do list: up to three things, the most important first. */
export function NextUpCard({ tasks, trip, title = 'Next up' }: { tasks: NextUp[]; trip: Trip; title?: string }) {
  const { data, update, viewTrip } = useAppData();
  const [all, setAll] = useState(false);
  if (tasks.length === 0) return null;
  const shown = all ? tasks : tasks.slice(0, NEXT_UP_MAX);

  const dismiss = (key: string) => update((d) => ({ ...d, pinPromptsDismissed: [...(d.pinPromptsDismissed ?? []), key] }));
  const open = (t: NextUp) => {
    switch (t.key) {
      case 'alarms':
        return router.push('/alarms');
      case 'visa':
      case 'passport':
      case 'insurance':
        return router.push({ pathname: '/before', params: { trip: trip.id } });
      case 'passports': {
        const me = data.owners.find((p) => p.id === data.meId);
        const first = me && !me.passportCountry ? me : data.owners.find((p) => !p.passportCountry && !(p.ownPhone && p.id !== data.meId));
        return router.push({ pathname: '/family', params: first ? { open: first.id } : {} });
      }
      case 'items':
        return router.navigate('/items');
      case 'kidsItems':
        return router.navigate({ pathname: '/items', params: { add: '1' } });
      case 'split':
        viewTrip(trip.id);
        return router.push('/packing');
      case 'home':
        return router.push({ pathname: '/place', params: { kind: 'home' } });
      case 'backup':
        return router.push('/backup');
      case 'children':
        return Alert.alert('Start getting ready 30 minutes earlier?', 'Your leave time stays the same. Times you set yourself stay as they are.', [
          { text: 'No thanks', style: 'cancel', onPress: () => void dismiss(t.dismiss!) },
          { text: 'Yes', onPress: () => void update((d) => ({ ...d, trips: d.trips.map((x) => (x.id === trip.id ? childrenTime(x) : x)) })) },
        ]);
      default:
        return router.push({ pathname: '/place', params: { kind: 'stay', trip: trip.id, ...(t.stop && { stop: t.stop }) } });
    }
  };

  return (
    <View style={[styles.card, title === 'Next up' && styles.onToday]}>
      <Text style={styles.title}>{title}</Text>
      {shown.map((t, i) => (
        <View key={t.key} style={[styles.row, i > 0 && styles.divider]}>
          <Pressable onPress={() => open(t)} style={styles.main} accessibilityRole="button">
            <View style={{ flex: 1 }}>
              <Text style={styles.task}>{t.title}</Text>
              <Text style={styles.why}>{t.why}</Text>
            </View>
            <Text style={styles.chevron}>›</Text>
          </Pressable>
          {t.dismiss && t.key !== 'children' ? (
            <Text style={styles.later} onPress={() => void dismiss(t.dismiss!)} accessibilityRole="button" accessibilityLabel={`Not now: ${t.title}`}>
              Not now
            </Text>
          ) : null}
        </View>
      ))}
      {tasks.length > NEXT_UP_MAX ? (
        <Text style={styles.more} onPress={() => setAll(!all)} accessibilityRole="button" accessibilityState={{ expanded: all }}>
          {all ? 'Show less' : `${tasks.length - NEXT_UP_MAX} more ›`}
        </Text>
      ) : null}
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
    paddingVertical: space.m,
  },
  onToday: { marginTop: space.l },
  title: { fontSize: 18, fontFamily: fonts.bold, color: colors.text, marginBottom: space.xs },
  row: { paddingVertical: space.m },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  main: { flexDirection: 'row', alignItems: 'center', gap: space.m, minHeight: 44 },
  task: { fontSize: 16, color: colors.text, fontWeight: '600' },
  why: { fontSize: 14, color: colors.muted, marginTop: 2, lineHeight: 20 },
  chevron: { fontSize: 22, color: colors.muted },
  later: { fontSize: 14, color: colors.muted, fontWeight: '600', paddingVertical: space.s, alignSelf: 'flex-start' },
  more: { fontSize: 15, color: colors.accent, fontWeight: '600', paddingVertical: space.m, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
});
