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
    Function("setAlarms") { alarms: List<Map<String, Any?>> ->
      val ctx = context ?: return@Function
      Alarms.replace(ctx, alarms.mapNotNull { toAlarm(it) })
    }

    Function("clearAlarms") {
      val ctx = context ?: return@Function
      Alarms.clear(ctx)
    }

    Function("addAlarm") { alarm: Map<String, Any?> ->
      val ctx = context ?: return@Function
      toAlarm(alarm)?.let { Alarms.add(ctx, it) }
    }

    Function("stop") {
      val ctx = context ?: return@Function
      AlarmService.send(ctx, AlarmService.ACTION_STOP)
    }

    Function("isRinging") {
      AlarmService.current != null
    }

    // Android 14+ lets people (or Google Play) turn off full-screen alarms.
    Function("canUseFullScreen") {
      val ctx = context ?: return@Function true
      if (Build.VERSION.SDK_INT >= 34) {
        ctx.getSystemService(NotificationManager::class.java)?.canUseFullScreenIntent() ?: true
      } else {
        true
      }
    }

    Function("openFullScreenSettings") {
      val ctx = context ?: return@Function
      val intent = if (Build.VERSION.SDK_INT >= 34) {
        Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:${ctx.packageName}"))
      } else {
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${ctx.packageName}"))
      }
      try {
        ctx.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      } catch (_: Exception) {
        ctx.startActivity(
          Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${ctx.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
      }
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

  private fun toAlarm(m: Map<String, Any?>): Alarm? {
    val id = m["id"] as? String ?: return null
    val at = (m["at"] as? Number)?.toLong() ?: return null
    return Alarm(id, at, m["title"] as? String ?: "StashCall", m["body"] as? String ?: "")
  }
}
