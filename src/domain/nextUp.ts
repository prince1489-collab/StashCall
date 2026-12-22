import type { AppData } from '../storage/store';
import { countryName } from './countries';
import { DEFAULTS } from './defaults';
import { savedItems } from './household';
import { isGoing, packers, passportIsTheirs, travellers } from './people';
import { pinPrompts } from './pinPrompts';
import { presetsFor } from './presets';
import { isInternational, prepTasks } from './prep';
import { addMinutes, zonedToInstant } from './time';
import { tripSpan } from './trips';
import type { TimelineStep, Trip } from './types';
import { visaRows } from './visas';

/**
 * "Next up" on Today: one short list of what still needs doing for the
 * coming trip, most important first. It replaces the setup card, the pin
 * prompts and the "Before you go" card, which used to compete.
 */
export type NextUpKey = 'alarms' | 'visa' | 'passport' | 'passports' | 'items' | 'kidsItems' | 'children' | 'split' | 'insurance' | 'home' | 'backup' | `stay:${string}`;

export interface NextUp {
  key: NextUpKey;
  title: string;
  why: string;
  /** The trip can't happen, or nobody hears the alarm, without it: shown right up to the day. */
  stopper?: boolean;
  /** What "Not now" remembers, for things a trip can do without. */
  dismiss?: string;
  /** For a stay's pin: the stop it belongs to. */
  stop?: string;
}

/** How many show before "Show all". */
export const NEXT_UP_MAX = 3;

const list = (n: string[]) => (n.length > 1 ? `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}` : n[0]);
const VISA_WORD: Record<string, string> = { eta: 'travel authorisation', evisa: 'e-visa', visa: 'visa' };

/** Whether this trip's way there has begun: nothing left to sort before it. */
function outboundGone(trip: Trip, now: Date): boolean {
  const f = trip.flight;
  if (f) return zonedToInstant(f.departure, f.timeZone).getTime() <= now.getTime();
  const span = tripSpan(trip);
  return !!span && span.start.getTime() <= now.getTime();
}

/**
 * `plan` is the trip as this phone's person travels it; `trip` is the
 * shared one. `soon` is within a day of the next step: only what could stop
 * the trip still shows.
 */
export function nextUp(
  plan: Trip,
  trip: Trip,
  data: AppData,
  phone: { alarmsOk: boolean; backedUp: boolean; soon: boolean },
  now: Date,
): NextUp[] {
  const out: NextUp[] = [];
  const dismissed = data.pinPromptsDismissed ?? [];
  const gone = outboundGone(plan, now);
  // First: a plan nobody hears is no plan.
  if (!phone.alarmsOk) out.push({ key: 'alarms', title: 'Make sure it rings', why: 'Check your phone, then ring a test alarm', stopper: true });

  if (!gone) {
    const going = travellers(trip, data.owners);
    const tasks = prepTasks(plan, data);
    const visa = tasks.find((t) => t.kind === 'visa' && t.status === 'todo');
    const passport = tasks.find((t) => t.kind === 'passport' && t.status === 'todo');
    const insurance = tasks.find((t) => t.kind === 'insurance' && t.status === 'todo');
    const abroad = isInternational(plan);
    // Those whose passport this phone looks after: children and anyone without the app, and its own person.
    const unset = going.filter((p) => !passportIsTheirs(p, data.meId) && !p.passportCountry);
    const rows = visa?.entry ? visaRows(trip, visa.entry).filter((r) => r.state !== 'got') : [];
    if (visa && rows.length > 0) {
      const countries = [...new Set(rows.map((r) => r.country))];
      const word = countries.length === 1 ? `${countryName(countries[0])} ${VISA_WORD[rows[0].check.rule!.need] ?? 'visa'}` : 'visa';
      const takes = rows[0].check.rule!.apply?.takes;
      const waiting = rows.every((r) => r.state === 'applied');
      out.push({
        key: 'visa',
        title: rows.length === 1 ? `${rows[0].name}: ${word}` : `${rows.length} people need ${/^[aeiou]/i.test(word) ? 'an' : 'a'} ${word}`,
        why: waiting
          ? 'Applied for. Tick it off when it arrives'
          : rows.length === 1
            ? takes
              ? `${/^usually/i.test(takes) ? takes : `Takes ${takes.toLowerCase()}`}. No visa, no boarding`
              : 'No visa, no boarding'
            : `Still to apply: ${list([...new Set(rows.filter((r) => r.state === 'needed').map((r) => r.name))])}`,
        stopper: true,
      });
    } else if (visa && !(abroad && unset.length > 0)) {
      out.push({ key: 'visa', title: 'Check visa and entry rules', why: visa.problem ? 'Your visa runs out before the trip ends' : 'Some take weeks', stopper: true });
    }
    if (abroad && unset.length > 0)
      out.push({
        key: 'passports',
        title: unset.length === 1 && unset[0].id === data.meId ? 'Add your passport' : 'Add passports',
        why: unset.length === 1 && unset[0].id === data.meId ? 'For visa rules and renewal warnings' : `${list(unset.map((p) => p.name))}: who needs a visa depends on it`,
        stopper: true,
      });
    // A passport that's too short stops the trip. An unknown date is worth adding, once.
    if (passport?.problem) out.push({ key: 'passport', title: passport.whose ? `Check ${passport.whose}'s passport` : 'Check your passport', why: 'It may run out too soon for this trip', stopper: true });
    else if (passport && unset.length === 0 && !dismissed.includes(`passport:${trip.id}`))
      out.push({ key: 'passport', title: 'Check passport dates', why: 'You can be turned away with under 6 months left', dismiss: `passport:${trip.id}` });

    if (savedItems(data.items).length === 0) out.push({ key: 'items', title: 'Pick what you tend to forget', why: 'Your reminders name them' });
    const childGoing = going.some((p) => p.child);
    const kids = new Set(presetsFor(true).filter((p) => p.kids).map((p) => p.id));
    if (childGoing && savedItems(data.items).length > 0 && !data.items.some((i) => i.presetId && kids.has(i.presetId)) && !dismissed.includes('kidsItems'))
      out.push({ key: 'kidsItems', title: "Add the children's things", why: 'Nappies, milk, spare clothes, medicine', dismiss: 'kidsItems' });
    // A child added after the trip was planned: the plan still allows an hour.
    const legs = [trip.flight, trip.returnFlight, ...(trip.stops ?? []).map((s) => s.flight)];
    if (childGoing && legs.some((f) => f?.getReadyMinutes === DEFAULTS.getReadyMinutes) && !dismissed.includes(`children:${trip.id}`))
      out.push({ key: 'children', title: 'Travelling with children?', why: 'Start getting ready 30 minutes earlier', dismiss: `children:${trip.id}` });
    const adults = packers(data.owners).filter((p) => isGoing(trip, p.id));
    const onTrip = data.items.filter((i) => trip.itemIds.includes(i.id));
    if (adults.length > 1 && onTrip.length > 1 && !onTrip.some((i) => i.packerId) && !dismissed.includes(`split:${trip.id}`))
      out.push({ key: 'split', title: 'Split the packing', why: 'Each phone reminds only about its own share', dismiss: `split:${trip.id}` });
    if (insurance && !dismissed.includes(`insurance:${trip.id}`))
      out.push({
        key: 'insurance',
        title: insurance.problem ? 'Renew your travel insurance' : 'Travel insurance',
        why: insurance.problem ? 'It ends before this trip does' : 'Buy it early, so cancelling is covered too',
        dismiss: `insurance:${trip.id}`,
      });
  }

  for (const p of pinPrompts(plan, data, now))
    out.push({
      key: p.kind === 'home' ? 'home' : (p.key as `stay:${string}`),
      title: p.title,
      why: p.text,
      dismiss: p.key,
      ...(p.stop && { stop: p.stop }),
    });
  if (!phone.backedUp && !dismissed.includes('backup'))
    out.push({ key: 'backup', title: 'Keep this trip safe if you lose your phone', why: 'Back it up with your email', dismiss: 'backup' });

  return phone.soon ? out.filter((t) => t.stopper) : out;
}

/** The leave time that matters next, when there is one to come. A move across town counts too. */
export function nextLeave(steps: TimelineStep[], now: Date): TimelineStep | undefined {
  return steps.find((s) => ['leave', 'stopLeave', 'returnLeave', 'moveOn'].includes(s.kind) && s.at.getTime() > now.getTime());
}

/** Within two days of a leave alarm: when a phone that can't ring needs a red line, not a to-do. */
export function leaveSoon(steps: TimelineStep[], now: Date): boolean {
  // Only the ones that ring: a move by road is a quiet reminder.
  const leave = steps.find((s) => ['leave', 'stopLeave', 'returnLeave'].includes(s.kind) && s.at.getTime() > now.getTime());
  return !!leave && leave.at.getTime() <= addMinutes(now, 48 * 60).getTime();
}
