import type { InboxEmail } from './api';

/**
 * Gmail's "Forwarding confirmation" email, sent when the StashCall address is
 * added under Gmail's Forwarding settings. It isn't a booking, so it can't be
 * added: the inbox shows its code and link instead, to finish the setup.
 */
export function forwardingConfirmation(email: Pick<InboxEmail, 'sender' | 'subject' | 'body'>): { code?: string; link?: string } | undefined {
  const fromGoogle = /forwarding-noreply@google\.com/i.test(email.sender ?? '');
  if (!fromGoogle && !/forwarding confirmation/i.test(email.subject ?? '')) return undefined;
  const code = /confirmation code:?\s*(\d{6,12})/i.exec(email.body)?.[1] ?? /\((?:#)?(\d{6,12})\)/.exec(email.subject ?? '')?.[1];
  const link = /https:\/\/mail(?:-settings)?\.google\.com\/mail\/[^\s<>"')]+/i.exec(email.body)?.[0];
  return code || link ? { code, link } : undefined;
}
