import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { describeChanges, withHomeTimes, withStayTimes } from '../domain/driveTime';
import type { DriveChange } from '../domain/driveTime';
import { isGoing, tripFor } from '../domain/people';
import { upcomingTrips } from '../domain/trips';
import type { Trip } from '../domain/types';
import { isShortMapsLink, mapsLink, parsePin, pinLabel } from '../domain/places';
import type { Place } from '../domain/places';
import { airportPoint } from '../domain/airportPins';
import { stayAirport } from '../domain/stops';
import { findPlaces } from '../live/api';
import type { FoundPlace } from '../live/api';
import { useAppData } from '../state/AppData';
import { PrimaryButton, Section, formatMinutes } from '../ui/Form';
import { colors, space } from '../ui/theme';

/**
 * Home (this phone's person, kept on the phone) or where a trip stays
 * (shared with everyone going), as a name and a map pin. Rides from the
 * airport then go straight there in Uber, and the driver gets a map link.
 */
export default function PlaceScreen() {
  // `stop` names a further stop's hotel on a multi-stop trip; without it, the trip's first.
  const { kind, trip: tripId, stop: stopId } = useLocalSearchParams<{ kind?: string; trip?: string; stop?: string }>();
  const { data, update } = useAppData();
  const stay = kind === 'stay';
  const trip = stay ? data.trips.find((t) => t.id === tripId) : undefined;
  const stop = stopId ? trip?.stops?.find((s) => s.id === stopId) : undefined;
  const saved = stay ? (stopId ? stop?.stay : trip?.stay) : data.home;
  const booked = stopId ? stop?.checkout : trip?.checkout;
  const [name, setName] = useState(saved?.name ?? booked?.hotelName ?? '');
  // One box for all of it: a name, an address, a Google Maps link or a pin's numbers.
  const [text, setText] = useState(saved ? '' : (booked?.notes?.trim().split('\n')[0] || booked?.hotelName || ''));
  const [pin, setPin] = useState(saved && { lat: saved.lat, lng: saved.lng });
  const [found, setFound] = useState<FoundPlace[]>([]);
  const [problem, setProblem] = useState<string>();
  const [looking, setLooking] = useState(false);
  // What the last lookup was for: a slow answer for older text is dropped.
  const latest = useRef('');

  const choose = (p: { lat: number; lng: number }, called?: string) => {
    setPin({ lat: p.lat, lng: p.lng });
    if (called) setName(called);
    setFound([]);
    setText('');
  };

  /** A pasted pin or link is read straight away; anything else waits for Find. */
  const type = (t: string) => {
    setText(t);
    latest.current = t;
    setProblem(undefined);
    setFound([]);
    const p = parsePin(t);
    if (p) choose(p);
    else if (isShortMapsLink(t)) void openLink(t);
  };

  const openLink = async (t: string) => {
    // A share link from the Maps app only says where it goes once opened.
    setLooking(true);
    try {
      const res = await fetch(t.trim().match(/https?:\/\/\S+/)![0]);
      const p = parsePin(res.url) ?? parsePin((await res.text()).slice(0, 200_000));
      if (latest.current !== t) return;
      // Shared from the Maps app, the place's name comes before the link.
      if (p) choose(p, t.split(/https?:/)[0].trim().split('\n')[0] || undefined);
      else setProblem('That link doesn’t say where the place is. Try its name or address instead.');
    } catch {
      if (latest.current === t) setProblem('Couldn’t open that link. Check you’re online, or try the name or address.');
    } finally {
      if (latest.current === t) setLooking(false);
    }
  };

  const find = async () => {
    const q = text.trim();
    if (q.length < 3 || isShortMapsLink(q)) return;
    latest.current = text;
    setLooking(true);
    setProblem(undefined);
    // Near the trip's airport first: there are many Grand Hotels.
    const next = trip ?? upcomingTrips(data.trips, new Date())[0];
    const code = stay ? (trip && stayAirport(trip, stopId ? (trip.stops ?? []).findIndex((s) => s.id === stopId) : -1)) : next?.flight?.airport;
    const places = await findPlaces(q, airportPoint(code));
    if (latest.current !== text) return;
    setLooking(false);
    if (!places) setProblem(NO_SEARCH);
    else if (places.length === 0) setProblem('Nothing found for that. Add the town, or try the address.');
    else setFound(places);
  };

  /** Drive times from this pin, for one trip as it is now. */
  const timesFor = (t: Trip, place: Place) => (stay ? withStayTimes(t, place, stopId) : withHomeTimes(t, data.meId, place, data.owners));
  /** The trip with this pin as its hotel's: the first stay's, or the stop's. */
  const withPin = (t: Trip, place: Place | undefined): Trip =>
    stopId ? { ...t, stops: t.stops?.map((s) => (s.id === stopId ? { ...s, stay: place } : s)) } : { ...t, stay: place };

  const save = async (place: Place | undefined, timedIds?: Set<string>) => {
    await update((d) => {
      // Worked out again on each trip as it is now, so changes synced from
      // another phone while the question was open aren't undone.
      const trips = d.trips.map((t) => {
        const base = place && timedIds?.has(t.id) ? timesFor(t, place).trip : t;
        return stay && t.id === tripId ? withPin(base, place) : base;
      });
      return stay ? { ...d, trips } : { ...d, trips, home: place };
    });
    router.back();
  };

  /**
   * Saves the pin, first offering the drive times it gives: the hotel to
   * its airports for everyone on the trip, or home to the airports on this
   * person's coming trips.
   */
  const saveWithTimes = (place: Place) => {
    const timedIds = new Set<string>();
    const changes: DriveChange[] = [];
    const now = new Date();
    // Coming trips by this person's own flights, which can end later than the trip's.
    const targets = stay
      ? [trip!]
      : data.trips.filter((t) => isGoing(t, data.meId) && upcomingTrips([tripFor(t, data.meId)], now).length > 0);
    for (const t of targets) {
      const r = timesFor(t, place);
      if (r.changes.length === 0) continue;
      timedIds.add(t.id);
      for (const c of r.changes) if (!changes.some((x) => x.airport === c.airport)) changes.push(c);
    }
    if (changes.length === 0) return save(place);
    Alert.alert(
      'Use these drive times?',
      `${describeChanges(changes, formatMinutes)}\n\nWorked out from the map, without traffic. Your plan moves to match, and you can still change them under Edit trip.`,
      [
        { text: 'Keep my times', style: 'cancel', onPress: () => save(place) },
        { text: 'Use them', onPress: () => save(place, timedIds) },
      ],
    );
  };

  if (stay && (!trip || (stopId && !stop))) return null;
  const clean = name.trim();
  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <Text style={styles.intro}>
        {stay
          ? `Where everyone on ${trip!.name} is staying. Rides from the airport go here, and it’s shared with everyone going.`
          : 'Rides home from the airport go here, and rides to the airport start here. It stays on this phone.'}
      </Text>
      {pin ? (
        <>
          <Section title="Name">
            <TextInput
              style={styles.input}
              value={name}
              onChangeText={setName}
              placeholder={stay ? 'e.g. Hotel Lakeview' : 'e.g. Home'}
              placeholderTextColor={colors.muted}
              accessibilityLabel={stay ? 'Name of the place' : 'Name for home'}
            />
          </Section>
          <Text style={styles.check} onPress={() => Linking.openURL(mapsLink(pin)).catch(() => {})} accessibilityRole="link">
            Pin at {pinLabel(pin)}. Check it on the map ›
          </Text>
        </>
      ) : null}
      <Section title={pin ? 'Somewhere else?' : 'Find it'}>
        <View style={styles.search}>
          <TextInput
            style={[styles.input, { flex: 1 }]}
            value={text}
            onChangeText={type}
            onSubmitEditing={() => void find()}
            returnKeyType="search"
            placeholder="Name, address or Google Maps link"
            placeholderTextColor={colors.muted}
            autoCorrect={false}
            accessibilityLabel="Name, address or Google Maps link"
          />
          <Pressable style={styles.find} onPress={() => void find()} accessibilityRole="button">
            <Text style={styles.findText}>Find</Text>
          </Pressable>
        </View>
      </Section>
      {looking ? <Text style={styles.help}>Looking…</Text> : null}
      {found.length > 0 ? (
        <Section title="Which one?">
          {found.map((p) => (
            <Pressable key={`${p.lat},${p.lng}`} style={styles.result} onPress={() => choose(p, p.name || p.address)} accessibilityRole="button">
              <Text style={styles.resultName}>{p.name || p.address}</Text>
              {p.name ? <Text style={styles.resultAddress}>{p.address}</Text> : null}
            </Pressable>
          ))}
        </Section>
      ) : null}
      {problem ? <Text style={styles.problem}>{problem}</Text> : null}
      {problem === NO_SEARCH ? (
        <Text style={styles.check} onPress={() => Linking.openURL(`https://www.google.com/maps/search/?${new URLSearchParams({ api: '1', query: text.trim() }).toString()}`).catch(() => {})} accessibilityRole="link">
          Look for it in Google Maps ›
        </Text>
      ) : null}
      <PrimaryButton label="Save" onPress={() => pin && saveWithTimes({ ...pin, ...(clean && { name: clean }) })} disabled={!pin} />
      {saved ? (
        <Text style={styles.remove} onPress={() => save(undefined)} accessibilityRole="button">
          Remove {stay ? 'the hotel' : 'home'}
        </Text>
      ) : null}
    </ScrollView>
  );
}

const NO_SEARCH = 'Search isn’t available right now. Find the place in Google Maps, tap Share, copy the link and paste it here.';

const styles = StyleSheet.create({
  container: { padding: space.l, paddingBottom: space.xl * 2 },
  intro: { fontSize: 15, color: colors.muted, lineHeight: 21, marginBottom: space.m },
  search: { flexDirection: 'row', alignItems: 'center' },
  find: { minHeight: 48, justifyContent: 'center', paddingHorizontal: space.l },
  findText: { fontSize: 16, color: colors.accent, fontWeight: '700' },
  result: { padding: space.l, minHeight: 48 },
  resultName: { fontSize: 16, color: colors.text, fontWeight: '600' },
  resultAddress: { fontSize: 14, color: colors.muted, marginTop: 2, lineHeight: 20 },
  input: { fontSize: 16, color: colors.text, padding: space.l },
  help: { fontSize: 13, color: colors.muted, lineHeight: 18, marginHorizontal: space.s, marginBottom: space.m },
  problem: { fontSize: 14, color: colors.danger, marginHorizontal: space.s, marginBottom: space.m },
  check: { fontSize: 15, color: colors.accent, fontWeight: '600', marginHorizontal: space.s, marginBottom: space.l },
  remove: { fontSize: 15, color: colors.danger, fontWeight: '600', textAlign: 'center', marginTop: space.l },
});
