import { StyleSheet, Text, View } from 'react-native';

import { setReportsConsent, useReportsConsent } from '../reports/reports';
import { SHARING_SET_UP } from '../sync/client';
import { colors, space } from './theme';

/** Today's one-time ask: may StashCall send problem reports? Gone once answered. */
export function ReportsPrompt() {
  const { consent, loaded } = useReportsConsent();
  if (!loaded || consent !== undefined || !SHARING_SET_UP) return null;
  return (
    <View style={styles.card}>
      <Text style={styles.text}>
        <Text style={styles.title}>Send problem reports? </Text>
        Only what failed and on which phone, never your trips or photos.
      </Text>
      <View style={styles.links}>
        <Text style={styles.link} onPress={() => void setReportsConsent(true)} accessibilityRole="button">
          Send reports
        </Text>
        <Text style={styles.later} onPress={() => void setReportsConsent(false)} accessibilityRole="button">
          No thanks
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.accentSoft, borderRadius: 12, paddingVertical: space.m, paddingHorizontal: space.l, gap: space.s, marginTop: space.s, marginBottom: space.m },
  title: { fontWeight: '600', color: colors.text },
  text: { fontSize: 14, color: colors.muted, lineHeight: 20 },
  links: { flexDirection: 'row', gap: space.xl },
  link: { fontSize: 15, color: colors.accent, fontWeight: '600' },
  later: { fontSize: 15, color: colors.muted, fontWeight: '600' },
});
