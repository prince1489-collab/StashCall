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
// Emails older than 30 days are removed, with their attachments.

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
  return html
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

const KEPT_TYPES = /^(application\/pdf|image\/(jpeg|png|heic|heif|webp))$/i;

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
  if (!sameSecret(new URL(req.url).searchParams.get('key') ?? '', secret)) return json({ error: 'wrong key' }, 401);

  let mail: Mail;
  try {
    mail = readMail(await req.json());
  } catch {
    return json({ error: 'bad request' }, 400);
  }
  // Answer 200 when there's nothing to file, so the email service doesn't keep retrying.
  if (!mail.code) return json({ stored: false, reason: 'no household code' });

  const auth = { apikey: service, Authorization: `Bearer ${service}` };
  const rest = (path: string, init: RequestInit = {}) =>
    fetch(`${url}/rest/v1/${path}`, { ...init, headers: { ...auth, 'Content-Type': 'application/json', ...(init.headers ?? {}) } });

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

  const saved = await rest('inbox', {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ id, household_id: household, sender: mail.sender, subject: mail.subject, body: mail.body, attachments }),
  });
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
