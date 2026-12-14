# Forwarded booking emails: one-time setup

Each household gets its own private address. Forward an airline or hotel
email there and StashCall shows it for you to check before it's saved.
About 15 minutes, all in a browser.

## 1. The database

Supabase → SQL Editor → New query → paste the whole of `supabase/inbox.sql` → **Run**.

## 2. A secret for the link

Make up a long random password (25+ letters and digits). Supabase →
Edge Functions → **Secrets** → add `INBOUND_SECRET` with it. Don't paste it
anywhere else apart from the webhook link in step 4.

## 3. The function

Supabase → Edge Functions → **Deploy a new function** → **Via Editor** →
name it `inbound-email` → paste the whole of
`supabase/functions/inbound-email/index.ts` → **Deploy**.

Then open the function's **Details** and turn **Verify JWT** **off**, and
save. The email service can't sign in to StashCall; the secret in its link
is what keeps strangers out.

## 4. Postmark

1. Sign up at postmarkapp.com and make a **Server** (any name, e.g. StashCall).
2. Open the server's **Default Inbound Stream** → **Settings**.
3. **Webhook URL**:
   `https://zuhawtlmobsdlaldajaf.supabase.co/functions/v1/inbound-email?key=YOUR_INBOUND_SECRET`
4. Untick "Include raw email content in JSON payload". **Save**.
5. Copy the **inbound address** shown there (something like
   `abc123…@inbound.postmarkapp.com`).

## 5. The app

Put the inbound address in `app.json` under `extra.inboxAddress` (or send
it to Claude, it isn't secret), then build as usual.

## Using it

Settings → **Booking emails** shows your household's address (a phone
that doesn't share trips yet gets a "Get my forwarding address" button,
which starts a household). Forward a booking there; a "booking email to
check" card shows on Today. **Add to StashCall** reads it like a shared
ticket and opens the trip form to check and save. The email is cleared
once the trip is saved.

## What it does

- The app asks Supabase for the household's code and shows
  `abc123…+code@inbound.postmarkapp.com`.
- Postmark passes each email to the function, which files it, with any PDF
  or picture attachments, in that household's inbox. Only its members can
  read it.
- Emails are removed once imported, or after 30 days.
