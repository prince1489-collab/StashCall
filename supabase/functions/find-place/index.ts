// StashCall: finds a hotel, address or place on the map, from Google's Places API.
//
// The app sends { q: "Hotel Lakeview, Nainital", near?: { lat, lng } } and gets
// back { places: [{ name, address, lat, lng }] }, best match first. The Google
// key stays here, as the GOOGLE_ROUTES_KEY secret (the same key as drive-time,
// with "Places API (New)" allowed on it), never inside the app. Only what was
// typed in the search box is sent to Google: no names, no trip.
//
// Supabase checks the caller is signed in to StashCall before this runs.

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

type Found = { displayName?: { text?: string }; formattedAddress?: string; location?: { latitude?: number; longitude?: number } };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const key = Deno.env.get('GOOGLE_ROUTES_KEY');
  if (!key) return json({ error: 'not set up' }, 503);
  let body: { q?: unknown; near?: { lat?: unknown; lng?: unknown } };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'bad request' }, 400);
  }
  const q = typeof body.q === 'string' ? body.q.trim().slice(0, 200) : '';
  if (q.length < 3) return json({ error: 'bad request' }, 400);
  const { lat, lng } = body.near ?? {};
  const near = typeof lat === 'number' && typeof lng === 'number' && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

  const res = await fetch('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': key,
      'X-Goog-FieldMask': 'places.displayName,places.formattedAddress,places.location',
    },
    body: JSON.stringify({
      textQuery: q,
      pageSize: 5,
      ...(near && { locationBias: { circle: { center: { latitude: lat, longitude: lng }, radius: 50000 } } }),
    }),
  });
  if (!res.ok) return json({ error: `service said ${res.status}` }, 502);
  const places = ((await res.json()) as { places?: Found[] }).places ?? [];
  return json({
    places: places
      .filter((p) => typeof p.location?.latitude === 'number' && typeof p.location?.longitude === 'number')
      .map((p) => ({ name: p.displayName?.text ?? '', address: p.formattedAddress ?? '', lat: p.location!.latitude, lng: p.location!.longitude })),
  });
});
