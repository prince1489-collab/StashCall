// StashCall: the AI helper for booking emails the app's own reader can't follow.
//
// The app sends { text } (a forwarded email's words and its PDFs' text),
// only after its own rules found no flight or hotel in them. Claude reads
// the text and sends back the flights and hotel stays it finds, in the same
// shape the inbound-email function stores marked-up bookings in, so the app
// fills in the trip form the same way. The person still checks the form
// before anything is saved.
//
// The Anthropic API key stays here, as the ANTHROPIC_API_KEY secret, never
// inside the app. Supabase checks the caller is signed in; this function
// also checks they belong to a household, so a stranger with the app's
// public key can't run up the bill.

import Anthropic from 'npm:@anthropic-ai/sdk@1.21.0';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const env = (name: string): string | undefined => (globalThis as any).Deno?.env.get(name);

/** Longest text sent on: a long airline email with its PDF is well under this. */
export const MAX_TEXT = 40000;

export const MODEL = 'claude-opus-5-5';

const PROMPT = `You read travel booking emails and e-tickets for a travel app, StashCall.
The text below was forwarded by the traveller. Find every flight and every hotel stay in it.

Rules:
- Times are the local wall-clock time printed for that airport or hotel, written "YYYY-MM-DDTHH:MM", with no time zone.
- A flight's departs is when the plane leaves, never the boarding time, gate closing time, check-in time or the date the booking was made.
- from and to are 3-letter IATA airport codes. Use the code printed in the text; if only a city or airport name is printed, give its main airport code.
- terminal is the departure terminal as printed, like "1" or "T2", or null.
- Give each flight once, even if several passengers are listed.
- For a hotel, give its name and the checkout date and time. If no checkout time is printed, use 11:00.
- Use null for anything the text doesn't say. Never guess a date or time that isn't in the text.
- If there is no flight or hotel booking in the text, return empty lists.`;

const nullable = (type: string) => ({ type: [type, 'null'] });

/** What Claude must send back. */
export const SCHEMA = {
  type: 'object',
  properties: {
    flights: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          flightNumber: nullable('string'),
          from: nullable('string'),
          to: nullable('string'),
          departs: nullable('string'),
          arrives: nullable('string'),
          terminal: nullable('string'),
          reference: nullable('string'),
        },
        required: ['flightNumber', 'from', 'to', 'departs', 'arrives', 'terminal', 'reference'],
        additionalProperties: false,
      },
    },
    hotels: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: nullable('string'),
          checkin: nullable('string'),
          checkout: nullable('string'),
          reference: nullable('string'),
        },
        required: ['name', 'checkin', 'checkout', 'reference'],
        additionalProperties: false,
      },
    },
  },
  required: ['flights', 'hotels'],
  additionalProperties: false,
};

/** Same shape as the app's Booking (src/domain/reservations.ts). */
export type Booking =
  | { kind: 'flight'; flightNumber?: string; from?: string; to?: string; departs?: string; arrives?: string; terminal?: string; reference?: string }
  | { kind: 'hotel'; name?: string; checkin?: string; checkout?: string; reference?: string };

const TIME = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/;

/** A string Claude gave, trimmed and capped, or undefined. */
function text(v: unknown, max = 60): string | undefined {
  return typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : undefined;
}

function time(v: unknown): string | undefined {
  const s = text(v);
  return s && TIME.test(s) ? s : undefined;
}

/** Claude's answer as bookings, dropping anything malformed. */
export function toBookings(answer: unknown): Booking[] {
  const a = (answer ?? {}) as { flights?: unknown[]; hotels?: unknown[] };
  const out: Booking[] = [];
  for (const f of Array.isArray(a.flights) ? a.flights : []) {
    const r = (f ?? {}) as Record<string, unknown>;
    const departs = time(r.departs);
    if (!departs) continue;
    const code = (v: unknown) => {
      const s = text(v);
      return s && /^[A-Za-z]{3}$/.test(s) ? s.toUpperCase() : undefined;
    };
    out.push({
      kind: 'flight',
      departs,
      ...(text(r.flightNumber, 10) && { flightNumber: text(r.flightNumber, 10)!.replace(/\s+/g, '').toUpperCase() }),
      ...(code(r.from) && { from: code(r.from) }),
      ...(code(r.to) && { to: code(r.to) }),
      ...(time(r.arrives) && { arrives: time(r.arrives) }),
      ...(text(r.terminal, 10) && { terminal: text(r.terminal, 10) }),
      ...(text(r.reference, 20) && { reference: text(r.reference, 20) }),
    });
  }
  for (const h of Array.isArray(a.hotels) ? a.hotels : []) {
    const r = (h ?? {}) as Record<string, unknown>;
    const checkout = time(r.checkout);
    if (!checkout) continue;
    out.push({
      kind: 'hotel',
      checkout,
      ...(text(r.name, 120) && { name: text(r.name, 120) }),
      ...(time(r.checkin) && { checkin: time(r.checkin) }),
      ...(text(r.reference, 20) && { reference: text(r.reference, 20) }),
    });
  }
  return out;
}

/** Sends the text to Claude and returns its JSON answer. */
export type Ask = (text: string, apiKey: string) => Promise<unknown>;

const askClaude: Ask = async (text, apiKey) => {
  const client = new Anthropic({ apiKey });
  const response = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    // If Claude declines for safety reasons, the API retries on another model.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
    system: PROMPT,
    messages: [{ role: 'user', content: `<booking>\n${text}\n</booking>` }],
  });
  if (response.stop_reason === 'refusal' || response.stop_reason === 'max_tokens') return {};
  const block = response.content.find((b: { type: string }) => b.type === 'text') as { text: string } | undefined;
  return block ? JSON.parse(block.text) : {};
};

/** True when the caller belongs to a household, checked with their own sign-in. */
async function isMember(auth: string): Promise<boolean> {
  const url = env('SUPABASE_URL');
  const anon = env('SUPABASE_ANON_KEY');
  if (!url || !anon) return false;
  const res = await fetch(`${url}/rest/v1/members?select=household_id&limit=1`, {
    headers: { apikey: anon, Authorization: auth },
  });
  if (!res.ok) return false;
  const rows = (await res.json()) as unknown[];
  return rows.length > 0;
}

export async function handle(
  req: Request,
  deps: { ask?: Ask; member?: (auth: string) => Promise<boolean> } = {},
): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  const apiKey = env('ANTHROPIC_API_KEY');
  if (!apiKey) return json({ error: 'not set up' }, 503);
  const auth = req.headers.get('Authorization') ?? '';
  if (!(await (deps.member ?? isMember)(auth))) return json({ error: 'join a household first' }, 403);

  let body: { text?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'bad request' }, 400);
  }
  const input = typeof body.text === 'string' ? body.text.trim().slice(0, MAX_TEXT) : '';
  if (!input) return json({ bookings: [] });
  try {
    return json({ bookings: toBookings(await (deps.ask ?? askClaude)(input, apiKey)) });
  } catch (e) {
    console.error('read-booking', e instanceof Error ? e.message : e);
    return json({ error: 'could not read' }, 502);
  }
}

(globalThis as any).Deno?.serve(handle);
