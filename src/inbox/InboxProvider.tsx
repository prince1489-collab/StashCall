import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { AppState } from 'react-native';

import { supabase } from '../sync/client';
import { useSync } from '../sync/SyncProvider';
import { fetchInbox, householdAddress, INBOX_SET_UP, removeEmail, type InboxEmail } from './api';

interface InboxContext {
  /** False until this build knows the email service's address. */
  setUp: boolean;
  /** The household's forwarding address, once it shares and has asked for one. */
  address?: string;
  /** Booking emails waiting to be added, newest first. */
  emails: InboxEmail[];
  loading: boolean;
  refresh: () => Promise<void>;
  /** Clears an email from every phone. */
  remove: (email: InboxEmail) => Promise<void>;
}

const Ctx = createContext<InboxContext | null>(null);

/**
 * Keeps the household's forwarded booking emails in view: fetched when the
 * app opens or comes back, and straight away when a new one arrives.
 */
export function InboxProvider({ children }: { children: ReactNode }) {
  const { householdId } = useSync();
  const [address, setAddress] = useState<string>();
  const [emails, setEmails] = useState<InboxEmail[]>([]);
  const [loading, setLoading] = useState(false);
  // Which household the shown address and emails belong to. An answer that
  // comes back after the phone left or joined another household is dropped.
  const current = useRef(householdId);
  current.current = householdId;

  // A different household (or none): nothing of the old one stays on screen.
  useEffect(() => {
    setEmails([]);
    setAddress(undefined);
  }, [householdId]);

  const refresh = useCallback(async () => {
    const sb = supabase();
    if (!sb || !householdId || !INBOX_SET_UP) return;
    setLoading(true);
    try {
      const [addr, list] = await Promise.all([householdAddress(sb, householdId), fetchInbox(sb, householdId)]);
      if (current.current !== householdId) return;
      setAddress(addr);
      setEmails(list);
    } catch {
      // Offline: keep what we have and try again next time.
    } finally {
      setLoading(false);
    }
  }, [householdId]);

  useEffect(() => {
    void refresh();
    const sb = supabase();
    if (!sb || !householdId || !INBOX_SET_UP) return;
    const channel = sb
      .channel(`inbox:${householdId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'inbox', filter: `household_id=eq.${householdId}` }, () => void refresh())
      .subscribe();
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') void refresh();
    });
    return () => {
      sub.remove();
      void sb.removeChannel(channel);
    };
  }, [householdId, refresh]);

  const remove = useCallback(async (email: InboxEmail) => {
    const sb = supabase();
    if (!sb) return;
    setEmails((list) => list.filter((e) => e.id !== email.id));
    await removeEmail(sb, email).catch(() => false);
  }, []);

  const value = useMemo(
    () => ({ setUp: INBOX_SET_UP, address, emails, loading, refresh, remove }),
    [address, emails, loading, refresh, remove],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useInbox(): InboxContext {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useInbox must be used inside InboxProvider');
  return ctx;
}
