import { resourceManager } from '@kit.LocalizationKit';
import { Due, DueBy, SpanStart } from './Kept';

/** Due dates read the way the web app reads them (`apps/web/src/domain/dates.ts`), as Android's `Due.kt`. */

/** `2026-11-20` as that day's midnight here. */
export function day(date: string): Date {
  const ymd = date.split('-').map(Number);
  return new Date(ymd[0], ymd[1] - 1, ymd[2]);
}

/** When `due` is due: a date alone at the end of that day. */
export function deadline(due: DueBy): Date {
  const at = day(due.date);
  if (due.time === undefined) {
    return new Date(at.getFullYear(), at.getMonth(), at.getDate() + 1);
  }
  const hm = due.time.split(':').map(Number);
  return new Date(at.getFullYear(), at.getMonth(), at.getDate(), hm[0], hm[1]);
}

/** When the next task starts, as `next_start` has it: `2026-11-16 20:05`, or a day alone, as it begins. */
export function startOf(at: string): Date {
  const parts = at.split(' ');
  return deadline({ date: parts[0], time: parts.length === 2 ? parts[1] : '00:00' });
}

export const overdue = (due: DueBy, now: Date): boolean => deadline(due).getTime() <= now.getTime();

export const today = (due: DueBy, now: Date): boolean => day(due.date).getTime() === midnight(now).getTime();

export const midnight = (t: Date): Date => new Date(t.getFullYear(), t.getMonth(), t.getDate());

/** `2026-11-20`, the day `t` is here. */
export function isoDay(t: Date): string {
  const two = (n: number): string => `${n}`.padStart(2, '0');
  return `${t.getFullYear()}-${two(t.getMonth() + 1)}-${two(t.getDate())}`;
}

/** `今天 18:00`, `明天`, `周五`, `11月20日 18:00`, `2027年3月15日` in `say`'s language `language`, as within a
 * sentence; one with a span from its start `from`, `周一 14:00–15:00`, `12月1日–15日`, as `formatSpan`; with
 * `countdown` (“倒数日”, docs/ui.md#事项行), past tomorrow and before yesterday `剩余 20 天`, `逾期 3 天`, as
 * `dueLabel` in the web app. */
export function label(due: DueBy, now: Date, countdown: boolean, say: resourceManager.ResourceManager, language: string,
  from?: SpanStart): string {
  const days = Math.round((day(due.date).getTime() - midnight(now).getTime()) / 86_400_000);
  if (countdown && (days > 1 || days < -1)) {
    const daysText = (n: number): string => say.getPluralStringValueSync($r('app.plural.days').id, n);
    return days > 0 ? say.getStringSync($r('app.string.left').id, daysText(days)) : say.getStringSync($r('app.string.overdue_by').id, daysText(-days));
  }
  if (from === undefined) {
    return moment(due.date, due.time, now, say, language);
  }
  // The end on the day it starts as its time alone, in the month of a start written by its date as its day.
  const start = moment(from.date, from.time, now, say, language);
  if (from.date === due.date) {
    return `${start}–${due.time ?? ''}`;
  }
  const begins = day(from.date);
  const ends = day(due.date);
  const short = moment(from.date, undefined, now, say, language) === dateOf(begins, now, language) &&
    begins.getFullYear() === ends.getFullYear() && begins.getMonth() === ends.getMonth();
  const end = short ? new Intl.DateTimeFormat(language, { day: 'numeric' }).format(ends) + (due.time === undefined ? '' : ` ${due.time}`) :
    moment(due.date, due.time, now, say, language);
  return `${start}–${end}`;
}

/** `今天 18:00`, `周五`, `11月20日 18:00`: `date` as near days are named, and `time` if there is one. */
function moment(date: string, time: string | undefined, now: Date, say: resourceManager.ResourceManager, language: string): string {
  const at = time === undefined ? '' : ` ${time}`;
  const days = Math.round((day(date).getTime() - midnight(now).getTime()) / 86_400_000);
  // Monday is 1, Sunday 7.
  const leftThisWeek = 8 - (now.getDay() === 0 ? 7 : now.getDay());
  if (days === 0) {
    return say.getStringSync($r('app.string.due_today').id, at);
  } else if (days === -1) {
    return say.getStringSync($r('app.string.due_yesterday').id, at);
  } else if (days === 1) {
    return say.getStringSync($r('app.string.due_tomorrow').id, at);
  } else if (days >= 2 && days < leftThisWeek) {
    return new Intl.DateTimeFormat(language, { weekday: 'short' }).format(day(date)) + at;
  }
  return dateOf(day(date), now, language) + at;
}

/** `11月20日`, `Nov 20`; with the year when it is not `now`'s. */
function dateOf(date: Date, now: Date, language: string): string {
  const written = date.getFullYear() === now.getFullYear() ? new Intl.DateTimeFormat(language, { month: 'short', day: 'numeric' }) :
    new Intl.DateTimeFormat(language, { year: 'numeric', month: 'short', day: 'numeric' });
  return written.format(date);
}

/** As `label`, short, for a narrow card (docs/android/widgets.md#小组件): today's time alone, `18:00`, or the times
 * of a span within it, `14:00–15:00`, and no other day's. */
export function shortLabel(due: DueBy, now: Date, countdown: boolean, say: resourceManager.ResourceManager, language: string,
  from?: SpanStart): string {
  if (due.time === undefined || !today(due, now)) {
    return label({ date: due.date }, now, countdown, say, language);
  }
  return from !== undefined && from.date === due.date ? `${from.time ?? ''}–${due.time}` : due.time;
}

/** What a list of a day writes for `due` under the day's heading (docs/android/widgets.md#日程): its time alone,
 * `18:00`, or a span's within the day, `14:00–15:00`; a span over more days as `label` writes it, `今天 22:00–明天
 * 02:00`, or `short`, its time alone. None for a date alone. */
export function timeLabel(due: Due, now: Date, say: resourceManager.ResourceManager, language: string, short: boolean): string | undefined {
  const from = due.from;
  if (from === undefined || (short && from.date !== due.date)) {
    return due.time;
  }
  return from.date === due.date ? `${from.time ?? ''}–${due.time ?? ''}` : label(due, now, false, say, language, from);
}

/** `this` with its first letter in capitals, for a label standing alone: English writes today, tomorrow and
 * the like in lowercase within a sentence. */
export const upperFirst = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
