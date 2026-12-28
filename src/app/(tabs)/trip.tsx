import { Link, router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, BackHandler, Linking, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';

import { liveLine, livePlan } from '../../domain/live';
import { timeLabel, zonedToInstant } from '../../domain/time';
import { followedPlan, pickupPlan } from '../../domain/follow';
import { myTrips, plannedTrips, travellers, tripFor } from '../../domain/people';
import { withTraffic } from '../../domain/traffic';
import { tripChecklistText } from '../../domain/shareText';
import { checkInPath } from '../../domain/checkin';
import { doneLabel, stepDone, stepFlight, toggleStep } from '../../domain/stepsDone';
import { buildTimeline } from '../../domain/timeline';
import { journeyFlights, journeyOver } from '../../domain/journeys';
import { AIRPORTS } from '../../domain/airports';
import { planJourneys, stayAirport, stopName, zoneCity } from '../../domain/stops';
import { directionsTo } from '../../domain/rides';
import { describeChanges, driveSource, roadDrives, withHomeTimes } from '../../domain/driveTime';
import { homeFor, homes, nearAirport, savedPlaces } from '../../domain/savedPlaces';
import { formatTripDays, pastTrips, stayDates, tripSpan, upcomingTrips } from '../../domain/trips';
import { stepItemNames } from '../../domain/tripItems';
import { fetchDriveSoon } from '../../live/api';
import type { Person, TimelineStep, Trip } from '../../domain/types';
import { useNow } from '../../hooks/useNow';
import { useAppData } from '../../state/AppData';
import { useSync } from '../../sync/SyncProvider';
import { BeforeYouGo } from '../../ui/BeforeYouGo';
import { PrimaryButton, deviceZone, formatLocalDate, formatMinutes } from '../../ui/Form';
import { BoardingPasses } from '../../ui/BoardingPasses';
import { JourneyRides, stepAction } from '../../ui/RideLinks';
import { FamilyStatus } from '../../ui/FamilyStatus';
import { FollowShare } from '../../ui/FollowShare';
import { Tickets } from '../../ui/Tickets';
import { Timeline } from '../../ui/Timeline';
import { TrainJourney } from '../../ui/TrainJourney';
import { Logo } from '../../ui/Icons';
import { colors, fonts, space } from '../../ui/theme';

export default function TripScreen() {
  const { data, currentTrip, viewingId, ready } = useAppData();
  if (!ready) return null;
  // The tab opens on the list of trips, even with just one. Tap one to open it.
  // Someone following another family's trip, with none of their own, still gets the list.
  if ((myTrips(data).length + plannedTrips(data).length > 0 || (data.following?.length ?? 0) > 0) && !viewingId) return <TripList />;

  if (!currentTrip) {
    return (
      <View style={styles.empty}>
        <Logo size={56} />
        <Text style={styles.emptyTitle}>No trips yet</Text>
        <Text style={styles.emptyText}>Add a booking screenshot or your flight number. StashCall plans the day backwards from take-off.</Text>
        <PrimaryButton label="Add your first trip" onPress={() => router.push({ pathname: '/trip/edit', params: { new: '1' } })} />
        <Text style={styles.pastToggle} onPress={() => router.push('/follow')} accessibilityRole="button">
          Got a code to follow someone's trip?
        </Text>
      </View>
    );
  }
  return <TripDetail key={currentTrip.id} trip={currentTrip} />;
}

const DAY = 24 * 3600 * 1000;

/** "Today", "Tomorrow", "In 11 days", "On now". */
function countdown(trip: Trip, now: Date): string | undefined {
  const span = tripSpan(trip);
  if (!span) return undefined;
  if (span.start.getTime() <= now.getTime()) return 'On now';
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((midnight(span.start) - midnight(now)) / DAY);
  return days <= 0 ? 'Today' : days === 1 ? 'Tomorrow' : `In ${days} days`;
}

/** "Mahiman and Bajrang", "Mahiman, Bajrang and Asha". Empty without profiles. */
function goingNames(trip: Trip, people: Person[]): string {
  const names = travellers(trip, people).map((p) => p.name);
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * Every trip: the next one as a big card with a countdown, the rest coming
 * up as rows, and the ones that are over folded away.
 */
function TripList() {
  const { data, viewTrip } = useAppData();
  const now = useNow();
  const [showPast, setShowPast] = useState(false);
  // Judged as this phone's person travels, as reminders are.
  const mine = (t: Trip) => withTraffic(livePlan(t, data.meId), data.traffic, now);
  // Only trips this person is on. The family's other trips aren't shown; following one brings it in below.
  const own = myTrips(data);
  const byId = new Map(data.trips.map((t) => [t.id, t]));
  const coming = upcomingTrips(own.map(mine), now).map((t) => byId.get(t.id)!);
  const over = pastTrips(own.map(mine), now).map((t) => byId.get(t.id)!);
  const [next, ...later] = coming;
  const year = now.getFullYear();
  const meta = (t: Trip) => [formatTripDays(mine(t), year), mine(t).flight ? route(mine(t).flight!) : undefined].filter(Boolean).join(' · ');
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.header}>
        <Text style={[styles.title, { flex: 1 }]}>Your trips</Text>
        <Link href={{ pathname: '/trip/edit', params: { new: '1' } }} style={styles.edit} accessibilityRole="button">
          New trip
        </Link>
      </View>
      {next ? (
        <Pressable style={styles.nextCard} onPress={() => viewTrip(next.id)} accessibilityRole="button" accessibilityHint="Open this trip">
          <Text style={styles.nextLabel}>Next trip</Text>
          <Text style={styles.nextName}>{next.name}</Text>
          <Text style={styles.nextMeta}>{meta(next)}</Text>
          {goingNames(next, data.owners) ? <Text style={styles.nextMeta}>{goingNames(next, data.owners)}</Text> : null}
          {countdown(mine(next), now) ? (
            <View style={styles.countdown}>
              <Text style={styles.countdownText}>{countdown(mine(next), now)}</Text>
            </View>
          ) : null}
        </Pressable>
      ) : (
        <Text style={styles.note}>Nothing planned. Tap New trip to add one.</Text>
      )}
      {later.length > 0 ? <Text style={styles.listHeading}>Coming up</Text> : null}
      {later.map((t) => (
        <TripRow key={t.id} trip={t} meta={meta(t)} who={goingNames(t, data.owners)} onPress={() => viewTrip(t.id)} />
      ))}
      {over.length > 0 ? (
        <Text style={styles.pastToggle} onPress={() => setShowPast(!showPast)} accessibilityRole="button" accessibilityState={{ expanded: showPast }}>
          {showPast ? 'Hide past trips' : `Past trips (${over.length}) ›`}
        </Text>
      ) : null}
      {showPast
        ? over.map((t) => <TripRow key={t.id} trip={t} meta={meta(t)} who={goingNames(t, data.owners)} onPress={() => viewTrip(t.id)} past />)
        : null}
      <Following />
    </ScrollView>
  );
}

/** Other families' trips this phone follows, and a way to follow one. */
function Following() {
  const { data, viewTrip } = useAppData();
  const now = useNow();
  const following = data.following ?? [];
  // Ones planned here for someone else, unless they're followed by code already.
  const mine = plannedTrips(data).filter((t) => !following.some((f) => f.trip.id === t.id));
  const planned = [...upcomingTrips(mine, now), ...pastTrips(mine, now)];
  const year = now.getFullYear();
  return (
    <>
      {following.length + planned.length > 0 ? <Text style={styles.listHeading}>Trips you follow</Text> : null}
      {planned.map((t) => {
        const plan = livePlan(t);
        const names = goingNames(t, data.owners);
        return (
          <TripRow
            key={t.id}
            trip={t}
            meta={[formatTripDays(plan, year), plan.flight ? route(plan.flight) : undefined].filter(Boolean).join(' · ')}
            who={names ? `You planned this for ${names}` : 'You planned this'}
            onPress={() => viewTrip(t.id)}
          />
        );
      })}
      {following.map((f) => {
        const p = f.pickup ? pickupPlan(f, now) : undefined;
        const plan = followedPlan(f);
        const meta = [formatTripDays(plan, year), plan.flight ? route(plan.flight) : undefined].filter(Boolean).join(' · ');
        const who = f.gone
          ? 'No longer shared'
          : p && !p.landed && p.leave.getTime() - now.getTime() < 24 * 3600_000
            ? `Leave home at ${timeLabel(p.leave, p.zone)} to collect them`
            : f.people.filter((x) => !x.child).map((x) => x.name).join(', ');
        return (
          <TripRow
            key={f.code}
            trip={f.trip}
            meta={meta}
            who={who}
            onPress={() => router.push({ pathname: '/followed', params: { code: f.code } })}
            past={f.gone}
          />
        );
      })}
      <Text style={styles.pastToggle} onPress={() => router.push('/follow')} accessibilityRole="button">
        Follow someone's trip ›
      </Text>
    </>
  );
}

function TripRow({ trip, meta, who, onPress, past }: { trip: Trip; meta: string; who: string; onPress: () => void; past?: boolean }) {
  return (
    <Pressable style={[styles.row, past && styles.rowPast]} onPress={onPress} accessibilityRole="button">
      <View style={{ flex: 1 }}>
        <Text style={styles.rowName} numberOfLines={1}>
          {trip.name}
        </Text>
        <Text style={styles.rowMeta}>{meta}</Text>
        {who ? <Text style={styles.rowMeta}>{who}</Text> : null}
      </View>
      <Text style={styles.chevron}>›</Text>
    </Pressable>
  );
}

/**
 * One trip. The top is shared by everyone going; below it, each person's
 * plan: their route, connections and day, on this phone's person first.
 */
function TripDetail({ trip }: { trip: Trip }) {
  const { data, viewTrip, update } = useAppData();
  const now = useNow();
  const going = travellers(trip, data.owners);
  const [pid, setPid] = useState(() => (going.some((p) => p.id === data.meId) ? data.meId : going[0]?.id));
  const person = going.find((p) => p.id === pid);
  // Live flight times for everyone; live traffic only on this phone's own plan.
  const planOf = (id?: string) => (id === data.meId ? withTraffic(livePlan(trip, id), data.traffic, now) : livePlan(trip, id));
  const plan = planOf(person?.id ?? data.meId);
  const mine = planOf(data.meId);
  const steps = buildTimeline(plan);
  // Once the way there is over, it folds away and the way home leads.
  const outDone = !!plan.flight && journeyOver(plan.flight, now);
  const [showDone, setShowDone] = useState(false);
  // Whose plan this is: ticks on it are theirs, whoever taps them.
  const planId = person?.id ?? data.meId;
  // Ride links are for the person holding this phone.
  const isMe = (person?.id ?? data.meId) === data.meId;
  // This phone's flights as booked, before live times move them.
  const booked = tripFor(trip, data.meId);
  const places = { home: homeFor(data, booked), stay: trip.stay };
  const share = () =>
    Share.share({ message: tripChecklistText(mine, data.items, data.owners, formatLocalDate) }).catch(() => {});
  const days = formatTripDays(plan, now.getFullYear());
  // The phone's back button goes back to the list of trips, like "All trips".
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        viewTrip(undefined);
        return true;
      });
      return () => sub.remove();
    }, [viewTrip]),
  );
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.back} onPress={() => viewTrip(undefined)} accessibilityRole="button">
        ‹ All trips
      </Text>
      <Text style={styles.title}>{trip.name}</Text>
      <Text style={styles.note}>
        {[days, goingNames(trip, data.owners)].filter(Boolean).join(' · ')}
      </Text>
      {/* Quiet text links, so the plan below gets the attention. */}
      <View style={styles.actions}>
        <Link href="/trip/edit" style={styles.action} accessibilityRole="button">
          Edit trip
        </Link>
        <Text style={styles.action} onPress={share} accessibilityRole="button" accessibilityLabel="Share checklist">
          Share
        </Text>
      </View>
      <SharedWith trip={trip} />
      <FollowShare trip={trip} />
      <FamilyStatus trip={trip} now={now} />
      {going.length > 1 ? (
        <View style={styles.plans}>
          <Text style={styles.whoHeading}>Plans</Text>
          <View style={styles.planChips}>
            {going.map((p) => {
              const on = p.id === person?.id;
              return (
                <Pressable
                  key={p.id}
                  onPress={() => setPid(p.id)}
                  style={[styles.pick, on && styles.pickOn]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                >
                  <Text style={[styles.pickName, on && styles.pickNameOn]}>{p.id === data.meId ? `${p.name} (you)` : p.name}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}
      {isMe && (plan.flight || plan.returnFlight) ? <StartHome trip={booked} /> : null}
      {plan.stops?.length ? (
        <MultiStop trip={trip} plan={plan} steps={steps} isMe={isMe} booked={booked} now={now} />
      ) : (
        <>
          {plan.flight && outDone && !showDone ? (
            <Text style={styles.doneJourney} onPress={() => setShowDone(true)} accessibilityRole="button">
              ✓ Getting there · {route(plan.flight)} · done. Show ›
            </Text>
          ) : plan.flight ? (
            <Journey label="Getting there" f={plan.flight} lead={!outDone}>
              {isMe && !outDone ? <JourneyRides f={plan.flight} leave={steps.find((s) => s.kind === 'leave')} home={false} places={places} bookedLands={booked.flight?.lands} dark group={going.length > 1} /> : null}
            </Journey>
          ) : null}
          {plan.returnFlight ? (
            <Journey label="Coming home" f={plan.returnFlight} lead={!!plan.flight && outDone}>
              {isMe ? <JourneyRides f={plan.returnFlight} leave={steps.find((s) => s.kind === 'returnLeave')} home places={places} bookedLands={booked.returnFlight?.lands} dark={!!plan.flight && outDone} group={going.length > 1} /> : null}
            </Journey>
          ) : null}
          {plan.checkout || trip.stay || plan.flight ? <StayRow trip={trip} /> : null}
        </>
      )}
      <Text style={styles.sectionHeading}>Day by day</Text>
      <Timeline
        steps={steps}
        now={now}
        cityOf={(z) => zoneCity(plan, z)}
        itemsFor={(s) => stepItemNames(plan, data.items, s, data.owners)}
        actionFor={
          isMe
            ? (s) =>
                // Check-in opens inside StashCall, with the PNR and surname filled in.
                s.kind === 'checkin' && s.link && stepFlight(s)
                  ? { label: 'Check in', url: checkInPath(trip.id, stepFlight(s)!) }
                  : stepAction(s, steps, plan, data.driverTemplates, places)
            : undefined
        }
        doneFor={(s) => {
          const d = stepDone(trip, planId, s, steps);
          return d ? doneLabel(d, data.owners, data.meId, deviceZone(), now) : undefined;
        }}
        onToggle={planId ? (s) => update((d) => toggleStep(d, trip.id, planId, s, steps, data.meId)) : undefined}
      />
      <Text style={styles.sectionHeading}>Documents</Text>
      {/* Boarding passes are for the person holding this phone. */}
      {isMe ? <BoardingPasses trip={mine} /> : null}
      <Tickets trip={mine} />
      <BeforeYouGo trip={mine} />
    </ScrollView>
  );
}

/** "From Mumbai home · Change", for someone with more than one home. */
function StartHome({ trip }: { trip: Trip }) {
  const { data, update } = useAppData();
  const [open, setOpen] = useState(false);
  const all = homes(data);
  const at = homeFor(data, trip);
  if (all.length < 2 || !at) return null;
  const back = trip.returnFlight ? (trip.flight ? 'Leaving from and back to' : 'Back to') : 'Leaving from';
  if (!open)
    return (
      <Text style={styles.startHome} onPress={() => setOpen(true)} accessibilityRole="button">
        {back} {at.name} · <Text style={styles.startChange}>Change</Text>
      </Text>
    );
  const pick = async (id: string) => {
    setOpen(false);
    if (id === at.id) return;
    const home = all.find((p) => p.id === id)!;
    await update((d) => ({ ...d, startFrom: { ...d.startFrom, [trip.id]: id } }));
    // The drive to the airport is a different one now: offer its time.
    const shared = data.trips.find((t) => t.id === trip.id);
    if (!shared) return;
    const road = await roadDrives((drive) => withHomeTimes(shared, data.meId, home, data.owners, drive), fetchDriveSoon);
    const changes = withHomeTimes(shared, data.meId, home, data.owners, road.drive).changes;
    if (changes.length === 0) return;
    Alert.alert('Use these drive times?', `${describeChanges(changes, formatMinutes)}\n\n${driveSource(road)} Your plan moves to match, and you can still change them under Edit trip.`, [
      { text: 'Keep my times', style: 'cancel' },
      { text: 'Use them', onPress: () => update((d) => ({ ...d, trips: d.trips.map((t) => (t.id === trip.id ? withHomeTimes(t, d.meId, home, d.owners, road.drive).trip : t)) })) },
    ]);
  };
  return (
    <View style={styles.startPick}>
      <Text style={styles.whoHeading}>{back}</Text>
      <View style={styles.planChips}>
        {all.map((p) => (
          <Pressable key={p.id} onPress={() => void pick(p.id)} style={[styles.pick, p.id === at.id && styles.pickOn]} accessibilityRole="button" accessibilityState={{ selected: p.id === at.id }}>
            <Text style={[styles.pickName, p.id === at.id && styles.pickNameOn]}>{p.name}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

/** Where a stay is: its name and dates first, then checking in, the notes, and directions. */
function StayRow({ trip, stopId, label = trip.returnFlight ? 'Staying at' : 'Where to after landing' }: { trip: Trip; stopId?: string; label?: string }) {
  const { data } = useAppData();
  const i = stopId ? (trip.stops ?? []).findIndex((s) => s.id === stopId) : -1;
  const at = i >= 0 ? trip.stops![i] : trip;
  const { stay, checkout: c } = at;
  // From checking in, else landing there, else leaving the last place.
  const before = i > 0 ? trip.stops![i - 1].checkout : i === 0 ? trip.checkout : undefined;
  const from = c?.checkIn ?? at.flight?.lands ?? before?.checkout;
  const name = c?.hotelName?.trim() || stay?.name;
  const times = [c?.checkIn && `Check in from ${c.checkIn.slice(11, 16)}`, c && `check out by ${c.checkout.slice(11, 16)}`].filter(Boolean).join(', ');
  const go = directionsTo(stay, c);
  const pin = (use?: string) => router.push({ pathname: '/place', params: { kind: 'stay', trip: trip.id, ...(stopId && { stop: stopId }), ...(use && { use }) } });
  // Landing near one of their own places: offer it in one tap.
  const start = homeFor(data, tripFor(trip, data.meId));
  const near = stay || c ? [] : savedPlaces(data).filter((p) => p.id !== start?.id && nearAirport(p, stayAirport(trip, i)));
  return (
    <View style={styles.stay}>
      <Pressable
        style={{ flex: 1 }}
        onPress={() => pin()}
        accessibilityRole="button"
        accessibilityHint="Change its place on the map"
      >
        <Text style={styles.stayName}>{name ?? label}</Text>
        {c ? <Text style={styles.stayDates}>{stayDates(from, c.checkout)}</Text> : null}
        {times ? <Text style={styles.stayNotes}>{times.charAt(0).toUpperCase() + times.slice(1)}</Text> : null}
        {c?.notes?.trim() ? (
          <Text style={styles.stayNotes} selectable>
            {c.notes.trim()}
          </Text>
        ) : null}
        {near.map((p) => (
          <Text key={p.id} style={styles.stayAdd} onPress={() => pin(p.id)} accessibilityRole="button">
            Going to {p.name}? Use it ›
          </Text>
        ))}
        {!stay ? <Text style={styles.stayAdd}>{near.length > 0 ? 'Somewhere else ›' : c ? 'Add where it is on the map ›' : 'Choose a saved place or find a hotel ›'}</Text> : null}
      </Pressable>
      {go ? (
        <Text style={styles.stayGo} onPress={() => Linking.openURL(go).catch(() => {})} accessibilityRole="link" accessibilityLabel={`Directions to ${name ?? 'your stay'}`}>
          Directions
        </Text>
      ) : null}
    </View>
  );
}

/**
 * A multi-stop trip: each journey in order, with the hotel it leads to
 * after it. Journeys that are over fold away; the next one leads.
 */
function MultiStop({
  trip,
  plan,
  steps,
  isMe,
  booked,
  now,
}: {
  trip: Trip;
  plan: Trip;
  steps: TimelineStep[];
  isMe: boolean;
  booked: Trip;
  now: Date;
}) {
  const { data } = useAppData();
  const [shown, setShown] = useState<string[]>([]);
  const home = homeFor(data, booked);
  const journeys = planJourneys(plan, home);
  const over = journeys.map((j) => journeyOver(j.leg, now));
  const firstLeft = over.indexOf(false);
  const leadKey = journeys[firstLeft >= 0 ? firstLeft : journeys.length - 1]?.key;
  const bookedLands = (key: string) => planJourneys(booked).find((j) => j.key === key)?.leg.lands;
  const stops = plan.stops ?? [];
  const journey = (key: string) => {
    const i = journeys.findIndex((j) => j.key === key);
    const j = journeys[i];
    if (!j) return null;
    const stopAt = stops.findIndex((s) => s.id === j.stopId);
    const label = j.way === 'out' ? 'Getting there' : j.way === 'home' ? 'Coming home' : `On to ${stopName(stops[stopAt], stopAt, plan)}`;
    const lead = j.key === leadKey;
    if (over[i] && !lead && !shown.includes(j.key)) {
      return (
        <Text key={j.key} style={styles.doneJourney} onPress={() => setShown((x) => [...x, j.key])} accessibilityRole="button">
          ✓ {label} · {route(j.leg)} · done. Show ›
        </Text>
      );
    }
    // Rides: from home or the last hotel, to the next hotel or home.
    const places = j.way === 'out' ? { home, stay: j.to } : j.way === 'stop' ? { home, stay: j.from, next: j.to } : { home, stay: j.from };
    return (
      <Journey key={j.key} label={label} f={j.leg} lead={lead}>
        {isMe && (!over[i] || j.way === 'home') ? (
          <JourneyRides
            f={j.leg}
            leave={steps.find((s) => s.kind === j.leaveKind && s.stop === j.stopId)}
            home={j.way === 'home'}
            stop={j.way === 'stop'}
            places={places}
            bookedLands={bookedLands(j.key)}
            dark={lead}
            group={travellers(trip, data.owners).length > 1}
          />
        ) : null}
      </Journey>
    );
  };
  return (
    <>
      {journey('out')}
      <StayRow trip={trip} label={stopTitle(undefined, plan)} />
      {stops.map((s) => (
        <View key={s.id}>
          {s.train && !s.flight ? (
            <TrainJourney label={`On to ${stopName(s, stops.indexOf(s), plan)}`} train={s.train} />
          ) : (
            journey(`stop:${s.id}`)
          )}
          <StayRow trip={trip} stopId={s.id} label={stopTitle(s.id, plan)} />
        </View>
      ))}
      {journey('home')}
    </>
  );
}

/** "Staying in Delhi", "Staying in Jaipur": which hotel this is. */
function stopTitle(stopId: string | undefined, plan: Trip): string {
  const stops = plan.stops ?? [];
  const i = stopId ? stops.findIndex((s) => s.id === stopId) : -1;
  const code = stayAirport(plan, i);
  const city = code ? (AIRPORTS[code]?.city ?? code) : undefined;
  const hotel = (i >= 0 ? stops[i].checkout : plan.checkout)?.hotelName?.trim();
  return city ? `Staying in ${city}` : hotel ? `Staying at ${hotel}` : i >= 0 ? `Staying at stop ${i + 2}` : 'Staying at';
}

/**
 * One journey, however many flights it takes: the route on top, then each
 * flight with its time, number and terminal.
 */
function Journey({ label, f, lead, children }: { label: string; f: NonNullable<Trip['flight']>; lead?: boolean; children?: React.ReactNode }) {
  const flights = journeyFlights(f);
  return (
    <View style={[styles.journey, lead && styles.journeyLead]}>
      <Text style={[styles.journeyLabel, lead && styles.onNavyMuted]}>
        {label} · {formatLocalDate(f.departure)}
      </Text>
      <Text style={[styles.journeyRoute, lead && styles.onNavy]}>{route(f)}</Text>
      {flights.map((x, i) => (
        <View key={`${x.departure}-${i}`} style={styles.leg}>
          <Text style={[styles.legTime, lead && styles.onNavy]}>{x.departure.slice(11)}</Text>
          <Text style={[styles.legText, lead && styles.onNavy]}>
            {[
              // One flight: the route is already the heading above.
              flights.length > 1 ? (x.from && x.to ? `${x.from} → ${x.to}` : (x.from ?? x.to)) : undefined,
              x.flightNumber,
              x.terminal && `from ${x.terminal}`,
              // Said once, on the Live line, when there is one.
              !x.liveChecked && x.liveStatus,
              !x.liveChecked && x.late ? `${x.late} min late` : undefined,
            ]
              .filter(Boolean)
              .join(' · ') || 'Flight'}
            {i > 0 && x.departure.slice(0, 10) !== flights[0].departure.slice(0, 10) ? ` · ${formatLocalDate(x.departure)}` : ''}
            {x.liveChecked ? <LiveLine x={x} lead={lead} /> : null}
          </Text>
        </View>
      ))}
      {children}
    </View>
  );
}

/**
 * "Live: 20 min late (airline's new time) · info from 21:05 · checked 21:12",
 * in amber with a nudge to the airline's app when it may be behind. Tap for
 * where it comes from.
 */
function LiveLine({ x, lead }: { x: ReturnType<typeof journeyFlights>[number]; lead?: boolean }) {
  let departs: Date | undefined;
  try {
    departs = x.timeZone ? zonedToInstant(x.departure, x.timeZone) : undefined;
  } catch {
    departs = undefined;
  }
  const line = liveLine(x, departs, new Date(), clock);
  if (!line) return null;
  return (
    <Text
      style={[styles.liveLine, lead && styles.onNavyMuted, line.stale && (lead ? styles.liveStaleOnNavy : styles.liveStale)]}
      onPress={explainLive}
      accessibilityRole="button"
      accessibilityHint="Where live flight info comes from"
    >
      {'\n'}
      {line.text}
    </Text>
  );
}

const explainLive = () =>
  Alert.alert(
    'Where live info comes from',
    "Flight times come from AeroDataBox, a flight-data service, and StashCall checks it every few minutes near your flight.\n\n" +
      "\"Airline's new time\" is a time the airline has announced. \"Estimate\" is the service's own guess, so StashCall tells you about it but doesn't move your plan. \"Info from\" is when the service last heard anything about the flight.\n\n" +
      "Indian airlines often update late. If this disagrees with the airline's app, SMS or the airport screens, trust those.",
  );

/** "21:05", in this phone's own time. */
function clock(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** "UDR → DEL → PGH": every stop on the way, connections included. */
function route(f: NonNullable<Trip['flight']>): string {
  const stops = [f.airport ?? 'Flight', ...(f.connections ?? []).map((c) => c.airport), f.destination].filter(
    (x, i, all): x is string => !!x && x !== all[i - 1],
  );
  return stops.join(' → ');
}

/** Who else is going and gets this trip on their phone, when family sharing is on. */
function SharedWith({ trip }: { trip: Trip }) {
  const { data } = useAppData();
  const sync = useSync();
  if (!sync.inviteCode) return null;
  const phones = data.owners.filter((p) => p.ownPhone && p.id !== data.meId);
  const going = travellers(trip, phones).map((p) => p.name);
  const who =
    going.length > 0
      ? `Shared with ${going.join(' and ')}`
      : phones.length > 0
        ? // Family phones still get it, folded under trips they're not on.
          travellers(trip, data.owners).some((p) => p.id !== data.meId)
          ? 'No other phones going'
          : 'Only you are going'
        : 'Shared, waiting for family to join';
  const state = sync.status === 'synced' ? 'up to date' : sync.status === 'syncing' ? 'syncing' : sync.status === 'offline' ? 'offline for now' : '';
  return (
    <Text style={styles.shared} onPress={() => router.push('/family')} accessibilityRole="button">
      {who}
      {state ? ` · ${state}` : ''}
    </Text>
  );
}

const styles = StyleSheet.create({
  back: { fontSize: 16, color: colors.accent, fontWeight: '600', paddingVertical: space.s, marginBottom: space.xs },
  nextCard: { backgroundColor: colors.accent, borderRadius: 20, padding: space.l, marginTop: space.m, gap: 4 },
  nextLabel: { fontSize: 12, fontWeight: '600', letterSpacing: 0.8, textTransform: 'uppercase', color: colors.onAccentMuted },
  nextName: { fontSize: 24, fontFamily: fonts.display, color: '#fff' },
  nextMeta: { fontSize: 14, color: colors.onAccentMuted },
  countdown: { alignSelf: 'flex-start', backgroundColor: 'rgba(255,255,255,0.14)', borderRadius: 12, paddingHorizontal: space.m, paddingVertical: 4, marginTop: space.s },
  countdownText: { fontSize: 14, fontFamily: fonts.bold, color: '#fff' },
  listHeading: { fontSize: 12, fontWeight: '600', letterSpacing: 0.8, textTransform: 'uppercase', color: colors.muted, marginTop: space.l, marginBottom: space.s },
  row: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.card, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, padding: space.m, marginBottom: space.s },
  rowPast: { opacity: 0.6 },
  rowName: { fontSize: 16, fontFamily: fonts.bold, color: colors.text },
  rowMeta: { fontSize: 13, color: colors.muted, marginTop: 2 },
  chevron: { fontSize: 22, color: colors.muted, paddingLeft: space.s },
  pastToggle: { fontSize: 15, color: colors.accent, fontWeight: '600', paddingVertical: space.m, marginTop: space.s },
  plans: { marginTop: space.m, gap: space.s },
  planChips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s },
  stayNotes: { fontSize: 14, color: colors.muted, marginTop: 4, lineHeight: 20 },
  sectionHeading: { fontSize: 12, fontWeight: '600', letterSpacing: 0.8, textTransform: 'uppercase', color: colors.muted, marginTop: space.xl, marginBottom: space.xs },
  journey: { backgroundColor: colors.card, borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, padding: space.l, marginTop: space.m, gap: 6 },
  journeyLead: { backgroundColor: colors.accent, borderColor: colors.accent },
  doneJourney: { fontSize: 14, color: colors.muted, marginBottom: space.m, paddingVertical: space.s },
  journeyLabel: { fontSize: 12, fontWeight: '600', letterSpacing: 0.8, textTransform: 'uppercase', color: colors.muted },
  journeyRoute: { fontSize: 26, fontFamily: fonts.display, color: colors.text, marginBottom: 2 },
  leg: { flexDirection: 'row', gap: space.m, alignItems: 'baseline' },
  legTime: { width: 48, fontSize: 15, fontFamily: fonts.bold, color: colors.text, fontVariant: ['tabular-nums'] },
  legText: { flex: 1, fontSize: 14, color: colors.text },
  liveStale: { color: colors.warn, fontWeight: '600' },
  liveStaleOnNavy: { color: colors.amber, fontWeight: '600' },
  liveLine: { fontSize: 12, color: colors.muted },
  onNavy: { color: '#fff' },
  onNavyMuted: { color: colors.onAccentMuted },
  startHome: { fontSize: 14, color: colors.muted, marginTop: space.m, lineHeight: 20 },
  startChange: { color: colors.accent, fontWeight: '600' },
  startPick: { marginTop: space.m, gap: space.s },
  pick: { backgroundColor: colors.card, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, paddingHorizontal: space.m, paddingVertical: space.s, maxWidth: 180 },
  pickOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  pickName: { fontSize: 14, fontFamily: fonts.bold, color: colors.text },
  pickNameOn: { color: '#fff' },
  pickWhen: { fontSize: 12, color: colors.muted, marginTop: 2 },
  pickWhenOn: { color: colors.onAccentMuted },
  shared: { fontSize: 14, color: colors.accent, fontWeight: '600', marginTop: space.m },
  whoHeading: { fontSize: 12, fontWeight: '600', letterSpacing: 0.8, textTransform: 'uppercase', color: colors.muted },
  container: { padding: space.l, paddingBottom: 48 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { fontSize: 28, lineHeight: 34, fontFamily: fonts.display, color: colors.text },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.l, marginTop: space.s },
  action: { fontSize: 15, fontFamily: fonts.bold, color: colors.accent, paddingVertical: space.xs },
  stay: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.card, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, padding: space.l, marginTop: space.m },
  stayName: { fontSize: 16, fontFamily: fonts.bold, color: colors.text, marginTop: 2 },
  stayAdd: { fontSize: 15, fontWeight: '600', color: colors.accent, marginTop: space.s },
  stayDates: { fontSize: 15, color: colors.text, marginTop: 2 },
  stayGo: { fontSize: 15, fontWeight: '600', color: colors.accent, paddingVertical: space.m, paddingLeft: space.m },
  editFlights: { fontSize: 14, color: colors.accent, fontWeight: '600', marginTop: space.s },
  edit: { fontSize: 16, color: colors.accent, fontWeight: '600', padding: space.s },
  share: { fontSize: 16, color: colors.accent, fontWeight: '600', paddingVertical: space.m },
  note: { fontSize: 14, color: colors.muted, marginTop: space.xs },
  empty: { flex: 1, padding: space.xl, paddingTop: 72, gap: space.l },
  emptyTitle: { fontSize: 24, fontFamily: fonts.display, color: colors.text },
  emptyText: { fontSize: 16, color: colors.muted },
});
