// The top of a task's details and of the new task page (docs/ui.md#详情): the folder it is in, and what is
// set for it as chips, each opening where it is set, a last one adding what is not.

import { ArrowUpRight, CalendarCheck, type LucideIcon } from "lucide-react";
import { useState } from "react";
import type { Due } from "../api/types/Due";
import type { DueAfter } from "../api/types/DueAfter";
import type { FolderId } from "../api/types/FolderId";
import type { Task } from "../api/types/Task";
import type { TaskFields } from "../domain/apply";
import type { Board } from "../domain/board";
import { dueAfterLabel, formatEnded, formatSpan, remindersLabel, startAsFrom, startBeforeLabel, startLabel, upperFirst } from "../domain/dates";
import { reminderLabels, snoozed } from "../domain/reminders";
import { daysBefore, repeatText, usual } from "../domain/repeat";
import { Tip } from "../ui/feedback";
import { Bell, CirclePlay, Clock, Hourglass, Icon, Plus, Repeat, Tag as TagIcon, Users } from "../ui/icons";
import { MenuButton, type MenuItem } from "../ui/menu";
import { FolderGlyph } from "./folder-look";
import { Reminders } from "./remind";
import { dueClass } from "./rows";
import { namesOf } from "./share";
import { BadgeChips } from "./badges";
import { TagChips } from "./tags";
import { tr } from "../i18n";

/** The folder a task is in, its path after its icon: `onClick` moves the task, or picks where to add it;
 * `onReveal`, a button after it, shows the task there. */
export function FolderPath({ board, folder, onClick, onReveal }: { board: Board; folder: FolderId | null; onClick?: () => void; onReveal?: () => void }) {
  const inner = (
    <>
      <FolderGlyph board={board} id={folder} size={14} />
      <span>{board.place(folder)}</span>
    </>
  );
  return (
    <div className="d-where">
      {onClick ? (
        <button type="button" className="d-path" onClick={onClick}>
          {inner}
        </button>
      ) : (
        <span className="d-path">{inner}</span>
      )}
      {onReveal && (
        <Tip label={tr("在文件夹中显示")}>
          <button className="icon-btn" onClick={onReveal}>
            <Icon of={ArrowUpRight} size={16} />
          </button>
        </Tip>
      )}
    </div>
  );
}

/** `明天 15:00 · 每周一`, `周一 14:00–15:00`: the due date, from the start of its span, and its repeat; one some
 * days after the prerequisites says so, after the date once it is fixed. */
export function dueText(due: Due | null, after: DueAfter | null | undefined, now: Date): string {
  if (!due) return after ? dueAfterLabel(after) : "";
  const repeat = due.repeat ? ` · ${repeatText(due.repeat, usual(due), now)}` : "";
  return upperFirst(formatSpan(due, now)) + (after ? tr("（{{v1}}）", { v1: dueAfterLabel(after) }) : "") + repeat;
}

/** `周五起可做`: `t` available from `start`, and a repeating task each time before its due date, `截止前 2 天 09:00 起可做`. */
function startText(t: Task, start: string, now: Date): string {
  if (!t.due?.repeat) return upperFirst(startLabel(start, t.start_time, now));
  const when = startBeforeLabel(daysBefore(start, t.due.date), t.start_time);
  return upperFirst(t.start_time ? tr("{{when}} 起可做", { when }) : tr("{{when}}起可做", { when }));
}

/** Where a chip's tap goes: what sets that, `from` the start of a span. The repeat is set with the due date. */
export type Setter = "due" | "doneAt" | "from" | "start" | "tags" | "assignees";

/** What is set for `t`, each in a chip that `onOpen` opens where it is set; then, for the due date, the
 * most used, a chip of only a border while there is none, and a menu of the rest that can be set and
 * isn't. Only shown, without `onOpen`, where the task can only be viewed. The reminders' chip is their
 * menu, which `update` saves. */
export function PropChips({
  board,
  task: t,
  now,
  shared,
  onOpen,
  update,
}: {
  board: Board;
  task: Task;
  now: Date;
  /** In a shared folder, where people are to do it. */
  shared: boolean;
  onOpen?: (s: Setter) => void;
  update(fields: TaskFields): void;
}) {
  // Whether the reminders' menu is open, which their chip shows for also with none ticked.
  const [reminding, setReminding] = useState(false);
  const ended = t.done_at !== null;
  // Its chip gone as the task ended or came to be only viewed, the menu is closed, not to open again
  // when the task can have reminders set once more.
  if (reminding && (ended || !onOpen)) setReminding(false);
  const reminders = ended ? [] : reminderLabels(t, now);
  const put = ended ? undefined : snoozed(board, t, now);
  const remindText = [put, remindersLabel(reminders)].filter(Boolean).join(" · ");
  const chip = (icon: LucideIcon, text: string, s?: Setter, cls = "") => {
    const inner = (
      <>
        <Icon of={icon} size={16} />
        <span>{text}</span>
      </>
    );
    return onOpen && s ? (
      <button type="button" className={`set-chip ${cls}`} onClick={() => onOpen(s)}>
        {inner}
      </button>
    ) : (
      <span className={`set-chip ${cls}`}>{inner}</span>
    );
  };
  const unset: [boolean, MenuItem][] = onOpen
    ? [
        [ended && !t.due && !t.due_after, { icon: Clock, label: tr("截止时间"), onSelect: () => onOpen("due") }],
        [!!t.due && !t.due_after && !t.due.from, { icon: CirclePlay, label: tr("开始时间"), onSelect: () => onOpen("from") }],
        [!t.start, { icon: Hourglass, label: tr("可做时间"), onSelect: () => onOpen("start") }],
        [!ended && !reminders.length, { icon: Bell, label: tr("提醒"), onSelect: () => setReminding(true) }],
        [!ended && !t.due_after && !t.due?.repeat, { icon: Repeat, label: tr("重复"), onSelect: () => onOpen("due") }],
        [!t.tags?.length, { icon: TagIcon, label: tr("标签"), onSelect: () => onOpen("tags") }],
        [shared && !t.assignees.length, { icon: Users, label: tr("负责人"), onSelect: () => onOpen("assignees") }],
      ]
    : [];
  const add = unset.filter(([on]) => on).map(([, item]) => item);
  // Set when it may have been meant as the start of a span, from before there were spans: it can become that.
  const asFrom = onOpen && startAsFrom(t);
  const startChip = (start: string) =>
    asFrom ? (
      <MenuButton
        className="set-chip"
        align="start"
        items={[
          { icon: Hourglass, label: tr("修改可做时间"), onSelect: () => onOpen("start") },
          { icon: CirclePlay, label: tr("改为时段的开始"), onSelect: () => update({ start: null, due: asFrom }) },
        ]}
      >
        <Icon of={Hourglass} size={16} />
        <span>{startText(t, start, now)}</span>
      </MenuButton>
    ) : (
      chip(Hourglass, startText(t, start, now), "start")
    );
  return (
    <div className="d-chips">
      {(t.due || t.due_after) && chip(Clock, dueText(t.due, t.due_after, now), "due", dueClass(t, now))}
      {t.done_at !== null && chip(CalendarCheck, upperFirst(t.dropped ? tr("{{when}} 放弃", { when: formatEnded(t.done_at, now) }) : tr("{{when}} 完成", { when: formatEnded(t.done_at, now) })), "doneAt")}
      {onOpen
        ? !ended && <Reminders task={t} now={now} update={update} text={remindText} chip={{ open: reminding, onOpenChange: setReminding }} />
        : reminders.length > 0 && chip(Bell, remindText)}
      {t.start && startChip(t.start)}
      {t.tags?.length ? <TagChips tags={t.tags} onClick={onOpen && (() => onOpen("tags"))} /> : null}
      <BadgeChips task={t.id} />
      {shared && t.assignees.length > 0 && chip(Users, namesOf(board, t.assignees), "assignees")}
      {onOpen && !ended && !t.due && !t.due_after && chip(Clock, tr("截止时间"), "due", "ghost")}
      {add.length > 0 && (
        <MenuButton label={tr("添加")} className="set-chip add" align="start" items={add}>
          <Icon of={Plus} size={18} />
        </MenuButton>
      )}
    </div>
  );
}
