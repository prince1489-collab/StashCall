package expo.modules.stashcallwidget

import org.json.JSONObject

/**
 * What the app hands the widget, as JSON:
 * { "graceMinutes": 30,
 *   "days": [{ "label": "Travel day · Paris", "from": ms, "to": ms,
 *              "steps": [{ "title": "Leave home", "time": "06:10", "at": ms, "detail": "…" }] }],
 *   "idle": { "title": "Paris", "text": "Next: Wake up, Fri 27 Nov",
 *             "next": [{ "title": "Wake up", "at": ms, "when": "Fri 27 Nov" }] } }
 * Kept free of Android classes other than org.json, so it can be checked on its own.
 */
data class WidgetStep(val title: String, val time: String, val at: Long, val detail: String?)

data class WidgetDay(val label: String, val from: Long, val to: Long, val steps: List<WidgetStep>)

data class WidgetView(
  val label: String,
  val time: String?,
  val title: String,
  val detail: String?,
  val then: String?,
  /** When the widget should look again, if anything changes later. */
  val nextChange: Long?,
)

/** The first step of a travel day still to come, for the line between days. */
data class WidgetNext(val title: String, val at: Long, val whenText: String)

data class WidgetState(
  val graceMs: Long,
  val days: List<WidgetDay>,
  val idleTitle: String?,
  val idleText: String?,
  val idleNext: List<WidgetNext> = emptyList(),
) {
  companion object {
    fun parse(o: JSONObject): WidgetState {
      val days = mutableListOf<WidgetDay>()
      val arr = o.optJSONArray("days")
      if (arr != null) {
        for (i in 0 until arr.length()) {
          val d = arr.optJSONObject(i) ?: continue
          val steps = mutableListOf<WidgetStep>()
          val sa = d.optJSONArray("steps")
          if (sa != null) {
            for (j in 0 until sa.length()) {
              val s = sa.optJSONObject(j) ?: continue
              val detail = s.optString("detail", "")
              steps.add(WidgetStep(s.optString("title"), s.optString("time"), s.optLong("at"), if (detail.isEmpty()) null else detail))
            }
          }
          days.add(WidgetDay(d.optString("label", "Travel day"), d.optLong("from"), d.optLong("to"), steps.sortedBy { it.at }))
        }
      }
      val idle = o.optJSONObject("idle")
      val next = mutableListOf<WidgetNext>()
      val na = idle?.optJSONArray("next")
      if (na != null) {
        for (i in 0 until na.length()) {
          val n = na.optJSONObject(i) ?: continue
          next.add(WidgetNext(n.optString("title"), n.optLong("at"), n.optString("when")))
        }
      }
      return WidgetState(
        o.optLong("graceMinutes", 30) * 60_000,
        days.sortedBy { it.from },
        idle?.optString("title")?.ifEmpty { null },
        idle?.optString("text")?.ifEmpty { null },
        next.sortedBy { it.at },
      )
    }

    /** What to show at `now`, and when to look again. */
    fun view(state: WidgetState?, now: Long): WidgetView {
      if (state == null) return WidgetView("StashCall", null, "Open StashCall to set up", null, null, null)
      // Days can overlap (a hotel checkout and the flight home on one day):
      // every day open now counts, its steps merged in time order.
      val open = state.days.filter { now >= it.from && now <= it.to }
      val left = open.flatMap { it.steps }.sortedBy { it.at }.filter { it.at + state.graceMs >= now }
      // Every moment the picture can change: a day starting or ending, a step passing.
      val changes =
        state.days.flatMap { d -> listOf(d.from, d.to) + d.steps.map { it.at + state.graceMs } } + state.idleNext.map { it.at }
      val nextChange = changes.filter { it > now }.minOrNull()
      if (open.isNotEmpty() && left.isNotEmpty()) {
        val s = left[0]
        val then = left.getOrNull(1)?.let { "Then ${it.time} ${it.title}" } ?: "Last step of the day"
        return WidgetView(open[0].label, s.time, s.title, s.detail, then, nextChange)
      }
      // Between days: the next day still to come, worked out here so it
      // stays right even if the app doesn't run again.
      if (state.idleNext.isNotEmpty()) {
        val n = state.idleNext.firstOrNull { it.at >= now }
        return if (n != null) {
          WidgetView("StashCall", null, state.idleTitle ?: "Next trip", "Next: ${n.title}, ${n.whenText}", null, nextChange)
        } else {
          WidgetView("StashCall", null, "No trips coming up", "Add one in StashCall", null, nextChange)
        }
      }
      return WidgetView("StashCall", null, state.idleTitle ?: "No travel today", state.idleText, null, nextChange)
    }
  }
}
