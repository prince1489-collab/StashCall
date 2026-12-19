import { useEffect } from 'react';

import { useNow } from '../hooks/useNow';
import { useAppData } from '../state/AppData';
import { refreshWidget } from '../widget/refresh';
import { refreshTravelDayNotice, useTravelDayNotice } from './ongoing';

/** Keeps the travel-day notification and the home-screen widget up to date while the app is open. Draws nothing. */
export function TravelDayNotice() {
  const { data, ready } = useAppData();
  const on = useTravelDayNotice();
  const now = useNow(60_000);
  useEffect(() => {
    if (!ready) return;
    void refreshTravelDayNotice(data, now);
    refreshWidget(data, now);
  }, [data, ready, now, on]);
  return null;
}
