import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { passportName } from '../domain/countries';
import { goingChoices, namesOf, removeGroup, saveGroup } from '../domain/groups';
import type { TravelGroup } from '../domain/groups';
import { addPerson, passportIsTheirs, removePerson, setMe, updatePerson } from '../domain/people';
import { shortDate } from '../domain/prep';
import type { Person } from '../domain/types';
import { useAppData } from '../state/AppData';
import { useSync } from '../sync/SyncProvider';
import { JoinRequests } from '../ui/JoinRequests';
import { SharingPanel } from '../ui/SharingPanel';
import { newId } from '../storage/store';
import { CountryPicker } from '../ui/CountryPicker';
import { PrimaryButton, Section, SwitchRow, pickDate } from '../ui/Form';
import { colors, fonts, space } from '../ui/theme';

/**
 * The household's people. Items can belong to them, each trip says who is
 * going, and each person keeps their own passport date.
 */
/** What this phone knows about a passport kept on someone else's phone. */
function passportStatus(p: Person): string {
  const checks = Object.values(p.passportChecks ?? {});
  if (!p.passportChecks && !p.passportExpires) return 'Passport not added yet';
  if (checks.includes('short')) return 'Passport: check it before a trip';
  return 'Passport added ✓';
}

/**
 * Everyone in one place: who you travel with, whose phone is whose, sharing
 * and invites, groups, and other families' trips you follow.
 */
export default function Family() {
  const { data, update } = useAppData();
  const sync = useSync();
  const { open: openParam, code } = useLocalSearchParams<{ open?: string; code?: string }>();
  const [name, setName] = useState('');
  const [openId, setOpenId] = useState<string | null>(openParam ?? null);
  const [passportFor, setPassportFor] = useState<Person | null>(null);

  const add = async () => {
    const clean = name.trim();
    if (!clean) return;
    const id = newId();
    await update((d) => addPerson(d, { id, name: clean }));
    setName('');
    setOpenId(id);
  };

  const [groupName, setGroupName] = useState('');
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const addGroup = async () => {
    const clean = groupName.trim();
    if (!clean || groupIds.length === 0) return;
    await update((d) => saveGroup(d, { id: newId(), name: clean, personIds: groupIds }));
    setGroupName('');
    setGroupIds([]);
  };
  const dropGroup = (g: TravelGroup) =>
    Alert.alert(`Remove "${g.name}"?`, 'Trips stay as they are.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => update((d) => removeGroup(d, g.id)) },
    ]);
  const choices = goingChoices(data);
  const startWith = choices.find((c) => c.id === data.newTripGoing)?.id ?? 'last';

  const remove = (p: Person) => {
    // Their phone goes too, or it would keep getting the family's trips.
    const phones = (sync.door?.phones ?? []).filter((x) => x.person === p.id && !x.me);
    const drop = async () => {
      try {
        for (const x of phones) await sync.removePhone(x.user);
        await update((d) => removePerson(d, p.id));
      } catch {
        Alert.alert("That didn't work", `${p.name} is still in the family. Check your connection and try again.`);
      }
    };
    const access =
      phones.length > 0
        ? ' Their phone stops getting your trips straight away, and your invite code changes.'
        : p.ownPhone && p.id !== data.meId && sync.inviteCode
          ? ' Their phone can still see your trips until you take it out under "Phones in your family".'
          : '';
    Alert.alert(`Remove ${p.name}?`, `Their items stay on your list as shared items.${access}`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => void drop() },
    ]);
  };

  // Arriving with an invite, or just joined and not yet said who you are: that comes first.
  const sharingFirst = !!code || (!!sync.inviteCode && !data.meId);
  // Nothing else until they've joined.
  const invited = !!code && !sync.inviteCode;
  const sharing = <SharingPanel code={code} />;
  const [showGroups, setShowGroups] = useState(false);

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <JoinRequests />
      {sharingFirst ? sharing : null}
      {invited ? null : (
        <>
          <Text style={styles.heading}>Who you travel with</Text>
          {data.owners.length === 0 ? <Text style={styles.lead}>Add yourself first, then everyone else. Each trip asks who's going.</Text> : null}

          {data.owners.map((p) => {
            const open = openId === p.id;
            const me = data.meId === p.id;
            // Adults with their own phone add their passport there, and only they see it.
            const theirs = passportIsTheirs(p, data.meId);
            const meta = [
              me ? 'You' : null,
              sync.inviteCode && !me && !p.child ? (p.ownPhone ? 'Has the app ✓' : 'Not joined yet') : null,
              p.fullName && p.fullName !== p.name ? p.fullName : null,
              p.child ? 'Child' : null,
              ...(theirs
                ? [passportStatus(p)]
                : [p.passportCountry ? passportName(p.passportCountry) : null, p.passportExpires ? `Passport to ${shortDate(p.passportExpires)}` : null]),
            ]
              .filter(Boolean)
              .join(' · ');
            return (
              <View key={p.id} style={styles.person}>
                <Pressable style={styles.head} onPress={() => setOpenId(open ? null : p.id)} accessibilityRole="button" accessibilityState={{ expanded: open }}>
                  <View style={styles.avatar}>
                    <Text style={styles.avatarText}>{p.name.slice(0, 1).toUpperCase()}</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.name}>{p.name}</Text>
                    {meta ? <Text style={styles.meta}>{meta}</Text> : null}
                  </View>
                  <Text style={styles.chevron}>{open ? '⌃' : '⌄'}</Text>
                </Pressable>
                {open ? (
                  <View style={styles.details}>
                    <FullNameRow person={p} onSave={(fullName) => update((d) => updatePerson(d, p.id, { fullName }))} />
                    <SwitchRow
                      label="This is me"
                      hint="Reminders on this phone are about your items, plus anyone without the app."
                      value={me}
                      onChange={(v) => update((d) => setMe(d, v ? p.id : undefined))}
                    />
                    <SwitchRow
                      label="Child"
                      hint="Their items are on the adults' reminders."
                      value={!!p.child}
                      onChange={(v) => update((d) => updatePerson(d, p.id, { child: v }))}
                    />
                    {theirs ? (
                      <Text style={styles.hint}>
                        {p.name} adds their passport on their own phone, and only they see it. You see whether it's valid long enough for each trip.
                      </Text>
                    ) : (
                      <>
                      <Text
                        style={styles.link}
                        onPress={() => pickDate(p.passportExpires, (date) => update((d) => updatePerson(d, p.id, { passportExpires: date })))}
                        accessibilityRole="button"
                      >
                        Passport expires: {p.passportExpires ? shortDate(p.passportExpires) : 'Add date'}
                      </Text>
                      <Text style={styles.link} onPress={() => setPassportFor(p)} accessibilityRole="button">
                        Passport: {p.passportCountry ? passportName(p.passportCountry) : 'Add country'}
                      </Text>
                      {p.passportCountry && p.passportCountry !== 'IN' ? (
                        <SwitchRow
                          label="Has an OCI card"
                          hint="Overseas Citizen of India: no visa needed for India."
                          value={!!p.oci}
                          onChange={(v) => update((d) => updatePerson(d, p.id, { oci: v || undefined }))}
                        />
                      ) : null}
                      {me && data.owners.some((o) => o.ownPhone && o.id !== p.id) ? (
                        <Text style={styles.hint}>Your passport date stays on this phone. The others only see whether it's valid long enough.</Text>
                      ) : null}
                      </>
                    )}
                    <Text style={[styles.link, { color: colors.danger }]} onPress={() => remove(p)} accessibilityRole="button">
                      Remove {p.name}
                    </Text>
                  </View>
                ) : null}
              </View>
            );
          })}

          <Section title="Add someone">
            <TextInput
              value={name}
              onChangeText={setName}
              placeholder={data.owners.length === 0 ? 'Your name' : 'Name, e.g. Dad'}
              placeholderTextColor={colors.muted}
              style={styles.input}
              onSubmitEditing={add}
              returnKeyType="done"
              accessibilityLabel="Name"
            />
          </Section>
          <PrimaryButton label="Add" onPress={add} disabled={!name.trim()} />

          {sharingFirst ? null : sharing}

          <Text style={styles.heading}>Trips you follow</Text>
          {(data.following ?? []).map((f) => (
            <Text key={f.code} style={styles.plainLink} onPress={() => router.push({ pathname: '/followed', params: { code: f.code } })} accessibilityRole="button">
              {f.trip.name} ›
            </Text>
          ))}
          <Text style={styles.lead}>Collecting someone? Follow their flights without joining their family.</Text>
          <Text style={styles.plainLink} onPress={() => router.push('/follow')} accessibilityRole="button">
            Follow someone's trip ›
          </Text>

          {data.owners.length > 1 ? (
            <Text style={styles.plainLink} onPress={() => setShowGroups(!showGroups)} accessibilityRole="button" accessibilityState={{ expanded: showGroups }}>
              {showGroups ? 'Hide travel groups' : 'Travel groups and who new trips start with ›'}
            </Text>
          ) : null}
          {data.owners.length > 1 && showGroups ? (
            <>
              <Section title="New trips start with">
                <View style={styles.chips}>
                  {[{ id: 'last', label: 'Same as last trip' }, ...choices].map((c) => {
                    const on = startWith === c.id;
                    return (
                      <Pressable
                        key={c.id}
                        onPress={() => update((d) => ({ ...d, newTripGoing: c.id === 'last' ? undefined : c.id }))}
                        style={[styles.chip, on && styles.chipOn]}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: on }}
                      >
                        <Text style={[styles.chipText, on && styles.chipTextOn]}>{c.label}</Text>
                      </Pressable>
                    );
                  })}
                </View>
                <Text style={styles.hint}>
                  {data.meId ? '' : 'Pick "This is me" above to get a Just me choice. '}{"You can still change who's going on each trip."}
                </Text>
              </Section>

              <Section title="Travel groups">
                {(data.groups ?? []).map((g) => (
                  <View key={g.id} style={styles.groupRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.groupName}>{g.name}</Text>
                      <Text style={styles.meta}>{namesOf(g.personIds, data.owners) || 'Nobody left in this group'}</Text>
                    </View>
                    <Text style={styles.removeText} onPress={() => dropGroup(g)} accessibilityRole="button" accessibilityLabel={`Remove ${g.name}`}>
                      Remove
                    </Text>
                  </View>
                ))}
                <TextInput
                  value={groupName}
                  onChangeText={setGroupName}
                  placeholder={data.groups?.length ? 'Another group, e.g. Whole family' : 'Group name, e.g. Me and Priya'}
                  placeholderTextColor={colors.muted}
                  style={styles.input}
                  returnKeyType="done"
                  accessibilityLabel="Group name"
                />
                <View style={[styles.chips, { paddingTop: 0 }]}>
                  {data.owners.map((p) => {
                    const on = groupIds.includes(p.id);
                    return (
                      <Pressable
                        key={p.id}
                        onPress={() => setGroupIds((ids) => (on ? ids.filter((x) => x !== p.id) : [...ids, p.id]))}
                        style={[styles.chip, on && styles.chipOn]}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: on }}
                      >
                        <Text style={[styles.chipText, on && styles.chipTextOn]}>{on ? '✓ ' : ''}{p.name}</Text>
                      </Pressable>
                    );
                  })}
                </View>
                <Text style={styles.hint}>{'Groups show as one-tap choices under “Who’s going?” on a new trip.'}</Text>
              </Section>
              <PrimaryButton label="Save group" onPress={addGroup} disabled={!groupName.trim() || groupIds.length === 0} />
            </>
          ) : null}
        </>
      )}
      <CountryPicker
        visible={!!passportFor}
        title={passportFor ? `${passportFor.name}'s passport` : 'Passport'}
        value={passportFor?.passportCountry}
        passports
        onPick={(code) => {
          const id = passportFor!.id;
          update((d) => updatePerson(d, id, { passportCountry: code }));
        }}
        onClose={() => setPassportFor(null)}
      />
    </ScrollView>
  );
}

/**
 * Their full name as on their passport. Saved as they type (a moment after
 * they stop), so there's no button to find, and leaving the screen with the
 * keyboard still open doesn't lose it.
 */
function FullNameRow({ person, onSave }: { person: Person; onSave: (fullName: string | undefined) => void }) {
  const [value, setValue] = useState(person.fullName ?? '');
  const [saved, setSaved] = useState(false);
  const latest = useRef({ value, onSave, stored: person.fullName ?? '' });
  latest.current = { value, onSave, stored: person.fullName ?? '' };
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Only a name typed here is written back, so an untouched row never
  // overwrites a newer name that came in from another phone.
  const edited = useRef(false);
  const stored = person.fullName ?? '';
  useEffect(() => {
    if (!edited.current) setValue(stored);
  }, [stored]);
  const save = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = undefined;
    if (!edited.current) return;
    edited.current = false;
    const { value: v, onSave: write, stored } = latest.current;
    const clean = v.trim().replace(/\s+/g, ' ');
    if (clean === stored) return;
    write(clean || undefined);
    setSaved(true);
  };
  const change = (text: string) => {
    edited.current = true;
    setValue(text);
    setSaved(false);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(save, 800);
  };
  // Leaving the screen mid-typing still saves.
  useEffect(() => () => save(), []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <View style={styles.fullName}>
      <View style={styles.fullNameHead}>
        <Text style={styles.fullNameLabel}>Full name, as on passport</Text>
        {saved ? <Text style={styles.savedText}>Saved ✓</Text> : null}
      </View>
      <TextInput
        value={value}
        onChangeText={change}
        onEndEditing={save}
        onBlur={save}
        onSubmitEditing={save}
        placeholder={person.name.includes(' ') ? person.name : 'First and last names'}
        placeholderTextColor={colors.muted}
        style={styles.fullNameInput}
        autoCapitalize="words"
        autoCorrect={false}
        returnKeyType="done"
        accessibilityLabel={`${person.name}'s full name`}
      />
      <Text style={styles.meta}>Saved as you type. Helps StashCall spot whose ticket is whose, and fills in the surname for check-in.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { padding: space.l, paddingBottom: 48, gap: space.m },
  heading: { fontSize: 20, fontFamily: fonts.display, color: colors.text, marginTop: space.m },
  lead: { fontSize: 15, color: colors.muted, lineHeight: 21 },
  person: { backgroundColor: colors.card, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.m, padding: space.l },
  avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.accentSoft, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontFamily: fonts.bold, fontSize: 17, color: colors.accent },
  name: { fontSize: 17, fontFamily: fonts.bold, color: colors.text },
  meta: { fontSize: 13, color: colors.muted, marginTop: 2 },
  chevron: { fontSize: 18, color: colors.muted },
  details: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  link: { fontSize: 16, color: colors.accent, fontWeight: '600', paddingHorizontal: space.l, paddingVertical: space.m },
  plainLink: { fontSize: 16, color: colors.accent, fontWeight: '600', paddingVertical: space.s },
  input: { fontSize: 16, color: colors.text, padding: space.l },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s, padding: space.l },
  chip: { borderRadius: 999, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 14, paddingVertical: 8 },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { fontSize: 15, color: colors.text },
  chipTextOn: { color: '#fff', fontWeight: '600' },
  hint: { fontSize: 13, color: colors.muted, paddingHorizontal: space.l, paddingBottom: space.m },
  groupRow: { flexDirection: 'row', alignItems: 'center', gap: space.m, padding: space.l, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  groupName: { fontSize: 16, fontFamily: fonts.bold, color: colors.text },
  removeText: { fontSize: 15, color: colors.danger, fontWeight: '600' },
  fullName: { paddingHorizontal: space.l, paddingVertical: space.m, gap: 4 },
  fullNameHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  fullNameLabel: { fontSize: 15, color: colors.text, fontWeight: '600' },
  savedText: { fontSize: 13, color: colors.done, fontWeight: '600' },
  fullNameInput: { fontSize: 16, color: colors.text, paddingVertical: 6, borderBottomWidth: 1, borderColor: colors.border },
});
