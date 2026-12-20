import { requireOptionalNativeModule } from 'expo';

/**
 * StashCall's home-screen widget (Android only). Null in a build without
 * it (iPhone, Expo Go, web, or a build before the widget was added).
 */
interface StashcallWidgetModule {
  /** Hands the widget its state as JSON (see WidgetState.kt). */
  setState(json: string): boolean;
}

export const StashcallWidget = requireOptionalNativeModule<StashcallWidgetModule>('StashcallWidget');
