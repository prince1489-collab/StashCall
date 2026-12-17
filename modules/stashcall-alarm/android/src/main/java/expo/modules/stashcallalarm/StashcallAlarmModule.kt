package expo.modules.stashcallalarm

import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** What the app sees: set the travel alarms, stop one, and check the phone will ring. */
class StashcallAlarmModule : Module() {
  private val context: Context?
    get() = appContext.reactContext

  override fun definition() = ModuleDefinition {
    Name("StashcallAlarm")

    // [{ id, at (ms since 1970), title, body }]: replaces every alarm set before, keeping snoozes.
    // Each function returns whether it could act, and never uses an early return: Expo's
    // Function infers its result type from the body, and a bare return@Function breaks that.
    Function("setAlarms") { alarms: List<Map<String, Any?>> ->
      val ctx = context
      if (ctx != null) Alarms.replace(ctx, alarms.mapNotNull { toAlarm(it) })
      ctx != null
    }

    Function("clearAlarms") {
      val ctx = context
      if (ctx != null) Alarms.clear(ctx)
      ctx != null
    }

    Function("addAlarm") { alarm: Map<String, Any?> ->
      val ctx = context
      val a = toAlarm(alarm)
      if (ctx != null && a != null) Alarms.add(ctx, a)
      ctx != null && a != null
    }

    Function("stop") {
      val ctx = context
      if (ctx != null) AlarmService.send(ctx, AlarmService.ACTION_STOP)
      ctx != null
    }

    Function("isRinging") {
      AlarmService.current != null
    }

    // Android 14+ lets people (or Google Play) turn off full-screen alarms.
    Function("canUseFullScreen") {
      val ctx = context
      if (ctx != null && Build.VERSION.SDK_INT >= 34) {
        ctx.getSystemService(NotificationManager::class.java)?.canUseFullScreenIntent() ?: true
      } else {
        true
      }
    }

    Function("openFullScreenSettings") {
      val ctx = context
      if (ctx != null) openFullScreenSettings(ctx)
      ctx != null
    }

    // The alarm volume: at 0 nothing rings, whatever StashCall does.
    Function("alarmVolume") {
      val am = context?.getSystemService(AudioManager::class.java)
      mapOf(
        "volume" to (am?.getStreamVolume(AudioManager.STREAM_ALARM) ?: -1),
        "max" to (am?.getStreamMaxVolume(AudioManager.STREAM_ALARM) ?: -1),
      )
    }
  }

  private fun openFullScreenSettings(ctx: Context) {
    val details = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${ctx.packageName}"))
    val intent = if (Build.VERSION.SDK_INT >= 34) {
      Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:${ctx.packageName}"))
    } else {
      details
    }
    try {
      ctx.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (_: Exception) {
      try {
        ctx.startActivity(details.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      } catch (_: Exception) {
      }
    }
  }

  private fun toAlarm(m: Map<String, Any?>): Alarm? {
    val id = m["id"] as? String ?: return null
    val at = (m["at"] as? Number)?.toLong() ?: return null
    return Alarm(id, at, m["title"] as? String ?: "StashCall", m["body"] as? String ?: "")
  }
}
