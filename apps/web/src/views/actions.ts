// What can be done to tasks from anywhere: complete or reopen, move, copy, delete, open or close, link.

import type { Due } from "../api/types/Due";
import type { FolderId } from "../api/types/FolderId";
import type { Op } from "../api/types/Op";
import type { Task } from "../api/types/Task";
import type { TaskId } from "../api/types/TaskId";
import { v7 as uuidv7 } from "uuid";
import { useLocation } from "wouter";
import { inWidget } from "../desktop";
import { lastKey, newTaskKeys } from "../domain/apply";
import { copyTask } from "../domain/copy";
import { readdOps, readdText, readdable } from "../domain/jobs";
import { checkJobText } from "../domain/text";
import { aiReady } from "../ai";
import { follow, formatSpan, inOrder, isoDate, startLabel, took, upperFirst } from "../domain/dates";
import { dueDefaults, fromDefaults } from "../remind-settings";
import { rekey } from "../domain/reorder";
import { movedOn, nextStart, occurrence, resumeOp, skipTo } from "../domain/repeat";
import { useCommit, useCommitCopy, useSession, useUndo } from "../session";
import { useFeedback } from "../ui/feedback";
import { useWide } from "../ui/hooks";
import { useMarking } from "./marks";
import { folderUrl, settingsUrl, useSelection } from "./nav";
import type { RowActions } from "./rows";
import { dayLabel, pastUntil, rescheduled, sameDue } from "./reschedule";
import { lost } from "./share";
import { tr } from "../i18n";
import { playDone } from "../ui/sounds";
import { listedIn, nextFilter } from "../next-filter";

/** “解锁“写周报””, “解锁 3 项”, or nothing. */
const unlocking = (unlocked: Task[]) => (unlocked.length === 1 ? tr("解锁“{{title}}”", { title: unlocked[0].title }) : unlocked.length ? tr("解锁 {{count}} 项", { count: unlocked.length, context: "snack" }) : "");

export function useTaskActions(): RowActions & {
  link(before: TaskId, after: TaskId): void;
  linkNew(task: Task, dir: "pred" | "succ", title: string, folder: FolderId | null): void;
  unlink(before: TaskId, after: TaskId): void;
  resize(t: Task, start: string | undefined, due: string): void;
} {
  const { store, user } = useSession();
  const commit = useCommit();
  const commitCopy = useCommitCopy();
  const undo = useUndo();
  const { snack, confirm, choose } = useFeedback();
  const marking = useMarking();
  const { selected, select, close } = useSelection();
  const [location, navigate] = useLocation();
  const wide = useWide();
  const board = () => store.getView().board;

  /** Completes the task or reopens it; `endRepeat` stops a repeating one so that it is done, rather
   * than due next time. */
  const setDone = async (task: Task, endRepeat: boolean) => {
    const t = board().task(task.id);
    if (!t) return;
    const completing = t.done_at === null;
    if (completing && board().status(t) === "waiting") {
      const on = board().waitingOn(t);
      const waits = [on > 0 && tr("尚有 {{count}} 项前置未完成", { count: on }), board().notStarted(t) && startLabel(t.start!, t.start_time, new Date()),
      ];
      const ok = await confirm({
        title: on > 0 ? tr("前置尚未完成") : tr("未到可做时间"),
        body: tr("“{{title}}”{{v1}}，仍要标为完成吗？", { title: t.title, v1: waits.filter(Boolean).join(tr("，")) }),
        ok: tr("标为完成"),
      });
      if (!ok) return;
      // Paused elsewhere meanwhile, it can only end (docs/design/repeat.md#暂停).
      if (!endRepeat && board().task(t.id)?.paused) return void snack(tr("“{{title}}”已暂停，请先恢复", { title: t.title }));
    }
    const before = board().next();
    const readyBefore = new Set(before.map((x) => x.id));
    const listedBefore = before.some(listedIn(board(), nextFilter(board())));
    const by = board().dueBy().get(t.id);
    // Ending the repeat keeps the rest of the due date.
    let ended: Due | null = null;
    if (endRepeat && t.due?.repeat) {
      const { repeat, ...rest } = t.due;
      ended = rest;
    }
    const repeating = completing && !ended && t.due?.repeat !== undefined;
    const r = commit([
      {
        op: "task.update",
        id: t.id,
        done: completing,
        ...(ended && { due: ended }),
        // The day here: a repeating task's next due date counts from it, as does a due date some days
        // after this is done, also once sent later. The time done is the one seen, not one after it
        // done meanwhile elsewhere.
        ...(completing && { today: isoDate(new Date()) }),
        ...(repeating && { occurrence: occurrence(t) }),
      },
    ]);
    if (!r) return;
    if (!completing) {
      marking.pop(t.id);
      snack({ text: tr("已重新打开“{{title}}”", { title: t.title }), action: tr("撤销"), onAction: () => undo(r.id) });
      return;
    }
    const after = board().next();
    const unlocked = after.filter((x) => !readyBefore.has(x.id));
    // Done meanwhile elsewhere, or that time of it, it changed nothing.
    if (r.effects.length) playDone({ clear: listedBefore && !after.some(listedIn(board(), nextFilter(board()))), unlock: unlocked.length > 0 });
    // Done the last time, a repeating task is done for good (docs/design/repeat.md#重复).
    const last = repeating && board().task(t.id)?.done_at !== null;
    if (repeating && !last) {
      marking.pop(t.id);
      marking.flash(unlocked.map((x) => x.id));
      const text = [tr("下一次：{{v1}}", { v1: formatSpan(board().task(t.id)!.due!, new Date()) }), unlocking(unlocked)].filter(Boolean).join(tr("，"));
      snack({ text, action: tr("撤销"), onAction: () => undo(r.id) });
      return;
    }
    marking.completed(
      t.id,
      unlocked.map((x) => x.id),
      by,
    );
    const unlocks = unlocking(unlocked);
    const duration = took(board().task(t.id)!);
    const spent = duration && tr("用时 {{duration}}", { duration });
    const text = last
      ? (unlocks ? tr("已完成最后一次，{{unlocks}}", { unlocks }) : tr("“{{title}}”已完成最后一次", { title: t.title }))
      : (unlocks ? [spent, upperFirst(unlocks)] : [tr("已完成“{{title}}”", { title: t.title }), spent]).filter(Boolean).join("\n");
    snack({ text, action: tr("撤销"), onAction: () => undo(r.id) });
  };

  /** Takes a paused task up again, a past due date moving on from today (docs/design/repeat.md#暂停). */
  const resume = (task: Task) => {
    const t = board().task(task.id);
    if (!t) return;
    const op = resumeOp(t, isoDate(new Date()));
    const r = commit([op]);
    if (!r) return;
    const text = op.due ? tr("已恢复，下一次：{{v1}}", { v1: formatSpan(op.due, new Date()) }) : tr("已恢复");
    snack({ text, action: tr("撤销"), onAction: () => undo(r.id) });
  };

  return {
    // Opening the open task again closes it.
    open: (t) => (selected === t.id ? close() : select(t.id)),

    /** On a computer the middle column turns to the folder, with the details as they are; on a phone
     * the folder's page takes the place of the details. The same page again is no step back. */
    reveal(t) {
      const to = folderUrl(t.folder_id);
      const url = wide && selected ? `${to}?t=${selected}` : to;
      if (location === to) navigate(url, { replace: true, state: { ...history.state, reveal: t.id } });
      else navigate(url, { replace: !wide && history.state?.sheet === true, state: { reveal: t.id } });
    },

    // Paused, it is taken up again rather than done (docs/design/repeat.md#暂停).
    toggle: (t) => (t.paused ? resume(t) : setDone(t, false)),
    resume: (t) => resume(t),

    /** Pauses a repeating task: the tasks after it no longer wait for it. */
    pause(task) {
      const t = board().task(task.id);
      if (!t) return;
      const readyBefore = new Set(board().next().map((x) => x.id));
      const r = commit([{ op: "task.update", id: t.id, paused: true }]);
      if (!r) return;
      const unlocked = board()
        .next()
        .filter((x) => !readyBefore.has(x.id));
      marking.flash(unlocked.map((x) => x.id));
      const text = [tr("已暂停“{{title}}”", { title: t.title }), unlocking(unlocked)].filter(Boolean).join(tr("，"));
      snack({ text, action: tr("撤销"), onAction: () => undo(r.id) });
    },
    endRepeat: (t) => setDone(t, true),

    /** Gives the task up, asking first whether those after it still open go too: one change
     * (docs/design.md#放弃). */
    async drop(task) {
      const t = board().task(task.id);
      if (!t || t.done_at !== null) return;
      const after = board().openAfter(t);
      let along = false;
      if (after.length) {
        const chosen = await choose({
          title: tr("放弃“{{title}}”？", { title: t.title }),
          body: tr("该事项尚有 {{count}} 项后续未结束。", { count: after.length }),
          options: [tr("仅放弃此项"), tr("连同 {{count}} 项后续一并放弃", { count: after.length })],
        });
        if (chosen === null) return;
        along = chosen === 1;
      }
      // As things are once answered: done meanwhile elsewhere, it or one after it is left as it is.
      const now = board().task(t.id);
      if (!now || now.done_at !== null) return;
      const going = along ? [now, ...board().openAfter(now)] : [now];
      const readyBefore = new Set(board().next().map((x) => x.id));
      const by = board().dueBy().get(t.id);
      const r = commit(going.map((x) => ({ op: "task.drop", id: x.id })));
      if (!r) return;
      const unlocked = board()
        .next()
        .filter((x) => !readyBefore.has(x.id));
      marking.completed(
        t.id,
        unlocked.map((x) => x.id),
        by,
      );
      const text = [going.length > 1 ? tr("已放弃 {{count}} 项", { count: going.length }) : tr("已放弃“{{title}}”", { title: t.title }), unlocking(unlocked)].filter(Boolean).join(tr("，"));
      snack({ text, action: tr("撤销"), onAction: () => undo(r.id) });
    },

    /** Moves `t`'s due date to `date`, at `time`, with none for `null` or as it is for none given
     * (docs/ui.md#事项菜单). */
    reschedule(task: Task, date: string, time?: string | null) {
      const t = board().task(task.id);
      // Done or moved on elsewhere while a day was being picked, say.
      if (!t || t.done_at !== null || !sameDue(t, task)) return;
      if (pastUntil(t, date)) return snack(tr("重复到不能早于截止"));
      const op = rescheduled(board(), t, date, time);
      const r = op && commit([op]);
      if (!r) return;
      const at = time === undefined ? (t.due ?? t.due_after)?.time : time;
      snack({ text: tr("已移到 {{when}}", { when: [dayLabel(date), at].filter(Boolean).join(" ") }), action: tr("撤销"), onAction: () => undo(r.id) });
    },

    /** Its span to start at `start` (as it does for none) and be due at `due`, on their days: its block on the
     * time grid made longer or shorter (docs/ui/drag.md). One without a span gets one on the day it is due,
     * with the reminders a new start gets. */
    resize(task: Task, start: string | undefined, due: string) {
      const t = board().task(task.id);
      const was = t?.due;
      if (!t || !was) return;
      const f = was.from;
      const starts = start !== undefined && start !== f?.time;
      const ends = was.time !== due;
      const others = (t.start_reminders?.length ?? 0) + (t.remind_at?.length ?? 0);
      const byFrom = f ? (f.reminders ?? []) : inOrder(follow([], null, true, fromDefaults(board()), others + (was.reminders?.length ?? 0)), start);
      const reminders = inOrder(follow(was.reminders ?? [], !!was.time, true, dueDefaults(board()), others + byFrom.length), due);
      const from = start === undefined ? f : { date: f?.date ?? was.date, time: start, ...(byFrom.length && { reminders: byFrom }) };
      // Due some days after its prerequisites, it is due on that day from now on, as one dragged to another.
      const r = commit([
        { op: "task.update", id: t.id, due: { date: was.date, time: due, ...(reminders.length && { reminders }), ...(was.repeat && { repeat: was.repeat }), ...(from && { from }) } },
      ]);
      if (!r) return;
      const text = starts && ends ? tr("开始改为 {{start}}，截止改为 {{due}}", { start, due }) : starts ? tr("开始改为 {{time}}", { time: start }) : tr("截止改为 {{time}}", { time: due });
      snack({ text, action: tr("撤销"), onAction: () => undo(r.id) });
    },

    skip(task) {
      const t = board().task(task.id);
      const due = t?.due;
      const next = due && skipTo(due, isoDate(new Date()));
      if (!t || !due || !next) return;
      const moved = movedOn(due, next);
      const readyBefore = new Set(board().next().map((x) => x.id));
      const r = commit([{ op: "task.update", id: t.id, due: moved, ...(t.start && { start: nextStart(due, t.start, t.start_time, next) }) }]);
      if (!r) return;
      // Skipped while its time had begun, the tasks after it can start, as when it is done.
      const unlocked = board()
        .next()
        .filter((x) => !readyBefore.has(x.id));
      marking.flash(unlocked.map((x) => x.id));
      const text = [tr("已跳过，下一次：{{v1}}", { v1: formatSpan(moved, new Date()) }), unlocking(unlocked)].filter(Boolean).join(tr("，"));
      snack({ text, action: tr("撤销"), onAction: () => undo(r.id) });
    },

    /** Moves `t` to the end of `folder`. */
    move(t: Task, folder: FolderId | null) {
      const sort_key = lastKey(
        board()
          .contents(folder)
          .map((x) => x.sort_key),
      );
      const r = commit([{ op: "task.update", id: t.id, folder_id: folder, sort_key }]);
      if (r) snack({ text: tr("已移至“{{v1}}”{{v2}}", { v1: board().folderName(folder), v2: lost(r.effects) }), action: tr("撤销"), onAction: () => undo(r.id) });
    },

    /** Copies `t` right after it in manual order, open again, and opens the copy (docs/design.md#事项):
     * not from a widget, which would open it in the main window, yet to have it, and the snack there. */
    async copy(t) {
      const b = board();
      const id = uuidv7();
      const wanted: { id: string; sort_key: string }[] = b.sort([...b.contents(t.folder_id)]);
      wanted.splice(wanted.findIndex((x) => x.id === t.id) + 1, 0, { id, sort_key: "" });
      const keys = rekey(wanted, id);
      const copied = copyTask(b, t, id, keys.find((k) => k.id === id)!.sort_key);
      const ops: Op[] = [...keys.filter((k) => k.id !== id).map((k): Op => ({ op: "task.update", ...k })), ...copied.ops];
      const r = await commitCopy(ops, copied.files, tr("复制事项"));
      if (!r) return;
      if (!inWidget) select(id);
      snack({ text: tr("已复制“{{title}}”", { title: t.title }), action: tr("撤销"), onAction: () => undo(r.id) });
    },

    async readd(task) {
      if (!(await aiReady(user.id))) {
        snack(tr("请先选择 AI 整理使用的模型"));
        return navigate(settingsUrl("ai"));
      }
      const t = board().task(task.id);
      if (!t || !readdable(board(), t)) return;
      const text = checkJobText(readdText(t));
      if (!text.ok) return snack(text.error);
      const r = commit(readdOps(board(), t, uuidv7(), text.value, new Date()));
      if (!r) return;
      if (selected === t.id) close();
      snack({ text: tr("已交给 AI 重新添加"), action: tr("撤销"), onAction: () => undo(r.id) });
    },

    remove(t) {
      const r = commit([{ op: "task.delete", id: t.id }]);
      if (!r) return;
      if (selected === t.id) close();
      snack({ text: tr("已删除“{{title}}”", { title: t.title }), action: tr("撤销"), onAction: () => undo(r.id) });
    },

    link(before, after) {
      const r = commit([{ op: "dep.add", before, after }]);
      if (!r) return;
      const [a, b] = [board().task(before)!, board().task(after)!];
      snack({ text: tr("已将“{{title}}”排在“{{title2}}”之后", { title: b.title, title2: a.title }), action: tr("撤销"), onAction: () => undo(r.id) });
    },

    /** Creates a task in `folder`, where new tasks go there, before (`pred`) or after (`succ`) `task`: one change. */
    linkNew(task, dir, title, folder) {
      const id = uuidv7();
      const [before, after] = dir === "pred" ? [id, task.id] : [task.id, id];
      const r = commit([
        { op: "task.create", id, title, sort_key: newTaskKeys(board(), folder, 1)[0], ...(folder && { folder_id: folder }) },
        { op: "dep.add", before, after },
      ]);
      if (r) snack({ text: (dir === "pred" ? tr("已新建前置“{{title}}”", { title }) : tr("已新建后续“{{title}}”", { title })), action: tr("撤销"), onAction: () => undo(r.id) });
    },

    unlink(before, after) {
      const r = commit([{ op: "dep.remove", before, after }]);
      if (r) snack({ text: tr("已移除依赖"), action: tr("撤销"), onAction: () => undo(r.id) });
    },
  };
}
