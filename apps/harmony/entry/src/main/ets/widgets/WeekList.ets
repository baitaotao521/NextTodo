import { resourceManager } from '@kit.LocalizationKit';
import { dated, MOST, sameTime, titled } from './AgendaList';
import { Colors } from './Colors';
import { day, isoDay, label, midnight, overdue, timeLabel, upperFirst } from './Due';
import { badgeViews, countdown, folderName, scaleOf, signedIn, titleOf, toneOf } from './Frame';
import { AppKept, Card, Completing, Entry, listOf, occurrence, timeDue, writtenDays } from './Kept';
import { PlacedEntry, same, Spot, Ticked } from './NextList';
import { languageOf } from './Say';
import { CardView, Circle, DayGroup, DayHead, DayTone, DueRow, DueTone, Mark, WeekDay } from './View';

/** The “一周” card (docs/android/widgets.md#一周, docs/harmonyos.md#小组件): seven days to pick one of, and
 * what is due on it, to tick off. Which day is picked the card page keeps. */

/** What the card lists: what is overdue, and what each day lists. */
export interface Lists {
  overdue: Entry[];
  due: Map<string, Entry[]>;
}

/** The tasks ticked off in the session and being completed, where they were in the card `id`'s lists. */
function placedIn(id: string, kept: AppKept, ticking: Map<string, Ticked>): PlacedEntry[] {
  return Array.from(ticking.values()).filter((t) => t.token === kept.session?.token && t.entries.has(id))
    .map((t) => t.entries.get(id) as PlacedEntry);
}

/** A task being completed, put back at one of its places. */
interface Put {
  entry: Entry;
  spot: Spot;
}

/** What the card `id` lists at `now`, none signed out: the tasks ticked off stay where they were, whatever
 * lists come meanwhile, as on the “接下来” card. */
export function lists(id: string, kept: AppKept, now: Date, ticking: Map<string, Ticked>): Lists {
  if (!signedIn(kept)) {
    const none: Lists = { overdue: [], due: new Map<string, Entry[]>() };
    return none;
  }
  const today = isoDay(now);
  const placed = placedIn(id, kept, ticking);
  const all = dated(kept, listOf(id, kept), today, placed.map((p) => p.entry));
  const listed = all.flatMap((d) => d.entries);
  const overdue = all[0].entries;
  const due = new Map<string, Entry[]>();
  all.slice(1).forEach((d) => due.set(d.date as string, d.entries));
  const puts: Put[] = [];
  for (const p of placed.filter((p) => !listed.some((e) => sameTime(e, p.entry)))) {
    p.at.forEach((s) => puts.push({ entry: p.entry, spot: s }));
  }
  for (const put of puts.sort((a, b) => a.spot.index - b.spot.index)) {
    const date = put.spot.date;
    const into = date === undefined ? overdue : due.get(date) ?? [];
    into.splice(Math.min(put.spot.index, into.length), 0, put.entry);
    if (date !== undefined) {
      due.set(date, into);
    }
  }
  return { overdue: overdue, due: due };
}

/** Where `c` is in the card `id`'s lists, the time due now of its task. */
export function placeOf(id: string, kept: AppKept, now: Date, ticking: Map<string, Ticked>, c: Completing): PlacedEntry | undefined {
  const l = lists(id, kept, now, ticking);
  const at: Spot[] = [];
  const found: Entry[] = [];
  const look = (list: Entry[], date?: string): void => {
    const index = list.findIndex((e) => e.id === c.task && e.later !== true && same(occurrence(e.due, e.completions), c.occurrence));
    if (index >= 0) {
      at.push({ date: date, index: index });
      found.push(list[index]);
    }
  };
  look(l.overdue);
  l.due.forEach((list: Entry[], date: string) => look(list, date));
  return found.length === 0 ? undefined : { entry: found[0], at: at };
}

/** What `l` lists on `date`. */
export const dueOn = (l: Lists, date: string): Entry[] => l.due.get(date) ?? [];

/** The seven days of the cards of the week at `now`: from today, or from the start of this week as the look
 * says, weeks starting as the app's settings have them. */
export function weekDates(kept: AppKept, now: Date): string[] {
  const sunday = writtenDays()?.week_start === 'sunday';
  const first = kept.look.week === 'week' ?
    new Date(now.getFullYear(), now.getMonth(), now.getDate() - (now.getDay() - (sunday ? 0 : 1) + 7) % 7) : midnight(now);
  return [0, 1, 2, 3, 4, 5, 6].map((i) => isoDay(new Date(first.getFullYear(), first.getMonth(), first.getDate() + i)));
}

/** The heads of the days `dates` as of `now`, each with the `dots` it has. */
export function heads(dates: string[], kept: AppKept, say: resourceManager.ResourceManager, now: Date,
  dots: (date: string, dark: boolean) => string[]): DayHead[] {
  const today = isoDay(now);
  const written = writtenDays();
  const names = weekdays(languageOf(say));
  const light = new Colors(kept.look, kept.colors, false);
  const dark = new Colors(kept.look, kept.colors, true);
  return dates.map((date): DayHead => {
    const index = written === undefined ? -1 : Math.round((day(date).getTime() - day(written.from).getTime()) / 86_400_000);
    const holiday = index >= 0 && written !== undefined && index < written.days.length ? written.days[index].holiday : undefined;
    const tone = (colors: Colors, isDark: boolean): DayTone => ({
      dots: dots(date, isDark),
      holiday: holiday === undefined ? undefined : colors.holiday(holiday === 'off', false),
      picked: holiday === undefined ? undefined : colors.holiday(holiday === 'off', true),
    });
    return {
      date: date,
      weekday: date === today ? say.getStringSync($r('app.string.today_in_week').id) : names[day(date).getDay()],
      number: `${day(date).getDate()}`,
      holiday: holiday === undefined ? undefined : say.getStringSync(holiday === 'off' ? $r('app.string.day_off_mark').id : $r('app.string.workday_mark').id),
      light: tone(light, false),
      dark: tone(dark, true),
    };
  });
}

/** The days of the week from Sunday, named as short as still tells them apart: the narrow names in Chinese,
 * `五`; in English, where two are `T`, the short ones, `Fri`. */
export function weekdays(language: string): string[] {
  // 2026-11-01 is a Sunday.
  const names = (style: 'narrow' | 'short'): string[] => [0, 1, 2, 3, 4, 5, 6]
    .map((i) => new Intl.DateTimeFormat(language, { weekday: style }).format(new Date(2026, 10, 1 + i)));
  const narrow = names('narrow');
  return new Set(narrow).size === 7 ? narrow : names('short');
}

/** What the card `id`, of `card`, shows at `now`. */
export function weekView(id: string, card: Card, kept: AppKept, say: resourceManager.ResourceManager, now: Date,
  ticking: Map<string, Ticked>, told?: string): CardView {
  const look = kept.look;
  const shows = signedIn(kept);
  const today = isoDay(now);
  const l = lists(id, kept, now, ticking);
  const ticked = Array.from(ticking.entries()).filter((e) => e[1].token === kept.session?.token);
  const language = languageOf(say);
  const light = new Colors(look, kept.colors, false);
  const dark = new Colors(look, kept.colors, true);
  const colorsOf = (e: Entry, isDark: boolean): Colors => new Colors(look, kept.colors, isDark, e.mine === false);
  const mark = (e: Entry, isDark: boolean, dashed: boolean): Mark => {
    const colors = colorsOf(e, isDark);
    return { mark: dashed ? colors.rail : colors.mark(e.folder), onMark: colors.onMark(e.folder) };
  };
  const row = (e: Entry, on: string, oneLine: boolean): DueRow => {
    const at = occurrence(e.due, e.completions);
    const todo = e.status === 'ready' && e.later !== true;
    const circle: Circle = {
      dashed: !todo,
      ticked: ticked.some((t) => t[0] === e.id && e.later !== true && same(t[1].at, at)),
      complete: todo && e.editable !== false ? JSON.stringify(new Completing(e.id, e.title, at)) : undefined,
      light: mark(e, false, !todo),
      dark: mark(e, true, !todo),
    };
    const tone = (isDark: boolean): DueTone => {
      const colors = colorsOf(e, isDark);
      // A later time is due when the one now is done: it is late only by that one, which is not its own.
      return { text: colors.text, secondary: colors.secondary, time: e.later !== true && overdue(e.due, now) ? colors.overdue : colors.secondary };
    };
    return {
      task: e.id,
      title: e.title,
      later: e.later === true ? say.getStringSync($r('app.string.a_later_time').id) : undefined,
      // Overdue from a day before the one it is listed on, it says which.
      time: e.later !== true && e.due.date < on ? upperFirst(label(e.due, now, countdown(kept, e.tags), say, language, e.due.from)) :
        timeLabel(timeDue(e), now, say, language, false),
      folder: oneLine || e.folder === '/' ? undefined : folderName(e.folder),
      circle: circle,
      badges: badgeViews(e.badges, look, kept.colors),
      light: tone(false),
      dark: tone(true),
    };
  };
  const dots = (date: string, isDark: boolean): string[] => dueOn(l, date).slice(0, 3)
    .map((e) => e.later !== true && overdue(e.due, now) ? colorsOf(e, isDark).overdue : colorsOf(e, isDark).mark(e.folder));
  const weekDay = (h: DayHead): WeekDay => {
    const date = h.date;
    const late = date === today ? l.overdue : [];
    const entries = [...late, ...dueOn(l, date)];
    const shown = entries.slice(0, MOST);
    // The grey circle of what waits, or of a later time, tells no folder.
    const told = shown.every((e) => e.folder === '/' || e.status === 'ready' && e.later !== true) && light.byFolder(shown.map((e) => e.folder));
    const oneLine = look.folders === 'show' ? false : look.folders === 'hide' ? true : told;
    const groups: DayGroup[] = [];
    if (shown.length > 0 && late.length > 0) {
      groups.push({ title: titled(undefined, now, say, language), overdue: true, rows: shown.slice(0, late.length).map((e) => row(e, date, oneLine)) });
    }
    if (shown.length > late.length) {
      groups.push({ title: titled(date, now, say, language), overdue: false, rows: shown.slice(late.length).map((e) => row(e, date, oneLine)) });
    }
    return {
      date: date,
      weekday: h.weekday,
      number: h.number,
      holiday: h.holiday,
      light: h.light,
      dark: h.dark,
      groups: groups,
      oneLine: oneLine,
      title: titled(date, now, say, language),
      note: entries.length > 0 ? undefined : say.getStringSync(date < today ? $r('app.string.nothing_open_on_day').id : $r('app.string.nothing_due_on_day').id),
      more: entries.length > MOST ? say.getPluralStringValueSync($r('app.plural.more').id, entries.length - MOST) : undefined,
    };
  };
  return {
    kind: 'week',
    light: toneOf(light),
    dark: toneOf(dark),
    title: titleOf(id, card, kept, $r('app.string.widget_week'), say),
    refresh: look.refresh,
    add: look.add,
    opens: 'nexttodo://calendar',
    scale: scaleOf(look),
    oneLine: false,
    narrow: false,
    note: shows ? undefined : say.getStringSync($r('app.string.open_to_sign_in').id),
    week: shows ? { days: heads(weekDates(kept, now), kept, say, now, dots).map(weekDay), today: today } : undefined,
    told: told,
  };
}
