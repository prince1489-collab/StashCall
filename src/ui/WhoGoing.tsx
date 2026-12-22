import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { goingChoices, matchingChoice, saveGroup } from '../domain/groups';
import { useAppData } from '../state/AppData';
import { newId } from '../storage/store';
import { colors, space } from './theme';

/**
 * "Who's going?" on a trip: one-tap choices (Just me, Everyone, saved
 * groups) above a chip per person. Picking people no group covers offers to
 * save them as a group for next time.
 */
export function WhoGoing({ going, onChange }: { going: string[]; onChange: (ids: string[]) => void }) {
  const { data, update } = useAppData();
  const [naming, setNaming] = useState(false);
  const [groupName, setGroupName] = useState('');
  const choices = goingChoices(data);
  const match = matchingChoice(choices, going);
  const showChoices = data.owners.length > 1 && choices.length > 0;
  // Not on a first trip: there's enough to do, and no next time yet to save it for.
  const canSave = data.owners.length > 2 && going.length > 1 && !match && data.trips.length > 0;

  const save = async () => {
    const name = groupName.trim();
    if (!name) return;
    await update((d) => saveGroup(d, { id: newId(), name, personIds: going }));
    setGroupName('');
    setNaming(false);
  };

  return (
    <View>
      {showChoices ? (
        <View style={[styles.chips, styles.choices]}>
          {choices.map((c) => {
            const on = match?.id === c.id;
            return (
              <Pressable
                key={c.id}
                onPress={() => onChange(c.ids)}
                style={[styles.choice, on && styles.choiceOn]}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
              >
                <Text style={[styles.choiceText, on && styles.choiceTextOn]}>{c.label}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      <View style={styles.chips}>
        {data.owners.map((p) => {
          const on = going.includes(p.id);
          return (
            <Pressable
              key={p.id}
              onPress={() => onChange(on ? going.filter((x) => x !== p.id) : [...going, p.id])}
              style={[styles.person, on && styles.personOn]}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
            >
              <Text style={[styles.personText, on && styles.personTextOn]}>{on ? '✓ ' : ''}{p.name}</Text>
            </Pressable>
          );
        })}
      </View>
      {canSave && !naming ? (
        <Text style={styles.link} onPress={() => setNaming(true)} accessibilityRole="button">
          Save these people as a group
        </Text>
      ) : null}
      {canSave && naming ? (
        <View style={styles.nameRow}>
          <TextInput
            value={groupName}
            onChangeText={setGroupName}
            placeholder="Group name, e.g. Me and Priya"
            placeholderTextColor={colors.muted}
            style={styles.input}
            autoFocus
            onSubmitEditing={save}
            returnKeyType="done"
            accessibilityLabel="Group name"
          />
          <Text style={[styles.saveText, !groupName.trim() && styles.saveOff]} onPress={save} accessibilityRole="button">
            Save
          </Text>
        </View>
      ) : null}
      {data.owners.length > 1 && !(data.groups?.length) && !canSave ? (
        <Text style={styles.hint}>
          Travel with the same people often?{' '}
          <Text style={styles.hintLink} onPress={() => router.push('/family')} accessibilityRole="link">
            Save them as a group
          </Text>
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s, padding: space.l },
  choices: { paddingBottom: 0 },
  choice: { borderRadius: 10, borderWidth: 1, borderColor: colors.accent, paddingHorizontal: 14, paddingVertical: 8 },
  choiceOn: { backgroundColor: colors.accent },
  choiceText: { fontSize: 15, color: colors.accent, fontWeight: '600' },
  choiceTextOn: { color: '#fff' },
  person: { borderRadius: 999, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 14, paddingVertical: 8 },
  personOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  personText: { fontSize: 15, color: colors.text },
  personTextOn: { color: '#fff', fontWeight: '600' },
  link: { fontSize: 15, color: colors.accent, fontWeight: '600', paddingHorizontal: space.l, paddingBottom: space.m },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: space.m, paddingHorizontal: space.l, paddingBottom: space.m },
  input: { flex: 1, fontSize: 16, color: colors.text, paddingVertical: 6, borderBottomWidth: 1, borderColor: colors.border },
  saveText: { fontSize: 16, color: colors.accent, fontWeight: '600' },
  saveOff: { color: colors.muted },
  hint: { fontSize: 13, color: colors.muted, paddingHorizontal: space.l, paddingBottom: space.m },
  hintLink: { color: colors.accent, fontWeight: '600' },
});
