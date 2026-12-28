import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { describeChanges, driveSource, roadDrives, withHomeTimes, withStayTimes } from '../domain/driveTime';
import type { Drive, DriveChange } from '../domain/driveTime';
import { isGoing, myTrips, tripFor } from '../domain/people';
import { upcomingTrips } from '../domain/trips';
import type { Trip } from '../domain/types';
import { isShortMapsLink, mapsLink, parsePin, pinLabel } from '../domain/places';
import type { Place } from '../domain/places';
import { MAIN_HOME, dropPlace, homeFor, putPlace, savedPlaces } from '../domain/savedPlaces';
import type { SavedPlace } from '../domain/savedPlaces';
import { airportPoint } from '../domain/airportPins';
import { stayAirport } from '../domain/stops';
import { fetchDriveSoon, findPlaces } from '../live/api';
import type { FoundPlace } from '../live/api';
import { useAppData } from '../state/AppData';
import { newId } from '../storage/store';
import { PrimaryButton, Section, SwitchRow, formatMinutes } from '../ui/Form';
import { colors, space } from '../ui/theme';

/**
 * Home or another saved place (this phone's person, kept on the phone), or
 * where a trip stays (shared with everyone going), as a name and a map pin. Rides from the
 * airport then go straight there in Uber, and the driver gets a map link.
 */
export default function PlaceScreen() {
  // `stop` names a further stop's hotel on a multi-stop trip; without it, the trip's first.
  // `use` is a saved place picked for the stay; `id` a saved place to change, unset for a new one.
  const { kind, trip: tripId, stop: stopId, use, id } = useLocalSearchParams<{ kind?: string; trip?: string; stop?: string; use?: string; id?: string }>();
  const { data, update } = useAppData();
  const stay = kind === 'stay';
  const trip = stay ? data.trips.find((t) => t.id === tripId) : undefined;
  const stop = stopId ? trip?.stops?.find((s) => s.id === stopId) : undefined;
  const other = kind === 'saved';
  const mine = savedPlaces(data);
  const picked = stay ? mine.find((p) => p.id === use) : undefined;
  const saved: Place | undefined = stay ? (stopId ? stop?.stay : trip?.stay) : other ? data.places?.find((p) => p.id === id) : data.home;
  const booked = stopId ? stop?.checkout : trip?.checkout;
  const [name, setName] = useState(picked?.name ?? saved?.name ?? booked?.hotelName ?? '');
  // One box for all of it: a name, an address, a Google Maps link or a pin's numbers.
  const [text, setText] = useState(saved || picked ? '' : (booked?.notes?.trim().split('\n')[0] || booked?.hotelName || ''));
  const [pin, setPin] = useState<{ lat: number; lng: number } | undefined>(picked ?? saved);
  // Whose place it is: unset for a hotel. A new saved place is most often another home.
  const [placeKind, setPlaceKind] = useState<Place['kind']>(picked?.kind ?? saved?.kind ?? (other ? 'home' : undefined));
  const [keep, setKeep] = useState(false);
  const [found, setFound] = useState<FoundPlace[]>([]);
  const [problem, setProblem] = useState<string>();
  const [looking, setLooking] = useState(false);
  const [timing, setTiming] = useState(false);
  // What the last lookup was for: a slow answer for older text is dropped.
  const latest = useRef('');
  const savedId = useRef(id ?? newId());

  /** One of their saved places, for this trip. */
  const useSaved = (p: SavedPlace) => {
    choose(p, p.name);
    setPlaceKind(p.kind);
    setKeep(false);
  };

  const choose = (p: { lat: number; lng: number }, called?: string) => {
    setPin({ lat: p.lat, lng: p.lng });
    if (called) setName(called);
    // Somewhere new on a trip is a hotel until they say otherwise.
    if (stay) setPlaceKind(undefined);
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
    const next = trip ?? upcomingTrips(myTrips(data), new Date())[0];
    const code = stay ? (trip && stayAirport(trip, stopId ? (trip.stops ?? []).findIndex((s) => s.id === stopId) : -1)) : next?.flight?.airport;
    const places = await findPlaces(q, airportPoint(code));
    if (latest.current !== text) return;
    setLooking(false);
    if (!places) setProblem(NO_SEARCH);
    else if (places.length === 0) setProblem('Nothing found for that. Add the town, or try the address.');
    else setFound(places);
  };

  /** The stays on a trip that are at the saved place being changed: undefined for the first, else the stop's id. */
  const staysHere = (t: Trip): (string | undefined)[] => {
    const here = (p: Place | undefined) => other && !!saved && !!p?.kind && p.lat === saved.lat && p.lng === saved.lng;
    return [...(here(t.stay) ? [undefined] : []), ...(t.stops ?? []).filter((s) => here(s.stay)).map((s) => s.id)];
  };
  /** Drive times from this pin, for one trip as it is now: as where it stays, the home it starts from, or both. */
  const timesFor = (t: Trip, place: Place, drive?: Drive, startsHere = true) => {
    if (stay) return withStayTimes(t, place, stopId, drive);
    const start = startsHere ? withHomeTimes(t, data.meId, place, data.owners, drive) : { trip: t, changes: [] };
    return staysHere(t).reduce((r, at) => {
      const next = withStayTimes(r.trip, place, at, drive);
      return { trip: next.trip, changes: [...r.changes, ...next.changes] };
    }, start);
  };
  /** The trip with this pin as its hotel's: the first stay's, or the stop's. */
  const withPin = (t: Trip, place: Place | undefined): Trip =>
    stopId ? { ...t, stops: t.stops?.map((s) => (s.id === stopId ? { ...s, stay: place } : s)) } : { ...t, stay: place };

  const save = async (place: Place | undefined, timedIds?: Set<string>, drive?: Drive, startIds?: Set<string>) => {
    await update((d) => {
      // Worked out again on each trip as it is now, so changes synced from
      // another phone while the question was open aren't undone.
      const trips = d.trips.map((t) => {
        const base = place && timedIds?.has(t.id) ? timesFor(t, place, drive, startIds?.has(t.id)).trip : t;
        return stay && t.id === tripId ? withPin(base, place) : base;
      });
      const next = { ...d, trips };
      if (stay) return place && keep ? putPlace(next, { ...place, id: newId(), name: place.name!, kind: place.kind ?? 'other' }) : next;
      if (other) return place ? putPlace(next, { ...place, id: savedId.current, name: place.name!, kind: place.kind ?? 'other' }) : dropPlace(next, savedId.current);
      return { ...next, home: place };
    });
    router.back();
  };

  /**
   * Saves the pin, first offering the drive times it gives: the hotel to
   * its airports for everyone on the trip, or home to the airports on this
   * person's coming trips.
   */
  const saveWithTimes = async (place: Place) => {
    const timedIds = new Set<string>();
    const changes: DriveChange[] = [];
    const now = new Date();
    // Another home only moves the trips that start from it.
    const after = other ? putPlace(data, { ...place, id: savedId.current, name: place.name!, kind: place.kind ?? 'other' }) : { ...data, home: place };
    const homeId = other ? savedId.current : MAIN_HOME;
    const startsAt = (t: Trip) => homeFor(after, tripFor(t, data.meId))?.id === homeId;
    // Coming trips by this person's own flights, which can end later than the trip's.
    const targets = stay
      ? [trip!]
      : data.trips.filter((t) => isGoing(t, data.meId) && upcomingTrips([tripFor(t, data.meId)], now).length > 0 && (startsAt(t) || staysHere(t).length > 0));
    const startIds = new Set(stay ? [] : targets.filter(startsAt).map((t) => t.id));
    // By road where that can be looked up: a map estimate is rough on a long drive.
    setTiming(true);
    const road = await roadDrives((drive) => targets.forEach((t) => timesFor(t, place, drive, startIds.has(t.id))), fetchDriveSoon);
    setTiming(false);
    for (const t of targets) {
      const r = timesFor(t, place, road.drive, startIds.has(t.id));
      if (r.changes.length === 0) continue;
      timedIds.add(t.id);
      for (const c of r.changes) if (!changes.some((x) => x.airport === c.airport)) changes.push(c);
    }
    if (changes.length === 0) return save(place);
    Alert.alert(
      'Use these drive times?',
      `${describeChanges(changes, formatMinutes)}\n\n${driveSource(road)} Your plan moves to match, and you can still change them under Edit trip.`,
      [
        { text: 'Keep my times', style: 'cancel', onPress: () => save(place) },
        { text: 'Use them', onPress: () => save(place, timedIds, road.drive, startIds) },
      ],
    );
  };

  if (stay && (!trip || (stopId && !stop))) return null;
  const clean = name.trim();
  // The home this trip starts from isn't where it's going.
  const start = trip && homeFor(data, tripFor(trip, data.meId));
  const offers = stay ? mine.filter((p) => p.id !== start?.id) : [];
  const same = (p: Place) => !!pin && p.lat === pin.lat && p.lng === pin.lng;
  // A saved place is picked by its name, so it needs one.
  const unnamed = (other || keep || !!placeKind) && !clean;
  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <Text style={styles.intro}>
        {stay
          ? `Where everyone on ${trip!.name} is staying. Rides from the airport go here, and it’s shared with everyone going.`
          : other
            ? 'Somewhere you go back to: another home, your parents’ house, a friend’s. Pick it for any trip. It stays on this phone.'
            : 'Rides home from the airport go here, and rides to the airport start here. It stays on this phone.'}
      </Text>
      {offers.length > 0 ? (
        <Section title="Your places">
          {offers.map((p) => (
            <Pressable key={p.id} style={styles.saved} onPress={() => useSaved(p)} accessibilityRole="button" accessibilityState={{ selected: same(p) }}>
              <Text style={[styles.resultName, { flex: 1 }]}>{p.name}</Text>
              {same(p) ? <Text style={styles.tick}>✓</Text> : null}
            </Pressable>
          ))}
        </Section>
      ) : null}
      {pin ? (
        <>
          <Section title="Name">
            <TextInput
              style={styles.input}
              value={name}
              onChangeText={setName}
              placeholder={stay ? 'e.g. Hotel Lakeview' : other ? 'e.g. London home' : 'e.g. Home'}
              placeholderTextColor={colors.muted}
              accessibilityLabel={stay || other ? 'Name of the place' : 'Name for home'}
            />
          </Section>
          <Text style={styles.check} onPress={() => Linking.openURL(mapsLink(pin)).catch(() => {})} accessibilityRole="link">
            Pin at {pinLabel(pin)}. Check it on the map ›
          </Text>
          {other || (stay && !mine.some(same)) ? (
            <Section>
              {stay ? <SwitchRow label="Save to your places" hint="To pick it again for another trip" value={keep} onChange={(on) => { setKeep(on); setPlaceKind(on ? 'home' : undefined); }} /> : null}
              {other || keep ? (
                <SwitchRow
                  label="This is one of my homes"
                  hint="Trips from the airport near it start here"
                  value={placeKind === 'home'}
                  onChange={(on) => setPlaceKind(on ? 'home' : 'other')}
                />
              ) : null}
            </Section>
          ) : null}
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
      <PrimaryButton label={timing ? 'Checking the drive…' : 'Save'} onPress={() => pin && void saveWithTimes({ lat: pin.lat, lng: pin.lng, ...(clean && { name: clean }), ...(placeKind && { kind: placeKind }) })} disabled={!pin || unnamed || timing} />
      {pin && unnamed ? <Text style={styles.help}>Give it a name first, so you can tell your places apart.</Text> : null}
      {saved ? (
        <Text style={styles.remove} onPress={() => save(undefined)} accessibilityRole="button">
          Remove {stay ? 'from this trip' : other ? 'this place' : 'home'}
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
  saved: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.l, minHeight: 52, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  tick: { fontSize: 18, color: colors.accent, fontWeight: '700' },
  input: { fontSize: 16, color: colors.text, padding: space.l },
  help: { fontSize: 13, color: colors.muted, lineHeight: 18, marginHorizontal: space.s, marginBottom: space.m },
  problem: { fontSize: 14, color: colors.danger, marginHorizontal: space.s, marginBottom: space.m },
  check: { fontSize: 15, color: colors.accent, fontWeight: '600', marginHorizontal: space.s, marginBottom: space.l },
  remove: { fontSize: 15, color: colors.danger, fontWeight: '600', textAlign: 'center', marginTop: space.l },
});
