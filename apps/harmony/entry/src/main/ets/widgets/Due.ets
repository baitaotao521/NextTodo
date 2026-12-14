import { resourceManager } from '@kit.LocalizationKit';
import { DueBy } from './Kept';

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
 * sentence; with `countdown` (“倒数日”, docs/ui.md#事项行), past tomorrow and before yesterday `剩余 20 天`,
 * `逾期 3 天`, as `dueLabel` in the web app. */
export function label(due: DueBy, now: Date, countdown: boolean, say: resourceManager.ResourceManager, language: string): string {
  const at = due.time === undefined ? '' : ` ${due.time}`;
  const date = day(due.date);
  const days = Math.round((date.getTime() - midnight(now).getTime()) / 86_400_000);
  // Monday is 1, Sunday 7.
  const leftThisWeek = 8 - (now.getDay() === 0 ? 7 : now.getDay());
  const daysText = (n: number): string => say.getPluralStringValueSync($r('app.plural.days').id, n);
  if (days === 0) {
    return say.getStringSync($r('app.string.due_today').id, at);
  } else if (days === -1) {
    return say.getStringSync($r('app.string.due_yesterday').id, at);
  } else if (days === 1) {
    return say.getStringSync($r('app.string.due_tomorrow').id, at);
  } else if (countdown) {
    return days > 0 ? say.getStringSync($r('app.string.left').id, daysText(days)) : say.getStringSync($r('app.string.overdue_by').id, daysText(-days));
  } else if (days >= 2 && days < leftThisWeek) {
    return new Intl.DateTimeFormat(language, { weekday: 'short' }).format(date) + at;
  }
  const written = date.getFullYear() === now.getFullYear() ? new Intl.DateTimeFormat(language, { month: 'short', day: 'numeric' }) :
    new Intl.DateTimeFormat(language, { year: 'numeric', month: 'short', day: 'numeric' });
  return written.format(date) + at;
}

/** As `label`, short, for a narrow card (docs/android/widgets.md#小组件): today's time alone, `18:00`, and no
 * other day's. */
export function shortLabel(due: DueBy, now: Date, countdown: boolean, say: resourceManager.ResourceManager, language: string): string {
  return due.time !== undefined && today(due, now) ? due.time : label({ date: due.date }, now, countdown, say, language);
}

/** `this` with its first letter in capitals, for a label standing alone: English writes today, tomorrow and
 * the like in lowercase within a sentence. */
export const upperFirst = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
