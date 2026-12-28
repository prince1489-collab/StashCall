# Live flight status and traffic: one-time setup

StashCall checks live flight status and road traffic through two small
functions on the Supabase server, so the keys never sit inside the app.
Until both are set up, the app works exactly as before.

You need three things: a flight-status key, a traffic key, and the two
functions on Supabase. Never paste a key into a chat; it only goes into
Supabase's Secrets page (step 3).

## 1. Flight status: AeroDataBox (free Basic plan)

1. Go to rapidapi.com and sign up (Google sign-in is fine).
2. Search for **AeroDataBox**, open it, then **Pricing**, and subscribe to
   **Basic** (free).
3. Open its **Endpoints** tab. The code sample on the right shows
   `X-RapidAPI-Key: ...`. That long value is your key. Keep the tab open
   for step 3.

StashCall checks each flight about ten times: a few times the day before,
more often in the last two hours and while it's in the air. A trip like the
wedding uses well under a hundred checks.

## 2. Traffic: Google Routes API

1. Go to console.cloud.google.com and create a project called StashCall.
2. Google asks for a billing account before it turns the API on. The
   monthly free usage covers far more than StashCall makes. To be safe,
   open **Billing → Budgets & alerts** and set a small budget, like ₹200,
   with an email alert.
3. Open **APIs & Services → Library**, search **Routes API**, and press
   **Enable**.
4. Open **APIs & Services → Credentials → Create credentials → API key**.
   Then edit the key, and under **API restrictions** pick **Restrict key →
   Routes API**. Copy the key.

Only two map points go to Google for each check (home or hotel, and the
airport), with no names or flight details.

## 3. The three functions on Supabase

In the Supabase dashboard, open the StashCall project.

1. Go to **Edge Functions → Secrets** and add these two:
   - `AERODATABOX_KEY`: the RapidAPI key from step 1
   - `GOOGLE_ROUTES_KEY`: the Google key from step 2
2. Go to **Edge Functions → Deploy a new function → Via editor**.
   - Name it `flight-status`.
   - Replace the sample code with everything in
     `supabase/functions/flight-status/index.ts` from GitHub, and press
     **Deploy**.
3. Do the same again for `drive-time`, with
   `supabase/functions/drive-time/index.ts`.
4. And once more for `find-place`, with
   `supabase/functions/find-place/index.ts`. It looks up a hotel or address
   for its map pin, with the same Google key: in the Google Cloud console,
   enable **Places API (New)** for the project and add it to the key's list
   of allowed APIs. Until then, pins still work by pasting a Google Maps link.
5. Leave **Verify JWT** on (the default), so only StashCall phones can
   use them.

## 4. The build

Run `npm install` after `git pull`, then build as usual. Both phones need
the new build.

## What it does

- **Flight delays.** From a day before each flight until it lands. A late
  flight moves its departure, the wake-up and leave-home reminders (keeping
  15 minutes spare in case it's brought forward), the landing and the ride.
  Delays, cancellations, and gate and terminal changes are told on every
  phone of the people on the trip.
- **Connections.** When someone lands before a connection, their family is
  told how long they have to make the next flight. If a delay leaves less
  than 45 minutes (75 when changing terminal), everyone is warned.
- **Traffic.** From three hours before leaving for the airport, the drive is
  checked with live traffic: from home on the way out, from the hotel on the
  way back. If it's ten minutes or more slower than planned, the leave
  reminder moves earlier and you're told the new time. It needs the home pin
  (Settings → Home) and the hotel pin on the trip, and a pin for the airport.

Checks run every five minutes while StashCall is open, and each time you
come back to it. When it's closed, Android runs them about every fifteen
minutes when it allows, which is less often on battery saver. If a phone
has battery optimisation set to "Restricted" for StashCall, background
checks may not run: set it to "Optimised" or "Unrestricted" in the app's
battery settings.

Background checks need the `expo-background-task` and `expo-task-manager`
packages, so run `npm install` after `git pull` before building. They are
loaded so that a problem with them can't stop the app opening (see
`index.js`).

## Updating the flight-status function

When `supabase/functions/flight-status/index.ts` changes (as it did for "honest live status": source, how fresh and timetable-only), redeploy it:

1. Supabase → **Edge Functions → flight-status → Code**.
2. Select everything in the editor and delete it.
3. Open `supabase/functions/flight-status/index.ts` on GitHub (main branch), press **Copy raw file**, and paste it in.
4. Press **Deploy**. Leave **Verify JWT** as it was (on).

Until it's redeployed the app still works; the Live line just doesn't say where times came from or how fresh they are.

## Approving who joins your family (one-time)

An invite code lets someone ask to join. A phone already in the family approves or declines, and can take a phone out again.

1. Supabase → **SQL Editor** → **New query**.
2. Paste the whole of `supabase/family.sql` and press **Run**. It's safe to run again. Run `schema.sql` and `follow.sql` first on a new project, and run this file again whenever `schema.sql` is run again.

From then on, nobody gets in without a yes. Phones already in the family carry on as they are. Builds from before this can't ask: they show "Update StashCall, then use your code again."

## Following a trip (one-time)

Lets someone follow a trip with a code, without joining the family: for whoever collects you from the airport.

1. Supabase → **SQL Editor** → **New query**.
2. Paste the whole of `supabase/follow.sql` and press **Run**. It's safe to run again.

Nothing else: the follower's phone uses the flight-status and drive-time functions already set up above. Following only works on builds with "Let someone follow this trip" on the trip screen.
