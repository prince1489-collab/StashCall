import { Linking, StyleSheet, Text, View } from 'react-native';

import { stationLabel } from '../domain/stations';
import type { TrainLeg } from '../domain/types';
import { formatLocalDate } from './Form';
import { colors, fonts, space } from './theme';

/** Indian Railways' own PNR status page. It asks for the PNR and a captcha. */
const PNR_PAGE = 'https://www.indianrail.gov.in/enquiry/PNR/PnrEnquiry.html?locale=en';

/** A train on to a stop on the Trip screen: route, times, train, seat, and a PNR status link. */
export function TrainJourney({ label, train }: { label: string; train: TrainLeg }) {
  const route = [train.from ?? 'Train', train.to].filter(Boolean).join(' → ');
  const sameDay = train.arrives?.slice(0, 10) === train.departure.slice(0, 10);
  return (
    <View style={styles.journey}>
      <Text style={styles.label}>
        {label} · {formatLocalDate(train.departure)}
      </Text>
      <Text style={styles.route}>{route}</Text>
      <View style={styles.leg}>
        <Text style={styles.time}>{train.departure.slice(11)}</Text>
        <Text style={styles.text}>
          {[[train.number, train.name].filter(Boolean).join(' '), train.travelClass, train.seat].filter(Boolean).join(' · ') || 'Train'}
          {train.from ? `\nfrom ${stationLabel(train.from)}` : ''}
        </Text>
      </View>
      {train.arrives ? (
        <View style={styles.leg}>
          <Text style={styles.time}>{train.arrives.slice(11)}</Text>
          <Text style={styles.text}>
            Arrives{train.to ? ` at ${stationLabel(train.to)}` : ''}
            {sameDay ? '' : ` · ${formatLocalDate(train.arrives)}`}
          </Text>
        </View>
      ) : null}
      {train.pnr ? (
        <Text style={styles.link} onPress={() => void Linking.openURL(PNR_PAGE).catch(() => {})} accessibilityRole="link">
          Check PNR {train.pnr} status
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  journey: { backgroundColor: colors.card, borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, padding: space.l, marginTop: space.m, gap: 6 },
  label: { fontSize: 12, fontWeight: '600', letterSpacing: 0.8, textTransform: 'uppercase', color: colors.muted },
  route: { fontSize: 26, fontFamily: fonts.display, color: colors.text, marginBottom: 2 },
  leg: { flexDirection: 'row', gap: space.m, alignItems: 'baseline' },
  time: { width: 48, fontSize: 15, fontFamily: fonts.bold, color: colors.text, fontVariant: ['tabular-nums'] },
  text: { flex: 1, fontSize: 14, color: colors.text },
  link: { fontSize: 15, color: colors.accent, fontWeight: '600', paddingTop: space.xs },
});
