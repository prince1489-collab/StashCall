import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { isGoing, packers } from '../domain/people';
import { tripItems } from '../domain/tripItems';
import type { Item } from '../domain/types';
import { useAppData } from '../state/AppData';
import { Section } from '../ui/Form';
import { ItemThumb } from '../ui/ItemRow';
import { colors, fonts, space } from '../ui/theme';

/**
 * Who packs what on this trip, one tap per item. Each phone then reminds
 * only about the items its person packs, plus the ones left to anyone.
 */
export default function Packing() {
  const { data, update, currentTrip } = useAppData();
  const adults = packers(data.owners);
  if (!currentTrip) {
    return (
      <View style={styles.container}>
        <Text style={styles.lead}>Add a trip first, then split its packing here.</Text>
      </View>
    );
  }
  const items = tripItems(currentTrip, data.items, data.owners);
  // Only someone going can pack for this trip.
  const going = adults.filter((p) => isGoing(currentTrip, p.id));
  const choices = [undefined, ...going.map((p) => p.id)];
  const label = (id?: string) => (id === undefined ? 'Anyone' : id === data.meId ? 'Me' : (adults.find((p) => p.id === id)?.name ?? '?'));
  const packerOf = (i: Item) => (going.some((p) => p.id === i.packerId) ? i.packerId : undefined);
  const counts = choices
    .map((id) => ({ id, n: items.filter((i) => packerOf(i) === id).length }))
    .filter((c) => c.n > 0)
    .map((c) => `${c.id === undefined ? 'Anyone' : c.id === data.meId ? 'You' : label(c.id)}: ${c.n}`)
    .join(' · ');
  const setPacker = (itemId: string, packerId?: string) =>
    update((d) => ({ ...d, items: d.items.map((i) => (i.id === itemId ? { ...i, packerId } : i)) }));

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.lead}>
        Pick who packs each thing for {currentTrip.name}. Their phone reminds them, and the others' phones stay quiet about it. Left on Anyone, everyone is reminded.
      </Text>
      {counts ? <Text style={styles.counts}>{counts}</Text> : null}
      <Section>
        {items.length === 0 ? <Text style={styles.empty}>Nothing on this trip's list yet. Switch items on in Items.</Text> : null}
        {items.map((item) => (
          <View key={item.id} style={styles.row}>
            <View style={styles.head}>
              <ItemThumb item={item} size={32} />
              <Text style={styles.name}>{item.name}</Text>
            </View>
            <View style={styles.chips}>
              {choices.map((id) => {
                const on = packerOf(item) === id;
                return (
                  <Pressable
                    key={id ?? 'anyone'}
                    onPress={() => setPacker(item.id, id)}
                    style={[styles.chip, on && styles.chipOn]}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                    accessibilityLabel={`${item.name}: ${label(id)}`}
                  >
                    <Text style={[styles.chipText, on && styles.chipTextOn]}>{label(id)}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ))}
      </Section>
      <Text style={styles.foot}>This is saved with each item, so the next trip starts with the same split.</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: space.l, paddingBottom: 48 },
  lead: { fontSize: 15, color: colors.muted, lineHeight: 21, marginBottom: space.m },
  counts: { fontSize: 15, fontFamily: fonts.bold, color: colors.text, marginBottom: space.m },
  empty: { fontSize: 15, color: colors.muted, padding: space.l },
  row: { paddingHorizontal: space.l, paddingVertical: space.m, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.m },
  name: { fontSize: 16, color: colors.text, flex: 1 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s, marginTop: space.s },
  chip: { paddingHorizontal: space.m, paddingVertical: 6, borderRadius: 16, backgroundColor: colors.bg },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { fontSize: 14, color: colors.text },
  chipTextOn: { color: '#fff', fontWeight: '600' },
  foot: { fontSize: 13, color: colors.muted, marginTop: space.m },
});
