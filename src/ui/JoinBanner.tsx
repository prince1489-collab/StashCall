import { router } from 'expo-router';
import { Pressable, StyleSheet, Text } from 'react-native';

import { useSync } from '../sync/SyncProvider';
import { colors, fonts, space } from './theme';

/** "Priya wants to join your family", on Today, until someone says yes or no. */
export function JoinBanner() {
  const { door } = useSync();
  const asking = door?.asking ?? [];
  if (asking.length === 0) return null;
  return (
    <Pressable style={styles.banner} onPress={() => router.push('/family')} accessibilityRole="button">
      <Text style={styles.title}>
        {asking.length === 1 ? `${asking[0].name} wants to join your family` : `${asking.length} people want to join your family`}
      </Text>
      <Text style={styles.link}>Approve or decline ›</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  banner: { backgroundColor: colors.amberSoft, borderRadius: 16, padding: space.l, gap: space.xs, marginBottom: space.m },
  title: { fontSize: 16, fontFamily: fonts.bold, color: colors.text },
  link: { fontSize: 15, color: colors.accent, fontWeight: '600' },
});
