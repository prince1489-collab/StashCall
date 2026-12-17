package expo.modules.stashcallalarm

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject

/** One travel alarm: when it rings and what its screen says. */
data class Alarm(val id: String, val at: Long, val title: String, val body: String)

/**
 * The alarms StashCall has set, kept in SharedPreferences so they can be set
 * again after the phone restarts, and set with AlarmManager.setAlarmClock so
 * Android rings them on time even in Doze.
 */
object Alarms {
  private const val TAG = "StashcallAlarm"
  private const val PREFS = "stashcall_alarms"
  private const val KEY = "alarms"
  const val ACTION_FIRE = "expo.modules.stashcallalarm.FIRE"
  const val EXTRA_ID = "id"
  const val EXTRA_TITLE = "title"
  const val EXTRA_BODY = "body"
  /** Snoozes are asked for on the alarm screen; replacing the plan keeps them. */
  const val SNOOZE_PREFIX = "snooze:"

  fun load(ctx: Context): List<Alarm> {
    return try {
      val arr = JSONArray(ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, "[]"))
      (0 until arr.length()).map { i ->
        val o = arr.getJSONObject(i)
        Alarm(o.getString("id"), o.getLong("at"), o.optString("title", "StashCall"), o.optString("body", ""))
      }
    } catch (e: Exception) {
      Log.w(TAG, "Couldn't read saved alarms", e)
      emptyList()
    }
  }

  private fun save(ctx: Context, alarms: List<Alarm>) {
    val arr = JSONArray()
    for (a in alarms) {
      arr.put(JSONObject().put("id", a.id).put("at", a.at).put("title", a.title).put("body", a.body))
    }
    ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, arr.toString()).apply()
  }

  /** Makes the set alarms exactly `alarms` (plus any snooze still to ring). */
  fun replace(ctx: Context, alarms: List<Alarm>) {
    val now = System.currentTimeMillis()
    val wanted = alarms.filter { it.at > now }
    val snoozes = load(ctx).filter { it.id.startsWith(SNOOZE_PREFIX) && it.at > now && wanted.none { w -> w.id == it.id } }
    val keep = (wanted + snoozes).map { it.id }.toSet()
    for (old in load(ctx)) if (old.id !in keep) cancel(ctx, old)
    val all = wanted + snoozes
    for (a in all) schedule(ctx, a)
    save(ctx, all)
  }

  /** Cancels every alarm, snoozes too: full-screen alarms turned off, or notifications off. */
  fun clear(ctx: Context) {
    for (a in load(ctx)) cancel(ctx, a)
    save(ctx, emptyList())
  }

  /** Sets one more alarm, replacing any with the same id. */
  fun add(ctx: Context, alarm: Alarm) {
    val rest = load(ctx).filter { it.id != alarm.id }
    schedule(ctx, alarm)
    save(ctx, rest + alarm)
  }

  /** Forgets an alarm that has rung. */
  fun remove(ctx: Context, id: String) {
    save(ctx, load(ctx).filter { it.id != id })
  }

  /** After a restart or an app update Android has forgotten every alarm: set them again. */
  fun rescheduleAll(ctx: Context) {
    val now = System.currentTimeMillis()
    val future = load(ctx).filter { it.at > now }
    for (a in future) schedule(ctx, a)
    save(ctx, future)
  }

  private fun fireIntent(ctx: Context, a: Alarm): Intent =
    Intent(ctx, AlarmReceiver::class.java)
      .setAction(ACTION_FIRE)
      .putExtra(EXTRA_ID, a.id)
      .putExtra(EXTRA_TITLE, a.title)
      .putExtra(EXTRA_BODY, a.body)

  private fun schedule(ctx: Context, a: Alarm) {
    val am = ctx.getSystemService(AlarmManager::class.java) ?: return
    val fire = PendingIntent.getBroadcast(
      ctx, a.id.hashCode(), fireIntent(ctx, a),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    try {
      // Tapping the alarm icon in the status bar opens StashCall.
      val launch = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName)
      val show = launch?.let {
        PendingIntent.getActivity(ctx, 0, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
      }
      am.setAlarmClock(AlarmManager.AlarmClockInfo(a.at, show), fire)
    } catch (e: SecurityException) {
      // "Alarms and reminders" is off: ring as close to on time as Android allows.
      Log.w(TAG, "Exact alarms not allowed; setting an inexact one", e)
      try {
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, a.at, fire)
      } catch (e2: Exception) {
        Log.w(TAG, "Couldn't set alarm", e2)
      }
    } catch (e: Exception) {
      Log.w(TAG, "Couldn't set alarm", e)
    }
  }

  private fun cancel(ctx: Context, a: Alarm) {
    try {
      val am = ctx.getSystemService(AlarmManager::class.java) ?: return
      val fire = PendingIntent.getBroadcast(
        ctx, a.id.hashCode(), fireIntent(ctx, a),
        PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE,
      ) ?: return
      am.cancel(fire)
      fire.cancel()
    } catch (e: Exception) {
      Log.w(TAG, "Couldn't cancel alarm", e)
    }
  }
}
