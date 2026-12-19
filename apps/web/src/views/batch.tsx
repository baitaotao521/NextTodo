// Batch operations (docs/ui/batch.md): tasks chosen on a folder's page, on “接下来” or on what is done,
// then completed, reopened, moved to another day, chained, moved, assigned or deleted together, as one
// change that one undo takes back.

import { CalendarArrowRight, Check as CheckIcon, FolderInput, Link, ListChecks, type LucideIcon, Pause, Play, RotateCcw } from "lucide-react";
import { type Dispatch, type ReactNode, type SetStateAction, createContext, useContext, useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { useLocation } from "wouter";
import { inPanel } from "../desktop";
import type { FolderId } from "../api/types/FolderId";
import type { MutationId } from "../api/types/MutationId";
import type { Op } from "../api/types/Op";
import type { Tag } from "../api/types/Tag";
import type { Task } from "../api/types/Task";
import type { TaskId } from "../api/types/TaskId";
import { MAX_OPS, lastKeys } from "../domain/apply";
import { isoDate } from "../domain/dates";
import { lastTime, occurrence, resumeOp } from "../domain/repeat";
import { useCommit, useSession, useUndo, useView } from "../session";
import { useBack } from "../ui/back";
import { useNow } from "../ui/hooks";
import { Tip, useFeedback } from "../ui/feedback";
import { Ellipsis, Icon, Tag as TagIcon, Trash2, Users, X } from "../ui/icons";
import { MenuButton, type MenuItem } from "../ui/menu";
import { useMarking } from "./marks";
import { addedAt, useFolderView, useSelection } from "./nav";
import { FolderPicker } from "./pickers";
import { dayLabel, pastUntil, rescheduled, sameDue, useDays } from "./reschedule";
import { AssigneePicker, lost, sharers } from "./share";
import { TagPicker } from "./tags";
import { tr } from "../i18n";
import { playDone } from "../ui/sounds";
import { listedIn, nextFilter } from "../next-filter";

const them = (n: number) => (n === 1 ? tr("它") : tr("它们"));


/** A page batch operations are on: a folder's (`null` for the root), “接下来”, or what is done. */
type Place = FolderId | null | "next" | "done";

/** As the pages are routed: a page batch operations start on that is neither what is done nor a folder's
 * is “接下来”, as is the calendar's address while the calendar is off. */
function placeAt(location: string): Place {
  if (location === "/done") return "done";
  if (location === "/folders") return null;
  return location.match(/^\/folders\/([^/]+)$/)?.[1] ?? "next";
}

interface Chosen {
  /** The page's address: leaving it ends the batch. */
  at: string;
  ids: ReadonlySet<TaskId>;
  /** The task tapped last, from which Shift + click chooses those in between. */
  anchor: TaskId | null;
}

interface BatchState {
  chosen: Chosen | null;
  setChosen: Dispatch<SetStateAction<Chosen | null>>;
  /** The tasks the page lists while choosing, in order, as the page says. */
  listed: TaskId[];
  setListed: Dispatch<SetStateAction<TaskId[]>>;
  /** Starts choosing on this page, with `first` chosen. */
  start(first?: TaskId): void;
}

const BatchContext = createContext<BatchState>(null!);

export function BatchProvider({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  const [view, setView] = useFolderView();
  const { selected, close } = useSelection();
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [listed, setListed] = useState<TaskId[]>([]);
  // Leaving the page ends it, and so does the folder's being shared with the user only to view from now on.
  const { store } = useSession();
  const place = chosen && placeAt(chosen.at);
  const viewing = useSyncExternalStore(store.subscribe, () => place !== "done" && place !== "next" && !store.getView().board.editable(place));
  // The tasks a snackbar's 查看 lists cover the panel's page, not leaving it (docs/desktop.md#菜单栏小窗).
  const left = chosen !== null && chosen.at !== location && !(inPanel && addedAt(location) !== undefined);
  if (left || viewing) setChosen(null);
  useBack("panel", chosen ? () => setChosen(null) : null);
  const start = (first?: TaskId) => {
    // Chosen in the list, with no task open; the view kept for folders isn't “接下来”'s to change.
    const place = placeAt(location);
    if (place !== "next" && place !== "done" && view !== "list") setView("list");
    if (selected) close();
    setChosen({ at: location, ids: new Set(first ? [first] : []), anchor: first ?? null });
  };
  return <BatchContext value={{ chosen, setChosen, listed, setListed, start }}>{children}</BatchContext>;
}

/** Says which tasks a page lists, in order, for choosing them all or a run of them. */
export function useListed(tasks: Task[]) {
  const { chosen, setListed } = useContext(BatchContext);
  const on = chosen !== null;
  useLayoutEffect(() => {
    if (!on) return;
    const ids = tasks.map((t) => t.id);
    setListed((was) => (was.length === ids.length && was.every((id, i) => id === ids[i]) ? was : ids));
  });
}

/** What a row needs: whether tasks are being chosen, whether it is, and choosing it. */
export function useChoice() {
  const { chosen, setChosen, listed, start } = useContext(BatchContext);
  return {
    on: chosen !== null,
    has: (id: TaskId) => chosen?.ids.has(id) ?? false,
    start,
    /** Chooses `id` or lets it go; with `run`, chooses every task from the one tapped last. */
    tap(id: TaskId, run: boolean) {
      setChosen((c) => {
        if (!c) return c;
        const ids = new Set(c.ids);
        const [from, to] = [listed.indexOf(c.anchor!), listed.indexOf(id)];
        if (run && from >= 0 && to >= 0) for (const x of listed.slice(Math.min(from, to), Math.max(from, to) + 1)) ids.add(x);
        else if (!ids.delete(id)) ids.add(id);
        return { ...c, ids, anchor: id };
      });
    },
    /** Chooses all of `ids`, a group of them, or lets them go if all are. */
    group(ids: TaskId[]) {
      setChosen((c) => {
        if (!c) return c;
        const all = ids.every((id) => c.ids.has(id));
        const chosen = new Set(c.ids);
        for (const id of ids) if (all) chosen.delete(id);
        else chosen.add(id);
        return { ...c, ids: chosen };
      });
    },
  };
}

/** The batch as the bars show it: the tasks chosen, as listed, and choosing all or none. */
export function useBatch() {
  const { chosen, setChosen, listed, start } = useContext(BatchContext);
  const { board } = useView();
  const tasks = chosen ? listed.filter((id) => chosen.ids.has(id)).flatMap((id) => board.task(id) ?? []) : [];
  const all = listed.length > 0 && tasks.length === listed.length;
  return {
    on: chosen !== null,
    place: chosen && placeAt(chosen.at),
    tasks,
    all,
    start,
    end: () => setChosen(null),
    toggleAll: () => setChosen((c) => c && { ...c, ids: new Set(all ? [] : listed), anchor: null }),
  };
}

/** Something to do, or a menu of things to. */
type BatchAction = { icon: LucideIcon; label: string; danger?: boolean; disabled: boolean } & ({ run(): void; items?: never } | { items: MenuItem[]; run?: never });

/** What can be done to the tasks chosen on `place`, each asked first; and the panel to pick a folder
 * or people in. Done, the batch ends. */
function useBatchActions(place: Place, chosen: Task[], end: () => void): { actions: BatchAction[]; remove(): void; panel: ReactNode } {
  const { store } = useSession();
  const commit = useCommit();
  const undo = useUndo();
  const { confirm, snack } = useFeedback();
  const marking = useMarking();
  const [moving, setMoving] = useState(false);
  const [assigning, setAssigning] = useState(false);
  // The tasks the tag panel was opened for: no fewer once tagging takes them out of a list filtered by tag.
  const [tagging, setTagging] = useState<Task[] | null>(null);
  const [tagged, setTagged] = useState(false);
  const board = () => store.getView().board;
  const fits = (n: number) => n <= MAX_OPS || (snack(tr("每次最多处理 {{MAX_OPS}} 项", { MAX_OPS })), false);
  /** `tasks` as they are now that the dialog is answered, those still on the page, in the folder they
   * were listed in, and it still here: another device may have changed them meanwhile. */
  const still = (tasks: Task[]) =>
    tasks.flatMap((was) => {
      const t = board().task(was.id);
      if (!t) return [];
      const here = place === "done" ? t.done_at !== null : t.folder_id === was.folder_id && (place === "next" ? board().editable(t.folder_id) : board().inSubtree(t.folder_id, place));
      return here ? [t] : [];
    });
  /** Says what was done, with the undo, and ends the batch. */
  const done = (r: { id: MutationId }, text: string) => {
    snack({ text, action: tr("撤销"), onAction: () => undo(r.id) });
    end();
  };

  const complete = async () => {
    // Paused, it is not done (docs/design/repeat.md#暂停).
    const todo = chosen.filter((t) => t.done_at === null && !t.paused);
    if (!fits(todo.length)) return;
    const waiting = todo.filter((t) => board().status(t) === "waiting").length;
    // Done the last time, a repeating task is done for good instead.
    const moving = todo.filter((t) => t.due?.repeat && !lastTime(t.due, isoDate(new Date()))).length;
    const notes = [waiting && tr("其中 {{count}} 项仍在等待", { count: waiting }), moving && tr("重复的 {{count}} 项将顺延到下一次", { count: moving })].filter(Boolean);
    const body = notes.length ? tr("{{v1}}。", { v1: notes.join(tr("，")) }) : tr("可撤销。");
    // The times seen: one done elsewhere while the dialog is open is not done again, nor the next.
    const seen = new Map(todo.map((t) => [t.id, occurrence(t)]));
    if (!(await confirm({ title: tr("将 {{count}} 项标为完成？", { count: todo.length }), body, ok: tr("标为完成") }))) return;
    const going = still(todo).filter((t) => t.done_at === null && !t.paused);
    if (!going.length) return end();
    const before = board().next();
    const readyBefore = new Set(before.map((t) => t.id));
    const listedBefore = before.some(listedIn(board(), nextFilter(board())));
    const by = new Map(going.map((t) => [t.id, board().dueBy().get(t.id)]));
    const counts = new Map(going.map((t) => [t.id, t.completions?.count]));
    // The day here: a repeating task's next due date counts from it, as does a due date some days after
    // these are done.
    const today = isoDate(new Date());
    const r = commit(going.map((t): Op => ({ op: "task.update", id: t.id, done: true, today, ...(t.due?.repeat && { occurrence: seen.get(t.id) }) })));
    if (!r) return;
    const took = going.filter((t) => {
      const now = board().task(t.id)!;
      return now.done_at !== null || now.completions?.count !== counts.get(t.id);
    });
    if (!took.length) {
      snack(tr("事项已在别处更改，未标为完成"));
      return end();
    }
    const after = board().next();
    const unlocked = after.filter((t) => !readyBefore.has(t.id)).map((t) => t.id);
    playDone({ clear: listedBefore && !after.some(listedIn(board(), nextFilter(board()))), unlock: unlocked.length > 0 });
    // As one completed alone: each stays a moment before folding away, and what they unlocked flashes.
    took.filter((t) => board().task(t.id)?.done_at !== null).forEach((t) => marking.completed(t.id, [], by.get(t.id)));
    marking.flash(unlocked);
    done(r, unlocked.length ? tr("已完成 {{count}} 项，解锁 {{length2}} 项", { count: took.length, length2: unlocked.length }) : tr("已完成 {{count}} 项", { count: took.length }));
  };

  const reopen = async () => {
    const todo = chosen.filter((t) => t.done_at !== null);
    if (!fits(todo.length)) return;
    if (!(await confirm({ title: tr("重新打开 {{count}} 项？", { count: todo.length }), body: tr("{{v1}}的后续可能因此变回等待中。", { v1: them(todo.length) }), ok: tr("重新打开") }))) return;
    const going = still(todo).filter((t) => t.done_at !== null);
    if (!going.length) return end();
    const r = commit(going.map((t): Op => ({ op: "task.update", id: t.id, done: false })));
    if (r) done(r, tr("已重新打开 {{count}} 项", { count: going.length }));
  };

  const open = chosen.filter((t) => t.done_at === null);
  const pausable = (t: Task) => t.done_at === null && !!t.due?.repeat && !t.paused;
  /** Pauses the repeating tasks chosen, or takes them up again (docs/design/repeat.md#暂停). */
  const setPaused = async (on: boolean) => {
    const todo = chosen.filter((t) => (on ? pausable(t) : t.paused));
    if (!fits(todo.length)) return;
    const count = todo.length;
    const asked = on
      ? { title: tr("暂停 {{count}} 项？", { count }), body: tr("暂停期间不进“接下来”、日历和小组件，也不提醒。"), ok: tr("暂停") }
      : { title: tr("恢复 {{count}} 项？", { count }), body: tr("截止已过的从今天接着算下一次。"), ok: tr("恢复", { context: "pause" }) };
    if (!(await confirm(asked))) return;
    const going = still(todo).filter((t) => (on ? pausable(t) : t.paused));
    if (!going.length) return end();
    const readyBefore = new Set(board().next().map((t) => t.id));
    const today = isoDate(new Date());
    const r = commit(going.map((t): Op => (on ? { op: "task.update", id: t.id, paused: true } : resumeOp(t, today))));
    if (!r) return;
    marking.flash(board().next().flatMap((t) => (readyBefore.has(t.id) ? [] : [t.id])));
    done(r, on ? tr("已暂停 {{count}} 项", { count: going.length }) : tr("已恢复 {{count}} 项", { count: going.length }));
  };
  /** To `date`, each as one alone is (docs/ui.md#事项菜单), but those repeating until before it. */
  const reschedule = (date: string) => {
    if (!fits(open.length)) return;
    const was = new Map(open.map((t) => [t.id, t]));
    const going = still(open).filter((t) => t.done_at === null && sameDue(t, was.get(t.id)!));
    const late = going.filter((t) => pastUntil(t, date)).length;
    const ops = going.flatMap((t) => (pastUntil(t, date) ? [] : (rescheduled(board(), t, date) ?? [])));
    const text = [ops.length > 0 && tr("已将 {{count}} 项移到 {{when}}", { count: ops.length, when: dayLabel(date) }), late > 0 && tr("{{count}} 项重复到早于这天，未改", { count: late })].filter(Boolean).join(tr("，"));
    if (!ops.length) {
      if (late) snack(text);
      return end();
    }
    const r = commit(ops);
    if (r) done(r, text);
  };
  // The day each is due already, if one.
  const dues = new Set(open.map((t) => t.due?.date));
  const days = useDays(isoDate(useNow()), reschedule, dues.size === 1 ? [...dues][0] : undefined);

  /** The links `tasks` lack to be one after another, in the order given. */
  const links = (tasks: Task[]) => tasks.slice(1).flatMap((t, i): Op[] => (board().before(t).some((p) => p.id === tasks[i].id) ? [] : [{ op: "dep.add", before: tasks[i].id, after: t.id }]));

  const chain = async () => {
    const lacking = links(chosen).length;
    if (!lacking) return snack(tr("已按此顺序串联"));
    if (!fits(lacking)) return;
    if (!(await confirm({ title: tr("将 {{count}} 项按顺序串联？", { count: chosen.length }), body: tr("从上到下，每一项须等上一项完成。"), ok: tr("串联") }))) return;
    const going = still(chosen);
    const ops = links(going);
    if (!ops.length) return end();
    if (!fits(ops.length)) return;
    const r = commit(ops);
    if (r) done(r, tr("已将 {{count}} 项串联", { count: going.length }));
  };

  const move = (folder: FolderId | null) => {
    // Those there already keep their place.
    const going = chosen.filter((t) => t.folder_id !== folder);
    if (!going.length) return end();
    if (!fits(going.length)) return;
    // Last there, in the order they were listed.
    const keys = lastKeys(
      board()
        .contents(folder)
        .map((t) => t.sort_key),
      going.length,
    );
    const r = commit(going.map((t, i): Op => ({ op: "task.update", id: t.id, folder_id: folder, sort_key: keys[i] })));
    if (r) done(r, tr("已将 {{count}} 项移至“{{v1}}”{{v2}}", { count: going.length, v1: board().folderName(folder), v2: lost(r.effects) }));
  };

  /** Makes `users` the assignees of each, in place of those it had. */
  const assign = (users: string[]) => {
    if (!fits(chosen.length)) return;
    const going = still(chosen);
    const ops = going.flatMap((t): Op[] => {
      const assign = users.filter((u) => !t.assignees.includes(u));
      const unassign = t.assignees.filter((u) => !users.includes(u));
      return assign.length || unassign.length ? [{ op: "task.update", id: t.id, ...(assign.length > 0 && { assign }), ...(unassign.length > 0 && { unassign }) }] : [];
    });
    if (!ops.length) return end();
    const r = commit(ops);
    if (r) done(r, tr("已设置 {{count}} 项的负责人", { count: going.length }));
  };

  /** Puts tag `name` on each, or takes it off each, at once: the panel stays open for more. */
  const tag = (name: Tag, on: boolean) => {
    const going = still(tagging ?? []).filter((t) => !!t.tags?.includes(name) !== on);
    if (!fits(going.length)) return false;
    const r = going.length > 0 && commit(going.map((t): Op => ({ op: "task.update", id: t.id, ...(on ? { tag: [name] } : { untag: [name] }) })));
    if (!r) return false;
    setTagged(true);
    snack({ text: on ? tr("已为 {{count}} 项添加“#{{name}}”", { count: going.length, name }) : tr("已从 {{count}} 项移除“#{{name}}”", { count: going.length, name }), action: tr("撤销"), onAction: () => undo(r.id) });
    return true;
  };

  const remove = async () => {
    if (!fits(chosen.length)) return;
    const body = tr("与{{v1}}相连的依赖一并删除，可撤销。", { v1: them(chosen.length) });
    if (!(await confirm({ title: tr("删除 {{count}} 项？", { count: chosen.length }), body, ok: tr("删除"), danger: true }))) return;
    const going = still(chosen);
    if (!going.length) return end();
    const r = commit(going.map((t): Op => ({ op: "task.delete", id: t.id })));
    if (r) done(r, tr("已删除 {{count}} 项", { count: going.length }));
  };

  const none = chosen.length === 0;
  const reopening: BatchAction = { icon: RotateCcw, label: tr("重新打开"), disabled: none, run: reopen };
  const deleting: BatchAction = { icon: Trash2, label: tr("删除"), danger: true, disabled: none, run: remove };
  if (place === "done") return { actions: [reopening, deleting], remove, panel: null };
  const allDone = !none && open.length === 0;
  // Those on “接下来” are of many folders, to be assigned each in its own; and moved to one of them, not
  // to where they all are.
  const shared = place !== "next" && board().sharedRoot(place);
  const from = new Set(chosen.map((t) => t.folder_id));
  const current = place !== "next" ? place : from.size === 1 ? [...from][0] : undefined;
  return {
    actions: [
      allDone ? reopening : { icon: CheckIcon, label: tr("完成"), disabled: open.every((t) => t.paused), run: complete },
      { icon: CalendarArrowRight, label: tr("改期"), disabled: open.length === 0, items: days.items },
      // Not out of a plugin's folder out of the folder tree, which keeps what is in it.
      { icon: FolderInput, label: tr("移动到"), disabled: none || chosen.some((t) => !board().shows(t.folder_id, "tree")), run: () => setMoving(true) },
      deleting,
      {
        icon: Ellipsis,
        label: tr("更多"),
        disabled: none,
        items: [
          { icon: Link, label: tr("串联"), disabled: chosen.length < 2, onSelect: () => void chain() },
          ...(chosen.every(pausable) ? [{ icon: Pause, label: tr("暂停"), onSelect: () => void setPaused(true) }] : []),
          ...(chosen.every((t) => t.paused) ? [{ icon: Play, label: tr("恢复", { context: "pause" }), onSelect: () => void setPaused(false) }] : []),
          { icon: TagIcon, label: tr("标签…"), onSelect: () => setTagging(chosen) },
          ...(shared ? [{ icon: Users, label: tr("负责人…"), onSelect: () => setAssigning(true) }] : []),
        ],
      },
    ],
    remove,
    panel: (
      <>
        {days.dialog}
        {moving && <FolderPicker mode="move" current={current} onPick={move} onClose={() => setMoving(false)} />}
        {tagging && <TagPicker tasks={still(tagging)} onTag={tag} onClose={() => (setTagging(null), tagged && end())} />}
        {assigning && shared && (
          <AssigneePicker
            folder={shared}
            // Those each of them has.
            chosen={sharers(board(), shared).filter((u) => chosen.every((t) => t.assignees.includes(u)))}
            onDone={assign}
            onClose={() => setAssigning(false)}
          />
        )}
      </>
    ),
  };
}

/** The button in a page's title row that starts choosing there. */
export function BatchButton() {
  const batch = useBatch();
  return (
    <Tip label={tr("批量操作")}>
      <button className="icon-btn" onClick={() => batch.start()}>
        <Icon of={ListChecks} />
      </button>
    </Tip>
  );
}

/** The title while choosing. */
export const batchTitle = (n: number) => (n ? tr("已选 {{count}} 项", { count: n }) : tr("选择事项"));

/** The phone's top bar while choosing: leave, how many are chosen, all or none. */
export function BatchHead() {
  const batch = useBatch();
  return (
    <>
      <Tip label={tr("退出批量操作")}>
        <button className="icon-btn" onClick={batch.end}>
          <Icon of={X} />
        </button>
      </Tip>
      <span className="batch-title">{batchTitle(batch.tasks.length)}</span>
      <button className="text-btn batch-all" onClick={batch.toggleAll}>
        {batch.all ? tr("全不选") : tr("全选")}
      </button>
    </>
  );
}

/** The phone's bottom bar while choosing, in place of the tabs and quick add: what can be done. */
export function BatchBar() {
  const batch = useBatch();
  const { actions, panel } = useBatchActions(batch.place!, batch.tasks, batch.end);
  return (
    <>
      <nav className="tabbar batch-bar" style={{ gridTemplateColumns: `repeat(${actions.length}, 1fr)` }}>
        {actions.map((a) => {
          const body = (
            <>
              <span className="tab-ic">
                <Icon of={a.icon} size={22} />
              </span>
              <span className="tab-label">{a.label}</span>
            </>
          );
          const className = `tab${a.danger ? " danger" : ""}`;
          return a.items ? (
            <MenuButton key={a.label} className={className} items={a.items} disabled={a.disabled}>
              {body}
            </MenuButton>
          ) : (
            <button key={a.label} className={className} disabled={a.disabled} onClick={a.run}>
              {body}
            </button>
          );
        })}
      </nav>
      {panel}
    </>
  );
}

/** The middle column's head on a computer while choosing: all or none, what can be done, leave; and
 * the keys for them. */
export function BatchTools() {
  const batch = useBatch();
  const { actions, remove, panel } = useBatchActions(batch.place!, batch.tasks, batch.end);
  const { toggleAll, end, all, tasks } = batch;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      // Not what a field, a dialog or a menu takes, nor a drag cut short.
      if (e.defaultPrevented || (e.target as Element).closest("input, textarea, [role=dialog], [role=alertdialog], [role=menu]")) return;
      if (e.key === "Escape") end();
      else if ((e.key === "Delete" || e.key === "Backspace") && tasks.length) remove();
      else if (e.key === "a" && (e.ctrlKey || e.metaKey)) {
        if (!all) toggleAll();
      }
      else return;
      e.preventDefault();
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  });
  return (
    <div className="head-actions">
      <button className="text-btn" onClick={toggleAll}>
        {all ? tr("全不选") : tr("全选")}
      </button>
      {actions.map((a) => {
        const body = (
          <>
            <Icon of={a.icon} size={18} />
            {a.label}
          </>
        );
        const className = `tonal-btn${a.danger ? " danger-text" : ""}`;
        return a.items ? (
          <MenuButton key={a.label} className={className} items={a.items} disabled={a.disabled}>
            {body}
          </MenuButton>
        ) : (
          <button key={a.label} className={className} disabled={a.disabled} onClick={a.run}>
            {body}
          </button>
        );
      })}
      <button className="text-btn" onClick={end}>
        {tr("退出", { context: "batch" })}
      </button>
      {panel}
    </div>
  );
}
