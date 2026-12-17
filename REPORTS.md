# Problem reports: one-time setup and reading them

StashCall can send a short report when something goes wrong, so problems
show up the same day instead of when a tester mentions them. Each phone is
asked once, on Today ("Help fix problems faster?"), and can change its
answer in **Settings → Problem reports**. Until a phone answers, its reports
wait on the phone; "No thanks" throws them away.

## What gets reported

| Kind | When |
| --- | --- |
| `crash` | A JavaScript error closed the app, or a screen failed to draw (the person sees "Something went wrong" with Try again) |
| `error` | A JavaScript error the app carried on from |
| `unclean_exit` | The app stopped while on screen, with no crash report: usually a crash in native code, or Android killing it. Says which screen it was on. |
| `data_reset` | The saved data couldn't be read at launch, so the app started empty. The broken copy is kept on the phone under `stashcall:data:corrupt`. |
| `reading` | A booking was read (shared, picked in the trip form, or forwarded): whether a time was found, which fields, airline codes and airport codes. Never the text. |
| `reading_checked` | A trip filled in from a booking was saved: which read fields the person changed. An empty list means it was read right. |

Every report has the app version, phone model and Android/iOS version, and
a random id per install. Never names, trips, ticket text, booking
references or photos.

A crash in native code before the app's JavaScript starts (like the
WorkManager crash fixed in PR 99) still can't be reported this way; it shows
up as nothing at all. A phone bug report is still the way to find those.

## Setup (once)

1. Supabase → **SQL Editor** → **New query**, paste all of
   `supabase/reports.sql`, **Run**. Safe to run again.
2. Build as usual. Nothing else to deploy.

The SQL also sets a nightly job (`stashcall-reports-cleanup`, 03:27 UTC)
that deletes reports older than 12 months, as the privacy policy says.

## Reading them

In Supabase → **Table Editor**:

- `report_problems`: crashes and errors grouped by message, with how many
  times, on how many phones, and when last seen.
- `report_reading`: for the last 30 days, by source (share, form, email):
  bookings read, how many had a time found, how many were saved, and how
  many were saved without changes. Found ÷ read and right first time ÷
  checked are the two reading success rates.
- `problem_reports`: every report, with stack traces and details.

If the views don't appear in the Table Editor, run
`select * from report_problems;` in the SQL Editor.
