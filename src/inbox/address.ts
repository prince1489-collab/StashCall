/**
 * The household's forwarding address: the email service's inbound address
 * with the household code added after a "+", so
 * abc123@inbound.postmarkapp.com becomes abc123+k7m2p9qrst@inbound.postmarkapp.com.
 * Returns undefined until the inbound address is set in app.json
 * (extra.inboxAddress) or the household has a code.
 */
export function forwardingAddress(inbound: string | undefined, code: string | undefined): string | undefined {
  const base = inbound?.trim();
  if (!base || !code || !/^[^@\s+]+@[^@\s]+\.[^@\s]+$/.test(base)) return undefined;
  const [name, domain] = base.split('@');
  return `${name}+${code}@${domain}`;
}
