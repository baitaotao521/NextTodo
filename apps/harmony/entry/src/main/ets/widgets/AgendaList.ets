import { formInfo } from '@kit.FormKit';
import { resourceManager } from '@kit.LocalizationKit';
import { Colors } from './Colors';
import { day, deadline, isoDay, label, overdue, shortLabel, startOf, timeLabel, upperFirst } from './Due';
import { badgeViews, countdown, folderName, low, narrow, scaleOf, signedIn, titleOf, toneOf } from './Frame';
import { AppKept, Card, Entry, hidden, Listed, listOf, occurrence, timeDue } from './Kept';
import { same } from './NextList';
import { languageOf } from './Say';
import { CardView, DayGroup, DueRow, DueTone } from './View';

/** The “日程” card (docs/android/widgets.md#日程, docs/harmonyos.md#小组件): what is due each of the next
 * days. */

/** How many days from today it lists. */
const DAYS = 7;

/** The most tasks it lists, the rest only counted, as on Android; and the “一周” card on a day. */
export const MOST = 30;

/** What is due on `date`; with none, what is overdue. */
export interface Dated {
  date?: string;
  entries: Entry[];
}

/** The days of the agenda the cards keep: from the first of last month's six weeks to the last of the month
 * after next's, which the “月历” card turns through, as the app's `agendaSpan`. */
export interface Span {
  from: string;
  days: number;
}

/** The span as of `now`, weeks starting on Sunday or not. */
export function span(now: Date, sunday: boolean): Span {
  const grid = (first: Date): Date =>
    new Date(first.getFullYear(), first.getMonth(), first.getDate() - (first.getDay() - (sunday ? 0 : 1) + 7) % 7);
  const from = grid(new Date(now.getFullYear(), now.getMonth() - 1, 1));
  const last = grid(new Date(now.getFullYear(), now.getMonth() + 2, 1));
  return { from: isoDay(from), days: Math.round((last.getTime() - from.getTime()) / 86_400_000) + 42 };
}

/** Whether both are the time due now of a task, the same one. */
export const sameTime = (a: Entry, b: Entry): boolean =>
  a.later !== true && b.later !== true && a.id === b.id && same(occurrence(a.due, a.completions), occurrence(b.due, b.completions));

/** What `list` has as of `today`, but for those done from a card (later times of repeating ones stay) unless
 * `ticked` off and being completed: what is overdue, with what was due on the days before and is open still,
 * but for the later times of repeating ones; and what each day lists, the days before what is open still on them
 * but for the later times, a span due later too. What the list has as overdue but is not, the clock having been
 * turned back, goes first on its day. */
export function dated(kept: AppKept, list: Listed | undefined, today: string, ticked: Entry[] = []): Dated[] {
  const shows = (e: Entry): boolean => e.later === true || !hidden(kept.done, e.id, occurrence(e.due, e.completions), list?.seq) ||
    ticked.some((t) => sameTime(t, e));
  const listed = (list?.agenda?.overdue ?? []).filter(shows);
  const overdue = listed.filter((e) => e.due.date < today);
  const days = new Map<string, Entry[]>();
  const add = (date: string, e: Entry): void => {
    days.set(date, [...(days.get(date) ?? []), e]);
  };
  listed.filter((e) => e.due.date >= today).forEach((e) => add(e.due.date, e));
  for (const d of list?.agenda?.days ?? []) {
    const entries = d.tasks.filter((e) => shows(e) && (d.date >= today || e.later !== true));
    entries.forEach((e) => add(d.date, e));
    if (d.date < today) {
      // Once due, once, a span over several of the days too.
      overdue.push(...entries.filter((e) => e.due.date < today && !overdue.some((o) => o.id === e.id)));
    }
  }
  const dates = Array.from(days.keys()).sort();
  const before: Dated = { entries: overdue };
  return [before, ...dates.map((date): Dated => ({ date: date, entries: days.get(date) ?? [] }))];
}

/** The days the card `id` lists at `now`, from what is overdue to the 7th day: the first tasks of them; and how
 * many more there are. */
function listed(id: string, kept: AppKept, now: Date): Dated[] {
  const end = isoDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + DAYS));
  // The clock turned back, what is kept may go on past the days from today.
  const today = isoDay(now);
  return dated(kept, listOf(id, kept), today).filter((d) => d.date === undefined || d.date >= today && d.date < end);
}

/** `已逾期` over what is overdue, `今天`, `明天`, then `周日 11月22日`, `Sun, Nov 22`. */
export function titled(date: string | undefined, now: Date, say: resourceManager.ResourceManager, language: string): string {
  if (date === undefined) {
    return say.getStringSync($r('app.string.overdue').id);
  }
  const at = day(date);
  const days = Math.round((at.getTime() - day(isoDay(now)).getTime()) / 86_400_000);
  if (days === 0) {
    return say.getStringSync($r('app.string.today').id);
  } else if (days === 1) {
    return say.getStringSync($r('app.string.tomorrow').id);
  }
  const written = at.getFullYear() === now.getFullYear() ? new Intl.DateTimeFormat(language, { month: 'short', day: 'numeric' }) :
    new Intl.DateTimeFormat(language, { year: 'numeric', month: 'short', day: 'numeric' });
  return say.getStringSync($r('app.string.weekday_date').id, new Intl.DateTimeFormat(language, { weekday: 'short' }).format(at),
    written.format(at));
}

/** What the card `id`, of `card`, shows at `now`. */
export function agendaView(id: string, card: Card, kept: AppKept, say: resourceManager.ResourceManager, now: Date,
  told?: string): CardView {
  const look = kept.look;
  const shows = signedIn(kept);
  const all = shows ? listed(id, kept, now) : [];
  let left = MOST;
  const days: Dated[] = [];
  for (const d of all) {
    const entries = d.entries.slice(0, left);
    left -= entries.length;
    if (entries.length > 0) {
      days.push({ date: d.date, entries: entries });
    }
  }
  const more = all.reduce((n, d) => n + d.entries.length, 0) - (MOST - left);
  const oneLine = look.folders === 'show' ? false : look.folders === 'hide' ? true : card.dimension !== formInfo.FormDimension.Dimension_4_4;
  const language = languageOf(say);
  const tones = (e: Entry, dark: boolean): DueTone => {
    const colors = new Colors(look, kept.colors, dark, e.mine === false);
    // A later time is due when the one now is done: it is late only by that one, which is not its own.
    return { text: colors.text, secondary: colors.secondary, time: e.later !== true && overdue(e.due, now) ? colors.overdue : colors.secondary };
  };
  const row = (e: Entry, late: boolean): DueRow => ({
    task: e.id,
    title: e.title,
    later: e.later === true ? say.getStringSync($r('app.string.a_later_time').id) : undefined,
    // Narrow, the day short.
    time: !late ? timeLabel(timeDue(e), now, say, language, narrow(card)) :
      upperFirst(narrow(card) ? shortLabel(e.due, now, countdown(kept, e.tags), say, language, e.due.from) : label(e.due, now, countdown(kept, e.tags), say, language, e.due.from)),
    folder: oneLine || e.folder === '/' ? undefined : folderName(e.folder),
    badges: badgeViews(e.badges, look, kept.colors),
    light: tones(e, false),
    dark: tones(e, true),
  });
  let note: string | undefined = undefined;
  if (!shows) {
    note = say.getStringSync($r('app.string.open_to_sign_in').id);
  } else if (days.length === 0 && more === 0) {
    note = say.getPluralStringValueSync($r('app.plural.nothing_due_in_days').id, DAYS);
  }
  const light = new Colors(look, kept.colors, false);
  const dark = new Colors(look, kept.colors, true);
  return {
    kind: 'agenda',
    light: toneOf(light),
    dark: toneOf(dark),
    title: titleOf(id, card, kept, $r('app.string.widget_agenda'), say),
    refresh: look.refresh && !low(card),
    add: false,
    opens: 'nexttodo://calendar',
    scale: scaleOf(look),
    oneLine: oneLine,
    narrow: narrow(card),
    note: note,
    days: note === undefined ? days.map((d): DayGroup => ({
      title: titled(d.date, now, say, language),
      overdue: d.date === undefined,
      rows: d.entries.map((e) => row(e, d.date === undefined)),
    })) : [],
    more: note === undefined && more > 0 ? say.getPluralStringValueSync($r('app.plural.more').id, more) : undefined,
    told: told,
  };
}

/** When what the card `id` shows next comes to be otherwise: as a task it lists falls due, or at the next
 * midnight, when the days move on; with `starts`, as the next task starts, which can be done from then. */
export function agendaChangesAt(id: string, kept: AppKept, now: Date, starts: boolean): Date {
  const times = listed(id, kept, now).flatMap((d) => d.entries).filter((e) => e.later !== true).map((e) => deadline(e.due));
  const start = listOf(id, kept)?.nextStart;
  if (starts && start !== undefined) {
    times.push(startOf(start));
  }
  return [...times.filter((t) => t.getTime() > now.getTime()), new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)]
    .sort((a, b) => a.getTime() - b.getTime())[0];
}
