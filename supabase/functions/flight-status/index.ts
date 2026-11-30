// StashCall: live status of one flight, from AeroDataBox (via RapidAPI).
//
// The app sends { flight: "6E2008", date: "2026-12-06", from?: "UDR" } and
// gets back the departure and landing times the airline expects now, as
// UTC instants, plus status, terminal and gate. The RapidAPI key stays here,
// as the AERODATABOX_KEY secret, never inside the app.
//
// Supabase checks the caller is signed in to StashCall before this runs.

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

/** "2026-12-06 04:35Z" -> "2026-12-06T04:35:00.000Z". */
function utc(t: unknown): string | undefined {
  const s = (t as { utc?: string } | undefined)?.utc;
  if (!s) return undefined;
  const d = new Date(s.replace(' ', 'T'));
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

/** The best time known for one end of the flight: actual, then revised, then predicted. */
function best(end: Record<string, unknown> | undefined): string | undefined {
  if (!end) return undefined;
  return utc(end.runwayTime) ?? utc(end.revisedTime) ?? utc(end.predictedTime) ?? utc(end.scheduledTime);
}

const terminal = (t: unknown) => (typeof t === 'string' && t.trim() ? (/^\d+[A-Z]?$/i.test(t.trim()) ? `T${t.trim()}` : t.trim()) : undefined);

function status(s: unknown): string {
  switch (String(s ?? '').toLowerCase()) {
    case 'expected':
    case 'checkin':
      return 'scheduled';
    case 'delayed':
      return 'delayed';
    case 'boarding':
    case 'gateclosed':
      return 'boarding';
    case 'departed':
    case 'enroute':
    case 'approaching':
      return 'departed';
    case 'arrived':
      return 'landed';
    case 'canceled':
    case 'cancelled':
      return 'cancelled';
    case 'diverted':
      return 'diverted';
    default:
      return 'unknown';
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const key = Deno.env.get('AERODATABOX_KEY');
  if (!key) return json({ error: 'not set up' }, 503);
  let body: { flight?: string; date?: string; from?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'bad request' }, 400);
  }
  const flight = String(body.flight ?? '').replace(/\s+/g, '').toUpperCase();
  const date = String(body.date ?? '');
  if (!/^[A-Z0-9]{2}\d{1,4}$/.test(flight) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return json({ error: 'bad request' }, 400);

  const url = `https://aerodatabox.p.rapidapi.com/flights/number/${flight}/${date}?withAircraftImage=false&withLocation=false&dateLocalRole=Departure`;
  const res = await fetch(url, { headers: { 'X-RapidAPI-Key': key, 'X-RapidAPI-Host': 'aerodatabox.p.rapidapi.com' } });
  if (res.status === 204 || res.status === 404) return json({ found: false });
  if (!res.ok) return json({ error: `service said ${res.status}` }, 502);
  const list = (await res.json()) as Record<string, any>[];
  if (!Array.isArray(list) || list.length === 0) return json({ found: false });
  // A flight number can fly several legs a day: take the one from our airport.
  const from = String(body.from ?? '').toUpperCase();
  const f = list.find((x) => x?.departure?.airport?.iata === from) ?? list[0];
  return json({
    found: true,
    status: status(f.status),
    departs: best(f.departure),
    lands: best(f.arrival),
    scheduledDeparts: utc(f.departure?.scheduledTime),
    scheduledLands: utc(f.arrival?.scheduledTime),
    terminal: terminal(f.departure?.terminal),
    gate: typeof f.departure?.gate === 'string' ? f.departure.gate : undefined,
    arrivalTerminal: terminal(f.arrival?.terminal),
  });
});
