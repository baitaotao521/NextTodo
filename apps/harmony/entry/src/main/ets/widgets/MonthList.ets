import { resourceManager } from '@kit.LocalizationKit';
import { Colors } from './Colors';
import { day, isoDay, overdue } from './Due';
import { scaleOf, signedIn, toneOf } from './Frame';
import { AppKept, Card, DayLabel, Entry, listOf, PluginMark, SpanStart, timeDue, writtenDays } from './Kept';
import { Ticked } from './NextList';
import { languageOf } from './Say';
import { AcrossBar, Bar, BlockTone, CardView, MonthDay, MonthPage, MonthTone, MonthWeek } from './View';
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

/** A task across days: listed `on` its day due `to`, starting `from`. */
interface Span {
  on: OnDay;
  from: string;
  to: string;
}

/** Where the span of this time of what is listed starts, if it has one: a later time's own, none for a time of a
 * repeating one done. */
const fromOf = (x: OnDay): SpanStart | undefined => x.entry.done_on !== undefined ? undefined : timeDue(x.entry).from;

/** The day this time of what is listed is due: a later time's own. */
const dueDateOf = (x: OnDay): string => timeDue(x.entry).date;

/** The last day this time's span covers: one due at midnight ends the day before. */
function lastDayOf(x: OnDay): string {
  const due = day(dueDateOf(x));
  return x.entry.due.time === '00:00' ? isoDay(new Date(due.getFullYear(), due.getMonth(), due.getDate() - 1)) : dueDateOf(x);
}

/** When what is listed starts on `date`, if its span starts then, or else is due, as the app's month orders them. */
const atOf = (x: OnDay, date: string): string => fromOf(x)?.date === date ? (fromOf(x)?.time ?? '99') : (x.entry.due.time ?? '99');

/** A week's tasks across days, as `laneSpans` in apps/web/src/domain/timegrid.ts lays them out: by lane, each in the
 * first free on all its days, those starting first on top, of those the longest, `most` lanes at most; and by day,
 * the lanes it keeps above its titles, down to the last it has a bar in, and how many go across it past `most`. */
interface Across {
  bars: Span[][];
  kept: number[];
  over: number[];
}

function across(spans: Span[], days: string[], most: number): Across {
  const bars: Span[][] = [];
  const kept = [0, 0, 0, 0, 0, 0, 0];
  const over = [0, 0, 0, 0, 0, 0, 0];
  // By lane, the last day taken in it, those past `most` too.
  const ends: number[] = [];
  const inWeek = spans.filter((s) => s.from <= days[6] && s.to >= days[0])
    .sort((x, y) => x.from !== y.from ? (x.from < y.from ? -1 : 1) : x.to !== y.to ? (x.to > y.to ? -1 : 1) : 0);
  for (const s of inWeek) {
    const a = s.from < days[0] ? 0 : days.indexOf(s.from);
    const b = s.to > days[6] ? 6 : days.indexOf(s.to);
    const free = ends.findIndex((end) => end < a);
    const lane = free < 0 ? ends.length : free;
    ends[lane] = b;
    for (let i = a; i <= b; i++) {
      if (lane >= most) {
        over[i]++;
      } else {
        kept[i] = Math.max(kept[i], lane + 1);
      }
    }
    if (lane < most) {
      if (lane === bars.length) {
        bars.push([]);
      }
      bars[lane].push(s);
    }
  }
  return { bars: bars, kept: kept, over: over };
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
    // On each day its span covers, a task is due when it is; a time done on that day.
    id: e.id, title: e.title, folder: e.folder, due: e.done_on === undefined && e.due ? e.due : { date: d.date, time: e.due?.time },
    status: e.status, tags: e.tags, mine: e.mine, done_on: e.done_on,
  }))));
  // The tag written with each day: of the tags marked on the month, in the order the settings list them, the
  // first a task due then has, done here or not, a later time of a repeating one too; or one that has ended then,
  // but for one given up (docs/design/tags.md#颜色和日历标记). On the day each time is due, not the others its
  // span covers.
  const tagged = new Map<string, Entry[]>();
  const tag = (e: Entry): void => {
    const date = timeDue(e).date;
    tagged.set(date, [...(tagged.get(date) ?? []), e]);
  };
  (list?.agenda?.overdue ?? []).forEach(tag);
  for (const d of list?.agenda?.days ?? []) {
    d.tasks.forEach(tag);
    (ended.get(d.date) ?? []).filter((e) => !(e.status === 'dropped' && e.done_on === undefined)).forEach(tag);
  }
  const marks = written?.marks ?? [];
  const markOf = (date: string): string | undefined =>
    marks.find((m) => (tagged.get(date) ?? []).some((e) => (e.tags ?? []).includes(m)));
  // Unless a tag is, a plugin's mark (docs/design/plugins/runtime.md).
  const pluginMarkOf = (date: string): PluginMark | undefined => (list?.agenda?.plugin_marks ?? []).find((m) => m.date === date);
  // Those due, then those ended, each by the time they are due, those with one first, as the app's.
  const listedOn = (date: string): OnDay[] => [
    ...dueOn(l, date).map((e): OnDay => ({ entry: e, ended: false })),
    ...(ended.get(date) ?? []).map((e): OnDay => ({ entry: e, ended: true })),
  ].filter((x) => (fromOf(x)?.date ?? date) >= date || dueDateOf(x) !== date || x.entry.due.time !== '00:00')
    .sort((a, b) => a.ended !== b.ended ? (a.ended ? 1 : -1) : atOf(a, date) < atOf(b, date) ? -1 : atOf(a, date) > atOf(b, date) ? 1 : 0);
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
    const lane = 14 * scale + 2;
    const lines = Math.max(0, Math.min(MOST_LINES, Math.floor(room / lane)));
    const dots = room >= 7;
    const dates: string[] = [];
    for (let i = 0; i < 7 * weeks; i++) {
      dates.push(isoDay(new Date(first.getFullYear(), first.getMonth(), 1 - into + i)));
    }
    // Those whose span starts and ends on different days go across them, one due at midnight ending the day before, as
    // the app's month with titles draws them (docs/ui/calendar.md), a lane a line: none where a day has room for a line
    // only, which would say “+1” on each day instead. Listed on each day it covers, a span is one bar.
    const listedDays = new Set<string>(l.overdue.map((e) => e.due.date));
    l.due.forEach((_: Entry[], date: string) => listedDays.add(date));
    ended.forEach((_: Entry[], date: string) => listedDays.add(date));
    const spans: Span[] = [];
    const barred = new Set<string>();
    const keyOf = (x: OnDay): string => `${x.entry.id} ${dueDateOf(x)}`;
    if (lines > 1) {
      listedDays.forEach((date: string) => {
        for (const x of listedOn(date)) {
          const from = fromOf(x);
          const to = lastDayOf(x);
          if (from !== undefined && from.date < to && from.date <= dates[dates.length - 1] && to >= dates[0] && !barred.has(keyOf(x))) {
            barred.add(keyOf(x));
            spans.push({ on: x, from: from.date, to: to });
          }
        }
      });
    }
    const laid: Across[] = [];
    for (let w = 0; w < weeks; w++) {
      laid.push(across(spans, dates.slice(7 * w, 7 * w + 7), lines - 1));
    }
    // Its title on none of the days it covers.
    const drawn = (x: OnDay): boolean => fromOf(x) !== undefined && barred.has(keyOf(x));
    const cell = (i: number): MonthDay => {
      const at = new Date(first.getFullYear(), first.getMonth(), 1 - into + i);
      const date = isoDay(at);
      const inMonth = at.getMonth() === first.getMonth();
      const taken = laid[Math.floor(i / 7)].kept[i % 7];
      const hidden = laid[Math.floor(i / 7)].over[i % 7];
      const entries = listedOn(date).filter((x) => !drawn(x));
      const states = entries.map((x) => stateOf(x.entry, x.ended, now));
      // As the app's month, only what has not ended, at most three, those overdue first.
      const dotted = lines > 0 || !dots ? [] : states.map((_, k) => k).filter((k) => states[k] !== DONE).slice(0, 3)
        .sort((a, b) => Number(states[a] !== OVERDUE) - Number(states[b] !== OVERDUE));
      const mark = markOf(date);
      const pluginMark = mark === undefined ? pluginMarkOf(date) : undefined;
      const label = labelOf(date);
      const holiday = label?.holiday;
      let bars: Bar[] = [];
      let more: string | undefined = undefined;
      if (lines === 1 && entries.length > 1) {
        bars = [bar(say.getPluralStringValueSync($r('app.plural.tasks').id, entries.length), Math.min(...states), undefined,
          entries.every((x) => x.entry.mine === false))];
      } else if (lines > 0) {
        // The last line says how many more there are, those across it not drawn too.
        const left = lines - taken;
        const shown = hidden === 0 && entries.length <= left ? entries.length : Math.min(entries.length, left - 1);
        bars = entries.slice(0, shown).map((x, k) => bar(x.entry.title, states[k], x.entry, x.entry.mine === false));
        more = entries.length - shown + hidden > 0 ? `+${entries.length - shown + hidden}` : undefined;
      }
      const tone = (dark: boolean): MonthTone => {
        const colors = new Colors(look, kept.colors, dark);
        const theirs = new Colors(look, kept.colors, dark, true);
        return {
          number: inMonth ? colors.text : colors.done,
          text: !inMonth ? colors.done : mark !== undefined ? colors.tag(mark) : pluginMark !== undefined ? colors.badge(pluginMark.color) :
            label?.note === true ? colors.primary : colors.secondary,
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
        // A tag marked, or else a plugin's mark, before the festival, the solar term or the lunar day, as the app has it.
        text: mark ?? pluginMark?.text ?? label?.text,
        holiday: holiday === undefined ? undefined :
          say.getStringSync(holiday === 'off' ? $r('app.string.day_off_mark').id : $r('app.string.workday_mark').id),
        lanes: taken,
        bars: bars,
        more: more,
        light: tone(false),
        dark: tone(true),
      };
    };
    const acrossBar = (s: Span, lane: number, days: string[]): AcrossBar => {
      const state = stateOf(s.on.entry, s.on.ended, now);
      return {
        lane: lane,
        a: s.from < days[0] ? 0 : days.indexOf(s.from),
        b: s.to > days[6] ? 6 : days.indexOf(s.to),
        starts: s.from >= days[0],
        ends: s.to <= days[6],
        bar: bar(s.on.entry.title, state, s.on.entry, s.on.entry.mine === false),
      };
    };
    const rows: MonthWeek[] = laid.map((week: Across, w: number): MonthWeek => {
      const days = dates.slice(7 * w, 7 * w + 7);
      return {
        days: [0, 1, 2, 3, 4, 5, 6].map((d) => cell(7 * w + d)),
        across: week.bars.flatMap((lane: Span[], k: number) => lane.map((s) => acrossBar(s, k, days))),
      };
    });
    return {
      title: new Intl.DateTimeFormat(language, { month: 'short' }).format(first), first: isoDay(first), weeks: rows,
      number: 16 * scale, lane: lane,
    };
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
