import type { AppData } from '../storage/store';
import { DEFAULTS } from './defaults';
import { entryStatus, needsApplying, tripEntry } from './entry';
import type { TripEntry } from './entry';
import { firstPassport, isGoing, travellers } from './people';
import { visaRows, visasSorted } from './visas';
import { addMinutes, instantToZoned, zonedToInstant } from './time';
import type { InsuranceCover, Item, LocalDate, Ticket, LocalDateTime, PrepKind, PrepStatus, Trip, VisaState } from './types';

/**
 * "Before you go": things to sort out in the weeks before a trip, which
 * can't be fixed on the morning of the flight. Travel insurance for every
 * trip (already ticked when the household has an annual or bank policy),
 * and a visa check for international flights.
 */

export interface PrepTask {
  kind: PrepKind;
  title: string;
  /** todo: still to do. covered: insured by an annual or bank policy. */
  status: 'todo' | 'covered' | PrepStatus;
  /**
   * Why a task that would be fine needs looking at again:
   * the annual policy or the visa runs out before the trip ends, or the
   * passport has less than 6 months left when the trip starts.
   */
  problem?: 'insuranceEnds' | 'visaExpires' | 'passportShort';
  /** Whose passport the date belongs to, when the household has people. */
  whose?: string;
  whoseId?: string;
  /** Asked about but not needed by default, like insurance on a domestic trip. */
  optional?: boolean;
  /** The date behind the problem, or the known expiry date. */
  date?: LocalDate;
  /** For the passport task: months it must have left at the start, from the destinations' rules. */
  months?: number;
  /** For the passport task: the months count from the end of the trip. */
  fromLeaving?: boolean;
  /** For the passport task: the passport is kept on its owner's phone, so there's no date here. */
  private?: boolean;
  /** For the passport task: what an answer is saved against, so a new problem asks again. */
  ackKey?: string;
  /** For the passport task: people going who haven't added theirs on their own phone yet. */
  waiting?: string[];
  /** For the visa task: the countries, passports and checked rules. */
  entry?: TripEntry;
  /** When the reminders for an open task go off, in time order. */
  remindAt: Date[];
  timeZone: string;
}

/** Days before travel to remind, and again if still not done. */
const REMIND_DAYS: Record<PrepKind, [number, number]> = {
  // Insurance covers cancellations too, so it is worth buying early.
  insurance: [28, 7],
  // Some visas take weeks; e-visas and ESTA/ETA forms a few days.
  visa: [42, 10],
  // Passport renewals can take several weeks.
  passport: [56, 21],
};

/** What the household told us once, for every trip. */
export type PrepPrefs = Pick<AppData, 'insurance' | 'insuranceEnds' | 'passportExpires'> &
  Partial<Pick<AppData, 'owners' | 'passportCountry' | 'oci' | 'entryAI'>>;

/** Countries often want 6 months left on a passport after arrival. */
export const PASSPORT_MONTHS = 6;

export const VISA_ITEM_NAME = 'Visa or e-visa';

export function isInternational(trip: Pick<Trip, 'flight' | 'returnFlight' | 'stops'>): boolean {
  return !!(trip.flight?.international || trip.returnFlight?.international || trip.stops?.some((s) => s.flight?.international));
}

/** A trip with flights, none of them leaving the country. */
export function isDomestic(trip: Pick<Trip, 'flight' | 'returnFlight' | 'stops'>): boolean {
  return !!(trip.flight || trip.returnFlight || trip.stops?.some((s) => s.flight)) && !isInternational(trip);
}

/** The first fixed time of the trip and its zone, plus the evening reminder time. */
function travelStart(trip: Trip): { at: Date; local: LocalDateTime; timeZone: string; evening: string } | undefined {
  const f = trip.flight ?? trip.returnFlight;
  if (f) return { at: zonedToInstant(f.departure, f.timeZone), local: f.departure, timeZone: f.timeZone, evening: f.packTime };
  const c = trip.checkout;
  if (c) return { at: zonedToInstant(c.checkout, c.timeZone), local: c.checkout, timeZone: c.timeZone, evening: DEFAULTS.packTime };
  return undefined;
}

function daysBefore(local: LocalDateTime, days: number): string {
  const [y, m, d] = local.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - days)).toISOString().slice(0, 10);
}

/** The first evening reminder time at or after `from`, in `timeZone`. */
function nextEvening(from: Date, timeZone: string, evening: string): Date {
  const today = instantToZoned(from, timeZone).slice(0, 10);
  const at = zonedToInstant(`${today}T${evening}`, timeZone);
  return at.getTime() >= from.getTime() ? at : zonedToInstant(`${daysBefore(`${today}T00:00`, -1)}T${evening}`, timeZone);
}

/**
 * Reminder times for an open task. Each is fixed from the trip's dates, so
 * the plan doesn't move every time the app opens. A trip booked later than
 * the first reminder day gets it the evening after it was added.
 */
function reminderTimes(trip: Trip, kind: PrepKind, days: number[] = REMIND_DAYS[kind], atOnce = false): { times: Date[]; timeZone: string } {
  const start = travelStart(trip);
  if (!start) return { times: [], timeZone: 'UTC' };
  const added = new Date(trip.createdAt);
  const latest = addMinutes(start.at, -12 * 60);
  const times: Date[] = [];
  // Known to be needed: a first word the evening after the trip is added, however far off it is.
  if (atOnce && !Number.isNaN(added.getTime())) {
    const first = nextEvening(addMinutes(added, 60), start.timeZone, start.evening);
    if (first.getTime() <= latest.getTime()) times.push(first);
  }
  for (const d of days) {
    let at = zonedToInstant(`${daysBefore(start.local, d)}T${start.evening}`, start.timeZone);
    if (at.getTime() < added.getTime()) at = nextEvening(addMinutes(added, 60), start.timeZone, start.evening);
    if (at.getTime() <= latest.getTime() && !times.some((t) => t.getTime() === at.getTime())) times.push(at);
  }
  return { times, timeZone: start.timeZone };
}

/** The first and last days of the trip, as dates. */
export function tripDates(trip: Trip): { start: LocalDate; end: LocalDate } | undefined {
  const times = [
    trip.flight?.departure,
    trip.checkout?.checkout,
    ...(trip.stops ?? []).flatMap((s) => [s.flight?.departure, s.checkout?.checkout]),
    trip.returnFlight?.departure,
  ].filter(
    (x): x is string => !!x,
  );
  if (times.length === 0) return undefined;
  const days = times.map((t) => t.slice(0, 10)).sort();
  return { start: days[0], end: days[days.length - 1] };
}

/** "23 Jan 2027", for reminder texts. */
export function shortDate(date: LocalDate): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** "6 months", "1 month". */
export function monthsText(months: number): string {
  return `${months} month${months === 1 ? '' : 's'}`;
}

/** What the passport needs, as a sentence, for the passport task. */
export function passportRuleText(months = PASSPORT_MONTHS, fromLeaving = false): string {
  if (fromLeaving && months > 0) return `This trip needs ${monthsText(months)} left after you leave.`;
  if (months === PASSPORT_MONTHS) return 'Many countries want 6 months left when you arrive.';
  return months > 0 ? `This trip needs ${monthsText(months)} left when you arrive.` : 'This trip needs it valid for your whole stay.';
}

export function addMonths(date: LocalDate, months: number): LocalDate {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + months, d)).toISOString().slice(0, 10);
}

export function prepTasks(trip: Trip, prefs: PrepPrefs): PrepTask[] {
  const tasks: PrepTask[] = [];
  const dates = tripDates(trip);
  const task = (kind: PrepKind, title: string, status: PrepTask['status'], extra: Partial<PrepTask> = {}, days?: number[], atOnce = false): PrepTask => {
    const r = reminderTimes(trip, kind, days, atOnce);
    return { kind, title, status, remindAt: r.times, timeZone: r.timeZone, ...extra };
  };

  // Insurance: an annual or bank policy covers the trip unless it ends first.
  const policy = prefs.insurance === 'annual' || prefs.insurance === 'card';
  const policyEndsFirst = policy && !!prefs.insuranceEnds && !!dates && prefs.insuranceEnds < dates.end;
  if (policy && !policyEndsFirst) {
    tasks.push(task('insurance', 'Travel insurance', 'covered', { date: prefs.insuranceEnds }));
  } else if (isDomestic(trip) && !trip.prep?.insurance) {
    // Few people insure a flight within their own country: mention it, don't nag.
    tasks.push(task('insurance', 'Travel insurance', 'notNeeded', { optional: true, remindAt: [] }));
  } else {
    tasks.push(
      task('insurance', 'Travel insurance', trip.prep?.insurance ?? 'todo', {
        ...(policyEndsFirst && { problem: 'insuranceEnds' as const, date: prefs.insuranceEnds }),
      }),
    );
  }

  if (isInternational(trip)) {
    // Visa: sorted, unless it runs out before the trip ends. Unanswered,
    // it's ticked off when every passport going needs nothing applied for.
    const visaShort = (trip.prep?.visa === 'done' || !!trip.visas) && !!trip.visaExpires && !!dates && trip.visaExpires < dates.end;
    const entry = tripEntry(trip, prefs);
    const unanswered = entryStatus(entry) === 'clear' ? 'covered' : 'todo';
    // Once anyone's own row has been answered, the rows decide: a "got it"
    // for the family doesn't hide the child nobody applied for.
    const rows = visaRows(trip, entry);
    const byPerson = trip.visas && rows.some((r) => trip.visas![r.key]) ? (visasSorted(rows, entry) ? 'done' : 'todo') : undefined;
    const answer = trip.prep?.visa === 'notNeeded' ? 'notNeeded' : (byPerson ?? trip.prep?.visa);
    tasks.push(
      task(
        'visa',
        'Visa and entry rules',
        visaShort ? 'todo' : (answer ?? unanswered),
        {
          date: trip.visaExpires,
          entry,
          ...(visaShort && { problem: 'visaExpires' as const }),
        },
        visaShort ? undefined : visaDays(entry),
        !visaShort && entry.checks.some(needsApplying),
      ),
    );

    // Passport: fine with 6 months left at the start; otherwise worth a check.
    // The passport that runs out first among the people going.
    const first = firstPassport(trip, prefs);
    const expires = first?.date;
    // The strictest rule among the destinations, when StashCall knows them all.
    // Some count the months from arrival, some from leaving, and "valid for
    // the whole stay" (0 months) means past the last day. AI summaries aren't trusted for this.
    const ruled = entry.checks.length > 0 && entry.checks.every((c) => c.rule && !c.rule.ai) ? entry.checks.map((c) => c.rule!) : [];
    const rules = ruled.length > 0 ? ruled.map((r) => ({ months: r.passportMonths, fromLeaving: !!r.passportFromLeaving })) : [{ months: PASSPORT_MONTHS, fromLeaving: false }];
    const needBy = (r: PassportRule) => (dates ? (r.months === 0 ? dates.end : addMonths(r.fromLeaving ? dates.end : dates.start, r.months)) : '');
    const strictest = rules.reduce((a, b) => (needBy(b) > needBy(a) ? b : a));
    const { months, fromLeaving } = strictest;
    const dateShort = !!expires && !!dates && expires < needBy(strictest);
    // People who keep their passport on their own phone send only a verdict
    // for each trip. One that's too short comes first: there's no date to compare.
    const going = travellers(trip, prefs.owners ?? []);
    const theirs = going.filter((p) => p.passportPrivate && !p.passportExpires);
    const privateShort = theirs.find((p) => p.passportChecks?.[trip.id] === 'short');
    const privateOk = theirs.filter((p) => p.passportChecks?.[trip.id] === 'ok');
    const waiting = theirs.filter((p) => !p.passportChecks?.[trip.id]).map((p) => p.name);
    const short = dateShort || !!privateShort;
    const key = privateShort ? `${privateShort.id}:short` : passportKey(first, dateShort);
    // An answer covers the passport it was given for. If someone else's now
    // runs out first (a new traveller, a new date), ask again.
    const answered = trip.passportCheckedFor === undefined || trip.passportCheckedFor === key ? trip.prep?.passport : undefined;
    // Fine when the dates here are, or when everyone's own phone says so.
    const known = !!expires || (privateOk.length > 0 && privateOk.length === going.length);
    const status: PrepTask['status'] = answered ?? (known && !short ? 'covered' : 'todo');
    tasks.push(
      task('passport', 'Passport', status, {
        ...(privateShort
          ? { whose: privateShort.name, whoseId: privateShort.id, private: true }
          : { date: expires, whose: first?.name, whoseId: first?.personId }),
        months,
        ...(fromLeaving && { fromLeaving }),
        ...(short && { problem: 'passportShort' as const }),
        ...(waiting.length > 0 && { waiting }),
        ackKey: key,
        // Only nag when we know there's a problem; an unknown date just shows on the card.
        ...(!short && { remindAt: [] }),
      }),
    );
  }
  return tasks;
}

/** How often a visa still to sort is brought up again, in days. */
const VISA_EVERY_DAYS = 3;
/** At most this many: phones limit how many reminders an app can queue. */
const VISA_REMINDERS = 10;

/**
 * When to remind about a visa StashCall knows is needed: from the day the
 * slowest one should be started, every few days until it's ticked off, as
 * no visa means no trip. Unknown: the usual 6 weeks and 10 days.
 */
function visaDays(entry: TripEntry): number[] | undefined {
  const leads = entry.checks.filter(needsApplying).map((c) => c.rule!.apply?.leadDays ?? 0);
  if (leads.length === 0) return undefined;
  const lead = Math.max(...leads);
  const every = Math.max(VISA_EVERY_DAYS, Math.ceil(lead / VISA_REMINDERS));
  const days: number[] = [];
  for (let d = lead; d > 0; d -= every) days.push(d);
  return days.length > 0 ? days : [1];
}

interface PassportRule {
  months: number;
  fromLeaving: boolean;
}

/** Which passport an answer was about: whose, and its date. */
/**
 * For this phone's person, whose passport date stays here: for each trip
 * they're on, whether it's valid long enough. Shared instead of the date.
 */
export function myPassportChecks(data: Pick<AppData, 'trips' | 'owners' | 'meId'> & PrepPrefs): Record<string, 'ok' | 'short'> | undefined {
  const me = data.owners.find((p) => p.id === data.meId);
  if (!me?.passportExpires) return undefined;
  const out: Record<string, 'ok' | 'short'> = {};
  for (const trip of data.trips) {
    if (!isGoing(trip, me.id)) continue;
    const alone = { ...trip, travellerIds: [me.id], prep: undefined, passportCheckedFor: undefined };
    const t = prepTasks(alone, { ...data, owners: [me] }).find((x) => x.kind === 'passport');
    if (t?.date) out[trip.id] = t.problem === 'passportShort' ? 'short' : 'ok';
  }
  return out;
}

/**
 * Which passport an answer was about: whose, and whether it was short. No
 * date: the key travels with the trip, and some dates stay on their phone.
 */
function passportKey(first: { personId?: string } | undefined, short: boolean): string {
  return first ? `${first.personId ?? 'household'}:${short ? 'short' : 'ok'}` : 'none';
}

/** Older builds put the expiry date in the key: never share that. */
export function datelessPassportKey(key: string | undefined): string | undefined {
  return key && /\d{4}-\d{2}-\d{2}/.test(key) ? `${key.split(':')[0]}:seen` : key;
}

/**
 * Marks a task done, not needed, or open again. A visa that's sorted goes
 * on the packing list as a one-off item for this trip, so the morning
 * reminders name it next to the passports.
 */
export function setPrep(data: AppData, tripId: string, kind: PrepKind, status: PrepStatus | undefined, newId: () => string, now = new Date()): AppData {
  const trip = data.trips.find((t) => t.id === tripId);
  if (!trip) return data;
  const prep = { ...trip.prep };
  if (status) prep[kind] = status;
  else delete prep[kind];
  let items = data.items;
  let itemIds = trip.itemIds;
  const visaItem = items.find((i) => i.tripId === tripId && i.presetId === 'visa');
  if (kind === 'visa' && status === 'done' && !visaItem) {
    const item: Item = { id: newId(), name: VISA_ITEM_NAME, moment: 'home', presetId: 'visa', tripId, createdAt: now.toISOString() };
    items = [...items, item];
    itemIds = [...itemIds, item.id];
  } else if (kind === 'visa' && status !== 'done' && visaItem) {
    items = items.filter((i) => i.id !== visaItem.id);
    itemIds = itemIds.filter((x) => x !== visaItem.id);
  }
  return {
    ...data,
    items,
    trips: data.trips.map((t) => {
      if (t.id !== tripId) return t;
      if (kind !== 'passport') return { ...t, prep, itemIds };
      return { ...t, prep, itemIds, passportCheckedFor: status ? prepTasks({ ...t, passportCheckedFor: undefined }, data).find((x) => x.kind === 'passport')?.ackKey : undefined };
    }),
  };
}

/**
 * One person's visa: applied for, or in hand. Once everyone's is, the
 * packing list gets the visas, as when the whole task is ticked off.
 */
export function setVisa(data: AppData, tripId: string, key: string, state: VisaState, newId: () => string, now = new Date()): AppData {
  const trips = data.trips.map((t) => (t.id === tripId ? { ...t, visas: { ...t.visas, [key]: { state, at: now.toISOString() } } } : t));
  const next = { ...data, trips };
  const trip = trips.find((t) => t.id === tripId);
  if (!trip) return data;
  const entry = tripEntry(trip, data);
  const sorted = visasSorted(visaRows(trip, entry), entry);
  if (sorted) return setPrep(next, tripId, 'visa', 'done', newId, now);
  return trip.prep?.visa === 'done' ? setPrep(next, tripId, 'visa', undefined, newId, now) : next;
}

/** Where a task's document photos live: the household policy, or the trip. */
function docsOwner(data: AppData, trip: Trip | undefined, kind: 'insurance' | 'visa'): 'household' | 'trip' {
  if (kind !== 'insurance' || !trip) return 'trip';
  // The household policy, while it covers this trip. Cover bought because
  // the policy ends first belongs to this trip only.
  return prepTasks(trip, data).find((t) => t.kind === 'insurance')?.status === 'covered' ? 'household' : 'trip';
}

/** Photos for a task. */
export function docsFor(data: AppData, trip: Trip, kind: 'insurance' | 'visa'): Ticket[] {
  // The household policy shows on every trip, next to any bought for this one.
  const household = kind === 'insurance' ? (data.insuranceDocs ?? []) : [];
  return [...household, ...(trip.docs?.[kind] ?? [])];
}

export function addDoc(data: AppData, tripId: string, kind: 'insurance' | 'visa', doc: Ticket): AppData {
  if (docsOwner(data, data.trips.find((t) => t.id === tripId), kind) === 'household') return { ...data, insuranceDocs: [...(data.insuranceDocs ?? []), doc] };
  return {
    ...data,
    trips: data.trips.map((t) =>
      t.id === tripId ? { ...t, docs: { ...t.docs, [kind]: [...(t.docs?.[kind] ?? []), doc] } } : t,
    ),
  };
}

/** Removes a photo wherever it is kept. */
export function removeDoc(data: AppData, docId: string): AppData {
  const drop = (list?: Ticket[]) => list?.filter((d) => d.id !== docId);
  return {
    ...data,
    insuranceDocs: drop(data.insuranceDocs),
    trips: data.trips.map((t) =>
      t.docs ? { ...t, docs: { insurance: drop(t.docs.insurance), visa: drop(t.docs.visa) } } : t,
    ),
  };
}
