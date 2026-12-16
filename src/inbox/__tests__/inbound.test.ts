import { afterEach, describe, expect, it, vi } from 'vitest';

import { codeFrom, handle, htmlToText, readMail, safeName } from '../../../supabase/functions/inbound-email/index';
import { forwardingAddress } from '../address';

// Made-up booking and addresses.
const html = `<html><head><style>td{color:red}</style><title>Booking</title></head><body>
<table><tr><td>Flight</td><td>6E&nbsp;999</td></tr>
<tr><td>Departure</td><td>Mumbai (BOM) 08:55</td></tr></table>
<p>Fare &amp; taxes</p><!-- tracking --><br>Thanks</body></html>`;

describe('inbound email', () => {
  it('finds the household code after the plus or as the whole name', () => {
    expect(codeFrom('abc123+k7m2p9qrst@inbound.postmarkapp.com')).toBe('k7m2p9qrst');
    expect(codeFrom('Trips <K7M2P9QRST@stashcall.example>')).toBe('k7m2p9qrst');
    expect(codeFrom('abc123@inbound.postmarkapp.com')).toBeUndefined();
  });

  it('turns an HTML email into one cell or paragraph per line', () => {
    expect(htmlToText(html).split('\n')).toEqual(['Flight', '6E 999', 'Departure', 'Mumbai (BOM) 08:55', 'Fare & taxes', 'Thanks']);
  });

  it('reads a Postmark message, preferring the plain text and keeping only PDFs and pictures', () => {
    const mail = readMail({
      FromFull: { Email: 'someone@example.com' },
      ToFull: [{ Email: 'abc123+k7m2p9qrst@inbound.postmarkapp.com', MailboxHash: 'k7m2p9qrst' }],
      Subject: 'Fwd: Your booking',
      TextBody: 'Flight 6E 999',
      HtmlBody: html,
      Attachments: [
        { Name: 'e ticket.pdf', ContentType: 'application/pdf', Content: 'JVBERi0=' },
        { Name: 'invite.ics', ContentType: 'text/calendar', Content: 'QkVHSU4=' },
      ],
    });
    expect(mail).toMatchObject({ code: 'k7m2p9qrst', sender: 'someone@example.com', subject: 'Fwd: Your booking', body: 'Flight 6E 999' });
    expect(mail.files.map((f) => f.name)).toEqual(['e-ticket.pdf']);
  });

  it('falls back to the HTML and finds the code in the address', () => {
    const mail = readMail({ OriginalRecipient: 'abc123+k7m2p9qrst@inbound.postmarkapp.com', HtmlBody: html });
    expect(mail.code).toBe('k7m2p9qrst');
    expect(mail.body).toContain('Mumbai (BOM) 08:55');
  });

  it('keeps file names safe for storage paths', () => {
    expect(safeName('../../etc/passwd')).toBe('etcpasswd');
    expect(safeName('Boarding pass (1).pdf')).toBe('Boarding-pass-1.pdf');
  });

  it('builds the forwarding address', () => {
    expect(forwardingAddress('abc123@inbound.postmarkapp.com', 'k7m2p9qrst')).toBe('abc123+k7m2p9qrst@inbound.postmarkapp.com');
    expect(forwardingAddress('', 'k7m2p9qrst')).toBeUndefined();
    expect(forwardingAddress('abc123@inbound.postmarkapp.com', undefined)).toBeUndefined();
  });
});

describe('inbound email function', () => {
  const env: Record<string, string> = { INBOUND_SECRET: 's3cret', SUPABASE_URL: 'https://db.example', SUPABASE_SERVICE_ROLE_KEY: 'service' };
  const post = (body: object) =>
    new Request('https://fn.example/inbound-email?key=s3cret', { method: 'POST', body: JSON.stringify(body) });
  const email = {
    MailboxHash: 'k7m2p9qrst',
    TextBody: 'Flight 6E 999',
    Attachments: ['ticket.pdf', '2-ticket.pdf', 'ticket.pdf'].map((Name) => ({ Name, ContentType: 'application/pdf', Content: 'JVBERi0=' })),
  };

  function server(storageStatus: number) {
    const calls: { method: string; url: string; body?: string }[] = [];
    vi.stubGlobal('Deno', { env: { get: (k: string) => env[k] } });
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
      calls.push({ method: init.method ?? 'GET', url, body: typeof init.body === 'string' ? init.body : undefined });
      if (url.includes('/rest/v1/households')) return new Response(JSON.stringify([{ id: 'h1' }]));
      if (url.includes('/storage/v1/object/') && init.method === 'POST') return new Response('', { status: storageStatus });
      if (url.includes('/rest/v1/inbox') && (init.method ?? 'GET') === 'GET') return new Response('[]');
      return new Response('', { status: 201 });
    });
    return calls;
  }
  afterEach(() => vi.unstubAllGlobals());

  it('refuses a wrong key', async () => {
    server(200);
    const res = await handle(new Request('https://fn.example/inbound-email?key=nope', { method: 'POST', body: '{}' }));
    expect(res.status).toBe(401);
  });

  it('files every attachment under its own name', async () => {
    const calls = server(200);
    const res = await handle(post(email));
    expect(await res.json()).toEqual({ stored: true });
    const uploads = calls.filter((c) => c.method === 'POST' && c.url.includes('/storage/')).map((c) => c.url.split('/').pop());
    expect(uploads).toEqual(['1-ticket.pdf', '2-2-ticket.pdf', '3-ticket.pdf']);
  });

  it('clears emails past their 30 days when the daily clean-up calls', async () => {
    const calls = server(200);
    const res = await handle(new Request('https://fn.example/inbound-email?key=s3cret&prune=1', { method: 'POST', body: '{}' }));
    expect(await res.json()).toEqual({ pruned: true });
    expect(calls.some((c) => c.method === 'DELETE' && c.url.includes('/rest/v1/inbox?received_at=lt.'))).toBe(true);
    expect(calls.some((c) => c.url.includes('/rest/v1/households'))).toBe(false);
  });

  it('needs the key to clean up', async () => {
    const calls = server(200);
    const res = await handle(new Request('https://fn.example/inbound-email?key=nope&prune=1', { method: 'POST', body: '{}' }));
    expect(res.status).toBe(401);
    expect(calls).toEqual([]);
  });

  it('fails, so the email is sent again, when an attachment cannot be stored', async () => {
    const calls = server(503);
    const res = await handle(post(email));
    expect(res.status).toBe(502);
    expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/rest/v1/inbox'))).toBe(false);
  });
});

describe('a forwarded booking, end to end', () => {
  it('reads the flight from an HTML-only airline email', async () => {
    const { parseTicketText } = await import('../../domain/ticketParse');
    // Made-up booking, laid out in table cells as airline emails are.
    const email = `<table>
      <tr><td>PNR</td><td>ABC123</td></tr>
      <tr><td>Flight</td><td>6E 999</td></tr>
      <tr><td>Mumbai (BOM)</td><td>Delhi (DEL)</td></tr>
      <tr><td>Sat, 16 Jan 2027</td><td>Sat, 16 Jan 2027</td></tr>
      <tr><td>08:55</td><td>11:05</td></tr>
    </table>`;
    const lines = htmlToText(email).split('\n');
    const d = parseTicketText(lines, new Date('2026-12-14T09:00:00Z'));
    expect(d.flightNumber?.replace(/\s/g, '')).toBe('6E999');
    expect(d.departure).toBe('2027-01-16T08:55');
  });
});

describe('label rows over value rows in email tables', () => {
  it('puts each value next to its label', () => {
    const html = `<table><tr><th>Flight</th><th>Boarding</th><th>Departs</th></tr><tr><td>6E 999</td><td>06:15</td><td>07:00</td></tr></table>`;
    expect(htmlToText(html).split('\n')).toEqual(['Flight 6E 999', 'Boarding 06:15', 'Departs 07:00']);
  });

  it('leaves a table with a row per flight alone', () => {
    const html = `<table><tr><td>Flight</td><td>Departs</td></tr><tr><td>6E 1</td><td>07:00</td></tr><tr><td>6E 2</td><td>12:00</td></tr></table>`;
    expect(htmlToText(html).split('\n')).toEqual(['Flight', 'Departs', '6E 1', '07:00', '6E 2', '12:00']);
  });
});
