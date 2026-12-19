// Rows in lists: tasks, folders, and the folder view's tasks with the dependency rail on the left.

import { ArrowUpRight, Ban, CalendarArrowRight, CheckCheck, ChevronDown, ChevronRight, Copy, FolderInput, Check as CheckIcon, type LucideIcon, PanelRightOpen, Pause, Play, RotateCcw, SkipForward, Sparkles } from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import type { Attachment } from "../api/types/Attachment";
import type { FolderId } from "../api/types/FolderId";
import type { Op } from "../api/types/Op";
import type { Folder } from "../api/types/Folder";
import type { Task } from "../api/types/Task";
import type { TaskId } from "../api/types/TaskId";
import { type Board, type Dated, makes } from "../domain/board";
import { dueAfterLabel, dueKind, dueLabel, isoDate, startLabel, upperFirst } from "../domain/dates";
import { readdable } from "../domain/jobs";
import { folderRows, plainRail, railLayout } from "../domain/rail";
import { firstWords } from "../domain/reminders";
import { skippable } from "../domain/repeat";
import { asShown, moves, sortOp } from "../domain/reorder";
import { inPanel, inWidget } from "../desktop";
import { useBuiltIn, useCommit, useCountdown, useUndo, useView } from "../session";
import { Tip, useFeedback } from "../ui/feedback";
import { useWideWindow } from "../ui/hooks";
import { Box, Check } from "../ui/controls";
import { Hourglass, Clock, Ellipsis, Icon, Inbound, Outbound, Paperclip, Repeat, Trash2 } from "../ui/icons";
import { AttachmentChip } from "../ui/attachment-chip";
import { ContextMenu, type MenuItem, OpenMenu } from "../ui/menu";
import { useKept } from "../kept";
import { useBadgeSorts } from "./badge-sort";
import { useChoice } from "./batch";
import { inPlace, nearest, useRowDrag } from "./drag";
import { FolderContextMenu } from "./FolderMenu";
import { folderUrl, useFolderView } from "./nav";
import { useMarks } from "./marks";
import { FolderPicker } from "./pickers";
import { useDays } from "./reschedule";
import { FolderGlyph, styled, useTaskColor } from "./folder-look";
import { tint } from "../ui/tint";
import { pinching } from "../ui/swipe";
import { Avatars, FolderName } from "./share";
import { TitleBadges, useRowBadges } from "./badges";
import { usePluginMenu } from "./plugin-menus";
import { TagsMeta } from "./tags";
import { useFolderPaths } from "../widget";
import { tr } from "../i18n";
import { textScale } from "../text-scale";
import { useDensity } from "../theme";
import { useRowNotes } from "../prefs";

export interface RowActions {
  open(t: Task): void;
  /** Opens the task's folder and shows it there. */
  reveal(t: Task): void;
  toggle(t: Task): void;
  /** Stops a repeating task so that it is done. */
  endRepeat(t: Task): void;
  /** Moves a repeating task on to its next time without counting it done. */
  skip(t: Task): void;
  /** Pauses a repeating task, or takes it up again (docs/design/repeat.md#暂停). */
  pause(t: Task): void;
  resume(t: Task): void;
  /** Gives it up (docs/design.md#放弃). */
  drop(t: Task): void;
  move(t: Task, folder: FolderId | null): void;
  /** Moves its due date to `date`, at `time`, with none for `null` or as it is for none given (docs/ui.md#事项菜单). */
  reschedule(t: Task, date: string, time?: string | null): void;
  /** Copies it right after it, open again (docs/design.md#事项). */
  copy(t: Task): void;
  /** Hands it back to AI add, as a job (docs/ai.md#重新添加). */
  readd(t: Task): void;
  remove(t: Task): void;
}

/** How many of the attachments a search found a task's row shows; more are counted. */
const FOUND_SHOWN = 3;

/** `overdue` or `today` for a pending task due then, which is when the date is coloured. */
export function dueClass(t: Task, now: Date): string {
  if (t.done_at !== null || t.paused || !t.due) return "";
  const kind = dueKind(t.due, now);
  return kind === "overdue" || kind === "today" ? kind : "";
}

export function TaskRow({
  task: t,
  board,
  now,
  path,
  underFolder,
  step,
  dueBy,
  dueTimeOnly,
  railX,
  leaving,
  batchable,
  selected,
  chain,
  theirs,
  found,
  actions,
}: {
  task: Task;
  board: Board;
  now: Date;
  /** Show the folder, in lists that mix folders. */
  path?: boolean;
  /** Under a group titled with its folder, as in “接下来” by folder: the folder not written again. */
  underFolder?: boolean;
  /** Show which step it is, in “接下来”, which has no rail to show it (docs/design.md#关联进度). */
  step?: boolean;
  /** In “接下来”, the deadline of a task after it that it is to make (docs/design/dates.md#后续的截止). */
  dueBy?: Dated;
  dueTimeOnly?: boolean;
  /** Where the check sits on the rail. */
  railX?: number;
  /** Folding away out of its list, completed (docs/ui.md#交互细节). */
  leaving?: boolean;
  /** On a page where tasks can be chosen for [batch operations](docs/ui/batch.md). */
  batchable?: boolean;
  selected: boolean;
  /** In “接下来”, for an open task with open ones after it: whether they are unfolded under the row
   * (docs/ui/next.md#接下来里的后续). */
  chain?: { open: boolean; toggle(): void };
  /** In the calendar's lists, one not the user's to do, drawn fainter (docs/ui/sharing.md). */
  theirs?: boolean;
  /** In a search's results, its attachments whose names have what was looked for, which open from a line
   * of their own (docs/ui/attachments.md#搜索附件). */
  found?: { list: Attachment[]; open(a: Attachment): void };
  actions: RowActions;
}) {
  const marks = useMarks();
  const status = board.status(t);
  const counts = useCountdown();
  const countdown = counts(t) && status !== "done" && status !== "dropped";
  const [notes] = useRowNotes();
  const note = notes ? rowNote(t) : undefined;
  const paths = useFolderPaths();
  const unlocks = status === "ready" ? board.unlocks(t).length : 0;
  const meta: ReactNode[] = [];
  if (status === "dropped") meta.push(<span key="dropped">{tr("已放弃")}</span>);
  if (status === "paused") meta.push(<span key="paused">{tr("已暂停")}</span>);
  // Its time, should it have been, is no time to do it in while it is paused.
  const dated = !dueTimeOnly && status !== "paused";
  if (path && !underFolder && paths && t.folder_id) meta.push(<PathMeta key="path" board={board} folder={t.folder_id} />);
  // Done for today, as a repeating task done today waits for its next time: shown fainter.
  const doneToday = t.done_at === null && board.doneToday(t, isoDate(now));
  if (doneToday) {
    meta.push(
      <span key="today" className="m-done-today">
        <Icon of={CheckIcon} size={14} />
        {tr("今天已完成")}
      </span>,
    );
  }
  if (dated && t.due) {
    meta.push(
      <span key="due" className={dueClass(t, now)}>
        <Icon of={t.due.repeat ? Repeat : Clock} size={14} />
        {upperFirst(dueLabel(t.due, now, countdown))}
      </span>,
    );
    if (dueBy)
      meta.push(
        <span key="by" className="m-warn">
          {tr("晚于后续")}
        </span>,
      );
  } else if (dated && dueBy) {
    meta.push(
      <span key="due" className={dueClass({ ...dueBy, due: makes(dueBy) }, now)}>
        <Icon of={Clock} size={14} />
        {tr("后续 {{v1}}", { v1: dueLabel(makes(dueBy), now, counts(dueBy)) })}
      </span>,
    );
  } else if (dated && t.due_after) {
    meta.push(
      <span key="due">
        <Icon of={Clock} size={14} />
        {dueAfterLabel(t.due_after)}
      </span>,
    );
  }
  if (status === "waiting" && board.waitingOn(t) > 0) {
    meta.push(
      <span key="wait">
        <Icon of={Inbound} size={14} />{tr("等 {{count}} 项", { count: board.waitingOn(t) })}
      </span>,
    );
  }
  if (status === "waiting" && board.notStarted(t)) {
    meta.push(
      <span key="start">
        <Icon of={Hourglass} size={14} />
        {upperFirst(startLabel(t.start!, t.start_time, now))}
      </span>,
    );
  }
  const at = step ? board.step(t) : undefined;
  if (unlocks) {
    meta.push(
      <span key="unlock" className="m-unlock">
        <Icon of={Outbound} size={14} />
        {tr("解锁 {{count}} 项", { count: unlocks })}
      </span>,
    );
  }
  const files = board.attachments(t.id).length;
  if (files) {
    meta.push(
      <span key="files" aria-label={tr("{{count}} 个附件", { count: files })}>
        <Icon of={Paperclip} size={14} />
        {files}
      </span>,
    );
  }
  const [titled, badges] = useRowBadges(t.id);
  if (t.tags?.length || badges.length) meta.push(<TagsMeta key="tags" tags={t.tags ?? []} badges={badges} />);
  const row = useRef<HTMLDivElement>(null);
  // Folding from the height it has.
  useLayoutEffect(() => {
    if (leaving) row.current!.style.setProperty("--h", `${row.current!.offsetHeight}px`);
  }, [leaving]);
  const choice = useChoice();
  const color = useTaskColor();
  // In a folder shared with the user only to view: opened, nothing more.
  const viewing = !board.editable(t.folder_id);
  const choosing = !!batchable && !viewing && choice.on;
  const chosen = choosing && choice.has(t.id);
  const inner = useRef<HTMLDivElement>(null);
  const [left] = useSwipeAction("left");
  const [right] = useSwipeAction("right");
  const { menu, days, move, picker } = useTaskMenu(t, now, actions, { selected, path });
  // A menu a swipe opened: the days to move it to, or all of it.
  const [held, setHeld] = useState<"days" | "menu" | null>(null);
  const shownMenu = held === "days" ? days : held === "menu" ? menu : null;
  const act = (a: SwipeAction | null) => {
    // Not resuming a paused one, which the circle does.
    if (a === "done") return t.paused ? null : () => actions.toggle(t);
    if (a === "delete") return () => actions.remove(t);
    if (a === "reschedule") return days && (() => setHeld("days"));
    if (a === "move") return move;
    if (a === "more") return () => setHeld("menu");
    return null;
  };
  const swiped = useSwipe(inner, choosing || viewing ? null : { left: act(left), right: act(right) });
  const cls = ["row", "task", status, note && "noted", doneToday && "done-today", theirs && "theirs", marks.flash.has(t.id) && "unlocked", leaving && "leaving", selected && "selected", chosen && "chosen", chain?.open && "chain-open"].filter(Boolean).join(" ");
  const tap = (e: React.MouseEvent) => {
    if (swiped.current) return;
    if (choosing) choice.tap(t.id, e.shiftKey);
    // Ctrl, or ⌘ on a Mac, where Control with a click is a right click.
    else if (batchable && !viewing && (e.ctrlKey || e.metaKey)) choice.start(t.id);
    else actions.open(t);
  };
  // The whole row opens the task; this button is how keyboards and screen readers get there.
  const main = (
    <button type="button" className="task-main">
      <span className="task-head">
        <span className="task-title">{t.title}</span>
        {at && (
          <span className="task-step">
            {at[0]}/{at[1]}
          </span>
        )}
        <TitleBadges badges={titled} />
      </span>
      {note && <span className="task-note">{note}</span>}
      {meta.length > 0 && <span className="task-meta">{meta}</span>}
    </button>
  );
  // The picker is not inside the row, where its clicks would also open the task.
  return (
    <>
      <ContextMenu items={menu} off={choosing}>
        <div ref={row} className={cls} data-task={t.id} onClick={tap}>
          <div className="swipe-bg">
            <span className={right ?? undefined}>{right && <SwipeLabel action={right} />}</span>
            <span className={left ?? undefined}>{left && <SwipeLabel action={left} />}</span>
          </div>
          {shownMenu && <OpenMenu items={shownMenu} onClose={() => setHeld(null)} />}
          <div className="row-inner" ref={inner}>
            <Check
              status={status}
              color={color(t)}
              pop={marks.pop.has(t.id)}
              left={railX === undefined ? undefined : railX - 12}
              onToggle={viewing ? undefined : () => (choosing ? choice.tap(t.id, false) : actions.toggle(t))}
            />
            {found?.list.length ? (
              <span className="task-col">
                {main}
                {/* Its own clicks open an attachment, not the task. */}
                <span className="task-found" onClick={(e) => (e.target as Element).closest(".ref-chip") && e.stopPropagation()}>
                  {found.list.slice(0, FOUND_SHOWN).map((a) => (
                    <AttachmentChip key={a.id} a={a} onOpen={found.open} />
                  ))}
                  {found.list.length > FOUND_SHOWN && <span>{tr("等 {{count}} 个", { count: found.list.length })}</span>}
                </span>
              </span>
            ) : (
              main
            )}
            {choosing ? <Box checked={chosen} /> : t.assignees.length > 0 && <Avatars board={board} ids={t.assignees} size={22} max={3} />}
            {/* After the avatars, for the times of a day to line up. */}
            {dueTimeOnly && t.due?.time && <span className={`agenda-time ${dueClass(t, now)}`}>{t.due.time}</span>}
            {chain && !choosing && (
              <Tip label={chain.open ? tr("收起后续") : tr("展开后续")}>
                <button
                  type="button"
                  className={`icon-btn sm chain-btn${chain.open ? " open" : ""}`}
                  aria-expanded={chain.open}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!swiped.current) chain.toggle();
                  }}
                >
                  <Icon of={ChevronDown} size={18} />
                </button>
              </Tip>
            )}
          </div>
        </div>
      </ContextMenu>
      {picker}
    </>
  );
}

/** A time a repeating task is due later, or was `done`: not a task to tick, but one to open; with its
 * folder's `path` in lists of tasks from many folders. */
export function Occurrence({
  task,
  meta,
  done,
  path,
  time,
  onOpen,
}: {
  task: Task;
  meta: string;
  done?: boolean;
  path?: boolean;
  time?: string | null;
  onOpen(): void;
}) {
  const { board } = useView();
  const color = useTaskColor();
  const paths = useFolderPaths();
  const [titled, badges] = useRowBadges(task.id);
  return (
    <div className={board.mine(task) ? "row task occurrence" : "row task occurrence theirs"} onClick={onOpen}>
      <div className="row-inner">
        <span {...tint(`check ${done ? "done" : "waiting"}`, color(task))} aria-hidden>
          <Icon of={CheckIcon} size={15} width={2.6} />
        </span>
        <button type="button" className="task-main">
          <span className="task-head">
            <span className="task-title">{task.title}</span>
            <TitleBadges badges={titled} />
          </span>
          <span className="task-meta">
            {path && paths && task.folder_id && <PathMeta board={board} folder={task.folder_id} />}
            <span>{meta}</span>
            {!!(task.tags?.length || badges.length) && <TagsMeta tags={task.tags ?? []} badges={badges} />}
          </span>
        </button>
        {task.assignees.length > 0 && <Avatars board={board} ids={task.assignees} size={22} max={3} />}
        {time && <span className="agenda-time">{time}</span>}
      </div>
    </div>
  );
}

/** A task's menu (docs/ui.md#事项菜单), which a right click opens, and a swipe set to: “打开” unless it is
 * `selected`, “在文件夹中显示” in lists that show the `path`; only those where the user can only view it.
 * With its page of the `days` to move it to, those not done; `move` opening the folder picker; and the
 * dialogs they open. */
export function useTaskMenu(t: Task, now: Date, actions: RowActions, { selected, path }: { selected?: boolean; path?: boolean }) {
  const { board } = useView();
  const ai = useBuiltIn("ai");
  const [moving, setMoving] = useState(false);
  const plugins = usePluginMenu({ task: t.id });
  const dates = useDays(isoDate(now), (date) => actions.reschedule(t, date), t.due?.date);
  // In a plugin's folder out of the folder tree, it stays there and has no folder page to show it on.
  const listed = board.shows(t.folder_id, "tree");
  const seeing: MenuItem[] = [
    ...(selected ? [] : [{ icon: PanelRightOpen, label: tr("打开"), onSelect: () => actions.open(t) }]),
    // In the lists of tasks from many folders; not in a desktop widget, which keeps to its own view.
    ...(path && !inWidget && listed ? [{ icon: ArrowUpRight, label: tr("在文件夹中显示"), onSelect: () => actions.reveal(t) }] : []),
  ];
  if (!board.editable(t.folder_id)) return { menu: [...seeing, ...plugins.items], days: null, move: null, picker: plugins.dialog };
  const open = t.done_at === null;
  const move = () => setMoving(true);
  const menu: MenuItem[] = [
    t.paused
      ? { row: true, icon: Play, label: tr("恢复", { context: "pause" }), onSelect: () => actions.resume(t) }
      : open
        ? { row: true, icon: CheckIcon, label: tr("完成"), onSelect: () => actions.toggle(t) }
        : { row: true, icon: RotateCcw, label: tr("重新打开"), onSelect: () => actions.toggle(t) },
    ...(open ? [{ row: true, icon: CalendarArrowRight, label: tr("改期"), items: dates.items }] : []),
    ...(listed ? [{ row: true, icon: FolderInput, label: tr("移动"), onSelect: move }] : []),
    { row: true, icon: Trash2, label: tr("删除"), danger: true, onSelect: () => actions.remove(t) },
    ...seeing,
    ...(!t.paused && skippable(t, isoDate(now)) ? [{ icon: SkipForward, label: tr("跳过这一次"), onSelect: () => actions.skip(t) }] : []),
    ...(open && t.due?.repeat && !t.paused ? [{ icon: Pause, label: tr("暂停"), onSelect: () => actions.pause(t) }] : []),
    ...(t.due?.repeat ? [{ icon: CheckCheck, label: tr("结束重复并完成"), onSelect: () => actions.endRepeat(t) }] : []),
    ...(open ? [{ icon: Ban, label: tr("放弃"), onSelect: () => actions.drop(t) }] : []),
    ...(ai && readdable(board, t) ? [{ icon: Sparkles, label: tr("AI 重新添加"), onSelect: () => actions.readd(t) }] : []),
    { icon: Copy, label: tr("复制一份"), onSelect: () => actions.copy(t) },
    ...plugins.items,
  ];
  const picker = (
    <>
      {moving && <FolderPicker mode="move" current={t.folder_id} onPick={(f: FolderId | null) => actions.move(t, f)} onClose={() => setMoving(false)} />}
      {dates.dialog}
      {plugins.dialog}
    </>
  );
  return { menu, days: open ? dates.items : null, move: listed ? move : null, picker };
}

/** What swiping a task row each way does, as set on this device: nothing until set, as a row is easily
 * swiped by mistake (docs/ui.md#交互细节). */
export const SWIPE_ACTIONS = ["done", "reschedule", "move", "more", "delete"] as const;
export type SwipeAction = (typeof SWIPE_ACTIONS)[number];
export function useSwipeAction(side: "left" | "right"): [SwipeAction | null, (a: SwipeAction | null) => void] {
  const [kept, keep] = useKept(side === "left" ? "nexttodo.swipeLeft" : "nexttodo.swipeRight");
  return [SWIPE_ACTIONS.find((a) => a === kept) ?? null, (a) => keep(a ?? "none")];
}

/** Each swipe's icon and name, as under the row swiped and in the settings. */
export const SWIPES: Record<SwipeAction, [LucideIcon, string]> = {
  done: [CheckIcon, tr("完成")],
  reschedule: [CalendarArrowRight, tr("改期")],
  move: [FolderInput, tr("移动到")],
  more: [Ellipsis, tr("更多")],
  delete: [Trash2, tr("删除")],
};

function SwipeLabel({ action }: { action: SwipeAction }) {
  const [icon, label] = SWIPES[action];
  return (
    <>
      <Icon of={icon} size={18} />
      {label}
    </>
  );
}

/** A swipe past 90px to the left or the right does what is given for that side; none on a side without.
 * One finger, or pen, at a time: once sideways, that one; a second finger down, none, a pinch, which takes
 * it back as if the browser had taken the touch.
 * Returns whether a swipe just ended, which is then not also a tap. Taken, a swipe goes no further: not
 * also the calendar's page turning under it (`useSwipeTurn`), which goes by the same moves and so finds
 * it sideways at the same one, after the row. */
function useSwipe(inner: React.RefObject<HTMLDivElement | null>, sides: { left: (() => void) | null; right: (() => void) | null } | null) {
  const swiped = useRef(false);
  const latest = useRef(sides);
  useEffect(() => {
    latest.current = sides;
  });
  useEffect(() => {
    const el = inner.current!;
    const row = el.parentElement!;
    let s: { id: number; x: number; y: number; dx: number; active: boolean } | null = null;
    const start = (e: PointerEvent) => {
      if (s?.active) return;
      if (e.pointerType !== "mouse" && e.isPrimary) s = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, active: false };
    };
    const move = (e: PointerEvent) => {
      // A row picked up to be dragged elsewhere doesn't swipe.
      const sides = latest.current;
      if (s?.id !== e.pointerId || !sides || "lifted" in row.dataset) return;
      if (pinching(e)) return end(e);
      let dx = e.clientX - s.x;
      if (!s.active) {
        const dy = e.clientY - s.y;
        if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
          s = null;
          return;
        }
        if (Math.abs(dx) < 10 || Math.abs(dx) <= Math.abs(dy)) return;
        // Nothing that way: a swipe there is no swipe.
        if (!(dx > 0 ? sides.right : sides.left)) {
          s = null;
          return;
        }
        s.active = true;
        row.setPointerCapture(e.pointerId);
        row.classList.add("swiping");
      }
      e.stopPropagation();
      // Not over to the side that does nothing.
      if (!(dx > 0 ? sides.right : sides.left)) dx = 0;
      s.dx = dx;
      el.style.transform = `translateX(${dx}px)`;
    };
    const end = (e: PointerEvent) => {
      const ended = s;
      if (ended?.id !== e.pointerId) return;
      s = null;
      if (!ended.active) return;
      e.stopPropagation();
      swiped.current = true;
      setTimeout(() => (swiped.current = false), 50);
      row.classList.remove("swiping");
      el.style.transform = "";
      if (e.type === "pointerup" && !pinching(e) && Math.abs(ended.dx) > 90) (ended.dx > 0 ? latest.current?.right : latest.current?.left)?.();
    };
    row.addEventListener("pointerdown", start);
    row.addEventListener("pointermove", move);
    row.addEventListener("pointerup", end);
    row.addEventListener("pointercancel", end);
    return () => {
      row.removeEventListener("pointerdown", start);
      row.removeEventListener("pointermove", move);
      row.removeEventListener("pointerup", end);
      row.removeEventListener("pointercancel", end);
    };
  }, [inner]);
  return swiped;
}

/** Folder `folder`'s row in a list, `depth` levels in from the page's own folders, with the arrow that
 * unfolds what it holds in place, when it holds something to unfold (docs/ui.md#布局). */
export function FolderRow({
  folder,
  board,
  depth = 0,
  unfold,
  onOpen,
}: {
  folder: Folder;
  board: Board;
  depth?: number;
  unfold: { open: boolean; toggle(): void } | null;
  onOpen(): void;
}) {
  const pending = board.within(folder.id).filter((t) => t.done_at === null);
  const ready = pending.filter((t) => board.status(t) === "ready").length;
  const sub = pending.length ? tr("{{ready}} 项可做，共 {{length}} 项待办", { ready, length: pending.length }) : tr("{{count}} 个文件夹", { count: board.subfolders(folder.id).length });
  return (
    <FolderContextMenu folder={folder.id}>
      <button className="row folder-row" data-into={folder.id} style={{ "--depth": depth }} onClick={onOpen}>
        <div className="row-inner">
          <span
            className={`unfold${unfold?.open ? " open" : ""}`}
            onClick={(e) => {
              if (!unfold) return;
              e.stopPropagation();
              unfold.toggle();
            }}
          >
            <span className="tw">{unfold && <Icon of={ChevronRight} size={14} width={2.2} />}</span>
            <FolderGlyph board={board} id={folder.id} size={22} />
          </span>
          <span className="folder-main">
            <span>
              <FolderName board={board} id={folder.id} />
            </span>
            <span className="folder-sub">{sub}</span>
          </span>
          <span className="chev">
            <Icon of={ChevronRight} size={18} />
          </span>
        </div>
      </button>
    </FolderContextMenu>
  );
}

/** What a row shows of the task's description, when the lists show it: its first line with words on it.
 * A row with it is taller, and the rail goes by it (domain/rail.ts). */
const rowNote = (t: Task) => firstWords(t.description);

/** How many lanes the rail may take before the list goes without it: on a phone, on a computer. */
export const MAX_LANES = { narrow: 3, wide: 5 };

export function RailList({
  tasks,
  folding,
  board,
  now,
  selected,
  actions,
  unfolded,
}: {
  tasks: Task[];
  /** Those folding away, completed. */
  folding: Set<TaskId>;
  board: Board;
  now: Date;
  selected: TaskId | null;
  actions: RowActions;
  /** The tasks are those of `folder`, unfolded in place in the folder above, `indent` further in
   * (docs/ui.md#布局). */
  unfolded?: { folder: FolderId; indent: number };
}) {
  // With more lanes the titles get squeezed: the graph view shows them better.
  const [notes] = useRowNotes();
  const noted = notes ? tasks.map((t) => rowNote(t) !== undefined) : [];
  const layout = railLayout(tasks, board, MAX_LANES[useWideWindow() ? "wide" : "narrow"], folderRows(textScale(), noted, useDensity()));
  const rail = layout ?? { ...plainRail, x: () => plainRail.x };
  const indent = unfolded?.indent ?? 0;
  const [, setView] = useFolderView();
  const [, navigate] = useLocation();
  const commit = useCommit();
  const { snack } = useFeedback();
  const undo = useUndo();
  const list = useRef<HTMLDivElement>(null);
  const choice = useChoice();
  // Sorted otherwise than by hand, they are moved as they show, which the move saves as the manual order
  // (docs/design.md#排序).
  const folder = tasks[0].folder_id;
  const sorted = board.sortBy(folder) !== undefined;
  const shown = () => (sorted ? asShown(board, tasks) : { list: tasks, keys: [] });
  // Only into a folder while listed by a plugin's badges, the user's own order, which would become all members'
  // by hand.
  const byBadges = useBadgeSorts()(folder) !== undefined;
  useRowDrag(list, ".row.task", {
    off: choice.on || tasks.some((t) => !board.editable(t.folder_id)),
    places: (from) => (byBadges ? inPlace(list, ".row.task", from) : moves(board, shown().list, from).to),
    drop(from, target) {
      if (byBadges) return;
      const t = tasks[from];
      const now = shown();
      const { to, follows } = moves(board, now.list, from);
      // The one it follows may be done already, kept in the list.
      if (target < to[0].at) snack(tr("{{v1}}，只能排在其后", { v1: follows!.done_at === null ? tr("“{{title}}”需等待“{{title2}}”完成", { title: t.title, title2: follows!.title }) : tr("“{{title}}”在“{{title2}}”之后", { title: t.title, title2: follows!.title }) }));
      else if (target > to.at(-1)!.at) snack(tr("“{{title}}”排在“{{title2}}”之后，只能在同一串中移动", { title: t.title, title2: follows!.title }));
      else {
        const place = nearest(to, target);
        if (!place.rows().some((r, i) => r !== i)) return;
        const keys = new Map([...now.keys, ...place.keys()].map((k) => [k.id, k.sort_key]));
        const ops = [...keys].map(([id, sort_key]): Op => ({ op: "task.update", id, sort_key }));
        if (!sorted) return void commit(ops);
        const r = commit([...ops, sortOp(folder, null)]);
        if (r) snack({ text: tr("已改为自定义顺序"), action: tr("撤销"), onAction: () => undo(r.id) });
      }
    },
    canInto: (from, folder) => folder !== tasks[from].folder_id && board.editable(folder),
    into: (from, folder) => actions.move(tasks[from], folder),
  });
  return (
    <>
      {/* The panel and the widgets have no graph (docs/desktop.md#菜单栏小窗): the main window, a button
          away, has. */}
      {!layout &&
        (inPanel ? (
          <div className="row rail-note">
            <div className="row-inner">{tr("依赖较多，列表中不显示连线")}</div>
          </div>
        ) : (
          <button
            className="row rail-note"
            onClick={() => {
              if (unfolded) navigate(folderUrl(unfolded.folder));
              setView("graph");
            }}
          >
            <div className="row-inner">
              {tr("依赖较多，列表中不显示连线")}
              <span className="text-primary">{tr("查看关系图")}</span>
            </div>
          </button>
        ))}
      <div className={unfolded ? "rail-list reorderable" : "rail-list reorderable tasks"} ref={list} style={{ "--gutter": `${rail.gutter + indent}px`, "--sep-left": `${rail.gutter + indent}px` }}>
        {layout && (
          <svg className="rail" width={layout.gutter} height={layout.height} style={{ left: indent }}>
            {layout.paths.map((p) => (
              <path key={p.key} d={p.d} className={p.live ? "live" : undefined} />
            ))}
          </svg>
        )}
        {tasks.map((t) => (
          <TaskRow key={t.id} task={t} board={board} now={now} railX={rail.x(t) + indent} leaving={folding.has(t.id)} batchable selected={selected === t.id} actions={actions} />
        ))}
      </div>
    </>
  );
}

/** Where a task is, in its row: the folder's path, after its glyph when the folder has a look. */
function PathMeta({ board, folder }: { board: Board; folder: FolderId }) {
  const place = board.place(folder);
  return styled(board, folder) ? (
    <span className="m-folder">
      <FolderGlyph board={board} id={folder} size={14} />
      <span className="m-path">{place}</span>
    </span>
  ) : (
    <span className="m-path">{place}</span>
  );
}
