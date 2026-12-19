// What was done over some days and what is overdue of them (docs/ui/recap.md), as `recap` in
// crates/core/src/recap.rs has it: the fixtures in fixtures/board.json check both.

import type { Task } from "../api/types/Task";
import type { WeekStart } from "../api/types/WeekStart";
import type { Board, Now } from "./board";
import { endingRecord } from "./calendar";
import { day, intoWeek, isoDate } from "./dates";

/** A task done from `from` to `to`: `count` times, the last on `last`. */
export interface Recapped {
  task: Task;
  count: number;
  last: string;
}

export interface Recap {
  /** By folder, in the order of the folders, then by the day last done. */
  done: Recapped[];
  /** Open, due from `from` to `to` and past due now, by when. */
  overdue: Task[];
}

/** What the user did of the tasks `keep` lets through from `from` to `to`, both in: those not repeating by
 * the day `dayOf` puts the time they were done on, those repeating by the times done; not those given up. And
 * what of them is overdue `now`. */
export function recap(board: Board, from: string, to: string, dayOf: (ms: number) => string, keep: (t: Task) => boolean, now: Now = board.now): Recap {
  const within = (d: string) => d >= from && d <= to;
  const kept = (t: Task) => board.mine(t) && board.shows(t.folder_id, "tree") && keep(t);
  const days = new Map<Task, string[]>();
  const add = (t: Task, d: string) => days.set(t, [...(days.get(t) ?? []), d]);
  for (const r of board.snapshot.completions) {
    const t = board.task(r.task_id);
    if (t && !r.deleted && kept(t) && within(r.done)) add(t, r.done);
  }
  // Done for good: by its record when it repeated, which is there already.
  for (const t of board.snapshot.tasks) {
    if (t.done_at === null || t.dropped || !kept(t)) continue;
    const d = dayOf(t.done_at);
    if (within(d) && !endingRecord(board, t)) add(t, d);
  }
  const order = board.sort([...days.keys()]);
  const rank = new Map(order.map((t, i) => [t, i]));
  const folders = new Map<string | null, number>();
  for (const t of order) if (!folders.has(t.folder_id)) folders.set(t.folder_id, folders.size);
  const done = [...days].map(([task, list]): Recapped => ({ task, count: list.length, last: list.reduce((a, b) => (a > b ? a : b)) }));
  done.sort((a, b) => folders.get(a.task.folder_id)! - folders.get(b.task.folder_id)! || cmp(a.last, b.last) || rank.get(a.task)! - rank.get(b.task)!);
  const { today, time } = now;
  const past = (t: Task) => t.due!.date < today || (t.due!.date === today && t.due!.time !== undefined && time !== undefined && t.due!.time <= time);
  const overdue = board.byDue(board.snapshot.tasks.filter((t) => t.done_at === null && !t.paused && t.due && within(t.due.date) && past(t) && kept(t)));
  return { done, overdue };
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** How long a recap looks back over: a day, a week, a month, a quarter or a year. */
export type Period = "day" | "week" | "month" | "quarter" | "year";

/** The period `kind` that has day `d` in it, `n` periods on: the first and the last day. */
export function periodOf(kind: Period, d: string, weekStart: WeekStart, n = 0): { from: string; to: string } {
  const at = day(d);
  const [y, m, date] = [at.getFullYear(), at.getMonth(), at.getDate()];
  switch (kind) {
    case "day":
      return span(new Date(y, m, date + n), new Date(y, m, date + n));
    case "week": {
      const first = date - intoWeek(at, weekStart) + 7 * n;
      return span(new Date(y, m, first), new Date(y, m, first + 6));
    }
    case "month":
      return span(new Date(y, m + n, 1), new Date(y, m + n + 1, 0));
    case "quarter": {
      const first = m - (m % 3) + 3 * n;
      return span(new Date(y, first, 1), new Date(y, first + 3, 0));
    }
    case "year":
      return span(new Date(y + n, 0, 1), new Date(y + n, 11, 31));
  }
}

const span = (a: Date, b: Date) => ({ from: isoDate(a), to: isoDate(b) });
