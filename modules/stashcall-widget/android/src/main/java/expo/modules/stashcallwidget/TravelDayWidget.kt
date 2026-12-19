package expo.modules.stashcallwidget

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.view.View
import android.widget.RemoteViews
import org.json.JSONObject

/**
 * The home-screen widget: on a travel day, the thing to do now and what's
 * next ("06:10 Leave home · Then 07:00 At the airport"); other days, the
 * next trip. The app writes the coming days' steps (WidgetState), and the
 * widget moves on by itself at each step's time, even with the app closed.
 */
class TravelDayWidget : AppWidgetProvider() {
  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
    render(context, manager, ids)
  }

  override fun onEnabled(context: Context) {
    refreshAll(context)
  }

  override fun onDisabled(context: Context) {
    cancelRefresh(context)
  }

  companion object {
    private const val PREFS = "stashcall_widget"
    private const val KEY = "state"
    private const val REQUEST = 7311

    fun save(context: Context, json: String) {
      context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, json).apply()
      refreshAll(context)
    }

    fun refreshAll(context: Context) {
      val manager = AppWidgetManager.getInstance(context)
      val ids = manager.getAppWidgetIds(ComponentName(context, TravelDayWidget::class.java))
      if (ids.isNotEmpty()) render(context, manager, ids) else cancelRefresh(context)
    }

    private fun load(context: Context): WidgetState? {
      val raw = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null) ?: return null
      return try {
        WidgetState.parse(JSONObject(raw))
      } catch (e: Exception) {
        null
      }
    }

    fun render(context: Context, manager: AppWidgetManager, ids: IntArray) {
      val now = System.currentTimeMillis()
      val view = WidgetState.view(load(context), now)
      val rv = RemoteViews(context.packageName, R.layout.stashcall_widget)
      rv.setTextViewText(R.id.stashcall_widget_label, view.label)
      rv.setTextViewText(R.id.stashcall_widget_title, view.title)
      setOrHide(rv, R.id.stashcall_widget_time, view.time)
      setOrHide(rv, R.id.stashcall_widget_detail, view.detail)
      setOrHide(rv, R.id.stashcall_widget_then, view.then)
      openAppOnTap(context, rv)
      for (id in ids) manager.updateAppWidget(id, rv)
      scheduleRefresh(context, view.nextChange)
    }

    private fun setOrHide(rv: RemoteViews, id: Int, text: String?) {
      if (text.isNullOrBlank()) {
        rv.setViewVisibility(id, View.GONE)
      } else {
        rv.setViewVisibility(id, View.VISIBLE)
        rv.setTextViewText(id, text)
      }
    }

    private fun openAppOnTap(context: Context, rv: RemoteViews) {
      val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
      launch.flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
      val pi = PendingIntent.getActivity(context, REQUEST, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
      rv.setOnClickPendingIntent(R.id.stashcall_widget_root, pi)
    }

    private fun refreshIntent(context: Context): PendingIntent {
      val intent = Intent(context, TravelDayWidget::class.java).setAction(AppWidgetManager.ACTION_APPWIDGET_UPDATE)
      val manager = AppWidgetManager.getInstance(context)
      intent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, manager.getAppWidgetIds(ComponentName(context, TravelDayWidget::class.java)))
      return PendingIntent.getBroadcast(context, REQUEST, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    /** Wakes the widget when the step changes. Inexact is fine: a minute or two late at worst. */
    private fun scheduleRefresh(context: Context, at: Long?) {
      val am = context.getSystemService(AlarmManager::class.java) ?: return
      val pi = refreshIntent(context)
      am.cancel(pi)
      if (at == null) return
      try {
        am.setAndAllowWhileIdle(AlarmManager.RTC, at + 5_000, pi)
      } catch (e: Exception) {
        // Too many alarms or not allowed: the half-hourly update still comes.
      }
    }

    private fun cancelRefresh(context: Context) {
      context.getSystemService(AlarmManager::class.java)?.cancel(refreshIntent(context))
    }
  }
}
