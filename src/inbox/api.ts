import type { SupabaseClient } from '@supabase/supabase-js';
import Constants from 'expo-constants';

import { forwardingAddress } from './address';
import type { Booking } from '../domain/reservations';

/**
 * Forwarded booking emails, kept in the household's private inbox on
 * Supabase until someone saves or clears them (or for 30 days).
 */
export interface InboxEmail {
  id: string;
  receivedAt: string;
  sender?: string;
  subject?: string;
  body: string;
  attachments: { name: string; path: string; type: string }[];
  /** Bookings the sender marked up for mail apps, read on the server. */
  bookings: Booking[];
}

const inbound = (Constants.expoConfig?.extra as { inboxAddress?: string } | undefined)?.inboxAddress;

/** True once app.json names the email service's inbound address. */
export const INBOX_SET_UP = !!inbound;

/** The household's own forwarding address, made the first time it's asked for. */
export async function householdAddress(sb: SupabaseClient, householdId: string): Promise<string | undefined> {
  const { data, error } = await sb.rpc('inbox_code', { h: householdId });
  if (error || typeof data !== 'string') return undefined;
  return forwardingAddress(inbound, data);
}

export const KEEP_DAYS = 30;

/** Whether an email is past its 30 days. */
export const expired = (receivedAt: string, now = new Date()) => now.getTime() - Date.parse(receivedAt) > KEEP_DAYS * 864e5;

/**
 * The household's emails, newest first. Any past their 30 days are removed
 * here too, so a household that stops forwarding doesn't keep them.
 */
export async function fetchInbox(sb: SupabaseClient, householdId: string, now = new Date()): Promise<InboxEmail[]> {
  const { data, error } = await sb
    .from('inbox')
    .select('*')
    .eq('household_id', householdId)
    .order('received_at', { ascending: false });
  if (error || !data) return [];
  const emails: InboxEmail[] = data.map((r) => ({
    id: r.id,
    receivedAt: r.received_at,
    sender: r.sender ?? undefined,
    subject: r.subject ?? undefined,
    body: r.body ?? '',
    attachments: Array.isArray(r.attachments) ? r.attachments : [],
    bookings: Array.isArray(r.bookings) ? r.bookings : [],
  }));
  const old = emails.filter((e) => expired(e.receivedAt, now));
  for (const e of old) await removeEmail(sb, e).catch(() => false);
  return emails.filter((e) => !expired(e.receivedAt, now));
}

/** Deletes an email and its attachments: once its booking is saved, or when it isn't one. */
export async function removeEmail(sb: SupabaseClient, email: InboxEmail): Promise<boolean> {
  if (email.attachments.length > 0) await sb.storage.from('tickets').remove(email.attachments.map((a) => a.path));
  const { error } = await sb.from('inbox').delete().eq('id', email.id);
  return !error;
}

/** A short-lived link to download an attachment. */
export async function attachmentLink(sb: SupabaseClient, path: string): Promise<string | undefined> {
  const { data } = await sb.storage.from('tickets').createSignedUrl(path, 60);
  return data?.signedUrl;
}

/** Deletes an email by id, with its attachments: once the trip made from it is saved. */
export async function removeEmailById(sb: SupabaseClient, id: string): Promise<boolean> {
  const { data } = await sb.from('inbox').select('attachments').eq('id', id).maybeSingle();
  const paths = Array.isArray(data?.attachments) ? (data.attachments as { path: string }[]).map((a) => a.path) : [];
  if (paths.length > 0) await sb.storage.from('tickets').remove(paths);
  const { error } = await sb.from('inbox').delete().eq('id', id);
  return !error;
}
