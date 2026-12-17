package expo.modules.stashcallalarm

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.util.Log

/**
 * Rings a travel alarm: plays StashCall's alarm sound on the alarm stream
 * (so it sounds when the phone is on silent or muted), vibrates, and shows
 * the alarm screen over the lock screen. Stops after Stop, Snooze, or
 * three minutes.
 */
class AlarmService : Service() {
  companion object {
    private const val TAG = "StashcallAlarm"
    const val ACTION_RING = "expo.modules.stashcallalarm.RING"
    const val ACTION_STOP = "expo.modules.stashcallalarm.STOP"
    const val ACTION_SNOOZE = "expo.modules.stashcallalarm.SNOOZE"
    /** Sent when ringing stops, so the alarm screen closes. */
    const val STOPPED = "expo.modules.stashcallalarm.STOPPED"
    private const val CHANNEL = "stashcall-ringing"
    private const val NOTIFICATION_ID = 7341
    private const val RING_FOR_MS = 3 * 60 * 1000L
    const val SNOOZE_MS = 15 * 60 * 1000L

    /** The alarm ringing now, if any. */
    @Volatile var current: Alarm? = null

    /** Stops ringing, from the alarm screen or the app. */
    fun send(ctx: Context, action: String) {
      // Nothing ringing: nothing to stop, and starting the service now could fail in the background.
      if (current == null) return
      try {
        ctx.startService(Intent(ctx, AlarmService::class.java).setAction(action))
      } catch (e: Exception) {
        Log.w(TAG, "Couldn't reach the alarm", e)
      }
    }
  }

  private val handler = Handler(Looper.getMainLooper())
  private var player: MediaPlayer? = null
  private var vibrator: Vibrator? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    when (intent?.action) {
      ACTION_RING -> {
        val alarm = Alarm(
          intent.getStringExtra(Alarms.EXTRA_ID) ?: "alarm",
          System.currentTimeMillis(),
          intent.getStringExtra(Alarms.EXTRA_TITLE) ?: "StashCall",
          intent.getStringExtra(Alarms.EXTRA_BODY) ?: "",
        )
        try {
          startInForeground(alarm)
        } catch (e: Exception) {
          Log.w(TAG, "Couldn't show the alarm", e)
          stopSelf()
          return START_NOT_STICKY
        }
        current = alarm
        startSound()
        startVibration()
        handler.removeCallbacksAndMessages(null)
        handler.postDelayed({ stopRinging() }, RING_FOR_MS)
      }
      ACTION_SNOOZE -> {
        current?.let {
          val id = Alarms.SNOOZE_PREFIX + it.id.removePrefix(Alarms.SNOOZE_PREFIX)
          Alarms.add(this, it.copy(id = id, at = System.currentTimeMillis() + SNOOZE_MS))
        }
        stopRinging()
      }
      else -> stopRinging()
    }
    return START_NOT_STICKY
  }

  private fun startInForeground(a: Alarm) {
    val nm = getSystemService(NotificationManager::class.java)
    if (Build.VERSION.SDK_INT >= 26) {
      val channel = NotificationChannel(CHANNEL, "Ringing alarm", NotificationManager.IMPORTANCE_HIGH).apply {
        description = "Shows while a travel alarm is ringing. The sound comes from the alarm itself."
        setSound(null, null)
        enableVibration(false)
        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
      }
      nm.createNotificationChannel(channel)
    }
    val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    val screen = Intent(this, AlarmActivity::class.java)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_USER_ACTION)
      .putExtra(Alarms.EXTRA_TITLE, a.title)
      .putExtra(Alarms.EXTRA_BODY, a.body)
    val full = PendingIntent.getActivity(this, 1, screen, flags)
    val stop = PendingIntent.getService(this, 2, Intent(this, AlarmService::class.java).setAction(ACTION_STOP), flags)
    val snooze = PendingIntent.getService(this, 3, Intent(this, AlarmService::class.java).setAction(ACTION_SNOOZE), flags)

    @Suppress("DEPRECATION")
    val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else Notification.Builder(this).setPriority(Notification.PRIORITY_MAX)
    val icon = resources.getIdentifier("notification_icon", "drawable", packageName).takeIf { it != 0 } ?: applicationInfo.icon
    val notification = builder
      .setSmallIcon(icon)
      .setContentTitle(a.title)
      .setContentText(a.body)
      .setStyle(Notification.BigTextStyle().bigText(a.body))
      .setCategory(Notification.CATEGORY_ALARM)
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .setOngoing(true)
      .setFullScreenIntent(full, true)
      .setContentIntent(full)
      .addAction(Notification.Action.Builder(null as Icon?, "Stop", stop).build())
      .addAction(Notification.Action.Builder(null as Icon?, "Snooze 15 min", snooze).build())
      .build()
    if (Build.VERSION.SDK_INT >= 29) {
      startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
    } else {
      startForeground(NOTIFICATION_ID, notification)
    }
  }

  private val alarmAudio: AudioAttributes
    get() = AudioAttributes.Builder()
      .setUsage(AudioAttributes.USAGE_ALARM)
      .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
      .build()

  private fun startSound() {
    stopSound()
    try {
      // The same sound as the alarm notifications (res/raw/stashcall_alarm.wav).
      val raw = resources.getIdentifier("stashcall_alarm", "raw", packageName)
      val uri = if (raw != 0) Uri.parse("android.resource://$packageName/$raw") else RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
      player = MediaPlayer().apply {
        setAudioAttributes(alarmAudio)
        setDataSource(this@AlarmService, uri)
        isLooping = true
        prepare()
        start()
      }
    } catch (e: Exception) {
      Log.w(TAG, "Couldn't play the alarm sound", e)
    }
  }

  private fun stopSound() {
    try {
      player?.stop()
    } catch (_: Exception) {
    }
    player?.release()
    player = null
  }

  @Suppress("DEPRECATION")
  private fun startVibration() {
    try {
      val v = if (Build.VERSION.SDK_INT >= 31) {
        getSystemService(VibratorManager::class.java)?.defaultVibrator
      } else {
        getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
      } ?: return
      vibrator = v
      val pattern = longArrayOf(0, 800, 400, 800, 400)
      if (Build.VERSION.SDK_INT >= 26) v.vibrate(VibrationEffect.createWaveform(pattern, 0), alarmAudio) else v.vibrate(pattern, 0)
    } catch (e: Exception) {
      Log.w(TAG, "Couldn't vibrate", e)
    }
  }

  private fun stopRinging() {
    handler.removeCallbacksAndMessages(null)
    stopSound()
    vibrator?.cancel()
    vibrator = null
    current = null
    try {
      sendBroadcast(Intent(STOPPED).setPackage(packageName))
    } catch (_: Exception) {
    }
    stopForeground(STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  override fun onDestroy() {
    handler.removeCallbacksAndMessages(null)
    stopSound()
    vibrator?.cancel()
    current = null
    super.onDestroy()
  }
}
