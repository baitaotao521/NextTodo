import { resourceManager } from '@kit.LocalizationKit';
import { Colors } from './Colors';
import { day, isoDay, overdue } from './Due';
import { scaleOf, signedIn, toneOf } from './Frame';
import { AppKept, Card, DayLabel, Entry, listOf, writtenDays } from './Kept';
import { Ticked } from './NextList';
import { languageOf } from './Say';
import { Bar, BlockTone, CardView, MonthDay, MonthPage, MonthTone } from './View';
import { dueOn, lists, weekdays } from './WeekList';

/** The “月历” card (docs/android/widgets.md#月历, docs/harmonyos.md#小组件): the month's weeks and the titles of
 * what is due on their days, done ones struck. Which month it shows the card page keeps. */

/** The months the arrows turn through, from this one. */
const MONTHS = [-1, 0, 1, 2];

/** As the card page draws them: the header, lower than the other cards' to leave the weeks the height; with
 * no title, the other cards', or just a gap with no buttons either; the weekdays' row; below the weeks; above
 * a day's number. */
const HEAD = 38;
const PLAIN_HEAD = 36;
const NO_HEAD = 10;
const WEEKDAYS = 14;
const BOTTOM = 4;
const CELL_TOP = 2;

/** The lines of a day at most, its number's line apart, as on Android. */
const MOST_LINES = 9;

/** How a title looks, by what it is of, as the time grid's blocks; also how much it matters, the least most,
 * which a line of a few takes. */
const OVERDUE = 0;
const READY = 1;
const WAITING = 2;
const LATER = 3;
const DONE = 4;

const stateOf = (e: Entry, ended: boolean, now: Date): number =>
  ended ? DONE : e.later === true ? LATER : overdue(e.due, now) ? OVERDUE : e.status === 'ready' ? READY : WAITING;

/** A task listed on a day, and whether it has ended then: done, or given up. */
interface OnDay {
  entry: Entry;
  ended: boolean;
}

/** What the card `id`, of `card`, shows at `now`. */
export function monthView(id: string, card: Card, kept: AppKept, say: resourceManager.ResourceManager, now: Date,
  ticking: Map<string, Ticked>, told?: string): CardView {
  const look = kept.look;
  const scale = scaleOf(look);
  const shows = signedIn(kept);
  const today = isoDay(now);
  const l = lists(id, kept, now, ticking);
  const list = shows ? listOf(id, kept) : undefined;
  const written = writtenDays();
  const sunday = written?.week_start === 'sunday';
  const language = languageOf(say);
  // What has ended each day, done or given up, or a time of a repeating one done: due then, at the time it is
  // due now, should it still be, as on Android.
  const ended = new Map<string, Entry[]>();
  (list?.agenda?.days ?? []).forEach((d) => ended.set(d.date, (d.done ?? []).map((e): Entry => ({
    id: e.id, title: e.title, folder: e.folder, due: { date: d.date, time: e.due?.time }, status: e.status, tags: e.tags,
    mine: e.mine, done_on: e.done_on,
  }))));
  // The tag written with each day: of the tags marked on the month, in the order the settings list them, the
  // first a task due then has, done here or not, a later time on the day it is listed with; or one that has
  // ended then, but for one given up (docs/design/tags.md#颜色和日历标记).
  const tagged = new Map<string, Entry[]>();
  const tag = (date: string, e: Entry): void => {
    tagged.set(date, [...(tagged.get(date) ?? []), e]);
  };
  (list?.agenda?.overdue ?? []).forEach((e) => tag(e.due.date, e));
  for (const d of list?.agenda?.days ?? []) {
    d.tasks.forEach((e) => tag(d.date, e));
    (ended.get(d.date) ?? []).filter((e) => !(e.status === 'dropped' && e.done_on === undefined)).forEach((e) => tag(d.date, e));
  }
  const marks = written?.marks ?? [];
  const markOf = (date: string): string | undefined =>
    marks.find((m) => (tagged.get(date) ?? []).some((e) => (e.tags ?? []).includes(m)));
  // Those due, then those ended, each by the time they are due, those with one first, as the app's.
  const listedOn = (date: string): OnDay[] => [
    ...dueOn(l, date, today).map((e): OnDay => ({ entry: e, ended: false })),
    ...(ended.get(date) ?? []).map((e): OnDay => ({ entry: e, ended: true })),
  ].sort((a, b) => a.ended !== b.ended ? (a.ended ? 1 : -1) : (a.entry.due.time ?? '99') < (b.entry.due.time ?? '99') ? -1 : (a.entry.due.time ?? '99') > (b.entry.due.time ?? '99') ? 1 : 0);
  const labelOf = (date: string): DayLabel | undefined =>
    written?.days[Math.round((day(date).getTime() - day(written.from).getTime()) / 86_400_000)];
  const blockTone = (state: number, e: Entry | undefined, theirs: boolean, dark: boolean): BlockTone => {
    const colors = new Colors(look, kept.colors, dark, theirs);
    if (state === OVERDUE) {
      return { ground: colors.late, text: colors.overdue };
    } else if (state === READY) {
      const ready = colors.ready(e?.folder);
      return { ground: ready[0], text: ready[1] };
    } else if (state === WAITING) {
      return { ground: colors.waiting, text: colors.onWaiting };
    } else if (state === LATER) {
      // A ring in the time grid, a faint ground here.
      return { ground: colors.divider, text: colors.later(e?.folder) };
    }
    return { ground: colors.ended(e?.folder), text: colors.done };
  };
  const bar = (text: string, state: number, e: Entry | undefined, theirs: boolean): Bar =>
    ({ text: text, done: state === DONE, light: blockTone(state, e, theirs, false), dark: blockTone(state, e, theirs, true) });
  const page = (by: number): MonthPage => {
    const first = new Date(now.getFullYear(), now.getMonth() + by, 1);
    const into = (first.getDay() - (sunday ? 0 : 1) + 7) % 7;
    const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    // Four to six, as the app's month.
    const weeks = Math.floor((into + days + 6) / 7);
    const head = look.title ? HEAD : look.refresh || look.add ? PLAIN_HEAD : NO_HEAD;
    const row = (card.height - head - WEEKDAYS * scale - BOTTOM) / weeks;
    // A day's number takes a line of 12 large text; a title one of 10, and a little.
    const room = row - 16 * scale - CELL_TOP - 1;
    const lines = Math.max(0, Math.min(MOST_LINES, Math.floor(room / (14 * scale + 2))));
    const dots = room >= 7;
    const cell = (i: number): MonthDay => {
      const at = new Date(first.getFullYear(), first.getMonth(), 1 - into + i);
      const date = isoDay(at);
      const inMonth = at.getMonth() === first.getMonth();
      const entries = listedOn(date);
      const states = entries.map((x) => stateOf(x.entry, x.ended, now));
      // As the app's month, only what has not ended, at most three, those overdue first.
      const dotted = lines > 0 || !dots ? [] : states.map((_, k) => k).filter((k) => states[k] !== DONE).slice(0, 3)
        .sort((a, b) => Number(states[a] !== OVERDUE) - Number(states[b] !== OVERDUE));
      const mark = markOf(date);
      const label = labelOf(date);
      const holiday = label?.holiday;
      let bars: Bar[] = [];
      let more: string | undefined = undefined;
      if (lines === 1 && entries.length > 1) {
        bars = [bar(say.getPluralStringValueSync($r('app.plural.tasks').id, entries.length), Math.min(...states), undefined,
          entries.every((x) => x.entry.mine === false))];
      } else if (lines > 0) {
        // The last line says how many more there are.
        const shown = entries.length <= lines ? entries.length : lines - 1;
        bars = entries.slice(0, shown).map((x, k) => bar(x.entry.title, states[k], x.entry, x.entry.mine === false));
        more = shown < entries.length ? `+${entries.length - shown}` : undefined;
      }
      const tone = (dark: boolean): MonthTone => {
        const colors = new Colors(look, kept.colors, dark);
        const theirs = new Colors(look, kept.colors, dark, true);
        return {
          number: inMonth ? colors.text : colors.done,
          text: !inMonth ? colors.done : mark !== undefined ? colors.tag(mark) : label?.note === true ? colors.primary : colors.secondary,
          holiday: holiday === undefined ? undefined : colors.holiday(holiday === 'off', false, !inMonth),
          dots: dotted.map((k) => {
            const c = entries[k].entry.mine === false ? theirs : colors;
            return states[k] === OVERDUE ? c.overdue : c.mark(entries[k].entry.folder);
          }),
        };
      };
      return {
        date: date,
        number: `${at.getDate()}`,
        inMonth: inMonth,
        // A tag marked before the festival, the solar term or the lunar day, as the app has it.
        text: mark ?? label?.text,
        holiday: holiday === undefined ? undefined :
          say.getStringSync(holiday === 'off' ? $r('app.string.day_off_mark').id : $r('app.string.workday_mark').id),
        bars: bars,
        more: more,
        light: tone(false),
        dark: tone(true),
      };
    };
    const rows: MonthDay[][] = [];
    for (let w = 0; w < weeks; w++) {
      rows.push([0, 1, 2, 3, 4, 5, 6].map((d) => cell(7 * w + d)));
    }
    return { title: new Intl.DateTimeFormat(language, { month: 'short' }).format(first), first: isoDay(first), weeks: rows };
  };
  const names = weekdays(language);
  const light = new Colors(look, kept.colors, false);
  const dark = new Colors(look, kept.colors, true);
  return {
    kind: 'month',
    light: toneOf(light),
    dark: toneOf(dark),
    title: undefined,
    refresh: look.refresh,
    add: look.add,
    opens: `nexttodo://calendar/month/${today}`,
    scale: scaleOf(look),
    oneLine: false,
    narrow: false,
    note: shows ? undefined : say.getStringSync($r('app.string.open_to_sign_in').id),
    month: shows ? {
      // With no header to turn them, this month alone.
      months: (look.title ? MONTHS : [0]).map(page),
      at: look.title ? MONTHS.indexOf(0) : 0,
      today: today,
      weekdays: [0, 1, 2, 3, 4, 5, 6].map((i) => names[(i + (sunday ? 0 : 1)) % 7]),
      overdue: l.overdue.length > 0 ? say.getPluralStringValueSync($r('app.plural.overdue_count').id, l.overdue.length) : undefined,
    } : undefined,
    told: told,
  };
}
