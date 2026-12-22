import { router, useLocalSearchParams } from 'expo-router';
import { useRef } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { savedItems } from '../domain/household';
import { nextUp } from '../domain/nextUp';
import { packers, travellers, tripFor } from '../domain/people';
import { reveal } from '../domain/reveal';
import { buildTimeline } from '../domain/timeline';
import { useAppData } from '../state/AppData';
import { AlarmCheck, useAlarmChecks } from '../ui/AlarmCheck';
import { PrimaryButton, formatLocalDate } from '../ui/Form';
import { NextUpCard } from '../ui/NextUpCard';
import { colors, fonts, space } from '../ui/theme';

const EARLY = ['visa', 'passport', 'passports', 'insurance'];

/**
 * Straight after saving a new trip: the leave time and how it was worked
 * out, whether the phone will ring, and who else is helping.
 */
export default function Ready() {
  const { data } = useAppData();
  const { trip: id } = useLocalSearchParams<{ trip?: string }>();
  const checks = useAlarmChecks();
  // Once shown it stays for this visit, so there's time to ring a test alarm after the last thing is turned on.
  const checking = useRef(false);
  if (!data.alarmsChecked || checks.some((c) => !c.ok)) checking.current = true;
  const saved = data.trips.find((t) => t.id === id);
  const trip = saved && tripFor(saved, data.meId);
  if (!trip) return null;
  const r = reveal(trip, buildTimeline(trip), new Date());
  const others = packers(travellers(trip, data.owners)).filter((p) => p.id !== data.meId);
  const waiting = others.filter((p) => !p.ownPhone);
  // What takes time, while there's still time: the rest can wait for Today.
  const early = nextUp(trip, saved, data, { alarmsOk: true, backedUp: true, soon: false }, new Date()).filter((t) => EARLY.includes(t.key));
  const needsItems = savedItems(data.items).length === 0;
  const next = () => {
    router.back();
    if (needsItems) router.navigate('/items');
  };
  return (
    <ScrollView contentContainerStyle={styles.container}>
      {r ? (
        <View style={styles.hero}>
          <Text style={styles.day}>{`${trip.name} · ${formatLocalDate(r.day)}`}</Text>
          <Text style={styles.lead}>{r.lead}</Text>
          <Text style={styles.time}>{r.time}</Text>
          {r.rows.map((x) => (
            <View key={x.label} style={styles.row}>
              <Text style={styles.rowTime}>{x.time}</Text>
              <Text style={styles.rowText}>
                {x.label}
                {x.why ? <Text style={styles.why}>{`  ${x.why}`}</Text> : null}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      {r && r.rows.length > 0 ? <Text style={styles.note}>Drive longer than that? Change it under Edit trip, in Timings.</Text> : null}

      {checking.current ? <AlarmCheck /> : null}

      <NextUpCard tasks={early} trip={trip} title="Sort out early" />

      {waiting.length > 0 ? (
        <View style={styles.card}>
          <Text style={styles.title}>Who else is helping?</Text>
          <Text style={styles.text}>
            Invite {list(waiting.map((p) => p.name))} and each phone reminds its owner about what they’re carrying.
          </Text>
          <Text style={styles.link} onPress={() => router.push('/family')} accessibilityRole="button">
            Send an invite
          </Text>
        </View>
      ) : null}

      <PrimaryButton label={needsItems ? 'Next: what do you tend to forget?' : 'See the plan'} onPress={next} />
    </ScrollView>
  );
}

const list = (n: string[]) => (n.length < 2 ? n.join('') : `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`);

const styles = StyleSheet.create({
  container: { padding: space.l, paddingBottom: 48, gap: space.l },
  hero: { backgroundColor: colors.accent, borderRadius: 24, padding: space.xl },
  day: { color: colors.onAccentMuted, fontSize: 14, fontWeight: '600' },
  lead: { color: '#fff', fontSize: 20, fontFamily: fonts.bold, marginTop: space.m },
  time: { color: '#fff', fontSize: 72, fontFamily: fonts.display, letterSpacing: -2, fontVariant: ['tabular-nums'] },
  row: { flexDirection: 'row', gap: space.m, paddingVertical: 6 },
  rowTime: { color: '#fff', fontSize: 16, fontWeight: '700', width: 52, fontVariant: ['tabular-nums'] },
  rowText: { color: '#fff', fontSize: 16, flex: 1 },
  why: { color: colors.onAccentMuted, fontSize: 14 },
  note: { fontSize: 14, color: colors.muted, textAlign: 'center' },
  card: { backgroundColor: colors.card, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, padding: space.l, gap: space.s },
  title: { fontSize: 18, fontWeight: '700', color: colors.text },
  text: { fontSize: 15, color: colors.muted, lineHeight: 21 },
  link: { fontSize: 16, color: colors.accent, fontWeight: '600', paddingVertical: space.xs },
});
