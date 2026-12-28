import { Alert, StyleSheet, Text, View } from 'react-native';

import type { FamilyPhone } from '../domain/door';
import { shortDate } from '../domain/prep';
import { useAppData } from '../state/AppData';
import { useSync } from '../sync/SyncProvider';
import { Section } from './Form';
import { colors, space } from './theme';

/** Every phone that can see the family's trips, with a way to take one out. */
export function FamilyPhones() {
  const { data } = useAppData();
  const { door, removePhone } = useSync();
  const phones = door?.phones ?? [];
  if (phones.length < 2) return null;
  const nameOf = (p: FamilyPhone) => data.owners.find((o) => o.id === p.person)?.name;

  const remove = (p: FamilyPhone) =>
    Alert.alert(
      `Take ${nameOf(p) ? `${nameOf(p)}'s phone` : 'this phone'} out of the family?`,
      'It stops getting your trips straight away, and your invite code changes. The trips they are on stay on their phone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Take it out',
          style: 'destructive',
          onPress: () => void removePhone(p.user).catch(() => Alert.alert("That didn't work", 'Check your connection and try again.')),
        },
      ],
    );

  return (
    <Section title="Phones in your family">
      {phones.map((p) => (
        <View key={p.user} style={styles.row}>
          <View style={{ flex: 1 }}>
            <Text style={styles.name}>{p.me ? 'This phone' : (nameOf(p) ?? 'Someone not named yet')}</Text>
            {p.joined ? <Text style={styles.meta}>Joined {shortDate(p.joined.slice(0, 10))}</Text> : null}
          </View>
          {p.me ? null : (
            <Text style={styles.remove} onPress={() => remove(p)} accessibilityRole="button" accessibilityLabel={`Remove ${nameOf(p) ?? 'this phone'}`}>
              Remove
            </Text>
          )}
        </View>
      ))}
      {phones.some((p) => !p.me && !nameOf(p)) ? (
        <Text style={styles.hint}>A phone gets its name here once it has the newest StashCall. Until then, go by the date it joined.</Text>
      ) : null}
    </Section>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.l, minHeight: 56 },
  name: { fontSize: 16, color: colors.text, fontWeight: '600' },
  meta: { fontSize: 14, color: colors.muted, marginTop: 2 },
  remove: { fontSize: 15, color: colors.danger, fontWeight: '600', paddingVertical: space.m, paddingLeft: space.m },
  hint: { fontSize: 13, color: colors.muted, lineHeight: 19, paddingHorizontal: space.l, paddingBottom: space.m },
});
