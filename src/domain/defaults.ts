/** Default assumptions. Each is shown to the user and editable per trip. */
export const DEFAULTS = {
  bufferMinutesInternational: 180,
  bufferMinutesDomestic: 120,
  travelMinutes: 60,
  getReadyMinutes: 60,
  /** With small children going: nappies, breakfast, shoes, coats. */
  getReadyMinutesWithChildren: 90,
  packTime: '20:00',
  sweepMinutesBefore: 60,
  /** Final "check your items" nudge before leaving home. */
  leaveCheckMinutesBefore: 10,
} as const;

/**
 * A new trip with children going gets longer to get ready, unless the
 * getting-ready time was already changed by hand.
 */
export function withChildrenTime<T extends { getReadyMinutes: number }>(leg: T | undefined, children: boolean): T | undefined {
  if (!leg || !children || leg.getReadyMinutes !== DEFAULTS.getReadyMinutes) return leg;
  return { ...leg, getReadyMinutes: DEFAULTS.getReadyMinutesWithChildren };
}
