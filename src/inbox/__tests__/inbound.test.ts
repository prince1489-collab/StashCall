import { describe, expect, it } from 'vitest';

import { codeFrom, htmlToText, readMail, safeName } from '../../../supabase/functions/inbound-email/index';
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
