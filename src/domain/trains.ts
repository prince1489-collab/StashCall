import { findDates, findTimes } from './ticketParse';
import type { LocalDateTime, TrainLeg } from './types';

/**
 * Trains as stops: an IRCTC e-ticket, or the booking SMS, read into a
 * train leg. Indian Railways offers no public API for apps, so the details
 * come from the ticket itself, read on the phone.
 */

export const INDIA = 'Asia/Kolkata';

/** Starting values for a train added by hand. */
export function defaultTrain(departure: LocalDateTime): TrainLeg {
  return { number: '', departure, timeZone: INDIA, travelMinutes: 45, bufferMinutes: 30 };
}

/** What could be read from a train ticket. */
export type TrainReading = Partial<Omit<TrainLeg, 'travelMinutes' | 'bufferMinutes' | 'timeZone'>>;

const pad = (n: number) => String(n).padStart(2, '0');

/** True when the text looks like an IRCTC ticket or SMS: a 10-digit PNR and a 5-digit train. */
export function looksLikeTrainTicket(text: string): boolean {
  return /\bPNR\b[^0-9]{0,12}\d{10}\b/i.test(text) && /\b(?:train|trn)\b[^0-9]{0,15}\d{5}\b/i.test(text);
}

export function parseTrainText(text: string, today = new Date()): TrainReading {
  const out: TrainReading = {};
  const pnr = /\bPNR\b[^0-9]{0,12}(\d{10})\b/i.exec(text);
  if (pnr) out.pnr = pnr[1];
  // "Train No./Name : 12951/MUMBAI RAJDHANI", "TRN:12951", "Train 12951 MUMBAI RAJDHANI"
  const train = /\b(?:train|trn)\b(?:\s*no\.?)?(?:\s*\/\s*name)?\s*[:.\-]?\s*(\d{5})(?:\s*[/\-]\s*|\s+)?([A-Z][A-Z .'()-]{2,40}?)?(?=\s{2,}|\s*(?:class|cls|quota|date|doj|dt)\b|[,\n]|$)/i.exec(text);
  if (train) {
    out.number = train[1];
    const name = train[2]?.trim();
    if (name && !/^(no|name|class|from|to)$/i.test(name)) out.name = titleCase(name);
  }
  // Stations: "MUMBAI CENTRAL (MMCT)" after From/Boarding and To/Upto, or "MMCT-NDLS", "Frm MMCT to NDLS".
  const coded = (label: string) => new RegExp(`\\b${label}\\b[^(\\n]{0,40}\\(([A-Z]{1,5})\\)`, 'i').exec(text)?.[1];
  out.from = coded('boarding\\s+at') ?? coded('from');
  out.to = coded('reservation\\s+up\\s*to') ?? coded('to');
  if (!out.from || !out.to) {
    const pair = /\b(?:frm\s+)?([A-Z]{2,5})\s*(?:-|to)\s*([A-Z]{2,5})\b/.exec(text.replace(/\bPNR\b|\bTRN\b|\bDOJ\b/gi, ' '));
    if (pair) {
      out.from ??= pair[1];
      out.to ??= pair[2];
    }
  }
  // Class: "Class : THIRD AC (3A)", "3A", "Cls:SL".
  const cls = /\((1A|2A|3A|3E|SL|CC|EC|2S|EA|FC)\)/.exec(text) ?? /\b(?:cls|class)\s*[:\-]?\s*(1A|2A|3A|3E|SL|CC|EC|2S|EA|FC)\b/i.exec(text) ?? /[,\s](1A|2A|3A|3E|SL|CC|EC|2S)[,\s]/.exec(text);
  if (cls) out.travelClass = cls[1].toUpperCase();
  // Seat: "CNF/B2/34/LOWER", "CNF,B2,34", "B2 34".
  const seat = /\bCNF\s*[/,\s]\s*([A-Z]{1,2}\d{1,2})\s*[/,\s]\s*(\d{1,3})\b/i.exec(text) ?? /\b([ABSHCDE][1-9]\d?)[ ,](\d{1,3})\b/.exec(text);
  if (seat) out.seat = `${seat[1].toUpperCase()} ${seat[2]}`;

  // Departure and arrival: labelled, else the journey date and "DP:17:00".
  const dep = labelled(text, /\b(?:departure|dep|dp)\b\*?\s*[:\-]?/i, today);
  const arr = labelled(text, /\b(?:arrival|arr)\b\*?\s*[:\-]?/i, today);
  const journeyDay = dayAfter(text, /\b(?:date\s+of\s+journey|doj|dt|journey\s+date)\b/i, today) ?? firstDay(text, today);
  const depTime = dep?.time ?? findTimes(text.slice(text.search(/\b(?:departure|dep|dp)\b/i))).at(0)?.value;
  const depDay = dep?.day ?? journeyDay;
  if (depDay && depTime && /\b(?:departure|dep|dp)\b/i.test(text)) out.departure = `${depDay}T${depTime}`;
  if (arr?.time && (arr.day || depDay)) out.arrives = `${arr.day ?? depDay}T${arr.time}`;
  return out;
}

/** "17:00 06-Dec-2026" or "06-Dec-2026 17:00" right after a label. */
function labelled(text: string, label: RegExp, today: Date): { time?: string; day?: string } | undefined {
  const m = label.exec(text);
  if (!m) return undefined;
  const rest = text.slice(m.index + m[0].length, m.index + m[0].length + 40).split('\n')[0];
  // "06.12.2026 17:00": the start of a dotted date looks like the time 06:12.
  const dates = findDates(rest);
  const time = findTimes(rest).find((t) => !dates.some((d) => t.index < d.end && t.end > d.index));
  if (!time) return undefined;
  const date = dates.find((d) => !(time.index < d.end && time.end > d.index));
  return { time: time.value, day: date ? dayString(date.value, today) : undefined };
}

function dayAfter(text: string, label: RegExp, today: Date): string | undefined {
  const m = label.exec(text);
  if (!m) return undefined;
  const near = text.slice(m.index, m.index + 60);
  // The SMS writes "DOJ:08-12-26": day, month, two-digit year.
  const short = /\b(\d{1,2})-(\d{1,2})-(\d{2})\b/.exec(near);
  if (short) return dayString({ d: Number(short[1]), m: Number(short[2]), y: 2000 + Number(short[3]) }, today);
  const d = findDates(near)[0];
  return d ? dayString(d.value, today) : undefined;
}

function firstDay(text: string, today: Date): string | undefined {
  const d = findDates(text)[0];
  return d ? dayString(d.value, today) : undefined;
}

function dayString(d: { y?: number; m: number; d: number }, today: Date): string {
  let y = d.y ?? today.getFullYear();
  if (!d.y && new Date(y, d.m - 1, d.d) < new Date(today.getFullYear(), today.getMonth(), today.getDate())) y += 1;
  return `${y}-${pad(d.m)}-${pad(d.d)}`;
}

function titleCase(s: string): string {
  return s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
}
