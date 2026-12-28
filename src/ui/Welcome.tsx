import { router } from 'expo-router';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';

import { InboxBanner } from '../inbox/InboxBanner';
import { PrimaryButton } from './Form';
import { Logo } from './Icons';
import { JoinBanner } from './JoinBanner';
import { colors, fonts, space } from './theme';

/** A made-up evening flight, to show what a plan looks like before there is one. */
const EXAMPLE = [
  { time: '16:40', label: 'Get ready' },
  { time: '17:40', label: 'Leave home', key: true },
  { time: '18:40', label: 'At the airport' },
  { time: '21:40', label: 'Take-off' },
];

const invited = () =>
  Alert.alert('What were you sent?', 'If it was a link, tapping it opens the right page with the code filled in.', [
    { text: 'Join their family trip', onPress: () => router.push('/family') },
    { text: 'Follow their trip', onPress: () => router.push('/follow') },
    { text: 'Cancel', style: 'cancel' },
  ]);

/** The first screen, before there's a trip: what StashCall does, shown, and three ways in. */
export function Welcome() {
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.brandRow}>
        <Logo size={40} />
        <Text style={styles.brand}>StashCall</Text>
      </View>
      <JoinBanner />
      <InboxBanner />
      <Text style={styles.headline}>Know exactly when to leave.</Text>
      <Text style={styles.text}>Add your ticket. StashCall works back from take-off and rings when it's time to go.</Text>
      <View style={styles.example} accessible accessibilityLabel="Example: for a 21:40 flight, get ready at 16:40, leave home at 17:40, be at the airport at 18:40.">
        <Text style={styles.exampleLabel}>Example</Text>
        {EXAMPLE.map((r) => (
          <View key={r.time} style={[styles.row, r.key && styles.rowKey]}>
            <Text style={[styles.time, r.key && styles.timeKey]}>{r.time}</Text>
            <Text style={[styles.label, r.key && styles.labelKey]}>{r.label}</Text>
          </View>
        ))}
      </View>
      <PrimaryButton label="Add my ticket" onPress={() => router.push({ pathname: '/trip/edit', params: { new: '1' } })} />
      <Text style={styles.link} onPress={invited} accessibilityRole="button">
        Someone invited me
      </Text>
      <Text style={styles.link} onPress={() => router.push({ pathname: '/backup', params: { mode: 'restore' } })} accessibilityRole="button">
        Restore my trips
      </Text>
      <Text style={styles.privacy}>No account needed. Your trips stay on this phone unless you share them or back them up.</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flexGrow: 1, justifyContent: 'center', padding: space.xl, gap: space.l },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: space.m },
  brand: { fontSize: 20, fontFamily: fonts.display, color: colors.accent },
  headline: { fontSize: 32, lineHeight: 38, fontFamily: fonts.display, color: colors.text },
  text: { fontSize: 17, lineHeight: 25, color: colors.muted },
  example: { backgroundColor: colors.card, borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, padding: space.m, gap: 2 },
  exampleLabel: { fontSize: 13, color: colors.muted, fontWeight: '600', paddingHorizontal: space.m, paddingBottom: space.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.l, paddingHorizontal: space.m, paddingVertical: space.s, borderRadius: 12 },
  rowKey: { backgroundColor: colors.accent, paddingVertical: space.m },
  time: { width: 64, fontSize: 16, fontFamily: fonts.bold, color: colors.muted, fontVariant: ['tabular-nums'] },
  timeKey: { fontSize: 20, color: '#fff' },
  label: { fontSize: 16, color: colors.muted },
  labelKey: { color: '#fff', fontSize: 18, fontFamily: fonts.bold },
  link: { fontSize: 16, color: colors.accent, fontWeight: '600', textAlign: 'center', paddingVertical: space.s },
  privacy: { fontSize: 14, lineHeight: 20, color: colors.muted, textAlign: 'center' },
});
