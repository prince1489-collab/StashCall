import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';

import { addPresets, savedItems, setOnCurrentTrip } from '../../domain/household';
import { isGoing, packers } from '../../domain/people';
import { presetsFor } from '../../domain/presets';
import { newId } from '../../storage/store';
import { useAppData } from '../../state/AppData';
import { PrimaryButton, Section, styles as formStyles, switchColors } from '../../ui/Form';
import { ItemRow, MOMENT_LABEL, itemIcon, packerText } from '../../ui/ItemRow';
import { colors, fonts, space } from '../../ui/theme';

export default function Items() {
  const { data, ready, currentTrip, update } = useAppData();
  const [picked, setPicked] = useState<string[]>([]);
  const [showPresets, setShowPresets] = useState(false);
  // Sent here to add things: the list of common items opens straight away.
  const { add } = useLocalSearchParams<{ add?: string }>();
  useEffect(() => {
    if (add) setShowPresets(true);
  }, [add]);
  if (!ready) return null;

  const savedPresets = new Set(data.items.map((i) => i.presetId));
  const remaining = presetsFor(data.owners.some((o) => o.child)).filter((p) => !savedPresets.has(p.id));
  const firstRun = data.items.length === 0;
  const presetsOpen = firstRun || showPresets;

  const togglePick = (id: string) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const addPicked = async () => {
    await update((d) => addPresets(d, picked, newId, new Date(), currentTrip?.id));
    setPicked([]);
    setShowPresets(false);
  };

  // Close the list first, so saving the new item lands back on "Your items".
  // Keep it open if something is ticked, so those picks aren't lost.
  const addSomethingElse = () => {
    if (picked.length === 0) setShowPresets(false);
    router.push('/item/edit');
  };

  const saved = savedItems(data.items);
  const oneOff = currentTrip ? data.items.filter((i) => i.tripId === currentTrip.id) : [];

  const onTrip = new Set(currentTrip?.itemIds ?? []);
  const ownerOf = (id?: string) => data.owners.find((o) => o.id === id);

  return (
    <ScrollView contentContainerStyle={styles.container}>
      {presetsOpen && remaining.length > 0 ? (
        <>
          <Text style={styles.title}>{firstRun ? 'What do you tend to forget?' : 'Add common items'}</Text>
          <Text style={styles.text}>Tap the ones that matter to your household. You can add photos and owners later.</Text>
          <Section>
            {remaining.map((p) => {
              const on = picked.includes(p.id);
              return (
                <Pressable
                  key={p.id}
                  onPress={() => togglePick(p.id)}
                  style={styles.presetRow}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on }}
                >
                  <View style={[styles.check, on && styles.checkOn]}>{on ? <Text style={styles.tick}>✓</Text> : null}</View>
                  <Text style={styles.presetIcon}>{itemIcon(p.name) ?? ''}</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.presetName}>{p.name}</Text>
                    {p.moment !== 'both' ? <Text style={styles.meta}>{MOMENT_LABEL[p.moment]}</Text> : null}
                  </View>
                </Pressable>
              );
            })}
          </Section>
          <PrimaryButton
            label={picked.length ? `Add ${picked.length} item${picked.length > 1 ? 's' : ''}` : 'Pick at least one'}
            onPress={addPicked}
            disabled={picked.length === 0}
          />
          <Text style={styles.link} onPress={addSomethingElse} accessibilityRole="button">
            Add something else
          </Text>
          {!firstRun ? (
            <Text style={styles.link} onPress={() => setShowPresets(false)} accessibilityRole="button">
              Cancel
            </Text>
          ) : null}
        </>
      ) : null}

      {!firstRun && !presetsOpen ? (
        <>
          <View style={styles.header}>
            <Text style={styles.title}>Your items</Text>
            <Text style={styles.addLink} onPress={() => router.push('/item/edit')} accessibilityRole="button">
              Add
            </Text>
          </View>
          <Text style={styles.text}>
            {currentTrip
              ? `Saved for every trip. Switch on what's coming to ${currentTrip.name}.`
              : 'Saved for every trip. Add a trip to get reminders.'}
          </Text>
          {/* Once there are people, they live in Settings; each item already says whose it is. */}
          {data.owners.length === 0 ? (
            <Text style={styles.addLink} onPress={() => router.push('/family')} accessibilityRole="button">
              Travelling with others? Add people
            </Text>
          ) : null}
          {currentTrip && packers(data.owners).filter((p) => isGoing(currentTrip, p.id)).length > 1 ? (
            <Text style={[styles.addLink, styles.split]} onPress={() => router.push('/packing')} accessibilityRole="button">
              Split the packing ›
            </Text>
          ) : null}
          <Section>
            {saved.map((item) => (
              <ItemRow
                key={item.id}
                item={item}
                owner={ownerOf(item.ownerId)}
                packer={packerText(item, data.owners, data.meId)}
                onPress={() => router.push({ pathname: '/item/edit', params: { id: item.id } })}
                right={
                  currentTrip ? (
                    <Switch
                      value={onTrip.has(item.id)}
                      onValueChange={(on) => update((d) => setOnCurrentTrip(d, item.id, on, currentTrip?.id))}
                      {...switchColors(onTrip.has(item.id))}
                      accessibilityLabel={`${item.name} on this trip`}
                    />
                  ) : null
                }
              />
            ))}
          </Section>
          {remaining.length > 0 ? (
            <Pressable style={styles.secondary} onPress={() => setShowPresets(true)} accessibilityRole="button">
              <Text style={styles.secondaryText}>+ Add common items</Text>
            </Pressable>
          ) : null}
          {currentTrip ? (
            <>
              <View style={styles.header}>
                <Text style={styles.subtitle}>Just for {currentTrip.name}</Text>
                <Text
                  style={styles.addLink}
                  onPress={() => router.push({ pathname: '/item/edit', params: { tripOnly: '1' } })}
                  accessibilityRole="button"
                >
                  Add
                </Text>
              </View>
              <Text style={styles.text}>
                {oneOff.length > 0
                  ? 'One-off items, like a gift to take. They go when the trip is deleted.'
                  : 'Taking something just this once, like a gift? Add it here so it stays off your saved list.'}
              </Text>
              {oneOff.length > 0 ? (
                <Section>
                  {oneOff.map((item) => (
                    <ItemRow
                      key={item.id}
                      item={item}
                      owner={ownerOf(item.ownerId)}
                      packer={packerText(item, data.owners, data.meId)}
                      onPress={() => router.push({ pathname: '/item/edit', params: { id: item.id } })}
                    />
                  ))}
                </Section>
              ) : null}
            </>
          ) : null}

        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: space.l, paddingBottom: 48 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { fontSize: 26, fontFamily: fonts.display, color: colors.text },
  subtitle: { fontSize: 18, fontFamily: fonts.bold, color: colors.text, flex: 1 },
  split: { marginTop: -space.m, marginBottom: space.s, paddingHorizontal: 0 },
  addLink: { fontSize: 16, color: colors.accent, fontWeight: '600', padding: space.s },
  text: { fontSize: 15, color: colors.muted, marginTop: space.xs, marginBottom: space.l, lineHeight: 21 },
  presetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.m,
    paddingHorizontal: space.l,
    paddingVertical: space.m,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  presetName: { fontSize: 16, color: colors.text },
  presetIcon: { fontSize: 20, width: 26, textAlign: 'center' },
  meta: { fontSize: 14, color: colors.muted, marginTop: 2 },
  check: {
    width: 24,
    height: 24,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  tick: { color: '#fff', fontWeight: '700', fontSize: 14 },
  link: { ...formStyles.link, textAlign: 'center', marginTop: space.l, padding: space.s },
  secondary: {
    borderWidth: 1.5,
    borderColor: colors.accent,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: -space.s,
    marginBottom: space.xl,
  },
  secondaryText: { color: colors.accent, fontSize: 16, fontWeight: '600' },
});
