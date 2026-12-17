// StashCall: an AI summary of visa and entry rules, for a passport and
// destination StashCall hasn't checked by hand.
//
// The app sends { passport, country, oci } as ISO country codes, and nothing
// else: no names, dates or bookings. Claude searches the web for the current
// rules, preferring the destination's government and the passport country's
// own travel advice, and answers in the same shape as the app's checked
// rules (src/domain/entryRules.ts). The app labels it "AI summary, check
// the official site" and never ticks the visa off because of it.
//
// Like read-booking, the Anthropic API key stays here as the
// ANTHROPIC_API_KEY secret, and only members of a household can call it.

import Anthropic from 'npm:@anthropic-ai/sdk@1.21.0';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const env = (name: string): string | undefined => (globalThis as any).Deno?.env.get(name);

export const MODEL = 'claude-opus-5-5';

const PROMPT = `You write short, accurate visa and entry summaries for a travel app, StashCall.
The traveller is a tourist on a short trip. Search the web for the rules that apply today, preferring
the destination government's immigration or foreign ministry site and the passport country's official
travel advice (for example GOV.UK foreign travel advice for British passports). Avoid visa agents' sites.

Answer for that passport going to that country:
- need: "none" (no visa or authorisation), "visaFree" (no visa for a short stay), "onArrival" (visa given at the border),
  "eta" (online travel authorisation such as ESTA or ETA), "evisa" (visa applied for online) or "visa" (embassy or visa centre).
- maxDays: the longest stay allowed without a further visa, in days, or null when there's no limit or it doesn't apply.
- headline: under 8 words, like "e-visa needed" or "No visa for up to 30 days".
- detail: one or two plain sentences, or null.
- apply: where and how to get it, cost, how long it takes, and leadDays: how many days before the flight to start
  (at least the processing time plus a margin). null when nothing needs applying for.
- forms: online arrival, customs or health forms that must be filled in before landing, with their official URL,
  when to fill them in, hoursBefore (how many hours before landing the form opens) or null, and fromDeparture:
  true when that window counts from the flight's departure instead of landing.
- passport: the passport validity rule in one sentence; passportMonths: months it must have left on arrival (0 if just the stay).
- notes: up to 3 short facts a traveller would otherwise miss, or an empty list.
- source: the official page the answer mainly rests on.
Only give URLs you found. Write in plain British English. If the passport holder is marked as holding an OCI card
and the destination is India, answer for an OCI card holder.`;

const nullable = (schema: Record<string, unknown>) => ({ anyOf: [schema, { type: 'null' }] });
const str = { type: 'string' };

/** What Claude must send back. */
export const SCHEMA = {
  type: 'object',
  properties: {
    need: { type: 'string', enum: ['none', 'visaFree', 'onArrival', 'eta', 'evisa', 'visa'] },
    maxDays: nullable({ type: 'integer' }),
    headline: str,
    detail: nullable(str),
    apply: nullable({
      type: 'object',
      properties: { url: nullable(str), how: nullable(str), cost: nullable(str), takes: nullable(str), leadDays: { type: 'integer' } },
      required: ['url', 'how', 'cost', 'takes', 'leadDays'],
      additionalProperties: false,
    }),
    forms: {
      type: 'array',
      items: {
        type: 'object',
        properties: { name: str, url: str, when: str, hoursBefore: nullable({ type: 'integer' }), fromDeparture: { type: 'boolean' } },
        required: ['name', 'url', 'when', 'hoursBefore', 'fromDeparture'],
        additionalProperties: false,
      },
    },
    passport: str,
    passportMonths: { type: 'integer' },
    notes: { type: 'array', items: str },
    source: str,
  },
  required: ['need', 'maxDays', 'headline', 'detail', 'apply', 'forms', 'passport', 'passportMonths', 'notes', 'source'],
  additionalProperties: false,
};

const NEEDS = ['none', 'visaFree', 'onArrival', 'eta', 'evisa', 'visa'];

/** Same shape as the app's EntryRule, less the checked date the app adds. */
export interface AiRule {
  need: string;
  maxDays?: number;
  headline: string;
  detail?: string;
  apply?: { url?: string; how?: string; cost?: string; takes?: string; leadDays: number };
  forms?: { name: string; url: string; when: string; hoursBefore?: number; fromDeparture?: boolean }[];
  passport: string;
  passportMonths: number;
  notes?: string[];
  source: string;
}

function text(v: unknown, max = 300): string | undefined {
  return typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : undefined;
}

function url(v: unknown): string | undefined {
  const s = text(v, 500);
  return s && /^https:\/\/[^\s/]+\.[^\s]+$/.test(s) ? s : undefined;
}

function whole(v: unknown, min: number, max: number): number | undefined {
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : undefined;
}

/** Claude's answer as a rule, or undefined when it's unusable. */
export function toRule(answer: unknown): AiRule | undefined {
  const a = (answer ?? {}) as Record<string, any>;
  const need = typeof a.need === 'string' && NEEDS.includes(a.need) ? a.need : undefined;
  const headline = text(a.headline, 80);
  const passport = text(a.passport);
  const source = url(a.source);
  if (!need || !headline || !passport || !source) return undefined;
  const apply = a.apply && typeof a.apply === 'object'
    ? {
        ...(url(a.apply.url) && { url: url(a.apply.url) }),
        ...(text(a.apply.how) && { how: text(a.apply.how) }),
        ...(text(a.apply.cost, 80) && { cost: text(a.apply.cost, 80) }),
        ...(text(a.apply.takes, 80) && { takes: text(a.apply.takes, 80) }),
        leadDays: whole(a.apply.leadDays, 1, 400) ?? 30,
      }
    : undefined;
  const forms: NonNullable<AiRule['forms']> = [];
  for (const f of Array.isArray(a.forms) ? a.forms : []) {
    const name = text(f?.name, 100);
    const link = url(f?.url);
    const when = text(f?.when, 200);
    const hoursBefore = whole(f?.hoursBefore, 1, 720);
    if (name && link && when && forms.length < 5) forms.push({ name, url: link, when, ...(hoursBefore && { hoursBefore, ...(f.fromDeparture === true && { fromDeparture: true }) }) });
  }
  const notes = (Array.isArray(a.notes) ? a.notes : []).map((n: unknown) => text(n, 200)).filter(Boolean).slice(0, 3) as string[];
  return {
    need,
    ...(whole(a.maxDays, 1, 3650) && { maxDays: whole(a.maxDays, 1, 3650) }),
    headline,
    ...(text(a.detail) && { detail: text(a.detail) }),
    ...(apply && { apply }),
    ...(forms.length > 0 && { forms }),
    passport,
    passportMonths: whole(a.passportMonths, 0, 12) ?? 6,
    ...(notes.length > 0 && { notes }),
    source,
  };
}

export type Ask = (question: string, apiKey: string) => Promise<unknown>;

const askClaude: Ask = async (question, apiKey) => {
  const client = new Anthropic({ apiKey });
  const params: any = {
    model: MODEL,
    max_tokens: 16000,
    // If Claude declines for safety reasons, the API retries on another model.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
    tools: [{ type: 'web_search_20260318', name: 'web_search', max_uses: 6 }],
    system: PROMPT,
    messages: [{ role: 'user', content: question }],
  };
  // Web searches can pause a long turn: send it back unchanged to carry on.
  for (let i = 0; i < 4; i++) {
    let response: any;
    try {
      response = await client.beta.messages.create(params);
    } catch (e) {
      // If the API won't take web search with a JSON answer, ask without it.
      if ((e as { status?: number }).status === 400 && params.tools && i === 0) {
        console.error('entry-rules: retrying without web search', e instanceof Error ? e.message : e);
        delete params.tools;
        response = await client.beta.messages.create(params);
      } else throw e;
    }
    if (response.stop_reason === 'pause_turn') {
      params.messages = [...params.messages, { role: 'assistant', content: response.content }];
      if (response.container?.id) params.container = response.container.id;
      continue;
    }
    if (response.stop_reason === 'refusal' || response.stop_reason === 'max_tokens') return {};
    const blocks = response.content.filter((b: { type: string }) => b.type === 'text') as { text: string }[];
    const last = blocks[blocks.length - 1];
    return last ? JSON.parse(last.text) : {};
  }
  return {};
};

/** True when the caller belongs to a household, checked with their own sign-in. */
async function isMember(auth: string): Promise<boolean> {
  const base = env('SUPABASE_URL');
  const anon = env('SUPABASE_ANON_KEY');
  if (!base || !anon) return false;
  const res = await fetch(`${base}/rest/v1/members?select=household_id&limit=1`, { headers: { apikey: anon, Authorization: auth } });
  if (!res.ok) return false;
  return ((await res.json()) as unknown[]).length > 0;
}

const CODE = /^[A-Z]{2}$/;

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

  let body: { passport?: unknown; country?: unknown; oci?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'bad request' }, 400);
  }
  const passport = typeof body.passport === 'string' ? body.passport.toUpperCase() : '';
  const country = typeof body.country === 'string' ? body.country.toUpperCase() : '';
  if (!CODE.test(passport) || !CODE.test(country) || passport === country) return json({ error: 'bad request' }, 400);
  const oci = body.oci === true && country === 'IN';
  const question = `Passport: ${passport}${oci ? ', holding an OCI card' : ''}. Destination: ${country}. Today's date: ${new Date().toISOString().slice(0, 10)}.`;
  try {
    const rule = toRule(await (deps.ask ?? askClaude)(question, apiKey));
    return rule ? json({ rule }) : json({ error: 'no answer' }, 502);
  } catch (e) {
    console.error('entry-rules', e instanceof Error ? e.message : e);
    return json({ error: 'could not answer' }, 502);
  }
}

(globalThis as any).Deno?.serve(handle);
