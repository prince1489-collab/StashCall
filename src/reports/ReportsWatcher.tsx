import { usePathname } from 'expo-router';
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import { checkLastRun, flush, noteSession } from './reports';

/**
 * Keeps note of whether the app is on screen, and which screen, so a run
 * that ends while on screen can be reported next time. Sends waiting
 * reports whenever the app comes back. Renders nothing.
 */
export function ReportsWatcher() {
  const pathname = usePathname();
  const screen = useRef(pathname);
  screen.current = pathname;

  useEffect(() => {
    void checkLastRun();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void noteSession('active', screen.current);
        void flush();
      } else if (state === 'background') {
        void noteSession('background', screen.current);
      }
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (AppState.currentState === 'active') void noteSession('active', pathname);
  }, [pathname]);

  return null;
}
