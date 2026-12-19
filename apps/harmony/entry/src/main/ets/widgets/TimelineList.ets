import { resourceManager } from '@kit.LocalizationKit';
import { Colors } from './Colors';
import { day, isoDay, overdue } from './Due';
import { scaleOf, signedIn, titleOf, toneOf } from './Frame';
import { AppKept, Card, Entry, timeDue } from './Kept';
import { Ticked } from './NextList';
import { Block, BlockTone, CardView, TimeRow } from './View';
import { dueOn, heads, lists, weekDates } from './WeekList';

/** The “时间轴” card (docs/android/widgets.md#时间轴, docs/harmonyos.md#小组件): the seven days of the
 * “一周” card side by side, what is due on them by the hour. */

/** How a block looks, by what is in it, as in the app's time grid: also how much it matters, the least
 * most, which a block of a few takes. */
const OVERDUE = 0;
const READY = 1;
const WAITING = 2;
const LATER = 3;

function stateOf(e: Entry, now: Date): number {
  return e.later === true ? LATER : overdue(e.due, now) ? OVERDUE : e.status === 'ready' ? READY : WAITING;
}

const minutesOf = (time: string): number => parseInt(time.slice(0, 2), 10) * 60 + parseInt(time.slice(3, 5), 10);

/** Of `e`, listed on `date`, the hours of that day it is drawn in, as Android's `hoursOf`
 * (docs/android/widgets.md#时间轴): the one it is due in; of a span within a day, those it overlaps, cut at midnight
 * where it goes on from the day before or into the next; none on the day a span ends at its midnight. None at all
 * for one drawn in the row of whole days: of dates, or a span of a day or more. */
function hoursOf(e: Entry, date: string): number[] | undefined {
  const due = timeDue(e);
  const time = due.time;
  if (time === undefined) {
    return undefined;
  }
  const from = due.from;
  if (from === undefined) {
    return [Math.floor(minutesOf(time) / 60)];
  }
  if (from.time === undefined) {
    return undefined;
  }
  if (date === due.date && time === '00:00') {
    return [];
  }
  const days = Math.round((day(due.date).getTime() - day(from.date).getTime()) / 86_400_000);
  if (days * 1440 + minutesOf(time) - minutesOf(from.time) >= 1440) {
    return undefined;
  }
  const hours: number[] = [];
  const last = date === due.date ? Math.floor((minutesOf(time) - 1) / 60) : 23;
  for (let h = date === from.date ? Math.floor(minutesOf(from.time) / 60) : 0; h <= last; h++) {
    hours.push(h);
  }
  return hours;
}

/** The block of `entries` in a cell, `lines` at most: one's title, or how many. */
function blockOf(entries: Entry[], kept: AppKept, say: resourceManager.ResourceManager, now: Date, lines: number): Block {
  const one = entries.length === 1 ? entries[0] : undefined;
  const state = Math.min(...entries.map((e) => stateOf(e, now)));
  const theirs = entries.every((e) => e.mine === false);
  const tone = (dark: boolean): BlockTone => {
    const colors = new Colors(kept.look, kept.colors, dark, theirs);
    if (state === OVERDUE) {
      return { ground: colors.late, text: colors.overdue };
    } else if (state === READY) {
      const ready = colors.ready(one?.folder);
      return { ground: ready[0], text: ready[1] };
    } else if (state === WAITING) {
      return { ground: colors.waiting, text: colors.onWaiting };
    }
    return { ground: colors.rail, text: colors.later(one?.folder) };
  };
  return {
    text: one?.title ?? say.getPluralStringValueSync($r('app.plural.tasks').id, entries.length),
    bold: one === undefined,
    lines: lines,
    task: one?.id,
    outline: state === LATER,
    light: tone(false),
    dark: tone(true),
  };
}

/** What the card `id`, of `card`, shows at `now`. */
export function timelineView(id: string, card: Card, kept: AppKept, say: resourceManager.ResourceManager, now: Date,
  ticking: Map<string, Ticked>, told?: string): CardView {
  const look = kept.look;
  const shows = signedIn(kept);
  const today = isoDay(now);
  const l = lists(id, kept, now, ticking);
  const dates = weekDates(kept, now);
  const due = dates.map((date) => dueOn(l, date));
  const allDay = due.map((entries, i) => entries.filter((e) => hoursOf(e, dates[i]) === undefined));
  const timed = due.map((entries, i) => entries.filter((e) => hoursOf(e, dates[i]) !== undefined));
  // A card's list opens at its top, and can't be scrolled to now as the app's: from the morning, or earlier
  // for what is due then, to the evening, or later; with the hour now.
  const hours = [...timed.flatMap((entries, i) => entries.flatMap((e) => hoursOf(e, dates[i]) ?? [])), now.getHours()];
  const rows: TimeRow[] = [];
  if (allDay.some((entries) => entries.length > 0)) {
    rows.push({
      label: say.getStringSync($r('app.string.all_day').id),
      now: false,
      cells: allDay.map((entries) => entries.length > 0 ? blockOf(entries, kept, say, now, 1) : null),
    });
  }
  for (let hour = Math.min(8, ...hours); hour <= Math.max(20, ...hours); hour++) {
    rows.push({
      label: `${hour}:00`,
      hour: `${hour}`.padStart(2, '0') + ':00',
      now: hour === now.getHours(),
      cells: timed.map((entries, i) => entries.filter((e) => (hoursOf(e, dates[i]) ?? []).includes(hour)))
        .map((entries) => entries.length > 0 ? blockOf(entries, kept, say, now, 2) : null),
    });
  }
  const light = new Colors(look, kept.colors, false);
  const dark = new Colors(look, kept.colors, true);
  return {
    kind: 'timeline',
    light: toneOf(light),
    dark: toneOf(dark),
    title: titleOf(id, card, kept, $r('app.string.widget_timeline'), say),
    refresh: look.refresh,
    add: look.add,
    opens: `nexttodo://calendar/time/${today}`,
    scale: scaleOf(look),
    oneLine: false,
    narrow: false,
    note: shows ? undefined : say.getStringSync($r('app.string.open_to_sign_in').id),
    // No day is picked, nor dotted: the grid shows all seven.
    timeline: shows ? { days: heads(dates, kept, say, now, () => []), today: today, rows: rows } : undefined,
    told: told,
  };
}
