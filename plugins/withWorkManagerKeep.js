// Keeps WorkManager's database class through Android's code shrinker (R8).
//
// expo-background-task runs on WorkManager, which opens its Room database
// at app start by creating androidx.work.impl.WorkDatabase_Impl through
// reflection. In our release builds R8 removed that constructor, and the
// app closed straight after the splash screen with
// "NoSuchMethodException: androidx.work.impl.WorkDatabase_Impl.<init> []"
// (seen in a bug report on 17 Dec 2026, and the same on 1 Dec).
const fs = require('fs');
const path = require('path');
const { withDangerousMod } = require('expo/config-plugins');

const MARK = '# StashCall: keep WorkManager and Room databases';
const RULES = `
${MARK}
-keep class * extends androidx.room.RoomDatabase { <init>(); }
-keep class androidx.work.impl.WorkDatabase_Impl { <init>(); }
-keep class androidx.work.impl.** { *; }
`;

module.exports = function withWorkManagerKeep(config) {
  return withDangerousMod(config, [
    'android',
    async (cfg) => {
      const file = path.join(cfg.modRequest.platformProjectRoot, 'app', 'proguard-rules.pro');
      const had = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
      if (!had.includes(MARK)) fs.writeFileSync(file, had + RULES);
      return cfg;
    },
  ]);
};
