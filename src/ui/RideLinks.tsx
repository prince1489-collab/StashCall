import { Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { AIRPORTS } from '../domain/airports';
import { airportPoint, terminalPin } from '../domain/airportPins';
import { driverMessage, pickupDue, pickupText, pickupUpdate, rideFrom, rideTo, smsUrl, uberUrl, whatsappUrl } from '../domain/rides';
import type { Places, Ride } from '../domain/rides';
import { busDetail, shortStop } from '../domain/bus';
import { stayWords } from '../domain/places';
import type { Place } from '../domain/places';
import { addMinutes, timeLabel, zonedToInstant } from '../domain/time';
import { exitMinutes } from '../domain/timeline';
import type { BusLeg, FlightLeg, TimelineStep } from '../domain/types';
import { useAppData } from '../state/AppData';
import { useNow } from '../hooks/useNow';
import { colors, fonts, space } from './theme';

/**
 * One ride, as a row inside a journey card: "Ride to the airport, 04:00"
 * with two buttons. The message opens in WhatsApp in the person's own
 * words, ready to send to whoever they pick.
 */
export function RideLinks({
  label,
  ride,
  fromAirport = false,
  dropoff,
  pin,
  pickup,
  note,
  dark = false,
}: {
  label: string;
  ride: Ride;
  fromAirport?: boolean;
  dropoff?: string;
  pin?: { lat: number; lng: number };
  /** Where to be picked up, when it isn't simply where the phone is. */
  pickup?: Place;
  /** More to say after the time, like when you'll get there with traffic. */
  note?: string;
  dark?: boolean;
}) {
  const { data } = useAppData();
  const t = data.driverTemplates;
  const text = driverMessage(ride, fromAirport ? t?.fromAirport : t?.toAirport, fromAirport);
  const open = (url: string) => Linking.openURL(url).catch(() => {});
  return (
    <View style={[styles.row, dark && styles.rowDark]}>
      <View style={styles.what}>
        <Text style={[styles.label, dark && styles.onNavy]}>{label}</Text>
        {ride.time ? <Text style={[styles.time, dark && styles.onNavyMuted]}>{fromAirport ? `Pickup ${ride.time}` : `Leave ${ride.time}`}{note ? ` · ${note}` : ''}</Text> : null}
      </View>
      <Pressable style={[styles.button, dark && styles.buttonDark]} onPress={() => open(whatsappUrl(text))} accessibilityRole="link" accessibilityLabel={`${label}: message a driver on WhatsApp`}>
        <Text style={[styles.buttonText, dark && styles.buttonTextDark]}>WhatsApp</Text>
      </Pressable>
      <Pressable style={[styles.button, dark && styles.buttonDark]} onPress={() => open(uberUrl(dropoff, pin, pickup))} accessibilityRole="link" accessibilityLabel={`${label}: open Uber`}>
        <Text style={[styles.buttonText, dark && styles.buttonTextDark]}>Uber</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  rides: { marginTop: space.m },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingTop: space.s,
    marginTop: space.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  rowDark: { borderTopColor: 'rgba(255,255,255,0.18)' },
  what: { flex: 1 },
  label: { fontSize: 14, fontWeight: '600', color: colors.text },
  time: { fontSize: 13, color: colors.muted, marginTop: 1, fontVariant: ['tabular-nums'] },
  // Text buttons, not pills: two rides with two pills each made the card busy.
  button: { paddingHorizontal: space.s, paddingVertical: space.s, alignItems: 'center' },
  buttonDark: {},
  buttonText: { fontSize: 14, fontFamily: fonts.bold, color: colors.accent },
  buttonTextDark: { color: '#fff' },
  onNavy: { color: '#fff' },
  onNavyMuted: { color: colors.onAccentMuted },
  hint: { fontSize: 13, color: colors.muted, marginTop: space.m },
  tellText: { fontSize: 13, color: colors.muted, marginTop: 2 },
});

/**
 * On the travel day: "Tell whoever's collecting you", with the landing time,
 * terminal and pickup time as they stand now, live delays included. Opens
 * WhatsApp or Messages with it written; the person picks who and presses Send.
 */
function TellPickup({ f, bookedLands, dark, group }: { f: FlightLeg; bookedLands?: string; dark: boolean; group: boolean }) {
  const now = useNow();
  if (!pickupDue(f, now)) return null;
  const u = pickupUpdate(f, now, bookedLands, group);
  if (!u) return null;
  const text = pickupText(u);
  const open = (url: string) => Linking.openURL(url).catch(() => {});
  return (
    <View style={[styles.row, dark && styles.rowDark]}>
      <View style={styles.what}>
        <Text style={[styles.label, dark && styles.onNavy]}>Tell whoever's collecting you</Text>
        <Text style={[styles.tellText, dark && styles.onNavyMuted]}>
          {u.landed ? `Landed · out about ${u.pickup}` : `Lands ${u.lands}${u.late ? `, ${u.late} min late` : ''} · pickup ${u.pickup}`}
        </Text>
      </View>
      <Pressable style={[styles.button, dark && styles.buttonDark]} onPress={() => open(whatsappUrl(text))} accessibilityRole="link" accessibilityLabel="Send your pickup time on WhatsApp">
        <Text style={[styles.buttonText, dark && styles.buttonTextDark]}>WhatsApp</Text>
      </Pressable>
      <Pressable style={[styles.button, dark && styles.buttonDark]} onPress={() => open(smsUrl(text, Platform.OS === 'ios'))} accessibilityRole="link" accessibilityLabel="Send your pickup time as a text">
        <Text style={[styles.buttonText, dark && styles.buttonTextDark]}>Text</Text>
      </Pressable>
    </View>
  );
}

/** A bus to or from the airport: its times where the ride buttons would be. */
function BusRow({ bus, label, dark }: { bus: BusLeg; label: string; dark: boolean }) {
  const detail = busDetail(bus);
  return (
    <View style={[styles.row, dark && styles.rowDark]}>
      <View style={styles.what}>
        <Text style={[styles.label, dark && styles.onNavy]}>{label}</Text>
        <Text style={[styles.time, dark && styles.onNavyMuted]}>
          {[bus.departure.slice(11), bus.arrives?.slice(11)].filter(Boolean).join(' → ')}
          {detail ? ` · ${detail}` : ''}
        </Text>
      </View>
    </View>
  );
}

/** Both rides for a journey: to the departure airport, and on from where it lands. */
export function JourneyRides({
  f,
  leave,
  home,
  stop = false,
  places = {},
  bookedLands,
  dark = false,
  group = false,
}: {
  f: FlightLeg;
  leave?: TimelineStep;
  home: boolean;
  /** A flight on to the next stop: from one hotel (places.stay) to the next (places.next). */
  stop?: boolean;
  places?: Places;
  /** The landing time as booked, to tell how late the live one is. */
  bookedLands?: string;
  dark?: boolean;
  /** Several people travel together: the pickup message says "we". */
  group?: boolean;
}) {
  // Going: home to the airport, then on to the hotel. Coming home: the other way round.
  const start = home || stop ? places.stay : places.home;
  const end = stop ? places.next : home ? places.home : places.stay;
  const day = (d: Date, tz: string) => d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', timeZone: tz });
  const to = rideTo(f, leave && { day: day(leave.at, leave.timeZone), time: leave.localTime }, home || stop ? 'hotel' : 'home', start);
  let from: Ride | undefined;
  let there: string | undefined;
  if (f.lands) {
    const tz = (f.destination && AIRPORTS[f.destination]?.timeZone) || f.timeZone;
    const pickup = addMinutes(zonedToInstant(f.lands, tz), exitMinutes(f));
    from = rideFrom(f, { day: day(pickup, tz), time: timeLabel(pickup, tz) }, home ? 'home' : 'hotel', end);
    if (f.onwardTraffic) there = `${home ? 'home' : 'there'} about ${timeLabel(addMinutes(pickup, f.onwardTraffic.minutes), tz)} with traffic`;
  }
  return (
    <View>
      {start && f.airport && !f.busTo && !airportPoint(f.airport, f.terminal) ? (
        <Text style={[styles.hint, dark && styles.onNavyMuted]}>No live traffic for this airport yet, so allow a bit extra.</Text>
      ) : null}
      {f.busTo ? (
        <BusRow bus={f.busTo} label="Bus to the airport" dark={dark} />
      ) : (
        <RideLinks label="Ride to the airport" ride={to} dropoff={to.to} pin={terminalPin(f.airport, f.terminal)} pickup={start} dark={dark} />
      )}
      {f.bus ? (
        <BusRow bus={f.bus} label={f.bus.to ? `Bus to ${shortStop(f.bus.to)}` : 'Bus from the airport'} dark={dark} />
      ) : from ? (
        <RideLinks
          label={home ? 'Ride home' : stayWords(end).ride}
          ride={from}
          fromAirport
          note={there}
          dropoff={end ? from.to : undefined}
          pin={end}
          dark={dark}
        />
      ) : (
        <Text style={[styles.hint, dark && styles.onNavyMuted]}>Add when you land (Edit) to plan the ride from the airport.</Text>
      )}
      {/* Nobody is collecting someone who's on a bus. */}
      {f.bus ? null : <TellPickup f={f} bookedLands={bookedLands} dark={dark} group={group} />}
    </View>
  );
}

export { stepAction } from '../domain/rides';
