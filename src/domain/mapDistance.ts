/**
 * Rough drive times from the map, with no traffic service: the straight-line
 * distance, stretched for roads that wind, at town, country or motorway speed, rounded
 * up to the next quarter hour. Good enough to plan a day by; people can
 * still change it on the trip.
 */
const ROAD_FACTOR = 1.6;
const LONG_ROAD_FACTOR = 1.3;

export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

export function driveMinutes(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const km = distanceKm(a, b);
  const road = km * ROAD_FACTOR;
  // Town traffic for short hops, ordinary roads up to about 60 km.
  const slow = (Math.min(road, 60) / (road < 20 ? 20 : 30)) * 60;
  // A long drive is mostly motorway: straighter, and averaging about 70 km/h.
  const fast = ((km * LONG_ROAD_FACTOR) / 70) * 60;
  return Math.max(15, Math.ceil(Math.max(slow, road > 60 ? fast : 0) / 15) * 15);
}
