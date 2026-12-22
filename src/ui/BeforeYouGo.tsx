import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { countryName } from '../domain/countries';
import { needsApplying } from '../domain/entry';
import type { EntryCheck } from '../domain/entry';
import type { EntryNeed } from '../domain/entryRules';
import { passportIsTheirs, updatePerson } from '../domain/people';
import { addDoc, docsFor, monthsText, passportRuleText, prepTasks, removeDoc, setPrep, setVisa, shortDate } from '../domain/prep';
import type { PrepTask } from '../domain/prep';
import { visaProgress, visaRows } from '../domain/visas';
import { instantToZoned } from '../domain/time';
import type { InsuranceCover, PrepKind, PrepStatus, Trip } from '../domain/types';
import { useAppData } from '../state/AppData';
import { newId } from '../storage/store';
import type { AppData } from '../storage/store';
import { CountryPicker } from './CountryPicker';
import { DocPhotos } from './DocPhotos';
import { EntryInfo } from './EntryInfo';
import { askEntryAI } from '../entry/askAI';
import { aiKey } from '../domain/entry';
import { supabase } from '../sync/client';
import { formatLocalDate, pickDate } from './Form';
import { VisaPeople } from './VisaPeople';
import { colors, space } from './theme';

export const COVER_LABELS: Record<InsuranceCover, string> = {
  annual: 'Annual policy',
  card: 'Through my bank or card',
  perTrip: 'I buy it for each trip',
};

function nextReminder(t: PrepTask): string | undefined {
  const at = t.remindAt.find((d) => d.getTime() > Date.now());
  if (!at) return undefined;
  const local = instantToZoned(at, t.timeZone);
  return `Reminder ${formatLocalDate(local)}, ${local.slice(11)}.`;
}

interface Choice {
  label: string;
  onPress: () => void;
}

interface View_ {
  title: string;
  hint: string;
  choices: Choice[];
  /** Photos shown for insurance and visas. */
  docs?: 'insurance' | 'visa';
}

/** What to call the thing to apply for. */
const NEED_WORDS: Partial<Record<EntryNeed, string>> = { eta: 'travel authorisation', evisa: 'e-visa', visa: 'visa' };

/** "Get your Vietnam e-visa", or "Sort out 2 visas" for more than one. */
function applyTitle(needed: EntryCheck[]): string {
  if (needed.length === 1) {
    const c = needed[0];
    const word = NEED_WORDS[c.rule!.need] ?? 'visa';
    if (c.names.length > 1) return `${countryName(c.country)} ${word} for ${c.names.length} people`;
    return `Get your ${countryName(c.country)} ${word}`;
  }
  return `Sort out ${needed.length} visas`;
}

/** "Priya", "Priya and Kabir", "Priya, Kabir and Dad". */
function namesList(names: string[]): string {
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
}

type Picking = { kind: 'passport'; personId?: string; name?: string } | { kind: 'country' };

/** What to show for each task, and what its buttons do. */
function describe(t: PrepTask, trip: Trip, data: AppData, act: {
  set: (kind: PrepKind, status: PrepStatus | undefined) => void;
  patch: (fn: (d: AppData) => AppData) => void;
  pick: (p: Picking) => void;
  tripId: string;
}): View_ {
  const when = nextReminder(t);
  const dated = (fn: (date: string) => (d: AppData) => AppData) => () => pickDate(t.date, (date) => act.patch(fn(date)));
  const policy = data.insurance === 'annual' ? 'annual policy' : 'bank or card cover';
  switch (t.kind) {
    case 'insurance':
      if (t.status === 'covered')
        return {
          title: 'Travel insurance',
          hint: t.date
            ? `Covered by your ${policy} until ${shortDate(t.date)}.`
            : `Covered by your ${policy}. Add its end date, and StashCall warns you if a trip runs past it.`,
          choices: [{ label: t.date ? 'Change end date' : 'Add end date', onPress: dated((date) => (d) => ({ ...d, insuranceEnds: date })) }],
          docs: 'insurance',
        };
      if (t.problem === 'insuranceEnds' && t.status === 'todo')
        return {
          title: 'Renew your travel insurance',
          hint: `Your ${policy} ends on ${shortDate(t.date!)}, before this trip ends. Renew it or buy cover for this trip. ${when ?? ''}`,
          choices: [
            { label: 'Renewed: new end date', onPress: dated((date) => (d) => ({ ...d, insuranceEnds: date })) },
            { label: 'Bought cover for this trip', onPress: () => act.set('insurance', 'done') },
          ],
          docs: 'insurance',
        };
      if (t.status === 'todo')
        return {
          title: 'Buy travel insurance',
          hint: when ?? 'Buy it soon, so cancellations are covered too.',
          choices: [
            { label: 'Bought it', onPress: () => act.set('insurance', 'done') },
            { label: 'Not needed', onPress: () => act.set('insurance', 'notNeeded') },
          ],
          docs: 'insurance',
        };
      if (t.optional)
        return {
          title: 'Travel insurance',
          hint: 'Optional for a trip within one country.',
          choices: [{ label: 'I bought cover', onPress: () => act.set('insurance', 'done') }],
        };
      return {
        title: 'Travel insurance',
        hint: t.status === 'notNeeded' ? 'Not needed for this trip.' : 'Sorted. Keep a photo of the policy here.',
        choices: [],
        docs: t.status === 'done' ? 'insurance' : undefined,
      };

    case 'visa': {
      const setExpiry = dated((date) => (d) => ({
        ...d,
        trips: d.trips.map((x) => (x.id === act.tripId ? { ...x, visaExpires: date } : x)),
      }));
      if (t.problem === 'visaExpires')
        return {
          title: 'Your visa runs out',
          hint: `It ends on ${shortDate(t.date!)}, before this trip ends. Check your dates. ${when ?? ''}`,
          choices: [
            { label: 'Change expiry date', onPress: setExpiry },
            { label: 'Not needed', onPress: () => act.set('visa', 'notNeeded') },
          ],
          docs: 'visa',
        };
      const entry = t.entry;
      // Someone with their own phone adds their own passport there.
      const missing = entry?.missing.find((m) => {
        const p = m.personId ? data.owners.find((o) => o.id === m.personId) : undefined;
        return !p || !passportIsTheirs(p, data.meId);
      });
      const pickPassport: Choice[] = missing
        ? [{ label: missing.name ? `Add ${missing.name}'s passport` : 'Add your passport', onPress: () => act.pick({ kind: 'passport', ...missing }) }]
        : [];
      const pickCountry: Choice[] =
        entry && (entry.countries.length === 0 || entry.unknownLegs > 0)
          ? [{ label: entry.countries.length === 0 ? 'Pick country' : 'Add country', onPress: () => act.pick({ kind: 'country' }) }]
          : [];
      if (t.status === 'todo') {
        const needed = entry?.checks.filter(needsApplying) ?? [];
        const lead = Math.max(0, ...needed.map((c) => c.rule!.apply?.leadDays ?? 0));
        const rows = entry ? visaRows(trip, entry) : [];
        const unknown = (entry?.missing ?? []).map((m) => m.name).filter((n): n is string => !!n);
        if (rows.length > 0)
          return {
            title: applyTitle(needed),
            hint: [visaProgress(rows), unknown.length > 0 && `Passport not known yet: ${namesList(unknown)}.`, when].filter(Boolean).join(' '),
            choices: [...pickPassport, { label: 'Nobody needs one', onPress: () => act.set('visa', 'notNeeded') }],
          };
        if (needed.length > 0)
          return {
            title: applyTitle(needed),
            hint: `${
              lead >= 60
                ? 'Start early: this can take weeks or months.'
                : needed.length === 1 && needed[0].rule!.apply?.takes
                  ? `It takes ${needed[0].rule!.apply!.takes!.toLowerCase()}.`
                  : 'Apply in good time.'
            } ${when ?? ''}`,
            choices: [
              { label: needed.length > 1 ? 'Got them' : 'Got it', onPress: () => act.set('visa', 'done') },
              { label: 'Not needed', onPress: () => act.set('visa', 'notNeeded') },
              ...pickPassport,
            ],
          };
        const ask = entry?.checks.some((c) => c.overstay)
          ? 'Your stay is longer than visa-free entry allows. Check which visa you need on the official site.'
          : pickCountry.length > 0
          ? entry!.countries.length === 0
            ? 'Which country are you going to? StashCall shows its visa and entry rules.'
            : 'One of your flights doesn\'t say where it lands. Add that country to see its rules.'
          : missing
            ? 'Which passport do you travel on? StashCall shows the visa and entry rules for it.'
            : 'Check if you need a visa, e-visa or travel authorisation.';
        return {
          title: 'Check visa and entry rules',
          hint: `${ask} ${when ?? 'Some take weeks.'}`,
          choices: [
            ...pickCountry,
            ...pickPassport,
            { label: 'Got my visa', onPress: () => act.set('visa', 'done') },
            { label: 'Not needed', onPress: () => act.set('visa', 'notNeeded') },
          ],
        };
      }
      if (t.status === 'covered') {
        const forms = entry?.checks.some((c) => c.rule?.forms?.some((f) => !f.optional));
        return {
          title: 'Visa',
          hint: `No visa to apply for before you go.${forms ? ' There are forms to fill in before you land.' : ''}`,
          choices: [],
        };
      }
      if (t.status === 'notNeeded') return { title: 'Visa', hint: 'Not needed for this trip.', choices: [] };
      return {
        title: 'Visa',
        hint: `Sorted, and on your packing list.${t.date ? ` Valid until ${shortDate(t.date)}.` : ''}`,
        choices: [{ label: t.date ? 'Change expiry date' : 'Add expiry date', onPress: setExpiry }],
        docs: 'visa',
      };
    }

    case 'passport': {
      const setExpiry = t.whoseId
        ? dated((date) => (d) => updatePerson(d, t.whoseId!, { passportExpires: date }))
        : dated((date) => (d) => ({ ...d, passportExpires: date }));
      const whose = t.whose ? `${t.whose}'s passport` : 'Your passport';
      const waiting = t.waiting?.length ? ` ${namesList(t.waiting)} ${t.waiting.length > 1 ? 'haven\'t' : 'hasn\'t'} added theirs yet.` : '';
      // Kept on its owner's phone: there's no date here to show or change.
      if (t.private && t.problem === 'passportShort' && t.status === 'todo')
        return {
          title: 'Check a passport',
          hint: `${whose} has ${(t.months ?? 6) > 0 ? `less than ${monthsText(t.months ?? 6)} left after this trip ${t.fromLeaving ? 'ends' : 'starts'}` : 'run out before this trip ends'}, says ${t.whose}'s phone. Renewing can take weeks. ${when ?? ''}`,
          choices: [{ label: "Checked, it's fine", onPress: () => act.set('passport', 'done') }],
        };
      if (t.status === 'covered' && !t.date)
        return { title: 'Passport', hint: `Everyone's passport is valid long enough, say their phones.`, choices: [] };
      if (t.status === 'covered')
        return {
          title: 'Passport',
          hint: `${t.whose ? `${whose} runs out first, on ${shortDate(t.date!)}. That's` : `Valid until ${shortDate(t.date!)},`} ${(t.months ?? 6) > 0 ? `more than ${monthsText(t.months ?? 6)} after ${t.fromLeaving ? 'this trip ends' : 'you travel'}` : 'after this trip ends'}.${waiting}`,
          choices: [{ label: 'Change date', onPress: setExpiry }],
        };
      if (t.problem === 'passportShort' && t.status === 'todo')
        return {
          title: 'Check your passport',
          hint: `${whose} runs out on ${shortDate(t.date!)}, ${(t.months ?? 6) > 0 ? `less than ${monthsText(t.months ?? 6)} after this trip ${t.fromLeaving ? 'ends' : 'starts'}` : 'before this trip ends'}. You could be refused entry, and renewing can take weeks. ${when ?? ''}`,
          choices: [
            { label: 'Renewed: new date', onPress: setExpiry },
            { label: "Checked, it's fine", onPress: () => act.set('passport', 'done') },
          ],
        };
      if (t.status === 'todo')
        return {
          title: 'Check your passport',
          hint: `${passportRuleText(t.months, t.fromLeaving)} Add the expiry date of the passport that runs out first.${waiting}`,
          choices: [
            { label: 'Add expiry date', onPress: setExpiry },
            { label: "It's fine", onPress: () => act.set('passport', 'done') },
          ],
        };
      return { title: 'Passport', hint: 'Checked.', choices: [] };
    }
  }
}

/** Travel insurance, visas and passports: things to sort in the weeks before a trip. */
export function BeforeYouGo({ trip }: { trip: Trip }) {
  const { data, update } = useAppData();
  const [picking, setPicking] = useState<Picking | null>(null);
  // Done items fold to their title and one line; "Details" opens the rest.
  const [opened, setOpened] = useState<string[]>([]);
  const tasks = prepTasks(trip, data);

  const act = {
    set: (kind: PrepKind, status: PrepStatus | undefined) => update((d) => setPrep(d, trip.id, kind, status, newId)),
    patch: (fn: (d: AppData) => AppData) => update(fn),
    pick: setPicking,
    tripId: trip.id,
  };
  const sb = supabase();
  const askAI = async (c: EntryCheck): Promise<string | undefined> => {
    const r = await askEntryAI(sb!, c.passport, c.country, c.oci);
    if ('rule' in r) {
      await update((d) => ({ ...d, entryAI: { ...d.entryAI, [aiKey(c.passport, c.country, c.oci)]: r.rule } }));
      return undefined;
    }
    if (r.problem === 'household') return 'AI summaries work once this phone is in a household: set up family sharing in Settings.';
    if (r.problem === 'off') return "AI summaries aren't set up yet.";
    return "Couldn't get a summary just now. Try again later.";
  };
  const onPick = (code: string) => {
    if (!picking) return;
    if (picking.kind === 'country') {
      update((d) => ({
        ...d,
        trips: d.trips.map((x) => (x.id === trip.id ? { ...x, entryCountries: [...new Set([...(x.entryCountries ?? []), code])] } : x)),
      }));
    } else if (picking.personId) {
      const id = picking.personId;
      update((d) => updatePerson(d, id, { passportCountry: code }));
    } else {
      update((d) => ({ ...d, passportCountry: code }));
    }
  };

  return (
    <View style={styles.card}>
      <Text style={styles.heading}>Before you go</Text>
      {tasks.map((t) => {
        if (t.kind === 'insurance' && !data.insurance && t.status === 'todo') {
          return (
            <View key={t.kind} style={styles.task}>
              <Text style={styles.title}>How are you covered for travel insurance?</Text>
              <Text style={styles.hint}>Asked once. With an annual or bank policy, StashCall ticks this off on every trip.</Text>
              <View style={[styles.choices, { marginLeft: 0 }]}>
                {(Object.keys(COVER_LABELS) as InsuranceCover[]).map((c) => (
                  <ChoiceButton key={c} label={COVER_LABELS[c]} onPress={() => update((d) => ({ ...d, insurance: c }))} />
                ))}
              </View>
            </View>
          );
        }
        const v = describe(t, trip, data, act);
        const done = t.status !== 'todo';
        const docPhotos = v.docs ? docsFor(data, trip, v.docs) : [];
        const folded = done && !opened.includes(t.kind);
        const hasMore = v.choices.length > 0 || !!v.docs || (t.kind === 'visa' && !!t.entry && t.status !== 'notNeeded');
        return (
          <View key={t.kind} style={styles.task}>
            <Pressable
              style={styles.row}
              onPress={() => (t.status === 'covered' || t.optional || (t.problem && !done) || (t.kind === 'visa' && !!t.entry && visaRows(trip, t.entry).length > 0) ? undefined : act.set(t.kind, done ? undefined : 'done'))}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: done }}
              accessibilityLabel={v.title}
            >
              <View style={[styles.box, done && styles.boxOn, t.problem && !done && styles.boxWarn]}>
                {done ? <Text style={styles.tick}>✓</Text> : t.problem ? <Text style={styles.warn}>!</Text> : null}
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.title, done && styles.titleDone]}>{v.title}</Text>
                <Text style={styles.hint}>{v.hint.trim()}</Text>
              </View>
            </Pressable>
            {done && hasMore ? (
              <Text
                style={styles.details}
                onPress={() => setOpened((o) => (o.includes(t.kind) ? o.filter((k) => k !== t.kind) : [...o, t.kind]))}
                accessibilityRole="button"
                accessibilityState={{ expanded: !folded }}
              >
                {folded ? 'Details ›' : 'Hide details'}
              </Text>
            ) : null}
            {v.choices.length > 0 && !folded ? (
              <View style={styles.choices}>
                {v.choices.map((c) => (
                  <ChoiceButton key={c.label} {...c} />
                ))}
              </View>
            ) : null}
            {t.kind === 'visa' && t.entry && !folded && t.status !== 'notNeeded' && visaRows(trip, t.entry).length > 0 ? (
              <View style={styles.docs}>
                <VisaPeople rows={visaRows(trip, t.entry)} onSet={(key, state) => update((d) => setVisa(d, trip.id, key, state, newId))} />
              </View>
            ) : null}
            {t.kind === 'visa' && t.entry && t.status !== 'notNeeded' && !folded ? (
              <View style={styles.docs}>
                <EntryInfo entry={t.entry} onAskAI={sb ? askAI : undefined} />
              </View>
            ) : null}
            {/* Photos already added stay in view; an empty "+ Photo" waits behind Details. */}
            {v.docs && (!folded || docPhotos.length > 0) ? (
              <View style={styles.docs}>
                <DocPhotos
                  label={v.docs === 'visa' ? 'visa' : 'insurance policy'}
                  photos={docPhotos}
                  onAdd={(doc) => update((d) => addDoc(d, trip.id, v.docs!, doc))}
                  onRemove={(doc) => update((d) => removeDoc(d, doc.id))}
                />
              </View>
            ) : null}
          </View>
        );
      })}
      <CountryPicker
        visible={!!picking}
        title={picking?.kind === 'country' ? 'Where are you going?' : picking?.name ? `${picking.name}'s passport` : 'Your passport'}
        passports={picking?.kind === 'passport'}
        onPick={onPick}
        onClose={() => setPicking(null)}
      />
    </View>
  );
}

function ChoiceButton({ label, onPress }: Choice) {
  return (
    <Pressable onPress={onPress} style={styles.choice} accessibilityRole="button">
      <Text style={styles.choiceText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.card,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: space.l,
    marginVertical: space.m,
    gap: space.l,
  },
  heading: { fontSize: 13, fontWeight: '600', color: colors.muted, textTransform: 'uppercase', letterSpacing: 0.5 },
  task: { gap: space.s },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: space.m },
  box: {
    width: 26,
    height: 26,
    borderRadius: 7,
    borderWidth: 2,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxOn: { backgroundColor: colors.done, borderColor: colors.done },
  boxWarn: { borderColor: colors.amber },
  tick: { color: '#fff', fontWeight: '700' },
  warn: { color: colors.warn, fontWeight: '700' },
  title: { fontSize: 16, fontWeight: '600', color: colors.text },
  titleDone: { color: colors.muted },
  hint: { fontSize: 14, color: colors.muted, lineHeight: 20, marginTop: 2 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s, marginLeft: 38 },
  choice: { paddingHorizontal: space.m, paddingVertical: space.s, borderRadius: 8, backgroundColor: colors.accentSoft },
  choiceText: { fontSize: 14, color: colors.accent, fontWeight: '600' },
  docs: { marginLeft: 38 },
  details: { fontSize: 14, color: colors.accent, fontWeight: '600', marginLeft: 38 },
});
