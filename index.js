// Background flight and traffic checks (src/live/task.ts) must be defined
// before the app starts, even when the phone starts StashCall only to run
// them. Loaded in a try: if anything about them fails, the app still opens,
// with checks while it's open as before.
try {
  require('./src/live/task');
} catch {
  // Carry on without background checks.
}
require('expo-router/entry');
