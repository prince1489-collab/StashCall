import { Platform } from 'react-native';

import { StashcallWidget } from '../../modules/stashcall-widget';
import { widgetState } from '../domain/dayStatus';
import { reportError } from '../reports/reports';
import type { AppData } from '../storage/store';

/** True in a build that has the home-screen widget (Android, not Expo Go). */
export const HAS_WIDGET = Platform.OS === 'android' && !!StashcallWidget;

let last: string | undefined;

/**
 * Hands the widget the coming travel days. Only when they change, and
 * never throws: a widget problem must not get in the way of anything else.
 */
export function refreshWidget(data: Pick<AppData, 'trips' | 'meId' | 'traffic'>, now = new Date()): void {
  if (!HAS_WIDGET) return;
  try {
    const json = JSON.stringify(widgetState(data, now));
    if (json === last) return;
    StashcallWidget?.setState(json);
    last = json;
  } catch (e) {
    reportError('widget', e);
  }
}
