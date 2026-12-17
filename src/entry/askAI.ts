import type { SupabaseClient } from '@supabase/supabase-js';

import type { EntryRule } from '../domain/entryRules';
import { ensureSignedIn } from '../sync/client';

export type AskResult = { rule: EntryRule } | { problem: 'household' | 'off' | 'failed' };

/**
 * Asks StashCall's AI helper (supabase/functions/entry-rules) for a summary
 * of the entry rules for a passport and country StashCall hasn't checked.
 * Sends only the two country codes and whether there's an OCI card.
 */
export async function askEntryAI(sb: SupabaseClient, passport: string, country: string, oci?: boolean, now = new Date()): Promise<AskResult> {
  try {
    await ensureSignedIn(sb);
    const { data, error } = await sb.functions.invoke('entry-rules', { body: { passport, country, oci: !!oci } });
    if (error) {
      const status = (error as { context?: { status?: number } }).context?.status;
      if (status === 403) return { problem: 'household' };
      if (status === 404 || status === 503) return { problem: 'off' };
      return { problem: 'failed' };
    }
    const rule = (data as { rule?: Omit<EntryRule, 'checked' | 'ai'> } | null)?.rule;
    if (!rule?.headline || !rule.source) return { problem: 'failed' };
    return { rule: { ...rule, checked: now.toISOString().slice(0, 10), ai: true } };
  } catch {
    return { problem: 'failed' };
  }
}
