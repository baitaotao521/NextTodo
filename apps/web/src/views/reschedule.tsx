// 改期: tasks due on another day, picked from a few or on a month (docs/ui.md#事项菜单).

import { CalendarRange, type LucideIcon, Sunrise } from "lucide-react";
import { type ReactNode, useState } from "react";
import type { Due } from "../api/types/Due";
import type { Op } from "../api/types/Op";
import type { Task } from "../api/types/Task";
import type { Board } from "../domain/board";
import { day, follow, inOrder, isoDate, isoTime, minutesOf, monthDay, weekdayName } from "../domain/dates";
import { fromMoved, nextStart, plus, shifted, usual } from "../domain/repeat";
import { weekday } from "../domain/when";
import { dueDefaults, fromDefaults } from "../remind-settings";
import { useWeekStart } from "../session";
import { Modal } from "../ui/feedback";
import { CalendarDays, Today } from "../ui/icons";
import type { MenuItem } from "../ui/menu";
import { Calendar } from "./due";
import { tr } from "../i18n";

/** “12月14日 周一”. */
export const dayLabel = (date: string) => tr("{{date}} {{weekday}}", { date: monthDay(day(date)), weekday: weekdayName(day(date)) });

/** Whether `now` is due as `was` was, the same time of a repeating one: not done that time or moved
 * elsewhere meanwhile, as while a day was being picked. */
export const sameDue = (now: Task, was: Task) => now.due?.date === was.due?.date && (now.completions?.count ?? 0) === (was.completions?.count ?? 0);

/** Whether it repeats until before `date`, which it cannot then be due on. */
export function pastUntil(t: Task, date: string) {
  const until = t.due?.repeat?.until;
  return !!until && until < date;
}

/** `t` due on `date`, at `time`, with none for `null` or as it is for none given; its span moved whole, when it
 * can be done from as far, a repeating one's this time only (docs/ui/drag.md). One with no due date yet gets the reminders a new
 * one does. None when it is due then already. */
export function rescheduled(board: Board, t: Task, date: string, time?: string | null): Op | null {
  const due = t.due;
  // Due some days after its prerequisites, it keeps the time and reminders, now on a day of its own.
  const was = due ?? t.due_after;
  const at = time === undefined ? was?.time : (time ?? undefined);
  // Due some days after its prerequisites, it is due that day from now on, even the day worked out.
  if (due && !t.due_after && date === due.date && at === due.time) return null;
  let repeat = due?.repeat;
  if (due && repeat?.from === "due") {
    const { moved_from: _, ...rest } = repeat;
    repeat = date === usual(due) ? rest : { ...rest, moved_from: usual(due) };
  }
  const others = (t.start_reminders?.length ?? 0) + (t.remind_at?.length ?? 0);
  // Those by the start of its span follow it as those by the due date follow that.
  const span = due && fromMoved(due, date, at);
  const byFrom = span ? inOrder(follow(due.from?.reminders ?? [], !!due.from?.time, !!span.time, fromDefaults(board), others + (was?.reminders?.length ?? 0)), span.time) : [];
  const reminders = inOrder(follow(was?.reminders ?? [], was ? !!was.time : null, !!at, dueDefaults(board), others + byFrom.length), at);
  const from = span && { ...span, ...(byFrom.length && { reminders: byFrom }) };
  const moved: Due = { date, ...(at && { time: at }), ...(reminders.length && { reminders }), ...(repeat && { repeat }), ...(from && { from }) };
  // By the days, and by the minutes where both had a time and keep one. Repeating by its due date, it
  // goes along only where the later times still start where they would (docs/design/repeat.md#重复).
  let start = {};
  if (t.start && due) {
    const s = new Date(`${shifted(t.start, due.date, date)}T${t.start_time ?? "00:00"}`);
    if (t.start_time && due.time && at) s.setMinutes(s.getMinutes() + minutesOf(at) - minutesOf(due.time));
    const along = { start: isoDate(s), ...(t.start_time && { start_time: isoTime(s) }) };
    if (repeat?.from !== "due" || nextStart(moved, along.start, along.start_time, date) === nextStart(due, t.start, t.start_time, date)) start = along;
  } else if (t.start && t.start >= date) {
    // Not to start after it is due: that day, by its time at the latest.
    const late = !!t.start_time && !!at && t.start_time > at;
    if (t.start > date || late) start = { start: date, ...(late && { start_time: at }) };
  }
  return { op: "task.update", id: t.id, due: moved, ...start };
}

/** The days from `today` to move to, each `onPick`ed, the one `due` ticked: 今天, 明天, 下周一 as a title
 * says it (docs/design/dates.md#写在标题里的时间), and 选日期…, which opens the `dialog` of a month. */
export function useDays(today: string, onPick: (date: string) => void, due?: string): { items: MenuItem[]; dialog: ReactNode } {
  const weekStart = useWeekStart();
  // What picking a day on the month does, as it was when opened: for the tasks as they were then.
  const [picking, setPicking] = useState<{ onPick(date: string): void } | null>(null);
  const [date, setDate] = useState("");
  const days: [LucideIcon, string, string][] = [
    [Today, tr("今天"), today],
    [Sunrise, tr("明天"), plus(today, 1)],
    [CalendarRange, tr("下周一"), isoDate(weekday(day(today), 1, true, weekStart))],
  ];
  const items = days.map(([icon, label, on]): MenuItem => ({ icon, label, hint: dayLabel(on), checked: on === due, onSelect: () => onPick(on) }));
  items.push({ icon: CalendarDays, label: tr("选日期…"), onSelect: () => (setDate(due ?? ""), setPicking({ onPick })) });
  const dialog = picking && (
    <Modal title={tr("改期")} onClose={() => setPicking(null)}>
      <Calendar
        value={date}
        onChange={setDate}
        onPicked={(picked) => {
          setPicking(null);
          picking.onPick(picked);
        }}
      />
    </Modal>
  );
  return { items, dialog };
}
