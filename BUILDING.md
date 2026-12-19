# Building StashCall for testers

Builds run on Expo's servers (EAS). You start them from your own computer once per platform, because Apple and Google sign-in and signing keys are set up interactively the first time.

## No Node.js on your computer? Use Codespaces

On the repo page click **Code**, then **Codespaces**, then **Create codespace on main**. You get a browser-based editor with a terminal and Node.js already installed. Run every command below in that terminal, skipping the clone step. When you're done, run `git commit -am "Link Expo project" && git push` to save the project ID that `init` adds.

## One-time setup

1. Install Node.js 20 or newer (not needed in Codespaces).
2. Clone the repo and install:
   ```bash
   git clone https://github.com/prince1489-collab/StashCall.git
   cd StashCall
   npm install
   ```
3. Sign in to Expo and link the project:
   ```bash
   npx eas-cli@latest login        # Expo account: prince1489
   npx eas-cli@latest init         # creates the StashCall project on expo.dev
   ```
   `init` adds a project ID to `app.json`. Commit that change.

## Android: shareable install link (about 15 minutes)

```bash
npx eas-cli@latest build --platform android --profile preview
```

Say **yes** when asked to generate a new Android keystore. When the build finishes, Expo shows a link and QR code. Testers open it on their Android phone and install the APK. No Play Store review is needed.

## iPhone: TestFlight (about 30 minutes, plus Apple's processing)

You need an Apple Developer Program membership (paid yearly) on the Apple ID you use. In the Codespaces terminal:

```bash
git checkout main && git pull
npx eas-cli@latest build --platform ios --profile production
```

This one has to be run in the terminal yourself, not through Copilot chat, because it asks questions:

1. **Log in to your Apple account?** Yes. Enter the Apple ID email and password, then the 6-digit code Apple sends to your iPhone or Mac.
2. Pick your team if asked.
3. Say **yes** to every "Generate a new..." question (bundle ID `com.stashcall.app`, distribution certificate, provisioning profile). EAS keeps them, so later builds don't ask again.

When the build finishes (about 20 to 30 minutes), send it to TestFlight:

```bash
npx eas-cli@latest submit --platform ios --latest
```

Log in the same way. It creates the StashCall app in App Store Connect the first time. After Apple processes the upload (10 to 30 minutes):

1. Install **TestFlight** from the App Store on your iPhone.
2. In App Store Connect, open StashCall, then TestFlight, and add yourself under **Internal Testing**. The build appears in the TestFlight app straight away.
3. For other testers, create an **External** group, add their emails, and submit the build for beta review. It usually takes under a day.

The app says it uses no special encryption (`ITSAppUsesNonExemptEncryption` in app.json), so TestFlight doesn't ask about export compliance for each build.

## Later builds

Run the same `build` command again. Version numbers go up automatically.

## Builds that add native code

Some changes add Android code of StashCall's own (in `modules/`) or a library with native parts. Build those on their own, with nothing else new in the build, and open the app straight away. If it closes after the splash screen, the last native change is the cause, and it can be taken out alone.

- `modules/stashcall-alarm`: full-screen alarms.
- `modules/stashcall-widget`: the home-screen widget. After installing, long-press the home screen, tap **Widgets**, find **StashCall**, and drag the travel-day widget onto the screen.
