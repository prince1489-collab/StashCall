import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';

import { CORRUPT_NOTE_KEY } from '../storage/store';
import { supabase } from '../sync/client';
import { changedFromReading, readingReport, type ReadingLike, type ReadingSource, type SavedTimes } from './summary';
import type { TicketDetails } from '../domain/ticketParse';

/**
 * Problem reports: crashes, errors, the app closing unexpectedly, and how
 * well tickets are read. Sent to our server only once the person says yes
 * ("Send problem reports" on Today or in Settings). Until they answer,
 * reports wait on the phone; a no throws them away. Reports never hold
 * names, ticket text, booking references or photos.
 */

export type ReportKind = 'crash' | 'error' | 'unclean_exit' | 'data_reset' | 'reading' | 'reading_checked';

interface Row {
  kind: ReportKind;
  happened_at: string;
  message?: string;
  stack?: string;
  detail?: unknown;
}

interface Stored {
  /** Unset until the person answers. */
  consent?: boolean;
  installId: string;
  queue: Row[];
}

const KEY = 'stashcall:reports';
/** Whether the app was last in the foreground, to spot it closing unexpectedly. */
const SESSION_KEY = 'stashcall:session';
/** Reports kept while waiting for an answer or a connection. */
const MAX_QUEUE = 30;

let stored: Stored | null = null;
let loading: Promise<Stored> | null = null;
const listeners = new Set<(consent: boolean | undefined) => void>();

function newInstallId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

async function load(): Promise<Stored> {
  if (stored) return stored;
  loading ??= (async () => {
    try {
      const raw = await AsyncStorage.getItem(KEY);
      const parsed = raw ? (JSON.parse(raw) as Partial<Stored>) : {};
      stored = { consent: parsed.consent, installId: parsed.installId || newInstallId(), queue: parsed.queue ?? [] };
    } catch {
      stored = { installId: newInstallId(), queue: [] };
    }
    return stored;
  })();
  return loading;
}

async function save(): Promise<void> {
  if (stored) await AsyncStorage.setItem(KEY, JSON.stringify(stored)).catch(() => {});
}

function phone(): string {
  const model = [Device.manufacturer, Device.modelName].filter(Boolean).join(' ');
  return `${Platform.OS} ${Platform.Version}${model ? ` · ${model}` : ''}`.slice(0, 80);
}

/** Notes a problem. Sent now if the person said yes, kept for later if they haven't answered. */
export async function report(kind: ReportKind, message?: string, extra: { stack?: string; detail?: unknown } = {}): Promise<void> {
  try {
    const s = await load();
    if (s.consent === false) return;
    s.queue = [
      ...s.queue,
      {
        kind,
        happened_at: new Date().toISOString(),
        ...(message && { message: message.slice(0, 2000) }),
        ...(extra.stack && { stack: extra.stack.slice(0, 8000) }),
        ...(extra.detail !== undefined && { detail: extra.detail }),
      },
    ].slice(-MAX_QUEUE);
    await save();
    if (s.consent) void flush();
  } catch {
    // Reporting must never be the thing that breaks the app.
  }
}

let flushing = false;

/** Sends waiting reports. Quietly keeps them for next time when offline. */
export async function flush(): Promise<void> {
  // Taken before the first await, so two flushes can't send the same reports.
  if (flushing) return;
  flushing = true;
  try {
    const s = await load();
    const sb = supabase();
    if (!s.consent || !sb || s.queue.length === 0) return;
    const batch = s.queue.slice();
    const version = `${Constants.expoConfig?.version ?? ''}${__DEV__ ? '-dev' : ''}`;
    const { error } = await sb.from('problem_reports').insert(
      batch.map((r) => ({ ...r, app_version: version, platform: phone(), install_id: s.installId })),
    );
    if (!error) {
      // Only the reports sent: any added meanwhile stay, even if older ones were trimmed.
      const sent = new Set(batch);
      s.queue = s.queue.filter((r) => !sent.has(r));
      await save();
    }
  } catch {
    // Offline: try again on the next report or launch.
  } finally {
    flushing = false;
  }
}

/** The person's answer: yes sends what's waiting, no throws it away. */
export async function setReportsConsent(yes: boolean): Promise<void> {
  const s = await load();
  s.consent = yes;
  if (!yes) s.queue = [];
  await save();
  for (const l of listeners) l(yes);
  if (yes) void flush();
}

/** The person's answer, or undefined while loading or not yet asked. */
export function useReportsConsent(): { consent: boolean | undefined; loaded: boolean } {
  const [state, setState] = useState<{ consent: boolean | undefined; loaded: boolean }>({
    consent: stored?.consent,
    loaded: !!stored,
  });
  useEffect(() => {
    let live = true;
    void load().then((s) => live && setState({ consent: s.consent, loaded: true }));
    const l = (consent: boolean | undefined) => setState({ consent, loaded: true });
    listeners.add(l);
    return () => {
      live = false;
      listeners.delete(l);
    };
  }, []);
  return state;
}

/** How one booking was read: which fields were found, never the text itself. */
export function noteReading(source: ReadingSource, readings: ReadingLike[]): void {
  if (readings.length === 0) return;
  void report('reading', undefined, { detail: readingReport(source, readings) });
}

/** On saving a trip filled in from bookings: which read fields the person corrected. */
export function noteChecked(source: ReadingSource, read: TicketDetails[], saved: SavedTimes, ai: boolean): void {
  if (read.length === 0) return;
  void report('reading_checked', undefined, { detail: { source, ai, changed: changedFromReading(read, saved) } });
}

function describe(e: unknown): { message: string; stack?: string } {
  if (e instanceof Error) return { message: `${e.name}: ${e.message}`, stack: e.stack };
  return { message: String(e) };
}

/** Notes an error the app caught and carried on from. */
export function reportError(where: string, e: unknown): void {
  const { message, stack } = describe(e);
  void report('error', `${where}: ${message}`, { stack });
}

let installed = false;

/**
 * Catches JavaScript errors nobody else caught. A fatal one would close the
 * app, so the report is written to the phone first (for at most 1.5 s) and
 * sent on the next launch if it couldn't go now.
 */
export function installCrashHandler(): void {
  if (installed) return;
  installed = true;
  const utils = (globalThis as { ErrorUtils?: ErrorUtilsLike }).ErrorUtils;
  if (!utils) return;
  const previous = utils.getGlobalHandler();
  utils.setGlobalHandler((e, isFatal) => {
    const { message, stack } = describe(e);
    const written = report(isFatal ? 'crash' : 'error', message, { stack });
    if (!isFatal) return previous(e, isFatal);
    // Reported as a crash already, so the next launch needn't call it an unexpected close.
    const noted = Promise.all([written, noteSession('crashed')]);
    void Promise.race([noted, new Promise((r) => setTimeout(r, 1500))]).then(() => previous(e, isFatal));
  });
}

interface ErrorUtilsLike {
  getGlobalHandler(): (e: unknown, isFatal?: boolean) => void;
  setGlobalHandler(h: (e: unknown, isFatal?: boolean) => void): void;
}

/**
 * Remembers whether the app is on screen. If it was on screen when it last
 * stopped, it closed unexpectedly (a crash in native code, or the phone
 * killing it), which the JavaScript handler can't see.
 */
export async function noteSession(state: 'active' | 'background' | 'crashed', screen?: string): Promise<void> {
  await AsyncStorage.setItem(SESSION_KEY, JSON.stringify({ state, at: new Date().toISOString(), screen })).catch(() => {});
}

/** At launch: reports the last run if it ended while on screen, then sends anything waiting. */
export async function checkLastRun(): Promise<void> {
  try {
    const raw = await AsyncStorage.getItem(SESSION_KEY);
    const last = raw ? (JSON.parse(raw) as { state?: string; at?: string; screen?: string }) : null;
    if (last?.state === 'active' && !__DEV__) {
      await report('unclean_exit', `Closed while on ${last.screen ?? 'a screen'}`, { detail: { lastSeen: last.at, screen: last.screen } });
    }
  } catch {
    // Nothing to compare with.
  }
  try {
    // The saved data couldn't be read at launch, so the app started empty.
    const corrupt = await AsyncStorage.getItem(CORRUPT_NOTE_KEY);
    if (corrupt) {
      await report('data_reset', corrupt);
      await AsyncStorage.removeItem(CORRUPT_NOTE_KEY);
    }
  } catch {
    // Try again next launch.
  }
  await noteSession('active');
  void flush();
}
