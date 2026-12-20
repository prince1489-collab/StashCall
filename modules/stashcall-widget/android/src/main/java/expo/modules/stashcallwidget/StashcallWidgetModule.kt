package expo.modules.stashcallwidget

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** What the app sees: hand the widget the coming travel days. */
class StashcallWidgetModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("StashcallWidget")

    // The state as a JSON string (see WidgetState). Returns whether it was saved.
    // No early return: Expo's Function infers its result type from the body.
    Function("setState") { json: String ->
      val ctx = appContext.reactContext
      if (ctx != null) TravelDayWidget.save(ctx, json)
      ctx != null
    }
  }
}
