import Constants from 'expo-constants';
import { router } from 'expo-router';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import { useState } from 'react';
import type { ReactNode } from 'react';

import { PRIVACY_URL, SUPPORT_URL } from '../config';
import { sendFeedback } from '../feedback/sendFeedback';
import { useAppData } from '../state/AppData';
import { useInbox } from '../inbox/InboxProvider';
import { useSync } from '../sync/SyncProvider';
import type { InsuranceCover } from '../domain/types';
import { COVER_LABELS } from '../ui/BeforeYouGo';
import { CountryPicker } from '../ui/CountryPicker';
import { passportName } from '../domain/countries';
import { shortDate } from '../domain/prep';
import { Row, Section, SwitchRow, pickDate } from '../ui/Form';
import { setReportsConsent, useReportsConsent } from '../reports/reports';
import { SHARING_SET_UP } from '../sync/client';
import { ReminderStatus } from '../ui/ReminderStatus';
import { NATIVE_ALARMS, setFullScreenAlarms, useFullScreenAlarms } from '../reminders/nativeAlarm';
import { useReminders } from '../reminders/Reminders';
import { ONGOING_SUPPORTED, setTravelDayNotice, useTravelDayNotice } from '../reminders/ongoing';
import { HAS_WIDGET } from '../widget/refresh';
import { colors, space } from '../ui/theme';

export default function Settings() {
  const { data, resetAll, update } = useAppData();
  const sync = useSync();
  const inbox = useInbox();
  const reports = useReportsConsent();
  const fullScreen = useFullScreenAlarms();
  const [pickingPassport, setPickingPassport] = useState(false);
  const me = data.owners.find((p) => p.id === data.meId);
  const reminders = useReminders();
  const travelDayNotice = useTravelDayNotice();

  const deleteAll = () =>
    Alert.alert(
      'Delete all your data?',
      'This removes your trips, items, people and photos from this phone and cancels every reminder. It cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete everything',
          style: 'destructive',
          onPress: async () => {
            await sync.leave().catch(() => {});
            await resetAll();
            router.back();
          },
        },
      ],
    );

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Section title="Set up">
        {data.owners.length > 0 && me ? (
          <>
            <Nav
              label="Your passport"
              value={me.passportCountry && me.passportExpires ? undefined : 'Only you see it'}
              onPress={() => router.push({ pathname: '/people', params: { open: me.id } })}
            >
              {me.passportCountry && me.passportExpires ? `${passportName(me.passportCountry)} · ${shortDate(me.passportExpires)}` : undefined}
            </Nav>
            <Nav label="People" value={data.owners.map((p) => (p.id === me.id ? 'You' : p.name)).join(', ')} onPress={() => router.push('/people')} />
          </>
        ) : data.owners.length > 0 ? (
          <Nav label="People and passports" value={data.owners.map((p) => p.name).join(', ')} onPress={() => router.push('/people')} />
        ) : (
          <>
            <Nav label="Your passport" value={data.passportCountry ? undefined : 'Which country issued it'} onPress={() => setPickingPassport(true)}>
              {data.passportCountry ? passportName(data.passportCountry) : undefined}
            </Nav>
            <Nav
              label="Passport expires"
              value={data.passportExpires ? undefined : 'For renewal warnings'}
              onPress={() => pickDate(data.passportExpires, (date) => update((d) => ({ ...d, passportExpires: date })))}
            >
              {data.passportExpires ? shortDate(data.passportExpires) : undefined}
            </Nav>
            {data.passportCountry && data.passportCountry !== 'IN' ? (
              <SwitchRow
                label="Has an OCI card"
                hint="No visa needed for India."
                value={!!data.oci}
                onChange={(v) => update((d) => ({ ...d, oci: v || undefined }))}
              />
            ) : null}
            <Nav label="Travelling with others?" value="Add people, each with their own passport" onPress={() => router.push('/people')} />
            <CountryPicker
              visible={pickingPassport}
              title="Your passport"
              value={data.passportCountry}
              passports
              onPick={(code) => update((d) => ({ ...d, passportCountry: code }))}
              onClose={() => setPickingPassport(false)}
            />
          </>
        )}
        <Nav
          label="Home"
          value={data.home ? undefined : 'Pin it for traffic and rides to the airport'}
          onPress={() => router.push({ pathname: '/place', params: { kind: 'home' } })}
        >
          {data.home ? data.home.name || 'Pin added' : undefined}
        </Nav>
        <Nav label="Check alarms" value="See what your phone allows, and ring a test" onPress={() => router.push('/alarms')} />
        {NATIVE_ALARMS ? (
          <SwitchRow
            label="Full-screen alarms"
            hint="Wake-up and leave alarms ring at alarm volume, even on a muted phone."
            value={fullScreen}
            onChange={async (v) => {
              await setFullScreenAlarms(v);
              reminders.refresh();
            }}
          />
        ) : null}
        {ONGOING_SUPPORTED ? (
          <SwitchRow
            label="Travel-day notification"
            hint="A quiet notification all day: what to do now and next."
            value={travelDayNotice}
            onChange={(v) => void setTravelDayNotice(v)}
          />
        ) : null}
        {HAS_WIDGET ? <Row label="Home-screen widget" hint="Long-press your home screen, tap Widgets, then pick StashCall." /> : null}
      </Section>

      <Section title="Travel insurance">
        {(Object.keys(COVER_LABELS) as InsuranceCover[]).map((c) => (
          <Pressable
            key={c}
            style={styles.choice}
            onPress={() => update((d) => ({ ...d, insurance: c }))}
            accessibilityRole="radio"
            accessibilityState={{ checked: data.insurance === c }}
          >
            <Text style={[styles.choiceText, data.insurance === c && styles.choiceOn]}>{COVER_LABELS[c]}</Text>
            {data.insurance === c ? <Text style={styles.check}>✓</Text> : null}
          </Pressable>
        ))}
        {data.insurance === 'annual' || data.insurance === 'card' ? (
          <Nav label="Policy ends" onPress={() => pickDate(data.insuranceEnds, (date) => update((d) => ({ ...d, insuranceEnds: date })))}>
            {data.insuranceEnds ? shortDate(data.insuranceEnds) : 'Add date'}
          </Nav>
        ) : null}
      </Section>

      <Text style={styles.heading}>Reminders</Text>
      <ReminderStatus />

      <Section title="Sharing and backup">
        {SHARING_SET_UP ? (
          <Nav
            label="Backup and new phone"
            value={sync.backupEmail ? `Backed up to ${sync.backupEmail}` : 'Keep trips safe if you lose or change phone'}
            onPress={() => router.push('/backup')}
          />
        ) : null}
        <Nav label="Family sharing" value="Share trips with the people you travel with" onPress={() => router.push('/household')} />
        <Nav
          label="Booking emails"
          value={inbox.emails.length > 0 ? `${inbox.emails.length} to check` : 'Forward airline and hotel emails'}
          onPress={() => router.push('/inbox')}
        />
        <Nav
          label="Driver message"
          value={data.driverTemplates?.toAirport || data.driverTemplates?.fromAirport ? 'Your own message' : 'For whoever collects you'}
          onPress={() => router.push('/driver-message')}
        />
      </Section>

      <Section title="Privacy and help">
        <Row
          label="Your data stays on this phone"
          hint={`${data.trips.length} trip${data.trips.length === 1 ? '' : 's'}, ${data.items.length} item${data.items.length === 1 ? '' : 's'}. Only shared or backed-up trips and problem reports leave it.`}
        />
        {SHARING_SET_UP ? (
          <SwitchRow
            label="Send problem reports"
            hint="What failed, app version and phone model. Never your trips or photos."
            value={!!reports.consent}
            onChange={(v) => void setReportsConsent(v)}
          />
        ) : null}
        <Nav label="Send feedback" onPress={sendFeedback} />
        <Nav label="Help and support" onPress={() => void Linking.openURL(SUPPORT_URL)} />
        <Nav label="Privacy policy" onPress={() => void Linking.openURL(PRIVACY_URL)} />
        <Text style={[styles.action, { color: colors.danger }]} onPress={deleteAll} accessibilityRole="button">
          Delete all my data
        </Text>
      </Section>

      <Text style={styles.version}>
        StashCall {Constants.expoConfig?.version ?? ''} · Airport positions © OpenStreetMap contributors
      </Text>
    </ScrollView>
  );
}

/** A row that opens another screen: label, an optional line under it, the current value, then a chevron. */
function Nav({ label, value, onPress, children }: { label: string; value?: string; onPress: () => void; children?: ReactNode }) {
  return (
    <Pressable style={styles.nav} onPress={onPress} accessibilityRole="button">
      <Text style={{ flex: 1 }}>
        <Text style={styles.navText}>{label}</Text>
        {value ? <Text style={styles.navValue}>{`\n${value}`}</Text> : null}
      </Text>
      {children ? <Text style={styles.navCurrent}>{children}</Text> : null}
      <Text style={styles.chevron}>›</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  nav: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space.l,
    paddingVertical: space.m,
    minHeight: 52,
    gap: space.s,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  navText: { fontSize: 16, color: colors.text },
  navValue: { fontSize: 14, color: colors.muted, lineHeight: 20 },
  navCurrent: { fontSize: 15, color: colors.accent, fontWeight: '600', maxWidth: '55%', textAlign: 'right' },
  choice: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space.l,
    paddingVertical: space.m,
    minHeight: 52,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  choiceText: { flex: 1, fontSize: 16, color: colors.text },
  choiceOn: { fontWeight: '600' },
  check: { fontSize: 18, color: colors.accent, fontWeight: '700' },
  chevron: { fontSize: 22, color: colors.muted, lineHeight: 22 },
  container: { padding: space.l, paddingBottom: 48 },
  heading: { fontSize: 14, fontWeight: '600', color: colors.muted, textTransform: 'uppercase', letterSpacing: 0.5, marginLeft: space.xs },
  action: { fontSize: 16, color: colors.accent, fontWeight: '600', padding: space.l },
  version: { textAlign: 'center', color: colors.muted, fontSize: 13, marginTop: space.l },
});
