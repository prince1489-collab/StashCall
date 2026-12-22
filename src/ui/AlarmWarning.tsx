import { router } from 'expo-router';
import { Pressable, StyleSheet, Text } from 'react-native';

import { colors, space } from './theme';

/** Two days or less to a leave alarm this phone may not ring. */
export function AlarmWarning() {
  return (
    <Pressable style={styles.box} onPress={() => router.push('/alarms')} accessibilityRole="button">
      <Text style={styles.text}>Your leave alarm may not ring.</Text>
      <Text style={styles.fix}>Fix it ›</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  box: { flexDirection: 'row', alignItems: 'center', gap: space.m, backgroundColor: colors.danger, borderRadius: 14, padding: space.l, marginBottom: space.m },
  text: { flex: 1, color: '#fff', fontSize: 16, fontWeight: '600' },
  fix: { color: '#fff', fontSize: 16, fontWeight: '700' },
});
