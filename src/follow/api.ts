import { ensureSignedIn, supabase } from '../sync/client';
import { cleanCode, parseFollowed } from '../domain/follow';
import type { FollowedPerson } from '../domain/follow';
import type { Trip } from '../domain/types';

/**
 * Follow codes on StashCall's server (supabase/follow.sql). A family makes
 * one for a trip; whoever has it sees the trip's flights and updates.
 */

/** This family's follow code for a trip: the same one each time. Throws when it can't be had. */
export async function followCode(householdId: string, tripId: string): Promise<string> {
  const sb = supabase();
  if (!sb) throw new Error('Sharing is not set up in this build.');
  await ensureSignedIn(sb);
  const { data, error } = await sb.rpc('create_follow', { h: householdId, trip: tripId });
  if (error || typeof data !== 'string') throw error ?? new Error('No follow code came back.');
  return data;
}

/** Stops a trip's follow code: whoever follows it stops getting updates. */
export async function stopFollowCode(householdId: string, tripId: string): Promise<void> {
  const sb = supabase();
  if (!sb) return;
  await ensureSignedIn(sb);
  const { error } = await sb.from('follows').delete().eq('household_id', householdId).eq('trip_id', tripId);
  if (error) throw error;
}

/** Whether this family has a follow code for a trip, without making one. */
export async function hasFollowCode(householdId: string, tripId: string): Promise<string | undefined> {
  const sb = supabase();
  if (!sb) return undefined;
  await ensureSignedIn(sb);
  const { data } = await sb.from('follows').select('code').eq('household_id', householdId).eq('trip_id', tripId).maybeSingle();
  return (data as { code?: string } | null)?.code;
}

/**
 * The trip a code follows. 'gone' when the code is wrong or was stopped;
 * undefined when the server can't be reached right now.
 */
export async function fetchFollowed(code: string): Promise<{ trip: Trip; people: FollowedPerson[] } | 'gone' | undefined> {
  const sb = supabase();
  if (!sb) return undefined;
  try {
    await ensureSignedIn(sb);
    const { data, error } = await sb.rpc('followed_trip', { follow_code: cleanCode(code) });
    if (error) return undefined;
    if (data === null) return 'gone';
    return parseFollowed(data) ?? 'gone';
  } catch {
    return undefined;
  }
}
