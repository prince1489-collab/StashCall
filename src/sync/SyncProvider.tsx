import AsyncStorage from '@react-native-async-storage/async-storage';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Alert, AppState } from 'react-native';

import { useAppData } from '../state/AppData';
import { ensureSignedIn, SHARING_SET_UP, supabase } from './client';
import { afterRemoval, fillPerson, keepTripsAsTheyAre, parseDoor, readyToJoin } from '../domain/door';
import type { FamilyDoor } from '../domain/door';
import { linkThisPhone, showsTrip, updatePerson } from '../domain/people';
import { newStatuses } from '../domain/status';
import { mergeDuplicateItems } from '../domain/household';
import { notifyFamily } from '../reminders/schedule';
import { newId } from '../storage/store';
import { confirmBackupCode, rememberMe, restoreWithCode, sendBackupCode, sendRestoreCode } from './backup';
import { applyRemote, changesToPush, markPushed } from './records';
import type { SyncRow, SyncState } from './records';
import { toDownload } from './ticketPlan';
import { syncTickets } from './tickets';

/** What this phone remembers about sharing. Never shared itself. */
interface Stored {
  householdId?: string;
  inviteCode?: string;
  state: SyncState;
  /** Server time of the newest record pulled so far. */
  lastPull?: string;
  /** Ticket screenshots the household's storage has. */
  tickets?: string[];
  /** Asked to join a family, and waiting for a yes. */
  asked?: AskedToJoin;
  /** Requests to join this phone has already announced. */
  announced?: string[];
}

/** A request this phone made to join a family. */
export interface AskedToJoin {
  householdId: string;
  code: string;
  name: string;
  /** The family said no. */
  declined?: boolean;
}

const KEY = 'stashcall:sync';
const EMPTY: Stored = { state: {} };

export type SyncStatus = 'not-set-up' | 'off' | 'syncing' | 'synced' | 'offline';

interface SyncContext {
  status: SyncStatus;
  inviteCode?: string;
  /** The household this phone shares with, once it has one. */
  householdId?: string;
  /** Starts a household from this phone's data. Returns the invite code. */
  create: () => Promise<string>;
  /** Asks to join with an invite code. False when the code is wrong. Someone in the family has to say yes. */
  join: (code: string, name: string) => Promise<boolean>;
  /** The request this phone is waiting on, if any. */
  asked?: AskedToJoin;
  /** Looks whether the family has answered. */
  checkAnswer: () => Promise<void>;
  /** Takes the request back, or clears one that was declined. */
  cancelJoin: () => Promise<void>;
  /** The family's phones and who is asking to join. Unset until the server has said. */
  door?: FamilyDoor;
  /** Says yes or no to someone asking. `personId` is who they are on the family's list; unset when they're new to it. */
  answer: (requestId: string, ok: boolean, personId?: string) => Promise<void>;
  /** Takes a phone out of the family. */
  removePhone: (user: string) => Promise<void>;
  /** Stops sharing on this phone. Its data stays on the phone. */
  leave: () => Promise<void>;
  syncNow: () => Promise<void>;
  /** The email this phone's trips are backed up to, once confirmed. */
  backupEmail?: string;
  /** Emails a code to back up to `email`. Starts a household of one first if needed. */
  sendBackupCode: (email: string) => Promise<void>;
  /** Confirms the emailed code; trips are backed up from then on. */
  confirmBackup: (email: string, code: string) => Promise<void>;
  /** Emails a sign-in code for an existing backup. */
  sendRestoreCode: (email: string) => Promise<void>;
  /** Signs in with the code and brings the backed-up trips to this phone. */
  restore: (email: string, code: string) => Promise<void>;
}

const Ctx = createContext<SyncContext | null>(null);

/** Wait after a change before sending, so a burst of ticks goes in one request. */
const PUSH_DELAY_MS = 1500;
/** A ticket the other phone hasn't finished uploading: look again this often, this many times. */
const TICKET_RETRY_MS = 20_000;
const TICKET_RETRIES = 15;
/** Waiting for a yes: look this often while the app is open. */
const ANSWER_CHECK_MS = 15_000;

export function SyncProvider({ children }: { children: ReactNode }) {
  const { data, ready, update } = useAppData();
  const [stored, setStored] = useState<Stored>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [status, setStatus] = useState<SyncStatus>(SHARING_SET_UP ? 'off' : 'not-set-up');
  const [backupEmail, setBackupEmail] = useState<string | undefined>();
  const [door, setDoor] = useState<FamilyDoor | undefined>();
  const storedRef = useRef(stored);
  const dataRef = useRef(data);
  dataRef.current = data;
  // One sync at a time; a request during a run asks for one more run.
  const running = useRef<Promise<void> | null>(null);
  const again = useRef(false);
  // Bumped on leave: a run that started before must not apply or send anything after it.
  const epoch = useRef(0);
  // Pending look for tickets still on their way.
  const ticketRetry = useRef<{ timer?: ReturnType<typeof setTimeout>; left: number }>({ left: TICKET_RETRIES });

  const save = useCallback(async (next: Stored) => {
    storedRef.current = next;
    setStored(next);
    await AsyncStorage.setItem(KEY, JSON.stringify(next));
  }, []);

  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then((raw) => {
        const s = raw ? ({ ...EMPTY, ...JSON.parse(raw) } as Stored) : EMPTY;
        storedRef.current = s;
        setStored(s);
      })
      .catch(() => {})
      .finally(() => setLoaded(true));
  }, []);

  /**
   * Who is in the family, who is asking, and whether this phone still is.
   * False when it has been taken out, and has stopped sharing.
   */
  const checkDoor = useCallback(
    async (sb: SupabaseClient, householdId: string, stillHere: () => boolean): Promise<boolean> => {
      const { data: raw, error } = await sb.rpc('family_door', { h: householdId });
      // No signal, or a server without approvals yet: carry on sharing as before.
      if (error || !stillHere()) return true;
      if (raw === null) {
        epoch.current += 1;
        await save(EMPTY);
        setDoor(undefined);
        setStatus('off');
        await update(afterRemoval);
        Alert.alert('Your phone was taken out of the family', 'Your own trips are still here. Ask them for a new invite code if you want to join again.');
        return false;
      }
      const d = parseDoor(raw);
      if (!d) return true;
      setDoor(d);
      const s = storedRef.current;
      const fresh = d.asking.filter((r) => !s.announced?.includes(r.id));
      const announced = d.asking.map((r) => r.id);
      if (announced.join() !== (s.announced ?? []).join() || (d.code && d.code !== s.inviteCode)) {
        await save({ ...s, inviteCode: d.code ?? s.inviteCode, announced });
      }
      for (const r of fresh) notifyFamily(`${r.name} wants to join your family`, 'Open StashCall to approve or decline.').catch(() => {});
      const meId = dataRef.current.meId;
      if (meId && d.phones.some((p) => p.me && p.person !== meId)) await sb.rpc('this_is_me', { h: householdId, person: meId });
      return true;
    },
    [save, update],
  );

  /** Pull what changed on the server, then send what changed here. */
  const runOnce = useCallback(async () => {
    const sb = supabase();
    const s = storedRef.current;
    if (!sb || !s.householdId) return;
    const started = epoch.current;
    const stillHere = () => epoch.current === started && storedRef.current.householdId === s.householdId;
    setStatus('syncing');
    try {
      await ensureSignedIn(sb);
      if (!(await checkDoor(sb, s.householdId, stillHere))) return;
      // Merge duplicates here first: another phone may already have merged
      // them and sent a deletion, and this phone's photo of the copy it
      // dropped must move to the one kept before that deletion is applied.
      if (mergeDuplicateItems(dataRef.current) !== dataRef.current) await update(mergeDuplicateItems);
      if (!stillHere()) return;
      let query = sb.from('records').select('kind,id,data,deleted,updated_at').eq('household_id', s.householdId);
      // Overlap a minute: a slow save can land with a slightly older server time.
      if (s.lastPull) query = query.gte('updated_at', new Date(Date.parse(s.lastPull) - 60_000).toISOString());
      const { data: rows, error } = await query.order('updated_at');
      if (error) throw error;
      if (!stillHere()) return;
      let state = s.state;
      if (rows && rows.length > 0) {
        const preview = applyRemote(mergeDuplicateItems(dataRef.current), state, rows as SyncRow[]);
        // Only touch the app's data when something actually changed, or an idle
        // phone would keep re-saving and re-syncing the same rows.
        if (preview.changed) {
          let told: string[] = [];
          await update((d) => {
            const r = applyRemote(d, state, rows as SyncRow[]);
            state = r.state;
            // Only about trips this phone's person is on, or planned for someone.
            told = newStatuses(d.owners, r.data.owners.filter((p) => showsTrip(r.data, p.status?.tripId)), r.data.meId, new Date());
            return r.data;
          });
          for (const t of told) notifyFamily(t).catch(() => {});
        } else {
          state = preview.state;
        }
      }
      const lastPull = rows && rows.length > 0 ? (rows[rows.length - 1] as SyncRow).updated_at : s.lastPull;
      // Two phones that each had a list before sharing both bring their own
      // "Passports": keep one. Every phone keeps the same one, and the
      // other copies are deleted for everyone by the push below.
      if (mergeDuplicateItems(dataRef.current) !== dataRef.current) await update(mergeDuplicateItems);
      if (!stillHere()) return;

      // Merged again in case the save above hasn't reached dataRef yet (it returns the same data if nothing to merge).
      const outgoing = changesToPush(mergeDuplicateItems(dataRef.current), state);
      if (!stillHere()) return;
      if (outgoing.length > 0) {
        const { error: pushError } = await sb
          .from('records')
          .upsert(outgoing.map((r) => ({ ...r, household_id: s.householdId })));
        if (pushError) throw pushError;
        state = markPushed(state, outgoing);
      }
      if (!stillHere()) return;
      await save({ ...storedRef.current, state, lastPull });

      // Ticket screenshots. Slower, and a failure here shouldn't mark the
      // trips themselves as out of date.
      try {
        const tickets = await syncTickets(sb, s.householdId, dataRef.current, storedRef.current.tickets ?? [], async (tripId, ticketId, uri) => {
          if (!stillHere()) return;
          await update((d) => ({
            ...d,
            trips: d.trips.map((t) =>
              t.id === tripId ? { ...t, tickets: t.tickets?.map((x) => (x.id === ticketId ? { ...x, uri } : x)) } : t,
            ),
          }));
        });
        if (stillHere()) await save({ ...storedRef.current, tickets });
      } catch {
        // Tried again on the next sync.
      }
      // Storage uploads don't trigger a sync on the other phones, so a ticket
      // still on its way is looked for again shortly, a limited number of times.
      const retry = ticketRetry.current;
      if (retry.timer) clearTimeout(retry.timer);
      retry.timer = undefined;
      if (toDownload(dataRef.current.trips).length === 0) retry.left = TICKET_RETRIES;
      else if (retry.left > 0 && stillHere()) {
        retry.left -= 1;
        retry.timer = setTimeout(() => void syncNowRef.current?.(), TICKET_RETRY_MS);
      }
      if (!stillHere()) return;
      setStatus('synced');
    } catch {
      // No signal, or the server is unreachable: try again on the next change or when the app opens.
      setStatus('offline');
    }
  }, [checkDoor, save, update]);

  const syncNowRef = useRef<(() => Promise<void>) | null>(null);
  const syncNow = useCallback(async () => {
    if (running.current) {
      again.current = true;
      return running.current;
    }
    running.current = (async () => {
      do {
        again.current = false;
        await runOnce();
      } while (again.current);
    })().finally(() => {
      running.current = null;
    });
    return running.current;
  }, [runOnce]);
  syncNowRef.current = syncNow;

  // Send local changes shortly after they happen.
  useEffect(() => {
    if (!ready || !loaded || !stored.householdId) return;
    const t = setTimeout(() => void syncNow(), PUSH_DELAY_MS);
    return () => clearTimeout(t);
  }, [data, ready, loaded, stored.householdId, syncNow]);

  // Whoever this phone belongs to has the app, however they were picked: say
  // so, or the other phones keep covering their items. A backup on its own
  // is a household of one, where it makes no difference.
  useEffect(() => {
    if (!ready || !loaded || !stored.householdId) return;
    if (linkThisPhone(data) !== data) void update(linkThisPhone);
  }, [data, ready, loaded, stored.householdId, update]);

  // Live changes from the other phones, and a catch-up whenever the app opens.
  useEffect(() => {
    const sb = supabase();
    if (!sb || !stored.householdId) return;
    const channel = sb
      .channel(`household:${stored.householdId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'records', filter: `household_id=eq.${stored.householdId}` }, () => void syncNow())
      .subscribe();
    // On its own channel: a server without approvals yet refuses it, and the trips must keep coming.
    const asking = sb
      .channel(`asking:${stored.householdId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'join_requests', filter: `household_id=eq.${stored.householdId}` }, () => void syncNow())
      .subscribe();
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') void syncNow();
    });
    return () => {
      sub.remove();
      void sb.removeChannel(channel);
      void sb.removeChannel(asking);
    };
  }, [stored.householdId, syncNow]);

  // Which email (if any) the account is backed up to. Anonymous accounts have none.
  useEffect(() => {
    const sb = supabase();
    if (!sb) return;
    const read = (user: { email?: string; is_anonymous?: boolean } | null | undefined) =>
      setBackupEmail(user && !user.is_anonymous && user.email ? user.email : undefined);
    sb.auth
      .getSession()
      .then(({ data: d }) => read(d.session?.user))
      .catch(() => {});
    const { data: sub } = sb.auth.onAuthStateChange((_event, session) => read(session?.user));
    return () => sub.subscription.unsubscribe();
  }, []);

  // A restored phone should know who it belongs to, so the account keeps the person's id.
  const rememberedMe = useRef<string | undefined>(undefined);
  useEffect(() => {
    const sb = supabase();
    if (!sb || !backupEmail || !data.meId || rememberedMe.current === data.meId) return;
    rememberedMe.current = data.meId;
    rememberMe(sb, data.meId).catch(() => {
      rememberedMe.current = undefined;
    });
  }, [backupEmail, data.meId]);

  const create = useCallback(async () => {
    const sb = supabase();
    if (!sb) throw new Error('Sharing is not set up in this build.');
    await ensureSignedIn(sb);
    const { data: rows, error } = await sb.rpc('create_household');
    if (error || !rows?.[0]) throw error ?? new Error('Could not start sharing.');
    const { id, invite_code } = rows[0] as { id: string; invite_code: string };
    await save({ householdId: id, inviteCode: invite_code, state: {} });
    await syncNow();
    return invite_code;
  }, [save, syncNow]);

  /** The family said yes: this phone's person and trips go in, and the family's come here. */
  const enter = useCallback(
    async (householdId: string, code: string, name: string, person: string | undefined) => {
      const before = dataRef.current.owners.find((p) => p.id === dataRef.current.meId);
      const id = newId();
      await update((d) => readyToJoin(d, name, person, id));
      await save({ householdId, inviteCode: code, state: {} });
      await syncNow();
      if (person && before) await update((d) => fillPerson(d, person, before));
    },
    [save, syncNow, update],
  );

  const join = useCallback(
    async (code: string, name: string) => {
      const sb = supabase();
      if (!sb) throw new Error('Sharing is not set up in this build.');
      await ensureSignedIn(sb);
      const { data: r, error } = await sb.rpc('request_join', { code, who: name });
      if (error) throw error;
      const answer = r as { status?: string; household?: string; person?: string | null } | null;
      if (!answer?.household) return false;
      const tidy = code.trim().toUpperCase();
      if (answer.status === 'joined') await enter(answer.household, tidy, name, answer.person ?? undefined);
      else await save({ ...storedRef.current, asked: { householdId: answer.household, code: tidy, name } });
      return true;
    },
    [enter, save],
  );

  const checking = useRef(false);
  const checkAnswer = useCallback(async () => {
    const sb = supabase();
    const asked = storedRef.current.asked;
    // One look at a time, or a yes could be acted on twice.
    if (!sb || !asked || asked.declined || checking.current) return;
    checking.current = true;
    try {
      await ensureSignedIn(sb);
      const { data: r, error } = await sb.rpc('join_answer', { h: asked.householdId });
      if (error || storedRef.current.asked !== asked) return;
      const answer = r as { status?: string; person?: string | null; code?: string } | null;
      if (answer?.status === 'joined') {
        await enter(asked.householdId, answer.code ?? asked.code, asked.name, answer.person ?? undefined);
        notifyFamily("You've joined the family", 'Open StashCall to see the trips you are on.').catch(() => {});
      } else if (answer?.status === 'declined' || answer?.status === 'gone') {
        await save({ ...storedRef.current, asked: { ...asked, declined: true } });
      }
    } catch {
      // No signal: looked for again shortly.
    } finally {
      checking.current = false;
    }
  }, [enter, save]);

  const cancelJoin = useCallback(async () => {
    const asked = storedRef.current.asked;
    if (!asked) return;
    await save({ ...storedRef.current, asked: undefined });
    const sb = supabase();
    // A declined request stays on the server as answered.
    if (sb && !asked.declined) await sb.rpc('cancel_join', { h: asked.householdId });
  }, [save]);

  // Waiting for a yes: look now, whenever the app opens, and every so often while it's open.
  const waiting = !!stored.asked && !stored.asked.declined;
  useEffect(() => {
    if (!loaded || !ready || !waiting) return;
    void checkAnswer();
    const timer = setInterval(() => void checkAnswer(), ANSWER_CHECK_MS);
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') void checkAnswer();
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [loaded, ready, waiting, checkAnswer]);

  const answer = useCallback(
    async (requestId: string, ok: boolean, personId?: string) => {
      const sb = supabase();
      if (!sb) return;
      await ensureSignedIn(sb);
      if (ok && !personId) {
        // Sent before they come in, so joining doesn't put them on every trip.
        await update(keepTripsAsTheyAre);
        await syncNow();
      }
      const { data: done, error } = await sb.rpc('answer_join', { request: requestId, ok, person: personId ?? null });
      if (error) throw error;
      setDoor((d) => d && { ...d, asking: d.asking.filter((r) => r.id !== requestId) });
      await syncNow();
      if (!done) throw new Error('That request was already answered, or taken back.');
    },
    [syncNow, update],
  );

  const removePhone = useCallback(
    async (user: string) => {
      const sb = supabase();
      const id = storedRef.current.householdId;
      if (!sb || !id) return;
      await ensureSignedIn(sb);
      const person = door?.phones.find((p) => p.user === user)?.person;
      const another = door?.phones.some((p) => p.user !== user && p.person === person);
      const { error } = await sb.rpc('remove_phone', { h: id, phone: user });
      if (error) throw error;
      // They no longer have a phone here, so the others cover their things again.
      if (person && !another) await update((d) => updatePerson(d, person, { ownPhone: undefined }));
      await syncNow();
    },
    [door, syncNow, update],
  );

  const leave = useCallback(async () => {
    const sb = supabase();
    const id = storedRef.current.householdId;
    epoch.current += 1;
    await save(EMPTY);
    setDoor(undefined);
    setStatus(SHARING_SET_UP ? 'off' : 'not-set-up');
    if (sb && id) {
      const { data: session } = await sb.auth.getSession();
      const uid = session.session?.user.id;
      if (uid) await sb.from('members').delete().eq('household_id', id).eq('user_id', uid);
    }
  }, [save]);

  const startBackup = useCallback(
    async (email: string) => {
      const sb = supabase();
      if (!sb) throw new Error('Backup is not set up in this build.');
      await ensureSignedIn(sb);
      // Backups live in the household's records, so a phone that doesn't share yet gets a household of one.
      if (!storedRef.current.householdId) await create();
      await sendBackupCode(sb, email);
    },
    [create],
  );

  const confirmBackup = useCallback(async (email: string, code: string) => {
    const sb = supabase();
    if (!sb) throw new Error('Backup is not set up in this build.');
    await confirmBackupCode(sb, email, code, dataRef.current.meId);
    const { data: d } = await sb.auth.getUser();
    if (d.user?.email) setBackupEmail(d.user.email);
  }, []);

  const startRestore = useCallback(async (email: string) => {
    const sb = supabase();
    if (!sb) throw new Error('Backup is not set up in this build.');
    await sendRestoreCode(sb, email);
  }, []);

  const restore = useCallback(
    async (email: string, code: string) => {
      const sb = supabase();
      if (!sb) throw new Error('Backup is not set up in this build.');
      const r = await restoreWithCode(sb, email, code);
      // Anything still running for this phone's old account stops here.
      epoch.current += 1;
      await update((d) => ({ ...d, meId: r.meId }));
      await save({ householdId: r.householdId, inviteCode: r.inviteCode, state: {} });
      await syncNow();
    },
    [save, syncNow, update],
  );

  const value = useMemo<SyncContext>(
    () => ({
      status: stored.householdId ? status : SHARING_SET_UP ? 'off' : 'not-set-up',
      inviteCode: stored.inviteCode,
      householdId: stored.householdId,
      create,
      join,
      asked: stored.asked,
      checkAnswer,
      cancelJoin,
      door: stored.householdId ? door : undefined,
      answer,
      removePhone,
      leave,
      syncNow,
      backupEmail,
      sendBackupCode: startBackup,
      confirmBackup,
      sendRestoreCode: startRestore,
      restore,
    }),
    [status, stored.householdId, stored.inviteCode, stored.asked, door, create, join, checkAnswer, cancelJoin, answer, removePhone, leave, syncNow, backupEmail, startBackup, confirmBackup, startRestore, restore],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSync(): SyncContext {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useSync must be used inside SyncProvider');
  return ctx;
}
