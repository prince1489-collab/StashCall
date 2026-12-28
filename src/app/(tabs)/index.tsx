import { InboxBanner } from '../../inbox/InboxBanner';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { openChecklistStep, toggleTick } from '../../domain/checklist';
import { instantToZoned } from '../../domain/time';
import { stepDone } from '../../domain/stepsDone';
import { tickKey } from '../../domain/stops';
import { buildTimeline } from '../../domain/timeline';
import { itemCountLabel, stepItemNames, stepItems } from '../../domain/tripItems';
import { useNow } from '../../hooks/useNow';
import { sendFeedback } from '../../feedback/sendFeedback';
import { useAppData } from '../../state/AppData';
import { Checklist } from '../../ui/Checklist';
import { leftOnTime } from '../../domain/afterTrip';
import { AfterTrip } from '../../ui/AfterTrip';
import { AlarmWarning } from '../../ui/AlarmWarning';
import { useAlarmChecks } from '../../ui/AlarmCheck';
import { NextUpCard } from '../../ui/NextUpCard';
import { Welcome } from '../../ui/Welcome';
import { ReportsPrompt } from '../../ui/ReportsPrompt';
import { PrimaryButton, formatLocalDate } from '../../ui/Form';
import { BoardingPasses } from '../../ui/BoardingPasses';
import { FamilyStatus } from '../../ui/FamilyStatus';
import { Tickets } from '../../ui/Tickets';
import { TravelDayCard, countdown } from '../../ui/TravelDay';
import { travelDay } from '../../domain/travelDay';
import { leaveSoon, nextLeave, nextUp } from '../../domain/nextUp';
import { pastTrips } from '../../domain/trips';
import { myTrips } from '../../domain/people';
import { useSync } from '../../sync/SyncProvider';
import { JoinBanner } from '../../ui/JoinBanner';
import { colors, fonts, space } from '../../ui/theme';

/** How close the next step must be before Today shows it in full, with tickets. */
const SOON_MS = 24 * 60 * 60 * 1000;

/** Amber means act now: the next step is within the hour. */
const ACT_NOW_MS = 60 * 60 * 1000;

const lower = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);

/** Whole days from today to a step, on the step's own calendar. */
function daysUntil(at: Date, timeZone: string, now: Date): number {
  const day = (d: Date) => Date.parse(`${instantToZoned(d, timeZone).slice(0, 10)}T00:00:00Z`);
  return Math.round((day(at) - day(now)) / 86400_000);
}

export default function Today() {
  // Shown as this phone's person travels it, with their own flights.
  // Today follows the next trip coming up, whichever trip the Trip tab is showing.
  const { data, myComingTrip: currentTrip, ready, update, viewTrip } = useAppData();
  const sync = useSync();
  const alarmsOk = useAlarmChecks().every((c) => c.ok);
  const now = useNow();
  const [showItems, setShowItems] = useState(false);
  if (!ready) return null;

  if (!currentTrip) {
    return <Welcome />;
  }

  const steps = buildTimeline(currentTrip);
  // Steps already ticked off aren't "next".
  const upcoming = steps.filter((s) => s.at.getTime() >= now.getTime() && !stepDone(currentTrip, data.meId, s, steps));
  const open = openChecklistStep(steps, now);
  const openItems = open ? stepItems(currentTrip, data.items, open, data.owners) : [];
  const trip = currentTrip;
  const next = upcoming[0];
  const nextNames = next ? stepItemNames(currentTrip, data.items, next, data.owners) : [];
  // Within a day of the next step (or mid-checklist), Today shows it in full.
  const soon = !!open || (!!next && next.at.getTime() - now.getTime() <= SOON_MS);
  // On the travel day itself, Today shows just the thing to do now.
  const isDone = (s: (typeof steps)[number]) => !!stepDone(currentTrip, data.meId, s, steps);
  const day = travelDay(steps, now, isDone);

  // Two days or less to a leave alarm this phone can't be sure to ring.
  const alarmRisk = !alarmsOk && leaveSoon(steps, now);

  if (day) {
    return (
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.tripName}>{currentTrip.name}</Text>
        {alarmRisk ? <AlarmWarning /> : null}
        <JoinBanner />
        {open && openItems.length > 0 ? (
          <Checklist
            title={open.title}
            items={openItems}
            owners={data.owners}
            meId={data.meId}
            done={trip.ticked[tickKey(open)] ?? []}
            onToggle={(itemId) => update((d) => toggleTick(d, trip.id, tickKey(open), itemId))}
          />
        ) : null}
        <TravelDayCard trip={currentTrip} steps={steps} day={day} now={now} />
        <FamilyStatus trip={currentTrip} now={now} />
        <BoardingPasses trip={currentTrip} compact />
      </ScrollView>
    );
  }

  const leave = nextLeave(steps, now);
  // From the day before, the time to leave is the biggest thing here, whatever comes first.
  const leaveDay = leave && daysUntil(leave.at, leave.timeZone, now);
  const leaveLed = leave && leave !== next && leaveDay !== undefined && leaveDay <= 1;
  const tasks = next
    ? nextUp(
        currentTrip,
        data.trips.find((t) => t.id === currentTrip.id) ?? currentTrip,
        data,
        { alarmsOk: alarmRisk || (alarmsOk && !!data.alarmsChecked), backedUp: !!sync.backupEmail || sync.status === 'not-set-up', soon },
        now,
      )
    : [];
  const onTime = leftOnTime(currentTrip, steps, data.meId);
  const overWords = trip.nothingLeft ? (onTime ? 'You left on time and nothing was left behind.' : 'Nothing was left behind.') : 'This trip is over.';
  const openTrip = () => {
    viewTrip(currentTrip.id);
    router.navigate('/trip');
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.tripName}>{currentTrip.name}</Text>
      {alarmRisk ? <AlarmWarning /> : null}
      <JoinBanner />
      <InboxBanner />
      {open && openItems.length > 0 ? (
        <Checklist
          title={open.title}
          items={openItems}
          owners={data.owners}
          meId={data.meId}
          done={trip.ticked[tickKey(open)] ?? []}
          onToggle={(itemId) => update((d) => toggleTick(d, trip.id, tickKey(open), itemId))}
        />
      ) : null}
      {next && soon ? (
        <View style={styles.nextCard}>
          <View style={styles.nextTop}>
            <Text style={styles.nextLabel}>
              {leaveLed ? leave.title : 'Next'} · {formatLocalDate(instantToZoned((leaveLed ? leave : next).at, (leaveLed ? leave : next).timeZone))}
            </Text>
            <Text style={[styles.countdown, next.at.getTime() - now.getTime() <= ACT_NOW_MS && styles.countdownNow]}>{countdown((leaveLed ? leave : next).at, now)}</Text>
          </View>
          <Text style={styles.nextTime}>{(leaveLed ? leave : next).localTime}</Text>
          <Text style={styles.nextTitle}>{leaveLed ? `Before then: ${lower(next.title)} at ${next.localTime}, ${countdown(next.at, now)}` : next.title}</Text>
          {nextNames.length > 0 ? (
            <Pressable onPress={() => setShowItems((v) => !v)} accessibilityRole="button" accessibilityState={{ expanded: showItems }}>
              <Text style={styles.count}>
                {itemCountLabel(next, nextNames.length)} {showItems ? '⌃' : '›'}
              </Text>
              {showItems ? <Text style={styles.names}>{nextNames.join('  ·  ')}</Text> : null}
            </Pressable>
          ) : null}
        </View>
      ) : next ? (
        <Pressable style={styles.quiet} onPress={openTrip} accessibilityRole="button" accessibilityHint="See the whole plan">
          <Text style={styles.quietLabel}>{leave ? leave.title : next.title}</Text>
          <Text style={styles.quietTime}>{(leave ?? next).localTime}</Text>
          <Text style={styles.quietText}>
            {formatLocalDate(instantToZoned((leave ?? next).at, (leave ?? next).timeZone))}, {countdown((leave ?? next).at, now)}
          </Text>
          {leave && next !== leave ? (
            <Text style={styles.quietText}>
              First: {lower(next.title)}, {formatLocalDate(instantToZoned(next.at, next.timeZone))} at {next.localTime}.
            </Text>
          ) : null}
          {tasks.length === 0 ? <Text style={styles.allSet}>You're all set for now.</Text> : null}
          <Text style={styles.nudgeLink}>See the whole plan ›</Text>
        </Pressable>
      ) : (
        <View style={styles.overBox}>
          {trip.reviewed ? <Text style={styles.emptyText}>{overWords}</Text> : <AfterTrip trip={currentTrip} steps={steps} />}
          <PrimaryButton
            label="Plan your next trip"
            onPress={() => router.push({ pathname: '/trip/edit', params: { new: '1' } })}
          />
        </View>
      )}
      <FamilyStatus trip={currentTrip} now={now} />
      <NextUpCard tasks={tasks} trip={currentTrip} />
      {soon ? <BoardingPasses trip={currentTrip} compact /> : null}
      {soon ? <Tickets trip={currentTrip} compact /> : null}
      {/* Asked once there's something worth reporting on: after a first finished trip. */}
      {!soon && pastTrips(myTrips(data), now).length > 0 ? <ReportsPrompt /> : null}
      <Text style={styles.footerLink} onPress={sendFeedback} accessibilityRole="button">
        Send feedback
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: space.l, paddingBottom: 48 },
  footerLink: { color: colors.accent, fontSize: 15, fontWeight: '600', textAlign: 'center', marginTop: space.xl, padding: space.s },
  tripName: { fontSize: 15, color: colors.muted, marginBottom: space.s },
  nextCard: { backgroundColor: colors.accent, borderRadius: 24, padding: space.xl, gap: space.xs },
  nextTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.s },
  nextLabel: { color: colors.onAccentMuted, fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.8, flexShrink: 1 },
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
  nextTime: { color: '#fff', fontSize: 60, fontFamily: fonts.display, letterSpacing: -2, marginTop: space.s, fontVariant: ['tabular-nums'] },
  nextTitle: { color: '#fff', fontSize: 20, fontFamily: fonts.bold },
  count: { color: '#fff', fontSize: 15, fontWeight: '600', marginTop: space.m },
  names: { color: colors.onAccentMuted, fontSize: 14, lineHeight: 21, marginTop: space.xs },
  quiet: {
    backgroundColor: colors.card,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: space.xl,
    gap: space.s,
  },
  quietLabel: { fontSize: 15, fontWeight: '600', color: colors.muted },
  quietTime: { fontSize: 44, lineHeight: 50, fontFamily: fonts.display, letterSpacing: -1, color: colors.text, fontVariant: ['tabular-nums'] },
  allSet: { fontSize: 15, color: colors.done, fontWeight: '600' },
  quietText: { fontSize: 15, color: colors.muted, lineHeight: 22 },
  overBox: { gap: space.l },
  nudgeLink: { fontSize: 16, color: colors.accent, fontWeight: '600', marginTop: space.xs },
  emptyText: { fontSize: 16, color: colors.muted, lineHeight: 22 },
});
