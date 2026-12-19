import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Backup and new phone. Every phone already signs in to the server without
 * an email (an anonymous account) and keeps its trips in its household's
 * records. Backing up adds an email to that same account, so nothing moves:
 * the household, its records and its ticket screenshots stay where they
 * are. On a new phone, signing in with the same email (a code sent by
 * email, no password) gets that account back, and with it the household.
 *
 * The person who uses the phone (meId) is kept in the account's own
 * settings, so a restored phone knows who it belongs to.
 */

export type BackupError = 'email-taken' | 'no-backup' | 'bad-code' | 'no-trips' | 'failed';

export class BackupProblem extends Error {
  constructor(
    readonly kind: BackupError,
    message: string,
  ) {
    super(message);
  }
}

const MESSAGES: Record<BackupError, string> = {
  'email-taken': 'That email already has a StashCall backup. Use "Restore from a backup" to bring it to this phone.',
  'no-backup': "There's no StashCall backup for that email. Check the spelling, or back up from your old phone first.",
  'bad-code': "That code didn't work. It may have run out: ask for a new one and use the newest email.",
  'no-trips': 'Signed in, but no trips were found for that email.',
  failed: "Couldn't reach the server. Check your connection and try again.",
};

export const problem = (kind: BackupError) => new BackupProblem(kind, MESSAGES[kind]);

/** A plausible email: something@something.something, no spaces. */
export function looksLikeEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
}

export const tidyEmail = (email: string) => email.trim().toLowerCase();

/** Codes are 6 to 10 digits depending on the server's setting. Spaces typed or pasted in are dropped. */
export function tidyCode(code: string): string {
  return code.replace(/\D/g, '');
}

interface AuthErrorish {
  code?: string;
  status?: number;
  message?: string;
}

function kindOf(e: AuthErrorish | null | undefined, fallback: BackupError = 'failed'): BackupError {
  if (!e) return fallback;
  if (e.code === 'email_exists' || e.code === 'user_already_exists' || /already (been )?registered/i.test(e.message ?? ''))
    return 'email-taken';
  if (e.code === 'otp_disabled' || e.code === 'user_not_found' || /signups not allowed/i.test(e.message ?? '')) return 'no-backup';
  if (e.code === 'otp_expired' || /expired|invalid/i.test(e.message ?? '')) return 'bad-code';
  return fallback;
}

/** Sends a code to `email` to add it to this phone's account. */
export async function sendBackupCode(sb: SupabaseClient, email: string): Promise<void> {
  const { error } = await sb.auth.updateUser({ email: tidyEmail(email) });
  if (error) throw problem(kindOf(error));
}

/** Confirms the code; the account now has the email and survives a new phone. */
export async function confirmBackupCode(sb: SupabaseClient, email: string, code: string, meId?: string): Promise<void> {
  const { error } = await sb.auth.verifyOtp({ email: tidyEmail(email), token: tidyCode(code), type: 'email_change' });
  if (error) throw problem(kindOf(error, 'bad-code'));
  // Drops "anonymous" from the session straight away.
  await sb.auth.refreshSession().catch(() => {});
  if (meId) await rememberMe(sb, meId);
}

/** Sends a sign-in code to a backed-up email. Never makes a new account. */
export async function sendRestoreCode(sb: SupabaseClient, email: string): Promise<void> {
  const { error } = await sb.auth.signInWithOtp({ email: tidyEmail(email), options: { shouldCreateUser: false } });
  if (error) throw problem(kindOf(error));
}

export interface Restored {
  householdId: string;
  inviteCode: string;
  meId?: string;
}

/**
 * Signs in with the code and finds the household the account belongs to.
 * If the code already worked but finding the household failed (say the
 * connection dropped), the phone is signed in to that account by now: a retry
 * skips the code, which can't be used twice, and just looks again.
 */
export async function restoreWithCode(sb: SupabaseClient, email: string, code: string): Promise<Restored> {
  const want = tidyEmail(email);
  const { data: current } = await sb.auth.getSession();
  let user = current.session?.user;
  if (!user || user.is_anonymous || user.email?.toLowerCase() !== want) {
    const { data, error } = await sb.auth.verifyOtp({ email: want, token: tidyCode(code), type: 'email' });
    if (error || !data.user) throw problem(kindOf(error, 'bad-code'));
    user = data.user;
  }
  return findBackup(sb, user);
}

/** The household a signed-in backup account belongs to. */
export async function findBackup(
  sb: SupabaseClient,
  user: { id: string; user_metadata?: Record<string, unknown> },
): Promise<Restored> {
  const { data: rows, error: membersError } = await sb
    .from('members')
    .select('household_id,joined_at')
    .eq('user_id', user.id)
    .order('joined_at', { ascending: false })
    .limit(1);
  if (membersError) throw problem('failed');
  const householdId = (rows?.[0] as { household_id?: string } | undefined)?.household_id;
  if (!householdId) throw problem('no-trips');
  const { data: house, error: houseError } = await sb.from('households').select('invite_code').eq('id', householdId).single();
  if (houseError || !house) throw problem('failed');
  const meta = (user.user_metadata ?? {}) as { meId?: unknown };
  return {
    householdId,
    inviteCode: (house as { invite_code: string }).invite_code,
    meId: typeof meta.meId === 'string' ? meta.meId : undefined,
  };
}

/** Keeps who uses this phone with the account, for the next restore. */
export async function rememberMe(sb: SupabaseClient, meId: string | undefined): Promise<void> {
  await sb.auth.updateUser({ data: { meId: meId ?? null } });
}
