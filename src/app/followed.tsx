import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';

import { AIRPORTS } from '../domain/airports';
import { followedPlan, pickupPlan } from '../domain/follow';
import type { FollowedTrip } from '../domain/follow';
import { liveLine } from '../domain/live';
import { statusOn } from '../domain/status';
import { timeLabel, zonedToInstant } from '../domain/time';
import type { FlightLeg, Person } from '../domain/types';
import { fetchFollowed } from '../follow/api';
import { checkFollowing } from '../follow/watch';
import { useNow } from '../hooks/useNow';
import { fetchDrive, fetchFlight } from '../live/api';
import { useAppData } from '../state/AppData';
import { deviceZone, Section, SwitchRow } from '../ui/Form';
import { colors, fonts, space } from '../ui/theme';

const API = { flight: fetchFlight, drive: fetchDrive, followed: fetchFollowed };

const city = (code?: string) => (code ? (AIRPORTS[code]?.city ?? code) : undefined);

const mins = (m: number) => (m < 60 ? `${m} min` : m % 60 === 0 ? `${m / 60} h` : `${Math.floor(m / 60)} h ${m % 60} min`);

const list = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

/** "6 people with 2 children: a big car or two, and child seats." Only when it matters. */
function party(people: Person[]): string | undefined {
  const kids = people.filter((p) => p.child).length;
  if (people.length < 5 && kids === 0) return undefined;
  const who = `${people.length} ${people.length === 1 ? 'person' : 'people'}${kids ? ` with ${kids} ${kids === 1 ? 'child' : 'children'}` : ''}`;
  const car = people.length >= 5 ? 'a big car or two, plus room for the bags' : 'room for the bags';
  return `${who}: ${car}${kids ? ', and child seats' : ''}.`;
}

/**
 * A trip this phone follows: when to leave to collect them, where everyone
 * is, and each flight with its live status. Read only: it's their trip.
 */
export default function Followed() {
  const { data, update, viewTrip } = useAppData();
  const { code } = useLocalSearchParams<{ code?: string }>();
  const now = useNow();
  const [busy, setBusy] = useState(false);
  const f = data.following?.find((x) => x.code === code);
  if (!f) {
    return (
      <View style={styles.container}>
        <Text style={styles.lead}>You're not following this trip any more.</Text>
      </View>
    );
  }
  const plan = followedPlan(f);
  const pickup = f.pickup ? pickupPlan(f, now) : undefined;
  const clock = (iso: string) => timeLabel(new Date(iso), deviceZone());
  const set = (patch: Partial<FollowedTrip>) =>
    update((d) => ({ ...d, following: (d.following ?? []).map((x) => (x.code === f.code ? { ...x, ...patch } : x)) }));

  const refresh = async () => {
    setBusy(true);
    try {
      const r = await checkFollowing(data, new Date(), API, true);
      if (r.checked) await update(r.patch);
    } finally {
      setBusy(false);
    }
  };

  const stop = () =>
    Alert.alert('Stop following this trip?', 'You can follow it again with the same code.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Stop following',
        style: 'destructive',
        onPress: () => {
          void update((d) => ({ ...d, following: (d.following ?? []).filter((x) => x.code !== f.code) }));
          router.back();
        },
      },
    ]);

  // A trip in this phone's own family can be changed here too.
  const ours = data.trips.find((t) => t.id === f.trip.id);
  const people = f.people as Person[];
  const quiet = people.filter((p) => !p.child && !statusOn(p, f.trip.id, now)).map((p) => p.name);
  const legs: { label: string; leg: FlightLeg }[] = [
    ...(plan.flight ? [{ label: 'Getting there', leg: plan.flight }] : []),
    ...(plan.stops ?? []).flatMap((s) => (s.flight ? [{ label: `On to ${city(s.flight.destination) ?? 'the next stop'}`, leg: s.flight }] : [])),
    ...(plan.returnFlight ? [{ label: 'Going home', leg: plan.returnFlight }] : []),
  ];

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>{f.trip.name}</Text>
      <Text style={styles.lead}>
        You're following this trip. {f.fetchedAt ? `Updated ${clock(f.fetchedAt)}.` : ''}
      </Text>
      {f.gone ? <Text style={styles.warn}>They've stopped sharing this trip, so it no longer updates.</Text> : null}

      {pickup ? (
        <View style={styles.card}>
          <Text style={styles.cardLabel}>Collecting them</Text>
          <Text style={styles.big}>
            {pickup.landed ? 'Landed' : `Lands ${timeLabel(pickup.lands, pickup.zone)}`}
            {pickup.late ? (pickup.late > 0 ? ` · ${mins(pickup.late)} late` : ` · ${mins(-pickup.late)} early`) : ''}
          </Text>
          <Text style={styles.cardText}>{[pickup.flight, pickup.where].filter(Boolean).join(' · ')}</Text>
          <Text style={styles.cardText}>Out of the airport around {timeLabel(pickup.out, pickup.zone)}</Text>
          {pickup.leave.getTime() > now.getTime() ? (
            <Text style={styles.cardStrong}>
              Leave home at {timeLabel(pickup.leave, pickup.zone)}{' '}
              {pickup.liveDrive ? `(${mins(pickup.driveMinutes)} drive with traffic)` : `(about ${mins(pickup.driveMinutes)} drive)`}
            </Text>
          ) : null}
          {party(people) ? <Text style={styles.cardText}>{party(people)}</Text> : null}
          {!data.home ? (
            <Text style={styles.cardLink} onPress={() => router.push({ pathname: '/place', params: { kind: 'home' } })} accessibilityRole="button">
              Add your home's pin for live traffic ›
            </Text>
          ) : null}
        </View>
      ) : null}

      <Section title="Where they are">
        <View style={styles.inner}>
          {people.map((p) => {
            const s = statusOn(p, f.trip.id, now);
            return s ? (
              <Text key={p.id} style={styles.line}>
                <Text style={styles.name}>{p.name}</Text>
                {`: ${s.label} · ${timeLabel(s.at, deviceZone())}`}
              </Text>
            ) : null;
          })}
          {quiet.length > 0 ? <Text style={styles.quiet}>No update yet from {list(quiet)}</Text> : null}
        </View>
      </Section>

      {legs.map(({ label, leg }) => (
        <Section key={label} title={label}>
          <View style={styles.inner}>
            <FlightLines leg={leg} now={now} clock={clock} />
          </View>
        </Section>
      ))}

      <Section>
        <SwitchRow
          label="I'm collecting them at the airport"
          hint="An alarm when to leave home, from their live landing time and traffic"
          value={f.pickup}
          onChange={(pickup) => void set({ pickup })}
        />
      </Section>
      <Text style={styles.link} onPress={() => void refresh()} accessibilityRole="button">
        {busy ? 'Checking…' : 'Check now'}
      </Text>
      {ours ? (
        <Text
          style={styles.link}
          onPress={() => {
            viewTrip(ours.id);
            router.navigate('/trip');
          }}
          accessibilityRole="button"
        >
          Open the full plan to change it
        </Text>
      ) : null}
      <Text style={[styles.link, { color: colors.danger }]} onPress={stop} accessibilityRole="button">
        Stop following
      </Text>
    </ScrollView>
  );
}

/** One journey: each flight with its times in local time, then the live line. */
function FlightLines({ leg, now, clock }: { leg: FlightLeg; now: Date; clock: (iso: string) => string }) {
  const departs = zonedToInstant(leg.departure, leg.timeZone);
  const to = leg.connections?.length ? leg.connections[0].airport : leg.destination;
  const live = liveLine(leg, departs, now, clock);
  return (
    <>
      <Text style={styles.flight}>
        {[leg.flightNumber, [leg.airport, to].filter(Boolean).join(' → ')].filter(Boolean).join('  ')}
      </Text>
      <Text style={styles.line}>
        Leaves {leg.departure.slice(11, 16)} {city(leg.airport) ? `${city(leg.airport)} time` : ''} · {leg.departure.slice(0, 10)}
        {leg.terminal ? ` · ${leg.terminal}` : ''}
      </Text>
      {live ? <Text style={[styles.quiet, live.stale && { color: colors.warn }]}>{live.text}</Text> : null}
      {(leg.connections ?? []).map((c, i) => {
        const cl = liveLine({ ...c }, zonedToInstant(c.departure, c.timeZone), now, clock);
        return (
          <View key={`${c.flightNumber}-${i}`} style={{ marginTop: space.s }}>
            <Text style={styles.flight}>{[c.flightNumber, [c.airport, c.destination ?? leg.destination].filter(Boolean).join(' → ')].filter(Boolean).join('  ')}</Text>
            <Text style={styles.line}>
              Leaves {c.departure.slice(11, 16)} {city(c.airport) ? `${city(c.airport)} time` : ''}
              {c.terminal ? ` · ${c.terminal}` : ''}
            </Text>
            {cl ? <Text style={[styles.quiet, cl.stale && { color: colors.warn }]}>{cl.text}</Text> : null}
          </View>
        );
      })}
      {leg.lands ? (
        <Text style={styles.line}>
          Lands {leg.lands.slice(11, 16)} {city(leg.destination) ? `${city(leg.destination)} time` : ''}
          {leg.arrivalTerminal ? ` · Terminal ${leg.arrivalTerminal.replace(/^T\s*/i, '')}` : ''}
          {leg.lands.slice(0, 10) !== leg.departure.slice(0, 10) ? ` · ${leg.lands.slice(0, 10)}` : ''}
        </Text>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  container: { padding: space.l, paddingBottom: 48, gap: space.m },
  title: { fontSize: 26, fontFamily: fonts.display, color: colors.text },
  lead: { fontSize: 15, color: colors.muted, lineHeight: 21 },
  warn: { fontSize: 15, color: colors.warn, lineHeight: 21 },
  card: { backgroundColor: colors.accent, borderRadius: 20, padding: space.l, gap: 4 },
  cardLabel: { fontSize: 12, fontWeight: '600', letterSpacing: 0.8, textTransform: 'uppercase', color: colors.onAccentMuted },
  big: { fontSize: 24, fontFamily: fonts.display, color: '#fff' },
  cardText: { fontSize: 15, color: colors.onAccentMuted },
  cardStrong: { fontSize: 16, fontFamily: fonts.bold, color: '#fff', marginTop: space.xs },
  cardLink: { fontSize: 15, color: '#fff', fontWeight: '600', marginTop: space.s },
  inner: { padding: space.l, gap: 2 },
  line: { fontSize: 15, color: colors.text, marginTop: 2 },
  name: { fontWeight: '600' },
  quiet: { fontSize: 14, color: colors.muted, marginTop: 2 },
  flight: { fontSize: 16, fontFamily: fonts.bold, color: colors.text },
  link: { fontSize: 16, color: colors.accent, fontWeight: '600', paddingVertical: space.s },
});
