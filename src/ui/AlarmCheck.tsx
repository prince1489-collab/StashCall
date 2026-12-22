import Constants from 'expo-constants';
import { useEffect, useState } from 'react';
import { Alert, Linking, Platform, StyleSheet, Text, View } from 'react-native';

import { alarmChecks, type AlarmCheckKey } from '../reminders/alarmHealth';
import { NATIVE_ALARMS, alarmVolumeOff, fullScreenAllowed, openFullScreenSettings, setFullScreenAlarms, useFullScreenAlarms } from '../reminders/nativeAlarm';
import { useReminders } from '../reminders/Reminders';
import { openAlarmSoundSettings, sendTestReminder } from '../reminders/schedule';
import { useAppData } from '../state/AppData';
import { PillButton, PrimaryButton } from './Form';
import { colors, space } from './theme';

/** What this phone allows right now, for the check below and Today's warning. */
export function useAlarmChecks() {
  const r = useReminders();
  const fullScreen = useFullScreenAlarms();
  return alarmChecks({
    android: Platform.OS === 'android',
    native: NATIVE_ALARMS,
    notifications: r.permission === 'granted',
    exact: r.exact,
    fullScreenOn: fullScreen,
    fullScreenAllowed: fullScreenAllowed(),
    volumeOff: alarmVolumeOff(),
    channel: r.alarm,
  });
}

/**
 * "Make sure it rings": each thing the phone must allow, as it really is
 * now, with a button for the ones that are off, then a test alarm.
 */
export function AlarmCheck() {
  const { askPermission, askExact, refresh } = useReminders();
  const { data, update } = useAppData();
  const checks = useAlarmChecks();
  const [rang, setRang] = useState(false);
  const allOn = checks.every((c) => c.ok);

  // Seen once: Today stops suggesting it, and speaks up only when something is off.
  useEffect(() => {
    if (!data.alarmsChecked) void update((d) => ({ ...d, alarmsChecked: true }));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const fix = async (key: AlarmCheckKey) => {
    if (key === 'notifications') {
      if ((await askPermission()) !== 'granted') void Linking.openSettings();
    } else if (key === 'exact') await askExact();
    else if (key === 'fullScreen') {
      await setFullScreenAlarms(true);
      if (!fullScreenAllowed()) openFullScreenSettings();
      refresh();
    } else openAlarmSoundSettings(Constants.expoConfig?.android?.package ?? 'com.stashcall.app');
  };

  const test = async () => {
    const ok = await sendTestReminder('This is how StashCall tells you it’s time to leave.');
    if (!ok) return Alert.alert('Notifications are off', 'Allow notifications above first, then try again.');
    setRang(true);
  };

  return (
    <View style={styles.card}>
      <Text style={styles.title}>Make sure it rings</Text>
      <Text style={styles.text}>
        {allOn ? 'Your phone allows everything StashCall needs.' : 'Your phone is holding something back. Turn these on so your leave alarm is on time.'}
      </Text>
      {checks.map((c) => (
        <View key={c.key} style={styles.row}>
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>{c.title}</Text>
            <Text style={styles.why}>{c.ok ? c.good : c.bad}</Text>
          </View>
          {c.ok ? <Text style={styles.ok}>On ✓</Text> : c.fixable ? <PillButton label="Turn on" todo onPress={() => void fix(c.key)} /> : null}
        </View>
      ))}
      <View style={{ height: space.s }} />
      <PrimaryButton label="Ring a test alarm now" onPress={() => void test()} />
      {rang ? (
        <Text style={styles.text}>
          {Platform.OS === 'android'
            ? 'It rings in about 5 seconds. Lock your phone to see it the way it will look on the day, then tap Stop.'
            : 'It arrives in about 5 seconds. Lock your phone to see it the way it will look on the day.'}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.card,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: space.l,
    gap: space.s,
  },
  title: { fontSize: 18, fontWeight: '700', color: colors.text },
  text: { fontSize: 15, color: colors.muted, lineHeight: 21 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.m, paddingVertical: space.s, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  label: { fontSize: 16, color: colors.text, fontWeight: '600' },
  why: { fontSize: 14, color: colors.muted, lineHeight: 19, marginTop: 1 },
  ok: { fontSize: 15, color: colors.done, fontWeight: '700' },
});
