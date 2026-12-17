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
import { colors, space } from '../ui/theme';

export default function Settings() {
  const { data, resetAll, update } = useAppData();
  const sync = useSync();
  const inbox = useInbox();
  const reports = useReportsConsent();
  const fullScreen = useFullScreenAlarms();
  const [pickingPassport, setPickingPassport] = useState(false);
  const reminders = useReminders();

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
      <Text style={styles.heading}>Reminders</Text>
      <ReminderStatus />
      {NATIVE_ALARMS ? (
        <Section title="Alarms">
          <SwitchRow
            label="Full-screen alarms"
            hint="Wake-up and leave alarms fill the screen and keep ringing at alarm volume until you stop them, even when the phone is muted."
            value={fullScreen}
            onChange={async (v) => {
              await setFullScreenAlarms(v);
              reminders.refresh();
            }}
          />
        </Section>
      ) : null}

      <Section title="Family sharing">
        <Nav onPress={() => router.push('/household')}>
          Share trips with the people you travel with
        </Nav>
      </Section>

      <Section title="Booking emails">
        <Nav onPress={() => router.push('/inbox')}>
          {inbox.emails.length > 0
            ? `${inbox.emails.length} to check`
            : 'Forward airline and hotel emails to add them to a trip'}
        </Nav>
      </Section>

      <Section title="Home">
        <Nav onPress={() => router.push({ pathname: '/place', params: { kind: 'home' } })}>
          {data.home ? data.home.name || 'Home pin added' : 'Add your home’s pin, for Uber to and from the airport'}
        </Nav>
      </Section>

      <Section title="Driver message">
        <Nav onPress={() => router.push('/driver-message')}>
          {data.driverTemplates?.toAirport || data.driverTemplates?.fromAirport ? 'Your own message' : 'Write your own, in any language'}
        </Nav>
      </Section>

      <Section title="People">
        <Nav onPress={() => router.push('/people')}>
          {data.owners.length > 0 ? data.owners.map((p) => p.name).join(', ') : 'Add the people you travel with'}
        </Nav>
      </Section>

      <Section title="Travel insurance">
        {(Object.keys(COVER_LABELS) as InsuranceCover[]).map((c) => (
          <Text
            key={c}
            style={[styles.option, data.insurance === c && styles.optionOn]}
            onPress={() => update((d) => ({ ...d, insurance: c }))}
            accessibilityRole="radio"
            accessibilityState={{ checked: data.insurance === c }}
          >
            {data.insurance === c ? '● ' : '○ '}
            {COVER_LABELS[c]}
          </Text>
        ))}
        {data.insurance === 'annual' || data.insurance === 'card' ? (
          <Text
            style={styles.option}
            onPress={() => pickDate(data.insuranceEnds, (date) => update((d) => ({ ...d, insuranceEnds: date })))}
            accessibilityRole="button"
          >
            Policy ends: <Text style={styles.optionOn}>{data.insuranceEnds ? shortDate(data.insuranceEnds) : 'Add date'}</Text>
          </Text>
        ) : null}
        <Text style={styles.note}>
          With an annual or bank policy, insurance is ticked off on every trip that ends before the policy does.
          Otherwise StashCall reminds you to buy it.
        </Text>
      </Section>

      <Section title="Passport">
        {data.owners.length > 0 ? (
          <Nav onPress={() => router.push('/people')}>
            Each person's passport date is on People
          </Nav>
        ) : (
        <>
        <Text
          style={styles.option}
          onPress={() => pickDate(data.passportExpires, (date) => update((d) => ({ ...d, passportExpires: date })))}
          accessibilityRole="button"
        >
          Expires: <Text style={styles.optionOn}>{data.passportExpires ? shortDate(data.passportExpires) : 'Add date'}</Text>
        </Text>
        <Text style={styles.option} onPress={() => setPickingPassport(true)} accessibilityRole="button">
          Country: <Text style={styles.optionOn}>{data.passportCountry ? passportName(data.passportCountry) : 'Add'}</Text>
        </Text>
        {data.passportCountry && data.passportCountry !== 'IN' ? (
          <SwitchRow
            label="Has an OCI card"
            hint="Overseas Citizen of India: no visa needed for India."
            value={!!data.oci}
            onChange={(v) => update((d) => ({ ...d, oci: v || undefined }))}
          />
        ) : null}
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
        <Text style={styles.note}>
          The passport in your household that runs out first, and which country issued it. StashCall warns you in time
          to renew, and shows the visa and entry rules for each trip abroad.
        </Text>
      </Section>

      <Section title="Your data">
        <Row
          label="Stored on this phone"
          hint={`${data.trips.length} trip${data.trips.length === 1 ? '' : 's'}, ${data.items.length} item${
            data.items.length === 1 ? '' : 's'
          }. Nothing is sent to a server unless you turn on family sharing, which shares ticket screenshots but no other photos, or problem reports, which hold none of your data.`}
        />
        <Text style={[styles.action, { color: colors.danger }]} onPress={deleteAll} accessibilityRole="button">
          Delete all my data
        </Text>
      </Section>

      {SHARING_SET_UP ? (
        <Section title="Problem reports">
          <SwitchRow
            label="Send problem reports"
            hint="A short report when something goes wrong or a ticket can't be read: what failed, the app version and phone model. Never your trips, names, tickets or photos."
            value={!!reports.consent}
            onChange={(v) => void setReportsConsent(v)}
          />
        </Section>
      ) : null}

      <Section title="Tester feedback">
        <Nav onPress={sendFeedback}>
          Send feedback
        </Nav>
      </Section>

      <Section title="Help and privacy">
        <Nav onPress={() => void Linking.openURL(SUPPORT_URL)}>Help and support</Nav>
        <Nav onPress={() => void Linking.openURL(PRIVACY_URL)}>Privacy policy</Nav>
      </Section>

      <Text style={styles.version}>StashCall {Constants.expoConfig?.version ?? ''} · tester build</Text>
    </ScrollView>
  );
}

/** A row that opens another screen: label, then a chevron. */
function Nav({ onPress, children }: { onPress: () => void; children: ReactNode }) {
  return (
    <Pressable style={styles.nav} onPress={onPress} accessibilityRole="button">
      <Text style={styles.navText}>{children}</Text>
      <Text style={styles.chevron}>›</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  nav: { flexDirection: 'row', alignItems: 'center', padding: space.l, gap: space.s },
  navText: { flex: 1, fontSize: 16, color: colors.accent, fontWeight: '600' },
  chevron: { fontSize: 22, color: colors.muted, lineHeight: 22 },
  container: { padding: space.l, paddingBottom: 48 },
  heading: { fontSize: 13, fontWeight: '600', color: colors.muted, textTransform: 'uppercase', marginLeft: space.xs },
  action: { fontSize: 16, color: colors.accent, fontWeight: '600', padding: space.l },
  option: { fontSize: 16, color: colors.text, paddingHorizontal: space.l, paddingVertical: space.m },
  optionOn: { color: colors.accent, fontWeight: '600' },
  note: { fontSize: 13, color: colors.muted, paddingHorizontal: space.l, paddingBottom: space.m },
  version: { textAlign: 'center', color: colors.muted, fontSize: 13, marginTop: space.l },
});
