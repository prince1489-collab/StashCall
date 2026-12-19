import { describe, expect, it } from 'vitest';

import { BackupProblem, looksLikeEmail, restoreWithCode, sendBackupCode, tidyCode } from '../backup';

/** Just enough of a Supabase client for the backup calls. */
function fakeClient(opts: {
  verify?: unknown;
  updateError?: unknown;
  members?: unknown[];
  inviteCode?: string;
  session?: unknown;
  onVerify?: () => void;
}) {
  const query = (table: string) => {
    const q = {
      select: () => q,
      eq: () => q,
      order: () => q,
      limit: async () => ({ data: table === 'members' ? opts.members ?? [] : [], error: null }),
      single: async () => ({ data: { invite_code: opts.inviteCode ?? 'ABCD2345' }, error: null }),
    };
    return q;
  };
  return {
    auth: {
      updateUser: async () => ({ data: {}, error: opts.updateError ?? null }),
      getSession: async () => ({ data: { session: opts.session ?? null } }),
      verifyOtp: async () => {
        opts.onVerify?.();
        return (
          opts.verify ?? { data: { user: null }, error: { code: 'otp_expired', message: 'Token has expired or is invalid' } }
        );
      },
      refreshSession: async () => ({}),
    },
    from: query,
  } as never;
}

describe('backup', () => {
  it('checks emails and codes', () => {
    expect(looksLikeEmail(' me@example.com ')).toBe(true);
    expect(looksLikeEmail('me@example')).toBe(false);
    expect(looksLikeEmail('me @example.com')).toBe(false);
    expect(tidyCode(' 123 456 ')).toBe('123456');
  });

  it('says when the email already has a backup', async () => {
    const sb = fakeClient({ updateError: { code: 'email_exists', status: 422, message: 'A user with this email address has already been registered' } });
    await expect(sendBackupCode(sb, 'me@example.com')).rejects.toMatchObject({ kind: 'email-taken' });
  });

  it('finds the household and who uses the phone', async () => {
    const sb = fakeClient({
      verify: { data: { user: { id: 'u1', user_metadata: { meId: 'p1' } } }, error: null },
      members: [{ household_id: 'h1', joined_at: '2026-12-01' }],
      inviteCode: 'QWERTY23',
    });
    expect(await restoreWithCode(sb, 'Me@Example.com', '123456')).toEqual({ householdId: 'h1', inviteCode: 'QWERTY23', meId: 'p1' });
  });

  it('tells a wrong code from a missing backup', async () => {
    await expect(restoreWithCode(fakeClient({}), 'me@example.com', '000000')).rejects.toMatchObject({ kind: 'bad-code' });
    const signedIn = fakeClient({ verify: { data: { user: { id: 'u1' } }, error: null }, members: [] });
    const e = await restoreWithCode(signedIn, 'me@example.com', '123456').catch((x: unknown) => x);
    expect(e).toBeInstanceOf(BackupProblem);
    expect((e as BackupProblem).kind).toBe('no-trips');
  });

  it('retries finding the household without using the code again', async () => {
    let verified = 0;
    const sb = fakeClient({
      session: { user: { id: 'u1', email: 'me@example.com', is_anonymous: false, user_metadata: {} } },
      members: [{ household_id: 'h1', joined_at: '2026-12-01' }],
      onVerify: () => (verified += 1),
    });
    expect(await restoreWithCode(sb, 'Me@Example.com', '123456')).toMatchObject({ householdId: 'h1' });
    expect(verified).toBe(0);
  });
});
