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
      <Text style={styles.title}>Help fix problems faster?</Text>
      <Text style={styles.text}>
        Let StashCall send a short report when something goes wrong or a ticket can't be read. Reports say what failed
        and on which phone, never your trips, names, tickets or photos. Change this any time in Settings.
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
  card: { backgroundColor: colors.accentSoft, borderRadius: 12, padding: space.l, gap: space.xs, marginTop: space.l, marginBottom: space.l },
  title: { fontSize: 16, fontWeight: '600', color: colors.text },
  text: { fontSize: 14, color: colors.muted, lineHeight: 20 },
  links: { flexDirection: 'row', gap: space.xl, marginTop: space.xs },
  link: { fontSize: 16, color: colors.accent, fontWeight: '600' },
  later: { fontSize: 16, color: colors.muted, fontWeight: '600' },
});
