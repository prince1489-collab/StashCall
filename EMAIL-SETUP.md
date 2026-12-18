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

## 6. The AI helper (optional)

When StashCall's own reader finds no flight or hotel in a forwarded email,
it can ask Claude to read it (`supabase/functions/read-booking`). Without
this step everything else works; such emails just say "No flight or hotel
found".

1. At console.anthropic.com, sign in, add a payment method, and under
   **Settings → Limits** set a low monthly spend limit (e.g. $10). Each
   email it reads costs a few US cents.
2. **API keys → Create key**, name it StashCall. Copy it (don't send it to
   anyone, Claude included).
3. Supabase → **Edge Functions → Secrets**: add `ANTHROPIC_API_KEY` with
   that key.
4. **Edge Functions → Deploy a new function → Via editor**, name it
   `read-booking`, paste `supabase/functions/read-booking/index.ts`, and
   **Deploy**. Leave **Verify JWT** on.

Only members of a household can use it. It sees the email's text and the
text read from its PDFs and pictures, never the files, and only after the app's own rules found
nothing. The person still checks the trip form before anything is saved.
Privacy policy line: "If StashCall can't read a booking email itself, its
text is sent to Anthropic's Claude to find the flight and hotel details.
Anthropic doesn't use it to train its models."

## 7. Daily clean-up

Emails are cleared after 30 days whenever a new email arrives. This makes
sure it also happens when none do, as the privacy policy promises.

1. Redeploy `inbound-email`: Edge Functions → `inbound-email` → **Code**
   → paste the whole of `supabase/functions/inbound-email/index.ts` →
   **Deploy**. (Verify JWT stays off.)
2. SQL Editor → New query → paste this, put your `INBOUND_SECRET` in
   place of `YOUR_INBOUND_SECRET`, and **Run**:

   ```sql
   create extension if not exists pg_cron with schema pg_catalog;
   create extension if not exists pg_net with schema extensions;
   select cron.schedule('stashcall-inbox-cleanup', '17 3 * * *', $$
     select net.http_post(
       url := 'https://zuhawtlmobsdlaldajaf.supabase.co/functions/v1/inbound-email?prune=1&key=YOUR_INBOUND_SECRET',
       headers := '{"Content-Type": "application/json"}'::jsonb,
       body := '{}'::jsonb
     );
   $$);
   ```

It runs every night at 03:17 UTC. To see it ran: **Integrations → Cron**
(or **Database → Cron**) → `stashcall-inbox-cleanup` → history.


## 8. AI summaries of visa rules (optional)

For a passport and destination StashCall hasn't checked by hand, the Visa
task on Before you go offers **Get an AI summary**
(`supabase/functions/entry-rules`). It uses the same `ANTHROPIC_API_KEY`
as step 6, so do that first.

1. **Edge Functions → Deploy a new function → Via editor**, name it
   `entry-rules`, paste `supabase/functions/entry-rules/index.ts`, and
   **Deploy**. Leave **Verify JWT** on.

Only members of a household can use it. It sends only the two country
codes and whether there's an OCI card, never names or bookings. Claude
searches the web, so each summary costs a few US cents more than an
email; the phone keeps each answer for 60 days. The privacy policy section
"AI summaries of visa and entry rules" covers it.
