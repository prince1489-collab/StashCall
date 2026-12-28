import { Manrope_700Bold } from '@expo-google-fonts/manrope/700Bold';
import { Manrope_800ExtraBold } from '@expo-google-fonts/manrope/800ExtraBold';
import { useFonts } from 'expo-font';
import { Stack, type ErrorBoundaryProps } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { ShareIntentProvider } from 'expo-share-intent';
import { StatusBar } from 'expo-status-bar';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { NotificationActions } from '../reminders/NotificationActions';
import { LiveWatcher } from '../live/LiveWatcher';
import { OldEstimates } from '../live/OldEstimates';
import { PdfPageRenderer } from '../tickets/PdfPages';
import { RemindersProvider } from '../reminders/Reminders';
import { configureNotifications } from '../reminders/schedule';
import { ShareInbox } from '../share/ShareInbox';
import { LandingFiller } from '../tickets/LandingFiller';
import { AppDataProvider } from '../state/AppData';
import { SyncProvider } from '../sync/SyncProvider';
import { InboxProvider } from '../inbox/InboxProvider';
import { colors, fonts, space } from '../ui/theme';
import { installCrashHandler, report } from '../reports/reports';
import { ReportsWatcher } from '../reports/ReportsWatcher';
import { TravelDayNotice } from '../reminders/TravelDayNotice';

installCrashHandler();
configureNotifications();
// Keep the navy splash up until the fonts are ready, so text never jumps.
SplashScreen.preventAutoHideAsync().catch(() => {});

export default function RootLayout() {
  const [loaded, failed] = useFonts({ Manrope_700Bold, Manrope_800ExtraBold });
  const ready = loaded || !!failed;
  useEffect(() => {
    if (ready) SplashScreen.hideAsync().catch(() => {});
  }, [ready]);
  if (!ready) return null;

  return (
    <ShareIntentProvider>
      <AppDataProvider>
        <SyncProvider>
          <InboxProvider>
            <RemindersProvider>
              <ReportsWatcher />
              <NotificationActions />
              <TravelDayNotice />
              <ShareInbox />
              <PdfPageRenderer />
              <LiveWatcher />
              <OldEstimates />
              <LandingFiller />
              <StatusBar style="dark" />
              <Stack
                screenOptions={{
                  contentStyle: { backgroundColor: colors.bg },
                  headerTintColor: colors.accent,
                  headerStyle: { backgroundColor: colors.bg },
                  headerShadowVisible: false,
                  headerTitleStyle: { fontFamily: fonts.bold },
                }}
              >
                <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
                <Stack.Screen name="trip/edit" options={{ presentation: 'modal', title: 'Trip' }} />
                <Stack.Screen name="item/edit" options={{ presentation: 'modal', title: 'Item' }} />
                <Stack.Screen name="settings" options={{ title: 'Settings' }} />
                <Stack.Screen name="family" options={{ title: 'Family' }} />
                <Stack.Screen name="packing" options={{ title: 'Who packs what' }} />
                <Stack.Screen name="backup" options={{ title: 'Backup and new phone' }} />
                <Stack.Screen name="inbox" options={{ title: 'Booking emails' }} />
                <Stack.Screen name="driver-message" options={{ title: 'Driver message' }} />
                <Stack.Screen name="place" options={{ title: 'Pin on the map' }} />
                <Stack.Screen name="places" options={{ title: 'Your places' }} />
                <Stack.Screen name="checkin" options={{ title: 'Check in' }} />
                <Stack.Screen name="join" options={{ headerShown: false }} />
                <Stack.Screen name="follow" options={{ title: 'Follow a trip' }} />
                <Stack.Screen name="before" options={{ title: 'Before you go' }} />
                <Stack.Screen name="alarms" options={{ title: 'Check alarms' }} />
                <Stack.Screen name="ready" options={{ title: 'Your plan is ready' }} />
                <Stack.Screen name="followed" options={{ title: 'Following' }} />
              </Stack>
            </RemindersProvider>
          </InboxProvider>
        </SyncProvider>
      </AppDataProvider>
    </ShareIntentProvider>
  );
}

/**
 * A screen that throws while drawing shows this instead of closing the app,
 * and the error is reported (if the person said yes to reports).
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  useEffect(() => {
    void report('crash', `Screen error: ${error.name}: ${error.message}`, { stack: error.stack });
  }, [error]);
  return (
    <View style={styles.errorBox}>
      <Text style={styles.errorTitle}>Something went wrong</Text>
      <Text style={styles.errorText}>
        StashCall hit a problem showing this screen. Your trips and reminders are safe. Try again, and if it keeps
        happening, send feedback from Settings.
      </Text>
      <Pressable onPress={() => void retry()} accessibilityRole="button" style={styles.errorButton}>
        <Text style={styles.errorButtonText}>Try again</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  errorBox: { flex: 1, justifyContent: 'center', padding: space.xl, gap: space.m, backgroundColor: colors.bg },
  errorTitle: { fontSize: 22, fontFamily: fonts.bold, color: colors.text },
  errorText: { fontSize: 16, color: colors.muted, lineHeight: 22 },
  errorButton: { backgroundColor: colors.accent, borderRadius: 12, padding: space.l, alignItems: 'center', marginTop: space.s },
  errorButtonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
});
