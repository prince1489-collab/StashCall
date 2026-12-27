import { router } from 'expo-router';
import { homeFor } from '../domain/savedPlaces';
import type { Href } from 'expo-router';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { arrivedWell } from '../domain/afterTrip';
import { checkInPath } from '../domain/checkin';
import { nextLeave } from '../domain/nextUp';
import { stepAction } from '../domain/rides';
import { stepFlight, toggleStep } from '../domain/stepsDone';
import type { TravelDay } from '../domain/travelDay';
import type { TimelineStep, Trip } from '../domain/types';
import { stepItemNames } from '../domain/tripItems';
import { useAppData } from '../state/AppData';
import { colors, fonts, space } from './theme';

/** "in 3 h 12 min", "in 2 days", "now". */
export function countdown(at: Date, now: Date): string {
  const min = Math.round((at.getTime() - now.getTime()) / 60000);
  if (min <= 0) return 'now';
  if (min < 60) return `in ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return min % 60 ? `in ${h} h ${min % 60} min` : `in ${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? 'tomorrow' : `in ${d} days`;
}

/**
 * Today on a travel day: just the thing to do now, big, with its one tap
 * (Check traffic, Message a driver) and "Done" to move on, then a line for
 * what comes after. The whole plan is a tap away on the Trip tab.
 */
export function TravelDayCard({
  trip,
  steps,
  day,
  now,
}: {
  /** This phone's person's plan, with live times. */
  trip: Trip;
  steps: TimelineStep[];
  day: TravelDay;
  now: Date;
}) {
  const { data, update, viewTrip } = useAppData();
  const s = day.now;
  const places = { home: homeFor(data, trip), stay: trip.stay };
  const flight = s.kind === 'checkin' ? stepFlight(s) : undefined;
  const action = flight && s.link ? { label: 'Check in', url: checkInPath(trip.id, flight) } : stepAction(s, steps, trip, data.driverTemplates, places);
  // Whatever is next, the time to walk out of the door stays in sight.
  const leave = nextLeave(day.steps, now);
  const position = day.steps.indexOf(s) + 1;
  const items = stepItemNames(trip, data.items, s, data.owners);
  const meId = data.meId;
  const well = arrivedWell(trip, steps, data.items, data.owners, meId, now);
  const open = (url: string) => {
    if (url.startsWith('/')) router.push(url as Href);
    else Linking.openURL(url).catch(() => {});
  };
  return (
    <View style={styles.card}>
      <View style={styles.top}>
        <Text style={styles.label}>
          Travel day · step {position} of {day.steps.length}
        </Text>
        <Text style={[styles.countdown, s.at.getTime() - now.getTime() <= 60 * 60_000 && styles.countdownNow]}>{countdown(s.at, now)}</Text>
      </View>
      <Text style={styles.time}>{s.localTime}</Text>
      <Text style={styles.title}>{s.title}</Text>
      {well ? <Text style={styles.leaveLine}>{well}</Text> : null}
      {s.detail ? <Text style={styles.detail}>{s.detail}</Text> : null}
      {items.length > 0 ? <Text style={styles.detail}>{items.join('  ·  ')}</Text> : null}
      {leave && leave !== s && leave !== day.then ? <Text style={styles.leaveLine}>{`${leave.title} at ${leave.localTime}`}</Text> : null}
      <View style={styles.buttons}>
        {action ? (
          <Pressable style={styles.action} onPress={() => open(action.url)} accessibilityRole="button">
            <Text style={styles.actionText}>{action.label}</Text>
          </Pressable>
        ) : null}
        {meId ? (
          <Pressable
            style={styles.done}
            onPress={() => update((d) => toggleStep(d, trip.id, meId, s, steps, meId))}
            accessibilityRole="button"
            accessibilityLabel={`Done: ${s.title}`}
          >
            <Text style={styles.doneText}>Done ✓</Text>
          </Pressable>
        ) : null}
      </View>
      {day.then ? (
        <Text style={styles.then}>
          Then {day.then.localTime} · {day.then.title}
        </Text>
      ) : (
        <Text style={styles.then}>That's the last thing today.</Text>
      )}
      <Text
        style={styles.link}
        onPress={() => {
          viewTrip(trip.id);
          router.navigate('/trip');
        }}
        accessibilityRole="button"
      >
        See the whole day ›
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.accent, borderRadius: 24, padding: space.xl, gap: space.xs },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.s },
  label: { color: colors.onAccentMuted, fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.8, flexShrink: 1 },
  countdown: {
    backgroundColor: 'rgba(255,255,255,0.14)',
    color: '#fff',
    fontSize: 12,
    fontWeight: '700',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    overflow: 'hidden',
  },
  countdownNow: { backgroundColor: colors.amber, color: colors.text },
  leaveLine: { color: '#fff', fontSize: 17, fontFamily: fonts.bold, marginTop: space.s },
  time: { color: '#fff', fontSize: 72, fontFamily: fonts.display, letterSpacing: -2, marginTop: space.s, fontVariant: ['tabular-nums'] },
  title: { color: '#fff', fontSize: 24, fontFamily: fonts.bold },
  detail: { color: colors.onAccentMuted, fontSize: 15, lineHeight: 21, marginTop: space.xs },
  buttons: { flexDirection: 'row', gap: space.s, marginTop: space.l, flexWrap: 'wrap' },
  action: { backgroundColor: colors.amber, borderRadius: 999, paddingHorizontal: space.l, paddingVertical: 12 },
  actionText: { color: colors.text, fontSize: 16, fontFamily: fonts.bold },
  done: { backgroundColor: 'rgba(255,255,255,0.14)', borderRadius: 999, paddingHorizontal: space.l, paddingVertical: 12 },
  doneText: { color: '#fff', fontSize: 16, fontFamily: fonts.bold },
  then: { color: colors.onAccentMuted, fontSize: 15, marginTop: space.l },
  link: { color: '#fff', fontSize: 15, fontWeight: '600', marginTop: space.s },
});
