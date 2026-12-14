// What the calendar's time grid shows (docs/ui/calendar.md): a week of the user's tasks by the hour they
// are due, in half-hour cells, from the one they start in for those starting at a time that day; those due
// on a date alone in a row of their own.

import type { Completion } from "../api/types/Completion";
import type { Task } from "../api/types/Task";
import { type Board, cmp } from "./board";
import { type Shows, dueBetween, endedBetween, showsAll } from "./calendar";
import { dueKind, minutesOf, timeAt } from "./dates";
import { movedOn, nextDue, nextStart } from "./repeat";

/** How a block looks, by what it is: also how much it matters, the first most. */
const LOOKS = ["overdue", "ready", "waiting", "later", "done", "dropped"] as const;
export type Look = (typeof LOOKS)[number];

/** A task due on a day: as it is now, a time a repeating one will be due (`later`), or one it was done
 * (`record`). */
export interface Block {
  task: Task;
  look: Look;
  /** `HH:MM`, or none for one due on the day alone. */
  time: string | null;
  /** `HH:MM` it starts at, for one starting at a time earlier on the day it is due: drawn from then. */
  start?: string;
  later?: boolean;
  record?: Completion;
  /** Not the user's to do, in a shared folder (docs/ui/sharing.md). */
  theirs?: boolean;
}

/** The half hour of the day a time is in, from 0 at midnight to 47. */
export const slotOf = (time: string) => {
  const [h, m] = time.split(":").map(Number);
  return h * 2 + (m >= 30 ? 1 : 0);
};

/** When a task due on `day` is drawn from, starting at a time earlier that day: as it is now, or another
 * time it repeats (`again`), its start moved there as its due date is. */
function startOf(t: Task, day: string, again: boolean) {
  if (!t.start || !t.start_time || !t.due?.time) return {};
  const start = again ? nextStart(t.due, t.start, t.start_time, day) : t.start;
  return start === day && t.start_time < t.due.time ? { start: t.start_time } : {};
}

/** `HH:MM` where half hour `slot` begins. */
export const slotTime = (slot: number) => `${String(Math.floor(slot / 2)).padStart(2, "0")}:${slot % 2 ? "30" : "00"}`;

/** The blocks of each of `days` (`YYYY-MM-DD`, in order), by the time they are due and then as the
 * lists have them, of what the calendar `shows`: the tasks due that day, open, done or given up; the
 * times repeating ones will be due; and those they were done, on the day that time was due, at the task's time. A task done
 * for good the last time it repeated is there once, as the task, as in `doneByDay`. */
export function weekBlocks(board: Board, days: string[], now: Date, shows = showsAll(board)): Map<string, Block[]> {
  const week = new Map(days.map((d) => [d, [] as Block[]]));
  const [from, to] = [days[0], days[days.length - 1]];
  for (const [day, list] of dueBetween(board, from, to, shows)) for (const { task, later } of list) week.get(day)!.push(blockOf(board, task, day, now, later));
  for (const [day, list] of endedBetween(board, from, to, shows)) {
    for (const { task, record } of list) {
      week.get(day)!.push({ task, look: task.dropped && !record ? "dropped" : "done", time: task.due?.time ?? null, ...startOf(task, day, !!record), ...(record && { record }), ...(!board.mine(task) && { theirs: true }) });
    }
  }
  for (const list of week.values()) list.sort((a, b) => cmp(a.time ?? "", b.time ?? ""));
  return week;
}

/** The block of `task` due on `day`: as it is now, open or ended, or a time it will be due (`later`). */
function blockOf(board: Board, task: Task, day: string, now: Date, later: boolean): Block {
  const look: Look =
    task.done_at !== null ? (task.dropped ? "dropped" : "done") : later ? "later" : dueKind(task.due!, now) === "overdue" ? "overdue" : board.status(task) === "ready" ? "ready" : "waiting";
  return { task, look, time: task.due!.time ?? null, ...startOf(task, day, later), ...(later && { later }), ...(!board.mine(task) && { theirs: true }) };
}

/** A block drawn across the days from the one its task starts on, `from`, to the one it is due, `to`. */
export interface Span {
  block: Block;
  from: string;
  to: string;
}

/** What the month with titles draws across days from `from` to `to` (both in), of what the calendar `shows`
 * (docs/ui/calendar.md): the tasks starting days before they are due, open or ended, and the times
 * repeating ones will be, their start moved with them; in folder order and manual order. */
export function spansBetween(board: Board, from: string, to: string, now: Date, shows: Shows): Span[] {
  const spans: Span[] = [];
  for (const task of board.sort(board.snapshot.tasks.filter((t) => t.due && t.start && shows.task(t) && (t.done_at === null ? !t.paused : shows.ended)))) {
    const add = (start: string, due: string, later: boolean) =>
      start < due && due >= from && start <= to && spans.push({ block: blockOf(board, task, due, now, later), from: start, to: due });
    add(task.start!, task.due!.date, false);
    // As it goes on when done each time, while the times start within the days.
    for (let at = task.due!; task.done_at === null && shows.later && at.repeat; ) {
      const next = nextDue(at.repeat, at.date, at.date);
      const start = next && nextStart(task.due!, task.start!, task.start_time, next);
      if (!next || !start || start > to) break;
      add(start, next, true);
      at = movedOn(at, next);
    }
  }
  return spans;
}

/** A span in a week: from its `first` day there for `days` days, `from` where it starts and `to` where it is
 * due within them; else it goes on from the week before, or on into the next. */
export interface Piece {
  span: Span;
  days: number;
  from: boolean;
  to: boolean;
}

/** `spans` laid out over `days`, whole weeks, as the month with titles draws them: in each week the ones
 * starting first on top, those going on from the week before too, of those the longest; each in the first
 * lane free on all its days there, `most` lanes at most. By day, its lanes down to the last it has one in:
 * the piece starting there, or none, for one going on from an earlier day or a lane kept for those below;
 * and how many spans in lanes past `most` are on it. */
export function laneSpans(spans: Span[], days: string[], most: number): { lanes: Map<string, (Piece | null)[]>; over: Map<string, number> } {
  const lanes = new Map(days.map((d) => [d, [] as (Piece | null)[]]));
  const over = new Map<string, number>();
  for (let w = 0; w < days.length; w += 7) {
    const week = days.slice(w, w + 7);
    const pieces = spans
      .filter((s) => s.from <= week[6] && s.to >= week[0])
      .map((span) => ({ span, a: span.from < week[0] ? 0 : week.indexOf(span.from), b: span.to > week[6] ? 6 : week.indexOf(span.to) }))
      .sort((x, y) => cmp(x.span.from, y.span.from) || cmp(y.span.to, x.span.to));
    // By lane, the last day taken in it.
    const ends: number[] = [];
    for (const { span, a, b } of pieces) {
      const free = ends.findIndex((end) => end < a);
      const lane = free < 0 ? ends.length : free;
      ends[lane] = b;
      for (let i = a; i <= b; i++) {
        const day = week[i];
        if (lane >= most) {
          over.set(day, (over.get(day) ?? 0) + 1);
          continue;
        }
        const list = lanes.get(day)!;
        while (list.length <= lane) list.push(null);
        if (i === a) list[lane] = { span, days: b - a + 1, from: span.from === day, to: span.to === week[b] };
      }
    }
  }
  return { lanes, over };
}

/** `blocks` in one place, as many as `room` takes: when there are more, the last of those shown and the
 * rest go together in `merged`, which looks as the one of them that matters most. With room for one,
 * all of them go together. */
export function fit(blocks: Block[], room: number): { shown: Block[]; merged: Block[] } {
  if (blocks.length <= room) return { shown: blocks, merged: [] };
  const n = room <= 1 ? 0 : room - 1;
  return { shown: blocks.slice(0, n), merged: blocks.slice(n) };
}

export type Timed = Block & { time: string };
/** Of a block at a time, what it is drawn from and to. */
export type Drawn = Pick<Timed, "time" | "start">;
export const timed = (b: Block): b is Timed => b.time !== null;

/** The half hours `[from, to)` a block covers: from the one it starts in to its due time, rounded up, at
 * least one; or the one it is due in. */
export function spanOf(b: Drawn): [from: number, to: number] {
  const due = slotOf(b.time);
  if (!b.start) return [due, due + 1];
  const from = slotOf(b.start);
  const [h, m] = b.time.split(":").map(Number);
  return [from, Math.max(from + 1, Math.ceil((h * 60 + m) / 30))];
}

/** The start and due time that draw block `b` over the half hours from its `edge`, dragged to the one
 * beginning half hour `slot`, to its other edge, at least one (docs/ui/drag.md): the minutes each had
 * within its half hour kept, a start before the due time, a due time before midnight. One drawn from no
 * start gets one at its top. None where it stays as it is. */
export function resized(b: Drawn, edge: "top" | "bottom", slot: number): { start: string; due: string } | null {
  const [from, to] = spanOf(b);
  const due = minutesOf(b.time);
  const start = b.start === undefined ? from * 30 : minutesOf(b.start);
  if (edge === "bottom") {
    // Due at the end of its half hour, or its minutes before it.
    const dueAt = (end: number) => Math.min(24 * 60 - 1, end * 30 - (due % 30 && 30 - (due % 30)));
    let end = Math.min(Math.max(slot, from + 1), 48);
    while (end < to && dueAt(end) <= start) end++;
    return end === to ? null : { start: timeAt(start), due: timeAt(dueAt(end)) };
  }
  const startAt = (top: number) => top * 30 + (start % 30);
  let top = Math.min(Math.max(slot, 0), to - 1);
  while (top > from && startAt(top) >= due) top--;
  return top === from ? null : { start: timeAt(startAt(top)), due: b.time };
}

/** Where a block goes on its day: half hours `[from, to)`, `i`th of `k` side by side. */
export type Placed = { from: number; to: number; i: number; k: number } & ({ block: Timed } | { merged: Timed[] });

/** A day's `blocks` laid out: those overlapping side by side, each in the first column free when it
 * starts, the longer first of those starting together, splitting the day's width; with more columns than `room` takes, those past the last but one go
 * together in it, from the first of them to start to the last to end, looking as the one that matters
 * most. With room for one, all overlapping go together. */
export function layOut(blocks: Timed[], room: number): Placed[] {
  const placed: Placed[] = [];
  let group: { block: Timed; from: number; to: number; column: number }[] = [];
  let ends: number[] = [];
  const close = () => {
    const k = ends.length;
    if (k <= room) {
      for (const { block, from, to, column } of group) placed.push({ block, from, to, i: column, k });
    } else {
      const shown = group.filter((g) => g.column < room - 1);
      const merged = group.filter((g) => g.column >= room - 1);
      for (const { block, from, to, column } of shown) placed.push({ block, from, to, i: column, k: room });
      placed.push({ merged: merged.map((g) => g.block), from: Math.min(...merged.map((g) => g.from)), to: Math.max(...merged.map((g) => g.to)), i: room - 1, k: room });
    }
    group = [];
    ends = [];
  };
  const spans = blocks.map((block) => ({ block, span: spanOf(block) })).sort((a, b) => a.span[0] - b.span[0] || b.span[1] - a.span[1]);
  for (const { block, span: [from, to] } of spans) {
    if (group.length && from >= Math.max(...ends)) close();
    let column = ends.findIndex((end) => end <= from);
    if (column < 0) column = ends.push(to) - 1;
    else ends[column] = to;
    group.push({ block, from, to, column });
  }
  if (group.length) close();
  return placed;
}

/** What matters most of `blocks`. */
export const firstLook = (blocks: Block[]): Look => LOOKS[Math.min(...blocks.map((b) => LOOKS.indexOf(b.look)))];

/** Where the grid opens, in minutes from midnight: this week, an hour and a half before now; another,
 * an hour before the first thing at a time that week, where it is drawn from; with none, 8:00. */
export function opensAt(week: Map<string, Block[]>, now: Date, today: string): number {
  if (week.has(today)) return Math.max(0, now.getHours() * 60 + now.getMinutes() - 90);
  const times = [...week.values()].flat().flatMap((b) => (b.time ? [b.start ?? b.time] : []));
  if (!times.length) return 8 * 60;
  const [h, m] = times.reduce((a, b) => (b < a ? b : a)).split(":").map(Number);
  return Math.max(0, h * 60 + m - 60);
}
