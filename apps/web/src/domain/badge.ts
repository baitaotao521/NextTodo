// What the number on the app's icon counts, and when (docs/ui.md#应用图标上的数字).

import type { Occurrence } from "../api/types/Occurrence";
import type { Task } from "../api/types/Task";
import type { TaskId } from "../api/types/TaskId";
import { Board, nowOf } from "./board";
import { day, deadline, dueKind } from "./dates";
import { occurrence } from "./repeat";

/** Of the tasks in “接下来”: those past their deadline, those due today or before, or all. */
export type Counts = "overdue" | "today" | "next";

/** A task the number counts from `at` on, in ms, 0 for already; until `until`, should it stop being
 * counted then. A repeating one's time of it, `occurrence`, as reminders have it: done on the device, that
 * time goes, not the next. */
export interface Counted {
  task: TaskId;
  occurrence?: Occurrence;
  at: number;
  until?: number;
}

/** How far ahead the number is worked out, and at how many moments at most: past them it stays as it is
 * then, till the app works it out again. */
const AHEAD_MS = 2 * 864e5;
const MOST_STEPS = 48;

/** The tasks the number counts from `now` on, as “接下来” has them through `ready` (its tasks on a board as
 * of some moment): worked out on a board as of each moment that may change them, as a task starts or is
 * held up again, a deadline passes or a day begins. */
export function countedFrom(board: Board, counts: Counts, ready: (b: Board) => Task[], now: number): Counted[] {
  const counted: Counted[] = [];
  // Those counted now, since when.
  const since = new Map<TaskId, { t: Task; from: number }>();
  const close = (t: Task, from: number, until?: number) => counted.push({ task: t.id, occurrence: occurrence(t), at: from, ...(until !== undefined && { until }) });
  let at = now;
  // As of now to the moment, not as of the board's, which may be behind it.
  let b = new Board(board.snapshot, nowOf(new Date(at)), board.me);
  for (let step = 1; ; step++) {
    const listed = ready(b);
    const due = listed.flatMap((t) => b.making(t) ?? []);
    const count = (t: Task) => {
      const d = b.making(t);
      return counts === "next" || (!!d && (counts === "today" ? d.date <= b.now.today : dueKind(d, new Date(at)) === "overdue"));
    };
    const counting = listed.filter(count);
    const ids = new Set(counting.map((t) => t.id));
    for (const [task, { t, from }] of since) {
      if (ids.has(task)) continue;
      close(t, from, at);
      since.delete(task);
    }
    for (const t of counting) if (!since.has(t.id)) since.set(t.id, { t, from: at });
    const start = b.nextStart();
    const next = Math.min(
      ...[
        start && (start.time ? deadline(start) : day(start.date)).getTime(),
        counts === "today" && deadline({ date: b.now.today }).getTime(),
        ...(counts === "overdue" ? due.map((d) => deadline(d).getTime()) : []),
      ].filter((m): m is number => typeof m === "number" && m > at),
    );
    if (step === MOST_STEPS || next > now + AHEAD_MS) break;
    at = next;
    b = new Board(board.snapshot, nowOf(new Date(at)), board.me);
  }
  for (const { t, from } of since.values()) close(t, from);
  return counted.map((c) => (c.at === now ? { ...c, at: 0 } : c)).sort((x, y) => x.at - y.at);
}

/** How many of those counted count at `now`. */
export const countAt = (counted: Counted[], now: number) => counted.filter((c) => c.at <= now && (c.until === undefined || now < c.until)).length;
