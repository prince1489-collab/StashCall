import { useState } from 'react';
import { ActivityIndicator, Linking, StyleSheet, Text, View } from 'react-native';

import { countryName, passportName } from '../domain/countries';
import type { EntryCheck, TripEntry } from '../domain/entry';
import { entryRule } from '../domain/entryRules';
import { shortDate } from '../domain/prep';
import { colors, space } from './theme';

const open = (url: string) => Linking.openURL(url).catch(() => {});

/** Whose rule this is, when more than one passport is going. */
function heading(c: EntryCheck, entry: TripEntry): string {
  const passports = new Set(entry.checks.filter((x) => x.country === c.country).map((x) => `${x.passport}:${x.oci ? 'oci' : ''}`));
  const country = countryName(c.country);
  if (passports.size <= 1 && entry.countries.length <= 1) return '';
  const who = c.names.length > 0 ? ` (${c.names.join(', ')})` : '';
  const pass = `${passportName(c.passport)}${c.oci ? ' with OCI' : ''}`;
  return passports.size > 1 ? `${country}, ${pass}${who}` : country;
}

/**
 * The visa and entry rules for each country and passport on a trip: what
 * to apply for and where, forms to fill in before landing, the passport
 * rule, and when StashCall last checked. `compact` shows the headlines only.
 */
export function EntryInfo({ entry, compact, onAskAI }: {
  entry: TripEntry;
  compact?: boolean;
  /** Asks the AI helper about a check StashCall hasn't checked; resolves to a problem to show, if any. */
  onAskAI?: (c: EntryCheck) => Promise<string | undefined>;
}) {
  const [asking, setAsking] = useState<string | null>(null);
  const [problems, setProblems] = useState<Record<string, string>>({});
  if (entry.checks.length === 0) return null;
  const ask = async (key: string, c: EntryCheck) => {
    if (!onAskAI || asking) return;
    setAsking(key);
    const problem = await onAskAI(c);
    setAsking(null);
    setProblems((p) => ({ ...p, [key]: problem ?? '' }));
  };
  return (
    <View style={styles.list}>
      {entry.checks.map((c) => {
        const h = heading(c, entry);
        const key = `${c.country}:${c.passport}:${c.oci ? 'oci' : ''}`;
        const r = c.rule;
        if (!r)
          return (
            <View key={key} style={styles.check}>
              {h ? <Text style={styles.where}>{h}</Text> : null}
              <Text style={styles.headline}>
                {c.lapsed ? 'Rules may have changed' : `Not checked by StashCall yet`}
              </Text>
              {compact ? null : (
                <>
                  <Text style={styles.text}>
                    {c.lapsed
                      ? `The rule StashCall checked was temporary and ends before this trip. Check ${countryName(c.country)}'s official site before you book.`
                      : `Check ${countryName(c.country)}'s official visa and entry rules for your ${passportName(c.passport)} before you book.`}
                  </Text>
                  {c.passport === 'GB' ? (
                    <Text style={styles.link} onPress={() => open('https://www.gov.uk/foreign-travel-advice')} accessibilityRole="link">
                      GOV.UK travel advice
                    </Text>
                  ) : null}
                  {onAskAI && !tooEarly(c) ? (
                    asking === key ? (
                      <View style={styles.asking}>
                        <ActivityIndicator size="small" color={colors.accent} />
                        <Text style={styles.text}>Searching official sites, this takes up to a minute…</Text>
                      </View>
                    ) : (
                      <Text style={styles.link} onPress={() => ask(key, c)} accessibilityRole="button">
                        Get an AI summary
                      </Text>
                    )
                  ) : null}
                  {problems[key] ? <Text style={styles.text}>{problems[key]}</Text> : null}
                </>
              )}
            </View>
          );
        const how = [r.apply?.cost, r.apply?.takes].filter(Boolean).join(' · ');
        return (
          <View key={key} style={styles.check}>
            {h ? <Text style={styles.where}>{h}</Text> : null}
            <Text style={styles.headline}>
              {r.ai ? 'AI summary: ' : ''}
              {r.headline}
            </Text>
            {c.overstay ? (
              <Text style={styles.warn}>
                Your stay of {c.overstay} days is longer than the {r.maxDays} this covers: you&apos;ll need a visa for a longer stay. Check the
                official site.
              </Text>
            ) : null}
            {compact ? null : (
              <>
                {r.detail ? <Text style={styles.text}>{r.detail}</Text> : null}
                {r.apply ? (
                  <View style={styles.block}>
                    {r.apply.how ? <Text style={styles.text}>{r.apply.how}</Text> : null}
                    {how ? <Text style={styles.text}>{how}</Text> : null}
                    {r.apply.url ? (
                      <Text style={styles.link} onPress={() => open(r.apply!.url!)} accessibilityRole="link">
                        Apply on the official site
                      </Text>
                    ) : null}
                  </View>
                ) : null}
                {r.forms?.map((f) => (
                  <View key={f.name} style={styles.block}>
                    <Text style={styles.formName}>
                      {f.optional ? 'Optional: ' : 'Before you land: '}
                      {f.name}
                    </Text>
                    <Text style={styles.text}>{f.when}</Text>
                    <Text style={styles.link} onPress={() => open(f.url)} accessibilityRole="link">
                      Open the form
                    </Text>
                  </View>
                ))}
                <Text style={styles.text}>Passport: {r.passport}</Text>
                {r.notes?.map((n) => (
                  <Text key={n} style={styles.text}>
                    {n}
                  </Text>
                ))}
                <Text style={[styles.checked, r.ai && styles.aiWarn]}>
                  {r.ai
                    ? `AI summary from the web on ${shortDate(r.checked)}, not checked by StashCall. Check the `
                    : `Checked by StashCall on ${shortDate(r.checked)}. Rules change: confirm on the `}
                  <Text style={styles.sourceLink} onPress={() => open(r.source)} accessibilityRole="link">
                    {r.ai ? 'source it used' : 'official source'}
                  </Text>
                  {r.ai ? ' and the official site before you rely on it.' : '.'}
                </Text>
              </>
            )}
          </View>
        );
      })}
    </View>
  );
}

/**
 * A temporary rule StashCall checked ends before the trip but still applies
 * today: an AI summary now would only describe it again, so don't offer one.
 */
function tooEarly(c: EntryCheck): boolean {
  const until = c.lapsed ? entryRule(c.passport, c.country, { oci: c.oci })?.until : undefined;
  return !!until && new Date().toISOString().slice(0, 10) <= until;
}

const styles = StyleSheet.create({
  list: { gap: space.m },
  check: { gap: space.xs, paddingLeft: space.m, borderLeftWidth: 2, borderColor: colors.border },
  where: { fontSize: 13, fontWeight: '600', color: colors.muted },
  headline: { fontSize: 15, fontWeight: '600', color: colors.text },
  text: { fontSize: 14, color: colors.muted, lineHeight: 20 },
  block: { gap: 2, marginTop: space.xs },
  formName: { fontSize: 14, fontWeight: '600', color: colors.text },
  link: { fontSize: 14, color: colors.accent, fontWeight: '600', paddingVertical: 2 },
  warn: { fontSize: 14, color: colors.warn, lineHeight: 20, fontWeight: '600' },
  checked: { fontSize: 12, color: colors.muted, lineHeight: 17, marginTop: space.xs },
  sourceLink: { color: colors.accent, textDecorationLine: 'underline' },
  aiWarn: { color: colors.warn },
  asking: { flexDirection: 'row', alignItems: 'center', gap: space.s },
});
