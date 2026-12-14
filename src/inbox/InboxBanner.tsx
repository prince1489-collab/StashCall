import { router } from 'expo-router';
import { Pressable, StyleSheet, Text } from 'react-native';

import { colors, fonts, space } from '../ui/theme';
import { useInbox } from './InboxProvider';

/** "2 booking emails to check", on Today, while forwarded emails wait. */
export function InboxBanner() {
  const { emails } = useInbox();
  if (emails.length === 0) return null;
  const n = emails.length;
  return (
    <Pressable style={styles.banner} onPress={() => router.push('/inbox')} accessibilityRole="button">
      <Text style={styles.title}>
        ✉️ {n} booking {n === 1 ? 'email' : 'emails'} to check
      </Text>
      <Text style={styles.link}>Add {n === 1 ? 'it' : 'them'} to StashCall ›</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  banner: { backgroundColor: colors.amberSoft, borderRadius: 16, padding: space.l, gap: space.xs },
  title: { fontSize: 16, fontFamily: fonts.bold, color: colors.text },
  link: { fontSize: 15, color: colors.accent, fontWeight: '600' },
});
