import { describe, expect, it } from 'vitest';

import { forwardingConfirmation } from '../confirmation';

describe("Gmail's forwarding confirmation", () => {
  it('finds the code and the link', () => {
    const c = forwardingConfirmation({
      sender: 'Gmail Team <forwarding-noreply@google.com>',
      subject: '(#123456789) Gmail Forwarding Confirmation - Receive Mail from me@example.com',
      body: 'Confirmation code: 123456789\n\nTo allow me@example.com to automatically forward mail to your address, please click the link below to confirm the request:\n\nhttps://mail-settings.google.com/mail/vf-%5BANGjdJ8%5D-abc\n\n',
    });
    expect(c).toEqual({ code: '123456789', link: 'https://mail-settings.google.com/mail/vf-%5BANGjdJ8%5D-abc' });
  });

  it('ignores a booking email', () => {
    expect(forwardingConfirmation({ sender: 'IndiGo <reservations@goindigo.in>', subject: 'Your booking', body: 'PNR ABC123' })).toBeUndefined();
  });
});
