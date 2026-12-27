import { router } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';

import { MAIN_HOME, savedPlaces } from '../domain/savedPlaces';
import { useAppData } from '../state/AppData';
import { PrimaryButton, Section } from '../ui/Form';
import { colors, space } from '../ui/theme';

/** Homes and other places someone keeps going back to, to pick for any trip. */
export default function PlacesScreen() {
  const { data } = useAppData();
  const all = savedPlaces(data);
  const row = (id: string, name: string, note: string) => (
    <Pressable
      key={id}
      style={styles.row}
      onPress={() => router.push({ pathname: '/place', params: id === MAIN_HOME ? { kind: 'home' } : { kind: 'saved', id } })}
      accessibilityRole="button"
    >
      <Text style={styles.text}>
        <Text style={styles.name}>{name}</Text>
        <Text style={styles.note}>{`\n${note}`}</Text>
      </Text>
      <Text style={styles.chevron}>›</Text>
    </Pressable>
  );
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.intro}>
        More than one home, or somewhere you often stay? Save it once, then pick it for any trip. A trip starts from the home near the airport you fly from, and you can change that on the trip.
      </Text>
      <Section>
        {data.home ? null : row(MAIN_HOME, 'Main home', 'Add it for traffic and rides to the airport')}
        {all.map((p) => row(p.id, p.name, p.id === MAIN_HOME ? 'Main home' : p.kind === 'home' ? 'Home' : 'Somewhere you stay'))}
      </Section>
      {data.home ? <PrimaryButton label="Add another place" onPress={() => router.push({ pathname: '/place', params: { kind: 'saved' } })} /> : null}
      <Text style={styles.foot}>Kept on this phone. When you pick one for a trip, the people going on that trip can see it.</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: space.l, paddingBottom: space.xl * 2 },
  intro: { fontSize: 15, color: colors.muted, lineHeight: 21, marginBottom: space.m },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.l, paddingVertical: space.m, minHeight: 60, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  text: { flex: 1 },
  name: { fontSize: 16, color: colors.text, fontWeight: '600' },
  note: { fontSize: 14, color: colors.muted, lineHeight: 20 },
  chevron: { fontSize: 20, color: colors.muted },
  foot: { fontSize: 13, color: colors.muted, lineHeight: 18, marginTop: space.m, marginHorizontal: space.s },
});
