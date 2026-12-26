# Backup and new phone: one-time setup

Backup lets someone add their email in **Settings → Backup and new phone** so their trips survive a lost or new phone. It uses the same Supabase project as family sharing: the phone's existing account gets an email added, and a new phone signs in to that account with a code sent by email. There's no password.

No SQL to run and no function to deploy. The setup is all in the Supabase and Resend dashboards, and is needed because Supabase's own email sender only mails people in your Supabase team.

## 1. An email sender (Resend, free)

1. Go to [resend.com](https://resend.com) and sign up with `hello@stashcall.com`.
2. **Domains → Add domain**, type `stashcall.com`, and pick a region (EU or US, either is fine).
3. Resend shows a few DNS records. Choose **Auto configure** with Cloudflare if offered. If not, open Cloudflare → stashcall.com → **DNS → Records** and add each record exactly as Resend shows it (a TXT for `resend._domainkey`, and an MX and a TXT for `send`). They use the `send` subdomain, so they don't touch the email forwarding you already have.
4. Back in Resend, press **Verify**. It usually turns green within a few minutes.
5. **API Keys → Create API key**, name it `Supabase`, permission **Sending access**, domain `stashcall.com`. Copy the key (it starts with `re_`). You only see it once.

## 2. Tell Supabase to send through Resend

1. Supabase → your project → **Authentication → Emails → SMTP Settings** → turn on **Enable custom SMTP**.
2. Fill in:
   - Sender email: `no-reply@stashcall.com`
   - Sender name: `StashCall`
   - Host: `smtp.resend.com`
   - Port: `465`
   - Username: `resend`
   - Password: the `re_` key from step 1.5
3. **Save**.
4. **Authentication → Rate Limits**: set **Rate limit for sending emails** to `30` per hour, and **Save**.

## 3. Email sign-in

1. **Authentication → Sign In / Providers → Email**: make sure **Enable Email provider** and **Confirm email** are on. Leave **Email OTP Length** at 6 (the app accepts 6 to 10 digits) and **Email OTP Expiration** at 3600 seconds.
2. **Anonymous sign-ins** stays on (family sharing needs it).
3. **Save**.

## 4. Put the code in the emails

The app asks for the code from the email, so the two emails it sends must show it.

1. **Authentication → Emails → Templates → Magic link**. Subject: `Your StashCall code`. Replace the message body with:

   ```html
   <h2>Your StashCall code</h2>
   <p>Type this code into StashCall to bring your trips to this phone:</p>
   <p style="font-size:28px;font-weight:bold;letter-spacing:4px">{{ .Token }}</p>
   <p>It works for one hour. If you didn't ask for it, you can ignore this email.</p>
   ```

2. **Change email address** template. Subject: `Your StashCall backup code`. Body:

   ```html
   <h2>Back up your StashCall trips</h2>
   <p>Type this code into StashCall to turn on backup for {{ .NewEmail }}:</p>
   <p style="font-size:28px;font-weight:bold;letter-spacing:4px">{{ .Token }}</p>
   <p>It works for one hour. If you didn't ask for it, you can ignore this email.</p>
   ```

3. **Save** each.

## 5. Try it

1. On your phone: **Settings → Backup and new phone → Back up this phone**, type your email, **Email me a code**, type the code, **Turn on backup**. Settings now says "Backed up to …".
2. To check a restore without a second phone: on the web build or another phone, open **Restore from a backup**, use the same email, and type the new code. Your trips appear.

## What's backed up

Trips, items and ticks, people with passport dates, insurance dates, and ticket pictures (the same as family sharing). Item and document photos, boarding passes, home pin and saved places, check-in details and driver messages stay on the phone.

A phone that doesn't share yet gets a household of one when backup is turned on, so **Settings → Family** then shows an invite code. Inviting someone later just adds them to it. "Stop sharing on this phone" also stops the backup.
