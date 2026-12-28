import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, Share, StyleSheet, Text, TextInput, View } from 'react-native';

import { joinLink } from '../config';
import { addMe, updatePerson } from '../domain/people';
import { useAppData } from '../state/AppData';
import { newId } from '../storage/store';
import { useSync } from '../sync/SyncProvider';
import type { SyncStatus } from '../sync/SyncProvider';
import { FamilyPhones } from './FamilyPhones';
import { PrimaryButton, Section } from './Form';
import { colors, fonts, space } from './theme';

const STATUS: Record<SyncStatus, string> = {
  'not-set-up': 'Not switched on in this build yet.',
  off: 'Not sharing.',
  syncing: 'Syncing…',
  synced: 'Up to date.',
  offline: "Can't reach the server. Changes are kept and sent when you're back online.",
};

/**
 * Sharing, on the Family screen: start sharing, invite others with a code,
 * or ask to join them, which someone in the family has to approve. Each
 * person sees the trips they're on.
 * Ticket screenshots are shared; other photos stay on each phone.
 */
export function SharingPanel({ code: given }: { code?: string }) {
  const { data, update } = useAppData();
  const sync = useSync();
  const [code, setCode] = useState(given ?? '');
  const [busy, setBusy] = useState(false);
  const sharing = !!sync.inviteCode;
  // Children never have their own phone, so nobody is asked if they're the baby.
  const adults = data.owners.filter((p) => !p.child);

  useEffect(() => {
    if (given) setCode(given);
  }, [given]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      const message = (e as { message?: unknown } | null)?.message;
      Alert.alert("That didn't work", typeof message === 'string' && message ? message : 'Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  // This phone now has its own person, so the others stop covering their items.
  const claim = (personId: string) =>
    update((d) => ({ ...updatePerson(d, personId, { ownPhone: true }), meId: personId }));

  const [myName, setMyName] = useState('');
  const addMyself = async () => {
    const name = myName.trim();
    if (!name) return;
    // Someone already listed under this name is them, not a second person.
    const same = data.owners.find((p) => !p.child && p.name.trim().toLowerCase() === name.toLowerCase());
    setMyName('');
    if (same) return claim(same.id);
    await update((d) => addMe(d, { id: newId(), name, ownPhone: true }));
  };

  const start = () =>
    run(async () => {
      await sync.create();
      if (data.meId) await claim(data.meId);
    });

  const me = data.owners.find((p) => p.id === data.meId);
  // Whoever approves needs to know who is asking: "Me" says nothing.
  const known = me && me.name.trim().toLowerCase() !== 'me' ? me.name.trim() : '';
  const [asName, setAsName] = useState<string>();
  const joinName = (asName ?? known).trim();
  const join = () =>
    run(async () => {
      const ok = await sync.join(code, joinName);
      if (!ok) Alert.alert('Code not found', 'Check the code and try again. It has 8 letters and numbers.');
    });

  const invite = () =>
    Share.share({
      message: `Join our family trip on StashCall: ${joinLink(sync.inviteCode!)}\n\nThe link helps you install the app first if you need it. Your code is ${sync.inviteCode}. Once you've asked to join, I approve it on my phone.`,
    }).catch(() => {});

  const stop = () =>
    Alert.alert(
      'Stop sharing on this phone?',
      sync.backupEmail
        ? 'Your trips and items stay on this phone, but changes here stop reaching the others and are no longer backed up.'
        : 'Your trips and items stay on this phone. Changes here stop reaching the others.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Stop sharing', style: 'destructive', onPress: () => void sync.leave() },
      ],
    );

  if (sync.status === 'not-set-up') {
    return null;
  }

  return (
    <View style={styles.container}>
      <Text style={styles.title}>{given && !sharing ? "You've been invited" : 'Share with your family'}</Text>
      <Text style={styles.lead}>
        People on a trip see the same flights, items and ticks, and each phone reminds its owner about their own things.
        Nobody joins until someone in the family approves them.
      </Text>

      {sharing ? (
        <>
          <View style={styles.codeCard}>
            <Text style={styles.codeLabel}>Invite code</Text>
            <Text style={styles.code} selectable>
              {sync.inviteCode}
            </Text>
            <Text style={styles.status}>{STATUS[sync.status]}</Text>
          </View>
          <PrimaryButton label="Send an invite" onPress={invite} />

          {!data.meId ? (
            <Section title={adults.length > 0 ? 'Which one are you?' : "What's your name?"}>
              {adults.length > 0 ? (
                <View style={styles.people}>
                  {adults.map((p) => (
                    <Pressable key={p.id} style={styles.person} onPress={() => void claim(p.id)} accessibilityRole="button">
                      <Text style={styles.personText}>{p.name}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
              <View style={styles.addRow}>
                <TextInput
                  value={myName}
                  onChangeText={setMyName}
                  placeholder={adults.length > 0 ? 'Not listed? Your name' : 'Your name'}
                  placeholderTextColor={colors.muted}
                  style={styles.nameInput}
                  onSubmitEditing={() => void addMyself()}
                  returnKeyType="done"
                  accessibilityLabel="Your name"
                />
                <Text
                  style={[styles.link, !myName.trim() && { color: colors.muted }]}
                  onPress={() => void addMyself()}
                  accessibilityRole="button"
                  accessibilityLabel="This is me"
                >
                  This is me
                </Text>
              </View>
            </Section>
          ) : (
            <Text style={styles.note}>
              This phone is {phoneOwner(data.owners.find((p) => p.id === data.meId)?.name)}. Its reminders cover your items,
              shared items, and anyone without the app.
            </Text>
          )}

          <FamilyPhones />

          <Text style={styles.link} onPress={() => void sync.syncNow()} accessibilityRole="button">
            Sync now
          </Text>
          <Text style={[styles.link, { color: colors.danger }]} onPress={stop} accessibilityRole="button">
            Stop sharing on this phone
          </Text>
        </>
      ) : sync.asked ? (
        <View style={styles.waiting}>
          <Text style={styles.waitingTitle}>{sync.asked.declined ? 'They said no this time' : 'Waiting for them to approve you'}</Text>
          <Text style={styles.lead}>
            {sync.asked.declined
              ? 'Your request to join was declined. If that was a mistake, ask them and try the code again.'
              : `Ask whoever invited you to open StashCall and approve ${sync.asked.name}. You can close the app; you'll be in the next time you open it.`}
          </Text>
          {sync.asked.declined ? null : <PrimaryButton label="Check now" onPress={() => run(sync.checkAnswer)} disabled={busy} />}
          <Text style={[styles.link, { textAlign: 'center' }]} onPress={() => run(sync.cancelJoin)} accessibilityRole="button">
            {sync.asked.declined ? 'OK' : "Don't join after all"}
          </Text>
        </View>
      ) : (
        <>
          {given ? null : (
            <PrimaryButton label="Share my trips with family" onPress={start} disabled={busy} />
          )}
          <Section title={given ? 'Your invite code' : 'Or join with a code'}>
            <TextInput
              value={code}
              onChangeText={setCode}
              placeholder="8-letter code"
              placeholderTextColor={colors.muted}
              autoCapitalize="characters"
              autoCorrect={false}
              style={styles.input}
              accessibilityLabel="Invite code"
            />
          </Section>
          <Section title="Your name">
            <TextInput
              value={asName ?? known}
              onChangeText={setAsName}
              placeholder="So they know it's you"
              placeholderTextColor={colors.muted}
              style={styles.nameBox}
              accessibilityLabel="Your name"
            />
          </Section>
          <PrimaryButton label="Ask to join" onPress={join} disabled={busy || code.trim().length < 6 || !joinName} />
          <Text style={styles.note}>
            Someone in the family approves you first. After that you see the trips you're on together. Your own trips stay yours, and are kept in the family's shared data.
          </Text>
        </>
      )}
      {busy ? <ActivityIndicator color={colors.accent} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: space.m },
  title: { fontSize: 20, fontFamily: fonts.display, color: colors.text },
  lead: { fontSize: 15, color: colors.muted, lineHeight: 21 },
  codeCard: { backgroundColor: colors.accent, borderRadius: 20, padding: space.xl, gap: space.xs, alignItems: 'center' },
  codeLabel: { color: colors.onAccentMuted, fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.8 },
  code: { color: '#fff', fontSize: 36, fontFamily: fonts.display, letterSpacing: 4 },
  status: { color: colors.onAccentMuted, fontSize: 13, textAlign: 'center' },
  people: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s, padding: space.l },
  person: { borderRadius: 999, borderWidth: 1, borderColor: colors.accent, paddingHorizontal: 14, paddingVertical: 8 },
  personText: { fontSize: 15, color: colors.accent, fontWeight: '600' },
  addRow: { flexDirection: 'row', alignItems: 'center', gap: space.m, paddingHorizontal: space.l, paddingBottom: space.s },
  nameInput: { flex: 1, fontSize: 16, color: colors.text, paddingVertical: space.m },
  link: { fontSize: 16, color: colors.accent, fontWeight: '600', paddingVertical: space.s },
  note: { fontSize: 13, color: colors.muted, lineHeight: 19 },
  nameBox: { fontSize: 16, color: colors.text, padding: space.l },
  waiting: { backgroundColor: colors.amberSoft, borderRadius: 20, padding: space.l, gap: space.m },
  waitingTitle: { fontSize: 18, fontFamily: fonts.bold, color: colors.text },
  input: { fontSize: 20, color: colors.text, padding: space.l, letterSpacing: 3, fontFamily: fonts.bold },
});

/** "Dad's", or "yours" when there's no name or the person is called "Me". */
function phoneOwner(name: string | undefined): string {
  const n = name?.trim();
  return !n || n.toLowerCase() === 'me' ? 'yours' : `${n}'s`;
}
