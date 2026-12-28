import { useEffect, useRef } from 'react';

import { roadDrives } from '../domain/driveTime';
import { replaceOldEstimates } from '../domain/oldEstimates';
import { useAppData } from '../state/AppData';
import { fetchDriveSoon } from './api';

type Point = { lat: number; lng: number };

/**
 * Puts right the far too long drive times older versions saved on trips, by
 * road where that can be looked up. Offline, a drive after landing takes the
 * better estimate; one to catch a flight waits until it can be looked up, as
 * leaving later has to be sure. Each drive is tried once each time the app runs.
 */
export function OldEstimates() {
  const { data, ready, update } = useAppData();
  const tried = useRef(new Set<string>());
  useEffect(() => {
    if (!ready) return;
    const wanted: [Point, Point][] = [];
    replaceOldEstimates(data, (a, b, way) => {
      const key = `${way}:${a.lat},${a.lng}>${b.lat},${b.lng}`;
      if (!tried.current.has(key)) wanted.push([a, b]);
      tried.current.add(key);
      return undefined;
    });
    if (wanted.length === 0) return;
    roadDrives((drive) => wanted.forEach(([a, b]) => drive(a, b)), fetchDriveSoon)
      .then((road) => update((d) => replaceOldEstimates(d, (a, b, way) => (way === 'onward' || road.looked === road.asked ? road.drive(a, b) : undefined))))
      .catch(() => {});
  }, [ready, data, update]);
  return null;
}
