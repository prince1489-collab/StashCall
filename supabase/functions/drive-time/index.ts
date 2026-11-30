// StashCall: how long a drive takes with live traffic, from Google's Routes API.
//
// The app sends { from: { lat, lng }, to: { lat, lng } } and gets back
// { seconds } for leaving now. The Google key stays here, as the
// GOOGLE_ROUTES_KEY secret, never inside the app. Only the two points are
// sent to Google: no names, no flight details.
//
// Supabase checks the caller is signed in to StashCall before this runs.

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

type Point = { lat?: unknown; lng?: unknown };
const ok = (p: Point | undefined) =>
  !!p && typeof p.lat === 'number' && typeof p.lng === 'number' && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180;
const where = (p: Point) => ({ location: { latLng: { latitude: p.lat, longitude: p.lng } } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const key = Deno.env.get('GOOGLE_ROUTES_KEY');
  if (!key) return json({ error: 'not set up' }, 503);
  let body: { from?: Point; to?: Point };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'bad request' }, 400);
  }
  if (!ok(body.from) || !ok(body.to)) return json({ error: 'bad request' }, 400);

  const res = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'routes.duration,routes.staticDuration' },
    body: JSON.stringify({ origin: where(body.from!), destination: where(body.to!), travelMode: 'DRIVE', routingPreference: 'TRAFFIC_AWARE' }),
  });
  if (!res.ok) return json({ error: `service said ${res.status}` }, 502);
  const route = ((await res.json()) as { routes?: { duration?: string; staticDuration?: string }[] }).routes?.[0];
  const seconds = Number(String(route?.duration ?? '').replace(/s$/, ''));
  if (!Number.isFinite(seconds) || seconds <= 0) return json({ found: false });
  return json({ found: true, seconds, withoutTraffic: Number(String(route?.staticDuration ?? '').replace(/s$/, '')) || undefined });
});
