// What the calendar shows (docs/design.md#日历): what the user is to do each day, and in shared folders
// others too (docs/design/sharing.md), the times repeating tasks will be due later included, and what
// was done each day. What is due is also in the core
// library, `crates/core/src/calendar.rs`, for the agenda; both are checked against
// `fixtures/board.json`.

import type { Op } from "../api/types/Op";
import type { Completion } from "../api/types/Completion";
import type { Due } from "../api/types/Due";
import type { Tag } from "../api/types/Tag";
import type { Task } from "../api/types/Task";
import { type Board, cmp } from "./board";
import { day, isoDate } from "./dates";
import { daysBefore, movedOn, nextDue, plus, shifted } from "./repeat";
import { tr } from "../i18n";

/** A task due on a day, or with its span over the day (docs/design/dates.md#时段): when it is due now, or,
 * `later`, a time a repeating one will be due after that; that time due on `due`. */
export interface DueOn {
  task: Task;
  later: boolean;
  due: string;
}

/** Something done on a day: a task, or a time a repeating one was done, as its `record` says. */
export interface DoneOn {
  task: Task;
  record?: Completion;
}

function add<T>(days: Map<string, T[]>, day: string, item: T) {
  const list = days.get(day);
  if (list) list.push(item);
  else days.set(day, [item]);
}

/** What a calendar shows: the tasks `task` lets through, and of them, unless the app's calendar is set
 * not to (docs/ui/calendar.md), the times repeating ones will be due `later` and what has `ended`. */
export interface Shows {
  task: (t: Task) => boolean;
  later: boolean;
  ended: boolean;
}

/** All of the tasks `task` lets through, by default those on the user's calendar (`Board.onCalendar`). */
export const showsAll = (board: Board, task = (t: Task) => board.onCalendar(t)): Shows => ({ task, later: true, ended: true });

/** The days from `from` to `to` (both in) that `due` is on: the day it is due and those its span is over. */
function daysOf(due: Due, from: string, to: string): string[] {
  const start = due.from?.date ?? due.date;
  const first = start > from ? start : from;
  const last = due.date < to ? due.date : to;
  return Array.from({ length: Math.max(0, daysBefore(first, last) + 1) }, (_, i) => plus(first, i));
}

/** Where a task due on `on` comes in the list of `day` (docs/ui/calendar.md): spans over all the day first,
 * then by the time it starts that day or else is due, those on a date alone last. The times are those of
 * `due`, its due date now, which a later time of a repeating one keeps. As `in_day` in Rust. */
function inDay(due: Due | null, on: string, day: string): [number, string] {
  if (!due) return [2, ""];
  const f = due.from;
  if (!f) return due.time ? [1, due.time] : [2, ""];
  if (f.time && shifted(f.date, due.date, on) === day) return [1, f.time];
  if (f.time && on === day) return [1, "00:00"];
  return [0, ""];
}

/** Sorts each day's list, stably, by `inDay` of what `on` gives for each, in folder order and manual order at the
 * same time. */
function byDay<T extends { task: Task }>(days: Map<string, T[]>, on: (item: T, day: string) => string) {
  for (const [day, list] of days) {
    const key = new Map(list.map((d) => [d, inDay(d.task.due, on(d, day), day)]));
    list.sort((a, b) => key.get(a)![0] - key.get(b)![0] || cmp(key.get(a)![1], key.get(b)![1]));
  }
}

/** The tasks the calendar `shows` due from `from` to `to` (`YYYY-MM-DD`, both in), or with their span over those
 * days, by day, in the order of the calendar's list of the day (`inDay`), else in folder order and manual order. A
 * repeating one is due again each time on from its due date, as if done on the day, up to the day it repeats until,
 * unless `shows` leaves out those `later`. As `due_between` in Rust. */
export function dueBetween(board: Board, from: string, to: string, shows = showsAll(board)): Map<string, DueOn[]> {
  const days = new Map<string, DueOn[]>();
  for (const task of board.sort(board.snapshot.tasks.filter((t) => t.done_at === null && !t.paused && shows.task(t)))) {
    if (!task.due) continue;
    // As it goes on when done each time, till a time begins after the days.
    for (let at = task.due, later = false; ; later = true) {
      for (const d of daysOf(at, from, to)) add(days, d, { task, later, due: at.date });
      const next = shows.later && at.repeat ? nextDue(at.repeat, at.date, at.date) : null;
      if (!next) break;
      at = movedOn(at, next);
      if ((at.from?.date ?? at.date) > to) break;
    }
  }
  byDay(days, (d) => d.due);
  return days;
}

/** The days from `from` to `to` (both in) one due as `due` is: that day, and a repeating one's times after it, as it
 * goes on when done on each. */
export function timesBetween(due: Due, from: string, to: string): string[] {
  const days = due.date >= from && due.date <= to ? [due.date] : [];
  for (let at = due; at.repeat; ) {
    const next = nextDue(at.repeat, at.date, at.date);
    if (!next || next > to) break;
    if (next >= from) days.push(next);
    at = movedOn(at, next);
  }
  return days;
}

/** What was due from `from` to `to` (both in) and has ended, by the day it was due, as the month with
 * titles shows it: the tasks the calendar `shows` done or given up, also on the days their span was over, and the
 * times repeating ones were done, but for the one that ended a task, which is there as the task. In the order of
 * the calendar's list of the day (`inDay`), then the tasks in folder order and manual order, then the times. None
 * when `shows` leaves out what has `ended`. As `ended_between` in Rust. */
export function endedBetween(board: Board, from: string, to: string, shows = showsAll(board)): Map<string, DoneOn[]> {
  const days = new Map<string, DoneOn[]>();
  if (!shows.ended) return days;
  const within = (d: string) => d >= from && d <= to;
  const ending = new Set<Completion>();
  for (const task of board.sort(board.snapshot.tasks.filter((t) => t.done_at !== null && t.due && shows.task(t)))) {
    for (const d of daysOf(task.due!, from, to)) add(days, d, { task });
    const record = endingRecord(board, task);
    if (record) ending.add(record);
  }
  for (const record of board.snapshot.completions) {
    const task = board.task(record.task_id);
    if (task && !record.deleted && shows.task(task) && within(record.due) && !ending.has(record)) add(days, record.due, { task, record });
  }
  byDay(days, (d, day) => d.record?.due ?? d.task.due?.date ?? day);
  return days;
}

/** The task each day from `from` to `to` that has one is marked for (docs/design/tags.md#颜色和日历标记),
 * with the tag written under the day: of the tasks the calendar `shows` with one of the tags `marks`, in
 * order, those due that day, open, coming again then or done that time, not given up; of those, one with
 * the first of these tags, the first due, of those due at once the first as `dueBetween` and
 * `endedBetween` list them. */
export function markedBetween(board: Board, from: string, to: string, marks: readonly Tag[], shows: Shows): Map<string, { task: Task; tag: Tag }> {
  const rank = (t: Task) => marks.findIndex((g) => t.tags?.includes(g));
  const days = new Map<string, Task[]>();
  const marked: Shows = { ...shows, task: (t) => rank(t) >= 0 && shows.task(t) };
  const add = (day: string, task: Task) => days.set(day, [...(days.get(day) ?? []), task]);
  // On the day each time is due, not the others its span covers.
  for (const [day, list] of dueBetween(board, from, to, marked)) for (const { task, due } of list) if (due === day) add(day, task);
  for (const [day, list] of endedBetween(board, from, to, marked)) {
    for (const { task, record } of list) if ((record || !task.dropped) && (record?.due ?? task.due?.date) === day) add(day, task);
  }
  const time = (t: Task) => t.due?.time ?? "24:00";
  // Due first; of those due as early, the first in the order of what to do next.
  const first = (all: Task[]) => {
    const top = Math.min(...all.map(rank));
    const tasks = all.filter((t) => rank(t) === top);
    const earliest = tasks.map(time).reduce((a, b) => (b < a ? b : a));
    return board.byDue(tasks.filter((t) => time(t) === earliest), (t) => board.dueBy().get(t.id) ?? t)[0];
  };
  return new Map(
    [...days].map(([day, tasks]) => {
      const task = first(tasks);
      return [day, { task, tag: marks[rank(task)] }];
    }),
  );
}

/** The open tasks `shown` on the calendar due before `day`, in the order of `Board.byDue`. */
export const overdue = (board: Board, day: string, shown = (t: Task) => board.onCalendar(t)) =>
  board.byDue(board.snapshot.tasks.filter((t) => t.done_at === null && !t.paused && t.due !== null && t.due.date < day && shown(t)));

/** What is due over `days` days from `from`, which may be before the board's today, by day in order;
 * and before them, what is `overdue`: the days before today have what is overdue from then on. */
export function agenda(board: Board, from: string, days: number, shows = showsAll(board)) {
  const d = day(from);
  const due = dueBetween(board, from, isoDate(new Date(d.getFullYear(), d.getMonth(), d.getDate() + days - 1)), shows);
  return { overdue: overdue(board, from < board.now.today ? from : board.now.today, shows.task), days: [...due].sort(([a], [b]) => cmp(a, b)) };
}

/** The record of the time that ended `task`, done for good the last time it repeated: its due date
 * stays that time's, and that time done more than once, the record is the latest. None for a task
 * given up, which was not done; the times it was done before were. None too once that record is
 * deleted: an earlier one of that day is its own time, not the end. */
export function endingRecord(board: Board, task: Task): Completion | undefined {
  if (task.done_at === null || task.dropped) return;
  const record = board.completions(task.id).reduce<Completion | undefined>((l, r) => (r.due === task.due?.date && (!l || r.again > l.again) ? r : l), undefined);
  return record?.deleted ? undefined : record;
}

/** The ending record, while the task's end is still that time's: reopened and done again later, it
 * ended another day, apart from the record. */
function endedBy(board: Board, task: Task): Completion | undefined {
  const record = endingRecord(board, task);
  return record && task.done_at !== null && record.done === isoDate(new Date(task.done_at)) ? record : undefined;
}

export function completionTimeOps(board: Board, task: Task, done_at: number): Op[] {
  const record = endedBy(board, task);
  return [
    { op: "task.update", id: task.id, done_at },
    ...(record ? [editCompletion(record, isoDate(new Date(done_at)))] : []),
  ];
}

export function completionDateOps(board: Board, task: Task, record: Completion, done: string): Op[] {
  const ops = [editCompletion(record, done)];
  const ended = endedBy(board, task);
  if (ended?.due !== record.due || ended.again !== record.again || task.done_at === null) return ops;
  const at = new Date(task.done_at);
  at.setDate(at.getDate() + daysBefore(isoDate(at), done));
  ops.push({ op: "task.update", id: task.id, done_at: at.getTime() });
  return ops;
}

function editCompletion({ task_id, due, again }: Completion, done: string): Op {
  return { op: "completion.update", task_id, due, again, done };
}

/** What was done, by day, as the heat map counts it, whatever the calendar leaves out: the tasks `shown`
 * on the calendar done, on the day they were here, and the times repeating tasks were done, those given
 * up since too. A task done for good the last time it repeated is there once,
 * as the task, on the day of its `endingRecord`: `done_at` is when the server took it, which may be a
 * day later for one done offline. */
export function doneByDay(board: Board, shown = (t: Task) => board.onCalendar(t)): Map<string, DoneOn[]> {
  const days = new Map<string, DoneOn[]>();
  const last = new Set<Completion>();
  for (const task of board.snapshot.tasks) {
    if (task.done_at === null || task.dropped || !shown(task)) continue;
    const record = endingRecord(board, task);
    if (record) last.add(record);
    add(days, record?.done ?? isoDate(new Date(task.done_at)), { task });
  }
  for (const record of board.snapshot.completions) {
    const task = board.task(record.task_id);
    if (task && !record.deleted && shown(task) && !last.has(record)) add(days, record.done, { task, record });
  }
  return days;
}

/** How deep a day is tinted for `n` things done: 0 for none, then 1, 2–3, 4–6, 7 and more. */
export const heat = (n: number) => (n === 0 ? 0 : n === 1 ? 1 : n <= 3 ? 2 : n <= 6 ? 3 : 4);

/** `按时`, `晚 3 天`, `提前 2 天`: when a repeating task was done, against when it was due. */
export function lateness(c: Completion): string {
  const day = (s: string) => Date.parse(`${s}T00:00:00Z`) / 86_400_000;
  const late = day(c.done) - day(c.due);
  return late === 0 ? tr("按时") : late > 0 ? tr("晚 {{count}} 天", { count: late }) : tr("提前 {{count}} 天", { count: -late });
}
