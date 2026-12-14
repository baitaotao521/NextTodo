// Dragging a task in the calendar to another day, or another half hour of the time grid
// (docs/ui/drag.md): lifted as the lists' rows are (drag.ts), a copy following the pointer over the day
// it would go to, lit, or a frame where it would go; held at the side, the page turns. A block's edges on
// the time grid dragged, it gets longer or shorter.

import { type RefObject, useEffect, useRef } from "react";
import type { Task } from "../api/types/Task";
import type { Board } from "../domain/board";
import { minutesOf, timeAt } from "../domain/dates";
import { shifted } from "../domain/repeat";
import { type Drawn, resized, spanOf } from "../domain/timegrid";
import { edgeStep, hearDrags, scrollerOf, SLOP } from "./drag";

/** How near the calendar's side, and how long there, turns the page. */
const EDGE = 32;
const TURN_MS = 700;

/** Half hours in a day of the time grid. */
const SLOTS = 48;
const DAY = 24 * 60;

/** Where a block or a frame goes down a day: over half hours `[from, to)`. */
export const across = (from: number, to: number) => ({ top: `calc(${from} * var(--hour) / 2 + 1px)`, height: `calc(${to - from} * var(--hour) / 2 - 2px)` });

/** Whether `t` may be dragged in the calendar. */
export const movable = (board: Board, t: Task) => t.done_at === null && !t.dropped && !!t.due && board.editable(t.folder_id);

/** What a block on the time grid of `t` as it is now goes by, due at a time: a start that day at a time,
 * also one no earlier than the due time, which the block is not drawn from. None starting another day:
 * its block is not drawn from its start. */
const drawn = (t: Task): Drawn | undefined =>
  t.due?.time && (!t.start || t.start === t.due.date) ? { time: t.due.time, ...(t.start && t.start_time && { start: t.start_time }) } : undefined;

/** Whether `t`'s block on the time grid may be made longer or shorter. */
export const sizable = (board: Board, t: Task) => movable(board, t) && !!drawn(t);

/** Whether `now` changed elsewhere since it was `was` in a way that what was dragged would undo: its start
 * or due time moved, or done once more. */
const moved = (now: Task, was: Task) =>
  now.due?.date !== was.due?.date || now.due?.time !== was.due?.time || now.start !== was.start || now.start_time !== was.start_time || now.completions?.count !== was.completions?.count;

export interface CalendarDrag {
  /** The task an element's `data-task` names, if it may be dragged. */
  can(id: string): Task | undefined;
  /** Turns the page `by` one. */
  turn(by: number): void;
  /** Let go on `date`: at `time`, with none for `null`, as it was for none given. */
  drop(t: Task, date: string, time?: string | null): void;
  /** Dragged at an edge: to start at `start` and be due at `due`, on its day. */
  resize(t: Task, start: string, due: string): void;
}

/** Drags in `page` what has a `data-task` to what has a `data-day`: a day of the time grid (`.tg-col`)
 * by the half hour, its row for the day alone (`data-allday`), or a day elsewhere; and a block's
 * `.tg-edge`, with a mouse, or on a phone once held and let go of still. */
export function useCalendarDrag(page: RefObject<HTMLElement | null>, drag: CalendarDrag) {
  const latest = useRef(drag);
  useEffect(() => {
    latest.current = drag;
  });
  useEffect(() => {
    const el = page.current!;
    const scroller = scrollerOf(el);
    let l: {
      task: Task;
      row: HTMLElement;
      ghost: HTMLElement;
      /** Where the pointer took the row, from its top left corner; where it was held still to, until it
       * moves: let go of there, a block shows its handles; at a side, the page does not turn. */
      grab: { x: number; y: number };
      held: { x: number; y: number } | null;
      /** The half hours it covers on the time grid, the last one it may begin at, and the time it is due
       * put to begin at one: a block keeps its minutes, within the day. */
      slots: number;
      last: number;
      at: (slot: number) => number;
      x: number;
      y: number;
      on: HTMLElement | null;
      slot?: number;
      frame: HTMLElement | null;
      side: number;
      turning?: ReturnType<typeof setTimeout>;
      following: number;
      /** For a bar across days, the day it was taken by: moved as many days as the pointer is. */
      by?: string;
    } | null = null;

    // Whether the details lying over the middle cover a point (docs/ui.md#布局): no day there, nor a side,
    // nor what scrolls scrolled from there; the side by them is where the middle shows up to.
    const covered = (x: number, y: number) => !!document.elementFromPoint(x, y)?.closest(".detail-pane, .pane-edge");
    const shownRight = (right: number) => Math.min(right, document.querySelector(".over .detail-pane")?.getBoundingClientRect().left ?? right);
    // The day of what is on top at a point; on a bar, drawn in the first of its days, the day under it.
    const dayAt = (x: number, y: number) => {
      if (covered(x, y)) return null;
      const hit = document.elementsFromPoint(x, y).filter((e): e is HTMLElement => el.contains(e) && e instanceof HTMLElement);
      return (hit[0]?.closest(".tg-span") ? hit.find((e) => "day" in e.dataset) : hit[0]?.closest<HTMLElement>("[data-day]")) ?? null;
    };
    // What it is over, lit or framed; the page turning while it is held at a side.
    const aim = () => {
      const s = l!;
      s.ghost.style.transform = `translate(${s.x - s.grab.x}px, ${s.y - s.grab.y}px)`;
      const on = dayAt(s.x, s.y);
      const column = on?.classList.contains("tg-col") ? on : null;
      if (on !== s.on) {
        if (s.on) delete s.on.dataset.drop;
        if (on && !column) on.dataset.drop = "";
        s.on = on;
      }
      if (column) {
        const box = column.getBoundingClientRect();
        const top = s.y - s.grab.y - box.top;
        s.slot = Math.min(Math.max(Math.round((top / box.height) * SLOTS), 0), s.last);
        s.frame ??= Object.assign(document.createElement("div"), { className: "tg-new tg-drop" });
        if (s.frame.parentElement !== column) column.append(s.frame);
        Object.assign(s.frame.style, { ...across(s.slot, s.slot + s.slots), left: "2px", right: "2px" });
      } else {
        s.slot = undefined;
        s.frame?.remove();
      }
      // The page, which stays as what it holds slides in.
      const box = el.getBoundingClientRect();
      const side = s.held || covered(s.x, s.y) ? 0 : s.x < box.left + EDGE ? -1 : s.x > shownRight(box.right) - EDGE ? 1 : 0;
      if (side === s.side) return;
      s.side = side;
      clearTimeout(s.turning);
      if (side) s.turning = setTimeout(turn, TURN_MS);
    };
    // Still held at the side once turned, it turns again.
    const turn = () => {
      const s = l!;
      latest.current.turn(s.side);
      // Ended as the page turned, its row gone.
      if (l !== s) return;
      s.side = 0;
      aim();
    };
    // Each frame, what it is over: as it moves, as what scrolls keeps scrolling near its top or bottom
    // (the time grid's hours), and as a page turned slides in.
    const follow = () => {
      const s = l!;
      if (!s.held && !covered(s.x, s.y)) scroller.scrollTop += edgeStep(scroller, s.x, s.y);
      aim();
      s.following = requestAnimationFrame(follow);
    };

    const { stop } = hearDrags(el, "[data-task]", {
      can: (row) => !!latest.current.can(row.dataset.task!),
      lift(row, x, y, held) {
        const task = latest.current.can(row.dataset.task!)!;
        const box = row.getBoundingClientRect();
        const ghost = row.cloneNode(true) as HTMLElement;
        ghost.classList.add("cal-ghost");
        // Moved by its transform, from the corner.
        Object.assign(ghost.style, { position: "fixed", left: "0", top: "0", width: `${box.width}px`, height: `${box.height}px` });
        // Outside what may move or be cut off: on top of everything.
        document.body.append(ghost);
        row.dataset.lifted = "";
        const column = row.closest<HTMLElement>(".tg-col");
        const due = task.due?.time;
        let placed = { slots: 1, last: SLOTS - 1, at: (slot: number) => slot * 30 };
        if (column && due) {
          const grid = column.getBoundingClientRect();
          const half = grid.height / SLOTS;
          const slots = Math.max(1, Math.round(box.height / half));
          const from = Math.round((box.top - grid.top) / half);
          const at = (slot: number) => minutesOf(due) + (slot - from) * 30;
          placed = { slots, last: Math.min(SLOTS - slots, from + Math.floor((DAY - 1 - minutesOf(due)) / 30)), at };
        }
        const by = row.classList.contains("tg-span") ? dayAt(x, y)?.dataset.day : undefined;
        l = { task, row, ghost, grab: { x: x - box.left, y: y - box.top }, held: held ? { x, y } : null, ...placed, x, y, on: null, frame: null, side: 0, following: 0, by };
        aim();
        l.following = requestAnimationFrame(follow);
      },
      move(x, y) {
        const s = l!;
        Object.assign(s, { x, y });
        if (s.held && Math.hypot(x - s.held.x, y - s.held.y) > SLOP) s.held = null;
      },
      end(drop) {
        const s = l!;
        // Where it is let go, should no frame have come since.
        if (drop) aim();
        l = null;
        cancelAnimationFrame(s.following);
        clearTimeout(s.turning);
        s.ghost.remove();
        s.frame?.remove();
        delete s.row.dataset.lifted;
        if (s.on) delete s.on.dataset.drop;
        // Held and let go of still, a block on the time grid shows its handles, to make it longer or shorter.
        if (drop && s.held && s.row.querySelector(".tg-edge")) return hold(s.row);
        // Done, given up or moved meanwhile, elsewhere: the time lifted is gone.
        const now = latest.current.can(s.task.id);
        if (!drop || !s.on || !now || moved(now, s.task)) return;
        const day = s.by && now.due ? shifted(now.due.date, s.by, s.on.dataset.day!) : s.on.dataset.day!;
        const at = s.slot !== undefined ? timeAt(s.at(s.slot)) : "allday" in s.on.dataset ? null : undefined;
        // Put back where it was, it stays as it is: one due some days after its prerequisites, too.
        if (day === now.due?.date && (at === undefined || (at ?? undefined) === now.due.time)) return;
        latest.current.drop(now, day, at);
      },
    });

    // A block held on a phone shows its handles until a press elsewhere.
    let unhold = () => {};
    const hold = (block: HTMLElement) => {
      unhold();
      block.dataset.sizing = "";
      const out = (e: PointerEvent) => (e.target as Element).closest(".tg-edge")?.closest("[data-sizing]") !== block && unhold();
      unhold = () => {
        delete block.dataset.sizing;
        removeEventListener("pointerdown", out, true);
        unhold = () => {};
      };
      addEventListener("pointerdown", out, true);
    };

    // A block's edge dragged: a frame over the half hours it would then cover, as a drag's, the task
    // changed once let go.
    let sizing: {
      id: number;
      block: HTMLElement;
      edge: "top" | "bottom";
      task: Task;
      drawn: Drawn;
      frame: HTMLElement;
      x: number;
      y: number;
      to: ReturnType<typeof resized>;
      following: number;
    } | null = null;
    /** The pointer whose press was for an edge: the click after it is not one on the block. */
    let spent: number | null = null;
    const aimSize = (s: NonNullable<typeof sizing>) => {
      const column = s.frame.parentElement!.getBoundingClientRect();
      s.to = resized(s.drawn, s.edge, Math.round(((s.y - column.top) / column.height) * SLOTS));
      Object.assign(s.frame.style, across(...spanOf(s.to ? { time: s.to.due, start: s.to.start } : s.drawn)));
    };
    const followSize = () => {
      const s = sizing!;
      // Its day gone, the week turned elsewhere say.
      if (!s.frame.isConnected) return stopSizing(false);
      if (!covered(s.x, s.y)) scroller.scrollTop += edgeStep(scroller, s.x, s.y);
      aimSize(s);
      s.following = requestAnimationFrame(followSize);
    };
    const press = (e: PointerEvent) => {
      const edge = (e.target as Element).closest<HTMLElement>(".tg-edge");
      if (!edge || !e.isPrimary || e.button !== 0 || sizing || l) return;
      const block = edge.closest<HTMLElement>("[data-task]")!;
      const task = latest.current.can(block.dataset.task!);
      const at = task && drawn(task);
      // On a phone, once held: an edge is too thin to find under a finger, which scrolls the grid there.
      if (!at || (e.pointerType !== "mouse" && !("sizing" in block.dataset))) return;
      // Not a press that lifts the block too, nor one that scrolls or swipes.
      e.stopPropagation();
      e.preventDefault();
      spent = e.pointerId;
      block.dataset.lifted = "";
      const frame = Object.assign(document.createElement("div"), { className: "tg-new tg-drop" });
      Object.assign(frame.style, { left: block.style.left, width: block.style.width });
      block.parentElement!.append(frame);
      sizing = { id: e.pointerId, block, edge: edge.dataset.edge as "top" | "bottom", task: task!, drawn: at, frame, x: e.clientX, y: e.clientY, to: null, following: 0 };
      followSize();
    };
    const stopSizing = (done: boolean) => {
      const s = sizing!;
      sizing = null;
      cancelAnimationFrame(s.following);
      s.frame.remove();
      delete s.block.dataset.lifted;
      // Done, given up or moved meanwhile, elsewhere: what was dragged is gone.
      const now = latest.current.can(s.task.id);
      if (done && s.to && now && !moved(now, s.task)) latest.current.resize(now, s.to.start, s.to.due);
    };
    const sizeTo = (e: PointerEvent) => {
      if (sizing?.id !== e.pointerId) return;
      e.stopPropagation();
      Object.assign(sizing, { x: e.clientX, y: e.clientY });
    };
    const sized = (e: PointerEvent) => {
      if (sizing?.id === e.pointerId) {
        // Where it is let go, should no frame have come since.
        if (e.type === "pointerup" && sizing.frame.isConnected) aimSize(Object.assign(sizing, { x: e.clientX, y: e.clientY }));
        stopSizing(e.type === "pointerup");
      }
      // The click comes right after.
      if (spent === e.pointerId) setTimeout(() => (spent = null), 50);
    };
    const click = (e: Event) => spent !== null && e.stopPropagation();
    const key = (e: KeyboardEvent) => {
      if (!sizing || e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      stopSizing(false);
    };
    const blur = () => sizing && stopSizing(false);
    el.addEventListener("pointerdown", press, true);
    el.addEventListener("click", click, true);
    addEventListener("pointermove", sizeTo, true);
    addEventListener("pointerup", sized, true);
    addEventListener("pointercancel", sized, true);
    // Before what else Esc closes, the details say.
    addEventListener("keydown", key, true);
    addEventListener("blur", blur);
    return () => {
      stop();
      unhold();
      if (sizing) stopSizing(false);
      el.removeEventListener("pointerdown", press, true);
      el.removeEventListener("click", click, true);
      removeEventListener("pointermove", sizeTo, true);
      removeEventListener("pointerup", sized, true);
      removeEventListener("pointercancel", sized, true);
      removeEventListener("keydown", key, true);
      removeEventListener("blur", blur);
    };
  }, [page]);
}
