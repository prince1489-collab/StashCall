import { buildTimeline } from '../domain/timeline';
import { reminderItems } from '../domain/tripItems';
import { checkIns } from '../domain/checkin';
import { nextUp } from '../domain/nextUp';
import { travellers, tripFor } from '../domain/people';
import { stepDone, stepFlight } from '../domain/stepsDone';
import { livePlan } from '../domain/live';
import { isGoing } from '../domain/people';
import { countryName } from '../domain/countries';
import { formReminders, needsApplying, tripEntry } from '../domain/entry';
import type { EntryCheck } from '../domain/entry';
import { visaProgress, visaRows } from '../domain/visas';
import { isInternational, passportRuleText, prepTasks, shortDate } from '../domain/prep';
import { directionsTo } from '../domain/rides';
import { withTraffic } from '../domain/traffic';
import { followReminders } from '../domain/follow';
import { upcomingTrips } from '../domain/trips';
import { addMinutes, instantToZoned, zonedToInstant } from '../domain/time';
import type { AppData } from '../storage/store';
import type { PrepPrefs, PrepTask } from '../domain/prep';
import type { Item, Person, PrepKind, StepKind, TimelineStep, Trip } from '../domain/types';

export interface PlannedReminder {
  /** Stable id: same trip + step → same id, so rescheduling replaces it. */
  id: string;
  at: Date;
  title: string;
  body: string;
  kind: StepKind | PrepKind | 'checkin' | 'entryForm' | 'followLeave' | 'summary';
  /**
   * Time-critical reminders (wake up, leave, next flight) ring like an alarm.
   * The rest arrive as an ordinary notification, so the phone isn't ringing all day.
   */
  critical: boolean;
  tripId: string;
  /** Whether the reminder lists items, so it gets a "Done" button. */
  hasItems: boolean;
  /** A page a tap opens, like the airline's check-in. */
  url?: string;
  /** The step whose items "Done" ticks off, when not this reminder's own. */
  doneKind?: StepKind;
  /** For a check-in: its first flight, which names StashCall's check-in screen for it. */
  flight?: string;
  /** On a multi-stop trip, the stop the reminder's step belongs to. */
  stop?: string;
}

/**
 * Everyone else on the trip, by the flights they take: "6E2008" → ["Dad"].
 * For "check in together", so a family's seats can be next to each other.
 */
export function fellowsByFlight(trip: Trip, people: Person[], meId?: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const p of travellers(trip, people)) {
    if (p.id === meId) continue;
    const plan = tripFor(trip, p.id);
    for (const leg of [plan.flight, ...(plan.stops ?? []).map((s) => s.flight), plan.returnFlight]) {
      for (const f of leg ? [leg, ...(leg.connections ?? [])] : []) {
        if (!f.flightNumber) continue;
        const names = (out[f.flightNumber] ??= []);
        if (!names.includes(p.name)) names.push(p.name);
      }
    }
  }
  return out;
}

/** "Check in Dad and Asha with you, so you can sit together. " or nothing. */
function togetherLine(flights: string[], fellows: Record<string, string[]> | undefined): string {
  const names = [...new Set(flights.flatMap((f) => fellows?.[f] ?? []))];
  return names.length > 0 ? `Check in ${listItems(names)} at the same time, so you can sit together. ` : '';
}

/** "Check in for QP1111" when online check-in opens, a tap away from the airline. */
export function planCheckInReminders(trip: Trip, now: Date, meId?: string, fellows?: Record<string, string[]>): PlannedReminder[] {
  // Checked in already, and ticked it off: no nudge.
  const steps = buildTimeline(trip);
  // Matched by flight, not time: two airlines' check-ins can open at once.
  const done = steps.filter((s) => s.kind === 'checkin' && stepDone(trip, meId, s, steps)).map(stepFlight);
  // Each journey's own zone: the flight home may leave from another one.
  return checkIns(trip)
    .map((c) => ({ ...c, at: outsideQuietHours(c.at, c.leg.timeZone, firstLeave(steps, c)) }))
    .filter((c) => c.at.getTime() > now.getTime() && !done.includes(c.flightNumbers[0]))
    .map((c) => ({
      id: `${trip.id}:checkin:${c.flightNumbers[0]}`,
      at: c.at,
      title: `Check in for ${listItems(c.flightNumbers)}`,
      body: `${c.airline} online check-in should be open now${c.home ? ' for your flight home' : ''}. ${togetherLine(c.flightNumbers, fellows)}${
        c.url ? 'Tap to check in: StashCall fills in your PNR.' : 'Use their app or website.'
      }${c.auto ? ` ${c.auto}` : ''}`,
      kind: 'checkin' as const,
      critical: false,
      tripId: trip.id,
      hasItems: false,
      ...(c.url && { url: c.url, flight: c.flightNumbers[0] }),
    }));
}

/** No nudges for check-in between these local hours: it can wait until morning. */
export const QUIET_FROM = '22:00';
export const QUIET_UNTIL = '07:00';

/** When the journey's leave-home (or leave-the-hotel) alarm goes. */
function firstLeave(steps: TimelineStep[], c: { home: boolean; stop?: string }): Date | undefined {
  const kind = c.stop ? 'stopLeave' : c.home ? 'returnLeave' : 'leave';
  return steps.find((s) => s.kind === kind && s.stop === c.stop)?.at;
}

/**
 * Moves a time that falls in the night to 07:00 local, so a check-in that
 * opens at 02:30 is a morning nudge, not a 02:30 one. Kept at night when the
 * morning would be too late: less than 3 hours before leaving.
 */
export function outsideQuietHours(at: Date, timeZone: string, before?: Date): Date {
  const local = instantToZoned(at, timeZone);
  const time = local.slice(11, 16);
  if (time >= QUIET_UNTIL && time < QUIET_FROM) return at;
  const day = time >= QUIET_FROM ? nextDay(local.slice(0, 10)) : local.slice(0, 10);
  const morning = zonedToInstant(`${day}T${QUIET_UNTIL}`, timeZone);
  if (before && morning.getTime() > addMinutes(before, -180).getTime()) return at;
  return morning;
}

function nextDay(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/** When the "still to check in" nudge goes: the evening before the journey. */
const FOLLOW_UP_TIME = '19:00';

/**
 * One follow-up for a check-in that isn't ticked off yet: "Still to check
 * in for 6E2008" at 19:00 the evening before, when check-in has been open a
 * few hours by then and it's well before leaving. Seats go and some
 * airlines charge at the airport, so it's worth one more nudge, no more.
 */
export function planCheckInFollowUps(trip: Trip, now: Date, meId?: string, fellows?: Record<string, string[]>): PlannedReminder[] {
  const steps = buildTimeline(trip);
  const done = steps.filter((s) => s.kind === 'checkin' && stepDone(trip, meId, s, steps)).map(stepFlight);
  const out: PlannedReminder[] = [];
  for (const c of checkIns(trip)) {
    if (done.includes(c.flightNumbers[0])) continue;
    const f = c.leg;
    const leave = firstLeave(steps, c);
    if (!f || !leave) continue;
    const at = zonedToInstant(`${prevDay(f.departure.slice(0, 10))}T${FOLLOW_UP_TIME}`, f.timeZone);
    const openLong = at.getTime() >= addMinutes(c.at, 180).getTime();
    const beforeLeaving = at.getTime() <= addMinutes(leave, -180).getTime();
    if (!openLong || !beforeLeaving || at.getTime() <= now.getTime()) continue;
    out.push({
      id: `${trip.id}:checkin:${c.flightNumbers[0]}:again`,
      at,
      title: `Still to check in for ${listItems(c.flightNumbers)}`,
      body: `Check in tonight${c.home ? ' for your flight home' : ''} to keep your seats together and skip the counter. ${togetherLine(c.flightNumbers, fellows)}${
        c.url ? 'Tap to check in: StashCall fills in your PNR.' : `Use ${c.airline}'s app or website.`
      } Already done? Tick it off in StashCall.`,
      kind: 'checkin',
      critical: false,
      tripId: trip.id,
      hasItems: false,
      ...(c.url && { url: c.url, flight: c.flightNumbers[0] }),
    });
  }
  return out;
}

/** How long before online check-in closes to warn about a missing boarding pass. */
const NO_PASS_HOURS = 2;

/**
 * "No boarding pass yet for 6E2008" two hours before online check-in closes
 * (three before take-off on most Indian airlines), or half an hour before
 * leaving if that's sooner, when the check-in isn't ticked off and no
 * boarding pass is saved on this phone. Says when online check-in closes,
 * so there's still time to do it from the car.
 */
export function planBoardingPassWarnings(trip: Trip, now: Date, meId?: string): PlannedReminder[] {
  // Passes aren't tied to a flight, so a pass saved once a check-in has opened
  // counts for that check-in: the outbound pass doesn't hide the return's warning.
  const passTimes = (trip.passes ?? []).map((p) => Date.parse(p.addedAt)).filter((t) => !Number.isNaN(t));
  const steps = buildTimeline(trip);
  const done = steps.filter((s) => s.kind === 'checkin' && stepDone(trip, meId, s, steps)).map(stepFlight);
  const out: PlannedReminder[] = [];
  for (const c of checkIns(trip)) {
    if (done.includes(c.flightNumbers[0])) continue;
    if (passTimes.some((t) => t >= c.at.getTime())) continue;
    const leave = firstLeave(steps, c);
    let at = addMinutes(c.closesAt, -NO_PASS_HOURS * 60);
    if (leave && addMinutes(leave, -30).getTime() < at.getTime()) at = addMinutes(leave, -30);
    if (at.getTime() <= c.at.getTime() || at.getTime() <= now.getTime() || at.getTime() >= c.closesAt.getTime()) continue;
    const closes = instantToZoned(c.closesAt, c.closesZone).slice(11, 16);
    out.push({
      id: `${trip.id}:checkin:${c.flightNumbers[0]}:nopass`,
      at,
      title: `No boarding pass yet for ${listItems(c.flightNumbers)}`,
      body: `${c.airline} online check-in closes at ${closes}. ${
        c.url ? 'Tap to check in now: StashCall fills in your PNR.' : `Check in on ${c.airline}'s app or website.`
      } Already checked in? Add the boarding pass in StashCall or tick it off.`,
      kind: 'checkin',
      critical: false,
      tripId: trip.id,
      hasItems: false,
      ...(c.url && { url: c.url, flight: c.flightNumbers[0] }),
    });
  }
  return out;
}

function prevDay(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

/** Joins item names for a notification: "Passports, Glasses and Phone charger". */
export function listItems(names: string[], max = 6): string {
  if (names.length === 0) return '';
  const shown = names.slice(0, max);
  const extra = names.length - shown.length;
  if (extra > 0) return `${shown.join(', ')} and ${extra} more`;
  if (shown.length === 1) return shown[0];
  return `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`;
}

/** "Your flight departs at 08:40 (6E2008 from T2 · 40 min late). Traffic: about 1 h 10 min to the airport, checked 06:10." */
function leaveBody(takeoff: TimelineStep | undefined, leave: TimelineStep, what: string): string {
  if (!takeoff) return 'Time to go.';
  return [`${what} departs at ${takeoff.localTime}${takeoff.detail ? ` (${takeoff.detail})` : ''}.`, leave.detail && `${leave.detail}.`].filter(Boolean).join(' ');
}

/** "Time to get up" in the morning; "Time to get ready" for an evening or night flight. */
const wakeTitle = (s: TimelineStep) => (s.gentle ? 'Time to get ready' : 'Time to get up');

function textFor(step: TimelineStep, steps: TimelineStep[], items: string[]): { title: string; body: string } | null {
  // The step's own stop on a multi-stop trip: its checkout, its takeoff.
  const find = (k: StepKind) => steps.find((s) => s.kind === k && s.stop === step.stop);
  const list = listItems(items);
  switch (step.kind) {
    case 'pack': {
      const leave = find('leave');
      return {
        title: 'Time to pack',
        body: `${list ? `Don't forget: ${list}.` : 'Pack tonight so tomorrow morning is calm.'}${leave ? ` Leave home ${leaveDay(step, leave)} at ${leave.localTime}.` : ''}`,
      };
    }
    case 'wake': {
      const leave = find('leave');
      return { title: wakeTitle(step), body: leave ? `Leave home at ${leave.localTime}.` : 'Travel day.' };
    }
    case 'leaveCheck':
      return {
        title: 'Before you leave',
        body: list ? `Check you have: ${list}.` : 'Quick check of your bags before you go.',
      };
    case 'leave': {
      const takeoff = find('takeoff');
      return {
        title: 'Time to leave for the airport',
        body: leaveBody(takeoff, step, 'Your flight'),
      };
    }
    case 'sweep': {
      const checkout = find('checkout');
      return {
        title: 'Sweep the room',
        body: `${checkout ? `Checkout at ${checkout.localTime}. ` : ''}${
          list ? `Look for: ${list}.` : 'Check drawers, sockets and the bathroom.'
        }`,
      };
    }
    case 'returnPack': {
      const leave = find('returnLeave');
      return {
        title: 'Pack to go home',
        body: `${list ? `Don't leave behind: ${list}.` : 'Pack tonight so the morning is calm.'}${leave ? ` Leave for the airport ${leaveDay(step, leave)} at ${leave.localTime}.` : ''}`,
      };
    }
    case 'returnWake': {
      const leave = find('returnLeave');
      return { title: wakeTitle(step), body: leave ? `Leave for the airport at ${leave.localTime}.` : 'Flying home today.' };
    }
    case 'returnLeaveCheck':
      return {
        title: 'Last check of the room',
        body: list ? `Have you got: ${list}?` : 'Check drawers, sockets, the safe and the bathroom.',
      };
    case 'moveOn':
      return { title: step.title.replace(/^Travel to/, 'Time to go to'), body: step.detail ? `${step.detail}.` : 'Time to move to your next stay.' };
    case 'stopPack': {
      // Moving across town: tomorrow's plan in one line.
      const move = find('moveOn');
      const leave = find('stopLeave');
      const tomorrow = leave ? ` Leave ${leaveDay(step, leave)} at ${leave.localTime}.` : move ? ` Check out ${leaveDay(step, move)} by ${move.localTime}${find('stayIn') ? `, check in from ${find('stayIn')!.localTime}` : ''}.` : '';
      return {
        title: step.title,
        body: `${list ? `Don't leave behind: ${list}.` : 'Pack tonight so the morning is calm.'}${tomorrow}`,
      };
    }
    case 'stopWake': {
      const leave = find('stopLeave');
      const to = step.train ? 'the station' : 'the airport';
      return { title: wakeTitle(step), body: leave ? `Leave for ${to} at ${leave.localTime}.` : 'Moving on today.' };
    }
    case 'stopLeaveCheck':
      return {
        title: 'Last check of the room',
        body: list ? `Have you got: ${list}?` : 'Check drawers, sockets, the safe and the bathroom.',
      };
    case 'stopLeave': {
      const takeoff = find('stopTakeoff');
      return {
        title: step.train ? 'Time to leave for the station' : 'Time to leave for the airport',
        body: leaveBody(takeoff, step, step.train ? 'Your train' : 'Your flight'),
      };
    }
    case 'bus':
      return { title: `${step.title.replace(/ leaves$/, '')} at ${step.localTime}`, body: step.detail ? `${step.detail}.` : 'Head to the bus stop in good time.' };
    case 'connection':
    case 'returnConnection':
    case 'stopConnection':
      return {
        title: `Next flight at ${step.localTime}`,
        body: step.detail ? `${step.detail}. Head to the gate in good time.` : 'Head to the gate for your next flight in good time.',
      };
    case 'returnLeave': {
      const takeoff = find('returnTakeoff');
      return {
        title: 'Time to leave for the airport',
        body: leaveBody(takeoff, step, 'Your flight home'),
      };
    }
    default:
      return null;
  }
}

function prepText(t: PrepTask, trip: Trip): { title: string; body: string } {
  switch (t.kind) {
    case 'insurance':
      return t.problem === 'insuranceEnds'
        ? {
            title: 'Travel insurance runs out',
            body: `Your policy ends on ${shortDate(t.date!)}, before this trip ends. Renew it or buy cover for this trip.`,
          }
        : { title: 'Travel insurance', body: 'Have you bought travel insurance for this trip? Tap Done once it is sorted.' };
    case 'visa':
      return t.problem === 'visaExpires'
        ? { title: 'Visa runs out', body: `Your visa ends on ${shortDate(t.date!)}, before this trip ends. Check your dates.` }
        : visaText(t, trip);
    case 'passport':
      return {
        title: t.whose ? `Check ${t.whose}'s passport` : 'Check your passport',
        body: `It runs out on ${shortDate(t.date!)}. ${passportRuleText(t.months, t.fromLeaving)} Renewing can take weeks.`,
      };
  }
}

const NEED_WORDS: Record<string, string> = { eta: 'travel authorisation', evisa: 'e-visa', visa: 'visa' };

/** "Get your Vietnam e-visa", with where and how long, when StashCall knows. */
function visaText(t: PrepTask, trip: Trip): { title: string; body: string } {
  // Only those still to sort: someone whose visa has come isn't named again.
  const rows = t.entry ? visaRows(trip, t.entry) : [];
  const open = (c: EntryCheck) => c.names.filter((_, i) => rows.find((r) => r.check === c && r.personId === c.ids?.[i])?.state !== 'got');
  const needed = (t.entry?.checks.filter(needsApplying) ?? []).map((c) => ({ ...c, names: open(c) })).filter((c) => c.names.length > 0 || !c.ids);
  const progress = rows.some((r) => r.state !== 'needed') ? visaProgress(rows) : undefined;
  if (progress) return { title: rows.every((r) => r.state !== 'needed') ? 'Have the visas come?' : 'Visas still to sort', body: `${progress} Tick each one off in StashCall when you have it.` };
  if (needed.length === 0)
    return {
      title: 'Visa and entry rules',
      body: 'Check if you need a visa, e-visa or travel authorisation for this trip. Some take weeks. Open StashCall to tick it off.',
    };
  const what = (c: (typeof needed)[number]) => `${countryName(c.country)} ${NEED_WORDS[c.rule!.need] ?? 'visa'}`;
  if (needed.length === 1) {
    const c = needed[0];
    const apply = c.rule!.apply;
    const where = apply?.url ? ` at ${apply.url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/.*$/, '')}` : '';
    const takes = apply?.takes ? ` It takes ${apply.takes.toLowerCase()}.` : '';
    const who = c.names.length > 0 && (t.entry?.checks.length ?? 0) > 1 ? ` for ${c.names.join(' and ')}` : '';
    // A family needs one each: children and babies too.
    const each = c.names.length > 1 ? ` One each for all ${c.names.length}, children and babies too.` : '';
    return { title: `Get your ${what(c)}`, body: `Apply${who}${where}.${each}${takes} Open StashCall for the link and tick it off once you have it.` };
  }
  return {
    title: 'Visas to sort for your trip',
    body: `${needed.map((c) => `${what(c)}${c.names.length > 0 ? ` (${c.names.join(', ')})` : ''}`).join(', ')}. Open StashCall for the links.`,
  };
}

/**
 * Reminders for forms to fill in before landing, like India's e-Arrival
 * card. A tap opens the official form.
 */
export function planEntryFormReminders(trip: Trip, prefs: PrepPrefs, now: Date): PlannedReminder[] {
  if (!isInternational(trip) || trip.prep?.visa === 'notNeeded') return [];
  return formReminders(trip, tripEntry(trip, prefs))
    .filter((r) => r.at.getTime() > now.getTime())
    .map((r, i) => ({
      id: `${trip.id}:entryForm:${r.country}:${i}`,
      at: r.at,
      title: `Fill in the ${r.form.name}`,
      body: `For landing in ${countryName(r.country)}. ${r.form.when} Tap to open the official form.`,
      kind: 'entryForm' as const,
      critical: false,
      tripId: trip.id,
      hasItems: false,
      url: r.form.url,
    }));
}

/** Reminders for the "Before you go" tasks that are still open. */
export function planPrepReminders(trip: Trip, prefs: PrepPrefs, now: Date): PlannedReminder[] {
  return prepTasks(trip, prefs)
    .filter((t) => t.status === 'todo')
    .flatMap((t) =>
      t.remindAt
        .filter((at) => at.getTime() > now.getTime())
        .map((at, i) => ({
          id: `${trip.id}:${t.kind}:${i}`,
          at,
          ...prepText(t, trip),
          kind: t.kind,
          critical: false,
          tripId: trip.id,
          // Plain insurance gets a "Done" button. The rest need an answer or
          // a new date in the app.
          hasItems: t.kind === 'insurance' && !t.problem,
        })),
    );
}

/** Directions to a stop's stay, for a reminder's tap. */
function directions(trip: Trip, stopId: string | undefined): { url?: string } {
  const stop = trip.stops?.find((x) => x.id === stopId);
  const url = directionsTo(stop?.stay, stop?.checkout);
  return url ? { url } : {};
}

/** "today" or "tomorrow": a flight just after midnight means packing and leaving on the same evening. */
function leaveDay(pack: TimelineStep, leave: TimelineStep): string {
  const day = (d: Date) => instantToZoned(d, leave.timeZone).slice(0, 10);
  const on = day(leave.at);
  if (on === day(pack.at)) return 'today';
  return prevDay(on) === day(pack.at) ? 'tomorrow' : `on ${leave.at.toLocaleDateString('en-GB', { weekday: 'long', timeZone: leave.timeZone })}`;
}

/** Days before setting off that the summary comes, and the time of day. */
const SUMMARY_DAYS = 3;
const SUMMARY_TIME = '18:00';

/**
 * Three days before setting off: when you leave, and what's still open,
 * while there's time to do something about it. Worked out again whenever
 * something changes, so it says how things stand.
 */
export function planSummary(plan: Trip, trip: Trip, data: AppData, now: Date): PlannedReminder[] {
  const leave = buildTimeline(plan).find((s) => s.kind === 'leave');
  if (!leave) return [];
  const local = instantToZoned(leave.at, leave.timeZone);
  let day = local.slice(0, 10);
  for (let i = 0; i < SUMMARY_DAYS; i++) day = prevDay(day);
  const at = zonedToInstant(`${day}T${SUMMARY_TIME}`, leave.timeZone);
  if (at.getTime() <= now.getTime()) return [];
  // As it will be then: pins and the rest that only show near the day don't count as open.
  const open = nextUp(plan, trip, data, { alarmsOk: true, backedUp: true, soon: false }, now).filter((t) => ['visa', 'passport', 'passports', 'items', 'insurance'].includes(t.key));
  const when = leave.at.toLocaleDateString('en-GB', { weekday: 'long', timeZone: leave.timeZone });
  return [
    {
      id: `${trip.id}:summary`,
      at,
      title: `${trip.name}: ${SUMMARY_DAYS} days to go`,
      body: `Leave home at ${leave.localTime} on ${when}. ${
        open.length > 0 ? `Still to do: ${open.map((t) => t.title).join('; ')}.` : 'Everything is sorted. Pack the evening before.'
      }`,
      kind: 'summary',
      critical: false,
      tripId: trip.id,
      hasItems: false,
    },
  ];
}

/** The moments that ring like an alarm: missing them means missing the flight. */
const CRITICAL: StepKind[] = ['wake', 'leave', 'returnWake', 'returnLeave', 'stopWake', 'stopLeave', 'connection', 'returnConnection', 'stopConnection'];

/** Every future reminder for a trip, in time order. */
export function planReminders(trip: Trip, items: Item[], now: Date, people: Person[] = [], meId?: string): PlannedReminder[] {
  // Someone else's item is named with its owner: "Inhaler (Aarav)".
  const label = (i: Item) => {
    const owner = i.ownerId && i.ownerId !== meId ? people.find((p) => p.id === i.ownerId) : undefined;
    return owner ? `${i.name} (${owner.name})` : i.name;
  };
  const steps = buildTimeline(trip);
  const timeline = steps
    // A step ticked off already needs no reminder.
    // Past ones are dropped after folding, so a last check that has just
    // passed still puts its items in the leave alarm.
    .filter((s) => s.notify && !stepDone(trip, meId, s, steps))
    .map((s): PlannedReminder | null => {
      const names = reminderItems(trip, items, s, people, meId).map(label);
      const text = textFor(s, steps, names);
      if (!text) return null;
      return {
        // Several connections each get their own reminder, and so does each stop.
        id:
          s.kind === 'connection' || s.kind === 'returnConnection' || s.kind === 'stopConnection'
            ? `${trip.id}:${s.kind}:${s.at.getTime()}`
            : `${trip.id}:${s.kind}${s.stop ? `:${s.stop}` : ''}`,
        at: s.remindAt ?? s.at,
        ...text,
        kind: s.kind,
        ...(s.stop && { stop: s.stop }),
        // A wake step in the afternoon or evening is a reminder, not an alarm.
        critical: CRITICAL.includes(s.kind) && !s.gentle,
        tripId: trip.id,
        hasItems: names.length > 0,
        ...(s.kind === 'moveOn' && directions(trip, s.stop)),
      };
    })
    .filter((r): r is PlannedReminder => r !== null);
  return foldLastCheck(timeline).filter((r) => r.at.getTime() > now.getTime());
}

/** A last check this close to leaving goes into the leave alarm. */
const FOLD_MINUTES = 15;

/**
 * "Last check before you leave" and "Time to leave" used to ring 10 minutes
 * apart. Now one alarm at leave time names the items to check, and its
 * "Done" ticks them off. The same for the room check before leaving the hotel.
 */
export function foldLastCheck(reminders: PlannedReminder[]): PlannedReminder[] {
  const pairs: [StepKind, StepKind][] = [
    ['leaveCheck', 'leave'],
    ['returnLeaveCheck', 'returnLeave'],
    ['stopLeaveCheck', 'stopLeave'],
  ];
  let out = reminders;
  // Each stop's room check folds into that stop's own leave alarm.
  const stops = [undefined, ...new Set(reminders.map((r) => r.stop).filter(Boolean))];
  for (const [checkKind, leaveKind, stop] of pairs.flatMap((p) => stops.map((st) => [p[0], p[1], st] as const))) {
    const check = out.find((r) => r.kind === checkKind && r.stop === stop);
    const leave = out.find((r) => r.kind === leaveKind && r.stop === stop);
    if (!check || !leave || leave.at.getTime() - check.at.getTime() > FOLD_MINUTES * 60000) continue;
    const merged: PlannedReminder = {
      ...leave,
      body: check.hasItems ? `${leave.body} ${check.body}` : leave.body,
      // "Done" ticks the last-check items, which is what the button means here.
      ...(check.hasItems && { doneKind: checkKind, hasItems: true }),
    };
    out = out.filter((r) => r !== check).map((r) => (r === leave ? merged : r));
  }
  return out;
}

/**
 * Every reminder this phone should have now: each trip still to come that
 * its person is going on, as they fly it, with live flight times and traffic.
 */
export function planAllReminders(data: AppData, now: Date): PlannedReminder[] {
  // Each trip as this person flies it first, so a later flight of their own still counts as to come.
  const trips = data.trips.filter((t) => isGoing(t, data.meId)).map((t) => withTraffic(livePlan(t, data.meId), data.traffic, now));
  return upcomingTrips(trips, now).flatMap((t) => {
    const original = data.trips.find((x) => x.id === t.id);
    const fellows = original ? fellowsByFlight(original, data.owners, data.meId) : undefined;
    return [
      ...planSummary(t, original ?? t, data, now),
      ...planPrepReminders(t, data, now),
      ...planEntryFormReminders(t, data, now),
      ...planCheckInReminders(t, now, data.meId, fellows),
      ...planCheckInFollowUps(t, now, data.meId, fellows),
      ...planBoardingPassWarnings(t, now, data.meId),
      ...planReminders(t, data.items, now, data.owners, data.meId),
    ];
  }).concat(planFollowReminders(data, now));
}

/** Collecting someone on a trip this phone follows: when to leave home, as an alarm. */
export function planFollowReminders(data: Pick<AppData, 'following'>, now: Date): PlannedReminder[] {
  return followReminders(data.following, now).map((r) => ({
    id: r.id,
    at: r.at,
    title: r.title,
    body: r.body,
    kind: 'followLeave',
    critical: true,
    tripId: `follow:${r.code}`,
    hasItems: false,
  }));
}

/** Every id a reminder can carry as its trip: this phone's trips and the ones it follows. */
export function reminderTripIds(data: Pick<AppData, 'trips' | 'following'>): string[] {
  return [...data.trips.map((t) => t.id), ...(data.following ?? []).map((f) => `follow:${f.code}`)];
}
