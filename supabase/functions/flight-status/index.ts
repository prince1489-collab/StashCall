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

/**
 * The best time known for one end of the flight: the actual time once
 * there is one, otherwise the later of the airline's revised time and the
 * live predicted time (they can disagree, and late is the safe side for a
 * connection or a pickup), otherwise the schedule.
 */
function best(end: Record<string, unknown> | undefined): string | undefined {
  if (!end) return undefined;
  const actual = utc(end.runwayTime);
  if (actual) return actual;
  const guesses = [utc(end.revisedTime), utc(end.predictedTime)].filter((t): t is string => !!t).sort();
  return guesses[guesses.length - 1] ?? utc(end.scheduledTime);
}

/**
 * The departure time to plan by: the actual time, else the airline's own
 * revised time, else the schedule. A live prediction alone never moves
 * anyone's plan; it only feeds likelyDeparts.
 */
function departure(end: Record<string, unknown> | undefined): string | undefined {
  if (!end) return undefined;
  return utc(end.runwayTime) ?? utc(end.revisedTime) ?? utc(end.scheduledTime);
}

/** Where the time we plan by came from: the runway, the airline, a live estimate, or the timetable. */
function basisOf(end: Record<string, unknown> | undefined, chosen: string | undefined): string | undefined {
  if (!end || !chosen) return undefined;
  if (utc(end.runwayTime) === chosen) return 'actual';
  if (utc(end.revisedTime) === chosen) return 'airline';
  if (utc(end.predictedTime) === chosen) return 'estimate';
  if (utc(end.scheduledTime) === chosen) return 'timetable';
  return undefined;
}

/** "2026-12-06 04:12Z" (AeroDataBox's lastUpdatedUtc) -> ISO instant. */
function updated(t: unknown): string | undefined {
  if (typeof t !== 'string') return undefined;
  const d = new Date(t.replace(' ', 'T'));
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

const hasLive = (end: Record<string, unknown> | undefined) => Array.isArray(end?.quality) && (end.quality as unknown[]).includes('Live');

/** "2026-12-06 08:00+05:30" -> "2026-12-06T08:00", the airport's own clock. */
function local(t: unknown): string | undefined {
  const s = (t as { local?: string } | undefined)?.local;
  const m = typeof s === 'string' ? /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/.exec(s) : null;
  return m ? `${m[1]}T${m[2]}` : undefined;
}

/** The airport, for filling in a trip from a flight number. */
function airport(a: Record<string, any> | undefined) {
  if (!a?.iata) return undefined;
  return { code: String(a.iata), city: String(a.municipalityName ?? a.shortName ?? a.name ?? a.iata), country: String(a.countryCode ?? ''), timeZone: String(a.timeZone ?? '') };
}

const MIN = 60000;
const gap = (a: string | undefined, b: string | undefined) => (a && b ? Math.round((Date.parse(a) - Date.parse(b)) / MIN) : 0);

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

async function handle(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const key = (globalThis as any).Deno.env.get('AERODATABOX_KEY');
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
  return json(pick(f));
}

/** The answer for one flight from AeroDataBox's entry for it. */
export function pick(f: Record<string, any>) {
  const scheduledDeparts = utc(f.departure?.scheduledTime);
  const scheduledLands = utc(f.arrival?.scheduledTime);
  const lands = best(f.arrival);
  const departs = departure(f.departure);
  const s = status(f.status);
  // Often there is no new departure time yet, only a live prediction or a
  // later predicted landing. Before take-off, that is a guess at leaving
  // late: sent apart from departs, so the app can say so without moving
  // anyone's plan.
  const predicted = utc(f.departure?.predictedTime);
  const late = Math.max(gap(predicted, scheduledDeparts), departs === scheduledDeparts ? gap(lands, scheduledLands) : 0);
  const likelyDeparts =
    departs === scheduledDeparts && late >= 10 && (s === 'scheduled' || s === 'delayed' || s === 'unknown') && scheduledDeparts
      ? new Date(Date.parse(scheduledDeparts) + late * MIN).toISOString()
      : undefined;
  return {
    found: true,
    status: s,
    departs,
    likelyDeparts,
    lands,
    scheduledDeparts,
    scheduledLands,
    terminal: terminal(f.departure?.terminal),
    gate: typeof f.departure?.gate === 'string' ? f.departure.gate : undefined,
    arrivalTerminal: terminal(f.arrival?.terminal),
    // How far to trust it: where each time came from, when the service last
    // heard anything about this flight, and whether it has live tracking.
    source: 'AeroDataBox',
    departsBasis: basisOf(f.departure, departs),
    landsBasis: basisOf(f.arrival, lands),
    updatedAt: updated(f.lastUpdatedUtc),
    liveFeed: hasLive(f.departure) || hasLive(f.arrival),
    // For filling in a trip from just a flight number and date.
    from: airport(f.departure?.airport),
    to: airport(f.arrival?.airport),
    departsLocal: local(f.departure?.scheduledTime),
    landsLocal: local(f.arrival?.scheduledTime),
  };
}

// Only when running on Supabase, so tests can load pick().
(globalThis as any).Deno?.serve(handle);
