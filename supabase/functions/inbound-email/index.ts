// StashCall: receives booking emails that a household forwards to its own
// address, and files them in that household's private inbox. The app then
// reads each one with the same reader it uses for tickets, and the person
// checks the details before anything is saved.
//
// The email service (Postmark's inbound webhook, or anything that posts the
// same JSON) calls this with ?key=<INBOUND_SECRET>. Turn "Verify JWT" off for
// this function: the email service has no StashCall sign-in, so the secret
// in the link is what keeps strangers out. The household is found from the
// code in the address, such as abc123+k7m2p9qrst@inbound.postmarkapp.com.
//
// Emails older than 30 days are removed, with their attachments: whenever
// an email arrives, and by a daily clean-up call with ?prune=1.

const MAX_FILES = 5;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_BODY = 100_000;
const KEEP_DAYS = 30;
const BUCKET = 'tickets';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type Recipient = { Email?: unknown; MailboxHash?: unknown };
export interface InboundPayload {
  From?: unknown;
  FromFull?: { Email?: unknown };
  To?: unknown;
  ToFull?: Recipient[];
  OriginalRecipient?: unknown;
  MailboxHash?: unknown;
  Subject?: unknown;
  TextBody?: unknown;
  HtmlBody?: unknown;
  Attachments?: { Name?: unknown; Content?: unknown; ContentType?: unknown; ContentLength?: unknown }[];
}

export interface Mail {
  code?: string;
  sender?: string;
  subject?: string;
  body: string;
  /** Bookings the sender marked up for mail apps (schema.org), when there are any. */
  bookings: Booking[];
  files: { name: string; type: string; content: string }[];
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const CODE = /^[a-z0-9]{10}$/;

/** The household code in an address: the part after "+", or the whole name before "@". */
export function codeFrom(address: string): string | undefined {
  const local = address.trim().toLowerCase().replace(/^.*</, '').split('@')[0];
  const tag = local.includes('+') ? local.split('+').pop()! : local;
  return CODE.test(tag) ? tag : undefined;
}

/**
 * The words of an HTML email, one table cell or paragraph to a line, which
 * is how the ticket reader expects text from a PDF.
 */
export function htmlToText(html: string): string {
  return pairTableRows(html)
    .replace(/<(head|style|script|title)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|td|th|li|h[1-6]|table|section)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

const cellText = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * A table row of labels over a row of values ("Flight | Departs" then
 * "6E 999 | 08:55"): each value is put next to its label, so the reader sees
 * "Departs 08:55" the same way it does in tables laid out side by side.
 * Tables with a row per flight are left alone.
 */
export function pairTableRows(html: string): string {
  const rows = [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) => ({
    index: m.index,
    end: m.index + m[0].length,
    cells: [...m[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) => cellText(c[1])),
  }));
  let out = '';
  let from = 0;
  for (let i = 0; i + 1 < rows.length; i++) {
    const [top, below, next] = [rows[i], rows[i + 1], rows[i + 2]];
    const n = top.cells.length;
    const labels = n >= 2 && top.cells.every((c) => c && !/\d/.test(c) && c.length <= 24);
    const values = below.cells.length === n && below.cells.some((c) => /\d/.test(c));
    const aTable = next && next.cells.length === n && next.cells.some((c) => /\d/.test(c));
    if (!labels || !values || aTable || top.index < from) continue;
    out += html.slice(from, top.index) + top.cells.map((l, k) => `<p>${l} ${below.cells[k]}</p>`).join('');
    from = below.end;
    i++;
  }
  return out + html.slice(from);
}

const KEPT_TYPES = /^(application\/pdf|image\/(jpeg|png|heic|heif|webp))$/i;

/**
 * A booking as airlines and hotels mark it up for mail apps (schema.org
 * FlightReservation / LodgingReservation, the data behind Gmail's flight
 * cards). Times are kept exactly as written, usually with their UTC offset.
 */
export type Booking =
  | {
      kind: 'flight';
      flightNumber?: string;
      from?: string;
      to?: string;
      departs?: string;
      arrives?: string;
      terminal?: string;
      reference?: string;
    }
  | { kind: 'hotel'; name?: string; checkin?: string; checkout?: string; reference?: string };

type Thing = Record<string, unknown>;
const text = (v: unknown): string | undefined => {
  const x = Array.isArray(v) ? v[0] : v;
  if (typeof x === 'string' || typeof x === 'number') return String(x).trim() || undefined;
  if (x && typeof x === 'object') return text((x as Thing)['@value'] ?? (x as Thing).name);
  return undefined;
};
const obj = (v: unknown): Thing => ((Array.isArray(v) ? v[0] : v) as Thing) ?? {};
const typeOf = (t: Thing) => String(Array.isArray(t['@type']) ? t['@type'][0] : (t['@type'] ?? '')).replace(/^.*[/:]/, '');

function toBooking(t: Thing): Booking | undefined {
  const type = typeOf(t);
  if (type === 'FlightReservation') {
    const f = obj(t.reservationFor);
    const airline = text(obj(f.airline).iataCode) ?? text(f.airline);
    const number = text(f.flightNumber);
    const flightNumber = number && airline && !number.toUpperCase().startsWith(airline.toUpperCase()) ? `${airline}${number}` : number;
    return {
      kind: 'flight',
      flightNumber: flightNumber?.replace(/\s+/g, ''),
      from: text(obj(f.departureAirport).iataCode),
      to: text(obj(f.arrivalAirport).iataCode),
      departs: text(f.departureTime),
      arrives: text(f.arrivalTime),
      terminal: text(f.departureTerminal),
      reference: text(t.reservationNumber),
    };
  }
  if (type === 'LodgingReservation') {
    return {
      kind: 'hotel',
      name: text(obj(t.reservationFor).name),
      checkin: text(t.checkinTime) ?? text(t.checkinDate),
      checkout: text(t.checkoutTime) ?? text(t.checkoutDate),
      reference: text(t.reservationNumber),
    };
  }
  return undefined;
}

/** Every thing in a JSON-LD value: arrays, @graph lists and nested items. */
function things(v: unknown): Thing[] {
  if (Array.isArray(v)) return v.flatMap(things);
  if (!v || typeof v !== 'object') return [];
  const t = v as Thing;
  return [t, ...things(t['@graph'])];
}

/** The JSON-LD blocks, then microdata (itemscope/itemprop) as a fallback. */
export function findBookings(html: string): Booking[] {
  const found: Thing[] = [];
  for (const m of html.matchAll(/<script[^>]*type=["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      found.push(...things(JSON.parse(m[1].replace(/&quot;/g, '"').trim())));
    } catch {
      // A broken block: try the rest.
    }
  }
  if (found.length === 0) found.push(...microdata(html));
  const out: Booking[] = [];
  for (const t of found) {
    const b = toBooking(t);
    if (b && !out.some((x) => JSON.stringify(x) === JSON.stringify(b))) out.push(b);
  }
  return out.slice(0, 20);
}

const attr = (tag: string, name: string) => new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)?.slice(1).find((x) => x !== undefined);

/**
 * schema.org microdata, as many airlines send it: nested itemscope elements
 * with itemprop values in content="" (meta), datetime="" or the element's text.
 */
export function microdata(html: string): Thing[] {
  const tops: Thing[] = [];
  const stack: { item: Thing; tag: string; depth: number }[] = [];
  let depth = 0;
  const tags = [...html.matchAll(/<(\/?)([a-z0-9]+)\b([^>]*?)(\/?)>/gi)];
  for (let i = 0; i < tags.length; i++) {
    const [whole, closing, name, rest, selfClose] = tags[i];
    const tag = name.toLowerCase();
    const isVoid = !!selfClose || /^(meta|link|br|img|input|hr)$/.test(tag);
    if (closing) {
      while (stack.length > 0 && stack[stack.length - 1].depth === depth && stack[stack.length - 1].tag === tag) stack.pop();
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (!isVoid) depth++;
    const prop = attr(whole, 'itemprop');
    const parent = stack[stack.length - 1]?.item;
    if (/\bitemscope\b/i.test(rest)) {
      const item: Thing = { '@type': attr(whole, 'itemtype') ?? '' };
      if (prop && parent) parent[prop] = item;
      else if (!parent) tops.push(item);
      if (!isVoid) stack.push({ item, tag, depth });
      continue;
    }
    if (prop && parent) {
      let value = attr(whole, 'content') ?? attr(whole, 'datetime') ?? attr(whole, 'href');
      if (value === undefined && !isVoid) {
        const start = (tags[i].index ?? 0) + whole.length;
        const end = tags[i + 1]?.index ?? start;
        value = html.slice(start, end).replace(/\s+/g, ' ').trim();
      }
      if (value) parent[prop] = value;
    }
  }
  return tops;
}

/** What to keep from the email service's message. */
export function readMail(p: InboundPayload): Mail {
  const addresses = [str(p.OriginalRecipient), ...(p.ToFull ?? []).map((r) => str(r.Email)), ...str(p.To).split(',')];
  const hashes = [str(p.MailboxHash), ...(p.ToFull ?? []).map((r) => str(r.MailboxHash))].map((h) => h.trim().toLowerCase());
  const code = hashes.find((h) => CODE.test(h)) ?? addresses.map(codeFrom).find(Boolean);

  const text = str(p.TextBody).trim();
  const body = (text || htmlToText(str(p.HtmlBody))).slice(0, MAX_BODY);

  const files = (p.Attachments ?? [])
    .filter((a) => KEPT_TYPES.test(str(a.ContentType)) && str(a.Content))
    // Base64 is a third bigger than the file itself.
    .filter((a) => str(a.Content).length * 0.75 <= MAX_FILE_BYTES)
    .slice(0, MAX_FILES)
    .map((a, i) => ({
      name: safeName(str(a.Name)) || `attachment-${i + 1}`,
      type: str(a.ContentType).toLowerCase(),
      content: str(a.Content),
    }));

  return {
    code,
    bookings: findBookings(str(p.HtmlBody)),
    sender: (str(p.FromFull?.Email) || str(p.From)).slice(0, 200) || undefined,
    subject: str(p.Subject).slice(0, 300) || undefined,
    body,
    files,
  };
}

/** A file name that's safe as part of a storage path. */
export function safeName(name: string): string {
  return name
    .replace(/[^\w.\- ]+/g, '')
    .replace(/\s+/g, '-')
    .replace(/^\.+/, '')
    .slice(0, 80);
}

function sameSecret(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function bytes(base64: string): Uint8Array {
  const raw = atob(base64.replace(/\s+/g, ''));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export async function handle(req: Request): Promise<Response> {
  const env = (globalThis as any).Deno.env;
  const secret = env.get('INBOUND_SECRET');
  const url = env.get('SUPABASE_URL');
  const service = env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!secret || !url || !service) return json({ error: 'not set up' }, 503);
  if (req.method !== 'POST') return json({ error: 'post only' }, 405);
  const params = new URL(req.url).searchParams;
  if (!sameSecret(params.get('key') ?? '', secret)) return json({ error: 'wrong key' }, 401);

  const auth = { apikey: service, Authorization: `Bearer ${service}` };
  const rest = (path: string, init: RequestInit = {}) =>
    fetch(`${url}/rest/v1/${path}`, { ...init, headers: { ...auth, 'Content-Type': 'application/json', ...(init.headers ?? {}) } });

  // The daily clean-up (EMAIL-SETUP.md step 7) calls with ?prune=1 and no
  // email, so old emails go after 30 days even if no new one arrives.
  if (params.get('prune') === '1') {
    await prune(rest, url, auth);
    return json({ pruned: true });
  }

  let mail: Mail;
  try {
    mail = readMail(await req.json());
  } catch {
    return json({ error: 'bad request' }, 400);
  }
  // Answer 200 when there's nothing to file, so the email service doesn't keep retrying.
  if (!mail.code) return json({ stored: false, reason: 'no household code' });

  const found = await rest(`households?inbox_code=eq.${mail.code}&select=id`);
  if (!found.ok) return json({ error: `database said ${found.status}` }, 502);
  const household = ((await found.json()) as { id: string }[])[0]?.id;
  if (!household) return json({ stored: false, reason: 'unknown household code' });

  const id = crypto.randomUUID();
  const attachments: { name: string; path: string; type: string }[] = [];
  for (const [i, f] of mail.files.entries()) {
    // Numbered, so two files with the same name never overwrite each other.
    const path = `${household}/inbox/${id}/${i + 1}-${f.name}`;
    const up = await fetch(`${url}/storage/v1/object/${BUCKET}/${path}`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': f.type, 'x-upsert': 'true' },
      body: bytes(f.content) as unknown as BodyInit,
    });
    if (!up.ok) {
      // The booking may only be in the PDF: fail, so the email service tries again later.
      await removeFiles(url, auth, attachments.map((a) => a.path));
      return json({ error: `storage said ${up.status}` }, 502);
    }
    attachments.push({ name: f.name, path, type: f.type });
  }

  const row = { id, household_id: household, sender: mail.sender, subject: mail.subject, body: mail.body, attachments };
  const insert = (r: object) => rest('inbox', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(r) });
  let saved = await insert(mail.bookings.length > 0 ? { ...row, bookings: mail.bookings } : row);
  // Before inbox.sql is run again there's no bookings column: keep the email anyway.
  if (!saved.ok && mail.bookings.length > 0) saved = await insert(row);
  if (!saved.ok) {
    await removeFiles(url, auth, attachments.map((a) => a.path));
    return json({ error: `database said ${saved.status}` }, 502);
  }

  await prune(rest, url, auth);
  return json({ stored: true });
}

async function removeFiles(url: string, auth: Record<string, string>, paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  await fetch(`${url}/storage/v1/object/${BUCKET}`, {
    method: 'DELETE',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ prefixes: paths }),
  }).catch(() => undefined);
}

/**
 * Removes every household's emails older than KEEP_DAYS, and their files.
 * The app also clears its own household's old emails when it opens, so a
 * household that stops forwarding is tidied up too.
 */
async function prune(rest: (path: string, init?: RequestInit) => Promise<Response>, url: string, auth: Record<string, string>): Promise<void> {
  try {
    const before = new Date(Date.now() - KEEP_DAYS * 864e5).toISOString();
    const where = `received_at=lt.${encodeURIComponent(before)}`;
    const old = await rest(`inbox?${where}&select=attachments&limit=200`);
    if (!old.ok) return;
    const paths = ((await old.json()) as { attachments: { path: string }[] }[]).flatMap((r) => r.attachments.map((a) => a.path));
    await removeFiles(url, auth, paths);
    await rest(`inbox?${where}`, { method: 'DELETE' });
  } catch {
    // Tidying up can wait for the next email.
  }
}

(globalThis as any).Deno?.serve(handle);
