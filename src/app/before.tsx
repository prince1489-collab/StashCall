import { useLocalSearchParams } from 'expo-router';
import { ScrollView, StyleSheet, Text } from 'react-native';

import { livePlan } from '../domain/live';
import { useAppData } from '../state/AppData';
import { BeforeYouGo } from '../ui/BeforeYouGo';
import { colors, space } from '../ui/theme';

/** Insurance, visas and passports for one trip, opened from Next up on Today. */
export default function Before() {
  const { trip: id } = useLocalSearchParams<{ trip?: string }>();
  const { data } = useAppData();
  const trip = data.trips.find((t) => t.id === id);
  if (!trip) return null;
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.name}>{trip.name}</Text>
      <BeforeYouGo trip={livePlan(trip, data.meId)} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: space.l, paddingBottom: 48 },
  name: { fontSize: 15, color: colors.muted },
});
