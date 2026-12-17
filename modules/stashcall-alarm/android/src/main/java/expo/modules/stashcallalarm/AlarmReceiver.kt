package expo.modules.stashcallalarm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log

/** AlarmManager calls this when an alarm is due: start ringing. */
class AlarmReceiver : BroadcastReceiver() {
  override fun onReceive(ctx: Context, intent: Intent) {
    val id = intent.getStringExtra(Alarms.EXTRA_ID) ?: return
    try {
      Alarms.remove(ctx, id)
      val ring = Intent(ctx, AlarmService::class.java)
        .setAction(AlarmService.ACTION_RING)
        .putExtra(Alarms.EXTRA_ID, id)
        .putExtra(Alarms.EXTRA_TITLE, intent.getStringExtra(Alarms.EXTRA_TITLE))
        .putExtra(Alarms.EXTRA_BODY, intent.getStringExtra(Alarms.EXTRA_BODY))
      // An alarm-clock alarm may start a foreground service from the background.
      if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(ring) else ctx.startService(ring)
    } catch (e: Exception) {
      // The app's own notification for this reminder still arrives.
      Log.w("StashcallAlarm", "Couldn't start the alarm", e)
    }
  }
}

/** Sets the alarms again after the phone restarts or StashCall is updated. */
class BootReceiver : BroadcastReceiver() {
  override fun onReceive(ctx: Context, intent: Intent) {
    val action = intent.action
    if (action != Intent.ACTION_BOOT_COMPLETED && action != Intent.ACTION_MY_PACKAGE_REPLACED) return
    try {
      Alarms.rescheduleAll(ctx)
    } catch (e: Exception) {
      Log.w("StashcallAlarm", "Couldn't set alarms again", e)
    }
  }
}
