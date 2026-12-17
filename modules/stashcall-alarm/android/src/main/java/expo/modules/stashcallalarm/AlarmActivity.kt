package expo.modules.stashcallalarm

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.text.TextUtils
import android.view.Gravity
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

/** The alarm screen, shown over the lock screen while a travel alarm rings. */
class AlarmActivity : Activity() {
  private val stopped = object : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
      finish()
    }
  }
  private var listening = false

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    if (Build.VERSION.SDK_INT >= 27) {
      setShowWhenLocked(true)
      setTurnScreenOn(true)
    } else {
      @Suppress("DEPRECATION")
      window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
    }
    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    setContentView(layout(intent.getStringExtra(Alarms.EXTRA_TITLE) ?: "StashCall", intent.getStringExtra(Alarms.EXTRA_BODY) ?: ""))
    try {
      val filter = IntentFilter(AlarmService.STOPPED)
      if (Build.VERSION.SDK_INT >= 33) registerReceiver(stopped, filter, Context.RECEIVER_NOT_EXPORTED) else registerReceiver(stopped, filter)
      listening = true
    } catch (_: Exception) {
    }
    // Opened from the notification after the alarm already stopped.
    if (AlarmService.current == null) finish()
  }

  override fun onDestroy() {
    if (listening) {
      try {
        unregisterReceiver(stopped)
      } catch (_: Exception) {
      }
    }
    super.onDestroy()
  }

  private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

  private fun layout(title: String, body: String): LinearLayout {
    val navy = Color.parseColor("#1B2A41")
    val amber = Color.parseColor("#E9A23B")
    val linen = Color.parseColor("#F4EEE2")
    val root = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER
      setBackgroundColor(navy)
      setPadding(dp(28), dp(48), dp(28), dp(48))
    }
    root.addView(TextView(this).apply {
      text = title
      setTextColor(Color.WHITE)
      textSize = 30f
      typeface = Typeface.DEFAULT_BOLD
      gravity = Gravity.CENTER
    })
    root.addView(TextView(this).apply {
      text = body
      setTextColor(linen)
      textSize = 18f
      gravity = Gravity.CENTER
      maxLines = 8
      ellipsize = TextUtils.TruncateAt.END
      setPadding(0, dp(16), 0, dp(32))
    })
    root.addView(button("Stop", amber, navy) {
      AlarmService.send(this, AlarmService.ACTION_STOP)
      finish()
    })
    root.addView(button("Snooze 15 min", Color.TRANSPARENT, Color.WHITE) {
      AlarmService.send(this, AlarmService.ACTION_SNOOZE)
      finish()
    })
    root.addView(button("Stop and open StashCall", Color.TRANSPARENT, linen) {
      AlarmService.send(this, AlarmService.ACTION_STOP)
      packageManager.getLaunchIntentForPackage(packageName)?.let { startActivity(it) }
      finish()
    })
    return root
  }

  private fun button(label: String, fill: Int, text: Int, onTap: () -> Unit): Button =
    Button(this).apply {
      this.text = label
      isAllCaps = false
      textSize = 20f
      setTextColor(text)
      background = GradientDrawable().apply {
        cornerRadius = dp(16).toFloat()
        setColor(fill)
        if (fill == Color.TRANSPARENT) setStroke(dp(1), text)
      }
      layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(60)).apply { topMargin = dp(14) }
      setOnClickListener { onTap() }
    }
}
