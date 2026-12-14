// What is set for a task in the quick add bar before it is added (docs/ui.md#其他): the chips above the
// field saying it, and the new task page setting all of it, laid out as the details are.

import { Bell, CirclePlay, Clock, FileText, FolderSymlink, GitMerge, type LucideIcon, Tag as TagIcon, Users, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useContext, useRef, useState } from "react";
import { v7 as uuidv7 } from "uuid";
import type { Due } from "../api/types/Due";
import type { FolderId } from "../api/types/FolderId";
import type { Task } from "../api/types/Task";
import type { TaskFields } from "../domain/apply";
import type { Board } from "../domain/board";
import { startLabel, upperFirst } from "../domain/dates";
import { reminderLabels } from "../domain/reminders";
import { appended, checkDescription } from "../domain/text";
import { useView } from "../session";
import type { Setting, Staged } from "../sync/drafts";
import { useBack } from "../ui/back";
import { Check } from "../ui/controls";
import { RootContext, Tip, useFeedback } from "../ui/feedback";
import { useNow } from "../ui/hooks";
import { Icon } from "../ui/icons";
import { useLeave } from "../ui/leave";
import { ListButtons } from "../ui/md-lists";
import { LinkPaths, StagedFiles } from "./attachments";
import { Links } from "./Detail";
import { dueText, FolderPath, PropChips, type Setter } from "./detail-head";
import type { DatesTab } from "./due";
import { TaskPicker } from "./pickers";
import { AssigneePicker } from "./share";
import { TagPicker } from "./tags";
import { tr } from "../i18n";

/** What a chip says is set: the due and its repeat, the reminders, and what the new task page sets. */
export type Chip = "due" | "reminders" | "start" | "tags" | "description" | "before" | "assignees";

/** The chips of what `set` has, and `due`, the task's due as set or written in the text: a tap opens
 * where it is set, × clears it. */
export function SetChips({ set, due, board, now, onOpen, onClear }: { set: Setting; due?: Due; board: Board; now: Date; onOpen(c: Chip): void; onClear(c: Chip): void }) {
  const reminders = reminderLabels({ due: due ?? null, due_after: set.due_after, start: set.start ?? null, start_time: set.start_time, start_reminders: set.start_reminders, remind_at: set.remind_at }, now);
  const chips: [Chip, LucideIcon, string][] = [];
  if (due || set.due_after) chips.push(["due", Clock, dueText(due ?? null, set.due_after, now)]);
  if (reminders.length) chips.push(["reminders", Bell, reminders.length > 1 ? tr("{{count}} 个提醒", { count: reminders.length }) : reminders[0]]);
  if (set.start) chips.push(["start", CirclePlay, upperFirst(startLabel(set.start, set.start_time, now))]);
  if (set.tags?.length) chips.push(["tags", TagIcon, set.tags.length > 1 ? tr("{{count}} 个标签", { count: set.tags.length }) : `#${set.tags[0]}`]);
  if (set.description) chips.push(["description", FileText, tr("描述")]);
  if (set.before?.length) chips.push(["before", GitMerge, tr("前置 {{count}} 项", { count: set.before.length })]);
  if (set.assignees?.length) chips.push(["assignees", Users, set.assignees.length > 1 ? tr("{{count}} 位负责人", { count: set.assignees.length }) : board.name(set.assignees[0])]);
  if (!chips.length) return null;
  return (
    <div className="set-chips">
      {chips.map(([c, icon, text]) => (
        <span key={c} className="set-chip">
          <button type="button" className="set-chip-main" onClick={() => onOpen(c)}>
            <Icon of={icon} size={14} />
            <span>{text}</span>
          </button>
          <button type="button" className="set-chip-x" aria-label={tr("移除")} onClick={() => onClear(c)}>
            <Icon of={X} size={14} />
          </button>
        </span>
      ))}
    </div>
  );
}

/** The task being added as the details show a task: what the draft has, as it would be. */
function asTask(board: Board, title: string, set: Setting, due: Due | undefined, into: FolderId | null): Task {
  return {
    id: "",
    number: 0,
    folder_id: into,
    title,
    description: set.description ?? "",
    done_at: null,
    dropped: false,
    start: set.start ?? null,
    ...(set.start_time && { start_time: set.start_time }),
    due: due ?? null,
    ...(set.due_after && { due_after: set.due_after }),
    ...(set.start_reminders && { start_reminders: set.start_reminders }),
    ...(set.remind_at && { remind_at: set.remind_at }),
    sort_key: "",
    assignees: set.assignees ?? [],
    ...(set.tags && { tags: set.tags }),
    created_at: 0,
    updated_at: 0,
    created_by: board.me,
    updated_by: board.me,
    created_via: null,
    updated_via: null,
  };
}

/** The new task page: each thing a task has, set before it is added, as the details lay them out; the
 * title is the bar's text and the files its files. Full screen on a phone, a large window on a computer,
 * as the AI organizing's text expanded. What is set stays with the bar's draft when it closes. */
export function NewTaskPage(p: {
  title: string;
  onTitle(text: string): void;
  set: Setting;
  onSet(s: Setting): void;
  due?: Due;
  /** The reminders of every kind, as the row of them sets them. */
  onReminders(fields: TaskFields): void;
  into: FolderId | null;
  /** Picks the folder to add to, where the bar picks one. */
  onFolder?: () => void;
  /** Opens the dialog of dates and reminders, the bar's, on `tab`. */
  onDates(tab: DatesTab): void;
  staged: Staged[];
  onUnstage(f: Staged): void;
  /** The button to add files. */
  clip: React.ReactNode;
  canAdd: boolean;
  onAdd(): void;
  onClose(): void;
}) {
  const { board } = useView();
  const { snack } = useFeedback();
  const now = useNow();
  const root = useContext(RootContext);
  const scrim = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const description = useRef<HTMLTextAreaElement>(null);
  useLeave([scrim, page]);
  useBack("dialog", p.onClose);
  const [panel, setPanel] = useState<Exclude<Setter, "due" | "start"> | "pred" | null>(null);
  const { set, onSet, due } = p;
  const t = asTask(board, p.title, set, due, p.into);
  const shared = board.sharedRoot(p.into);
  // Those made here are added with the task, in the same change.
  const made = (id: string) => set.made?.find((m) => m.id === id);
  const before = (set.before ?? []).flatMap((id) => board.task(id) ?? made(id) ?? []).map((o) => ("number" in o ? o : { ...asTask(board, o.title, {}, undefined, o.folder), id: o.id }));
  const after = (id: string, more: Setting = {}) => onSet({ ...set, ...more, before: [...new Set([...(set.before ?? []), id])] });
  return (
    <Dialog.Root open onOpenChange={(o) => !o && p.onClose()}>
      <Dialog.Portal container={root}>
        <Dialog.Overlay ref={scrim} className="modal-scrim enter" />
        <Dialog.Content ref={page} className="editor new-task enter" aria-describedby={undefined} onOpenAutoFocus={(e) => e.preventDefault()}>
          <div className="detail">
            <div className="d-crumb">
              <FolderPath board={board} folder={p.into} onClick={p.onFolder} />
              <Tip label={tr("关闭")}>
                <Dialog.Close className="icon-btn">
                  <Icon of={X} />
                </Dialog.Close>
              </Tip>
            </div>
            <div className="d-head">
              <span className="new-check">
                <Check status="ready" color={null} large />
              </span>
              <div className="d-title-wrap">
                <textarea
                  className="title-edit"
                  rows={1}
                  value={p.title}
                  onChange={(e) => p.onTitle(e.target.value.replace(/[\r\n]/g, ""))}
                  placeholder={tr("添加事项")}
                  aria-label={tr("新事项标题")}
                />
                <div className="d-status">
                  <Dialog.Title asChild>
                    <span className="pill ready">{tr("新事项")}</span>
                  </Dialog.Title>
                </div>
                <PropChips board={board} task={t} now={now} shared={!!shared} onOpen={(s) => (s === "due" || s === "start" ? p.onDates(s) : setPanel(s))} update={p.onReminders} />
              </div>
            </div>
            <div className="group writing">
              <textarea
                ref={description}
                className="md-edit"
                value={set.description ?? ""}
                placeholder={tr("添加描述，支持 Markdown")}
                aria-label={tr("描述")}
                onChange={(e) => {
                  const c = checkDescription(e.target.value);
                  if (!c.ok) return snack(c.error);
                  onSet({ ...set, description: e.target.value });
                }}
              />
              <ListButtons area={description} />
            </div>
            <div className="d-sec">
              <h3>{tr("附件")}</h3>
              {p.clip}
              <LinkPaths
                className="qa-btn icon"
                label={tr("链接电脑上的文件")}
                onLink={(links) => {
                  const c = appended(set.description ?? "", links);
                  if (!c.ok) return snack(c.error);
                  onSet({ ...set, description: c.value });
                }}
              >
                <Icon of={FolderSymlink} size={16} />
              </LinkPaths>
            </div>
            <StagedFiles files={p.staged} onRemove={p.onUnstage} />
            <Links
              title={tr("前置")}
              note={tr("以下事项完成后，才能开始此项")}
              board={board}
              list={before}
              onOpen={() => undefined}
              edit={{
                remove: (o) => onSet({ ...set, before: set.before?.filter((id) => id !== o.id), made: set.made?.filter((m) => m.id !== o.id) }),
                add: () => setPanel("pred"),
                label: tr("添加前置"),
              }}
            />
          </div>
          <div className="editor-foot">
            <button type="button" className="filled-btn" disabled={!p.canAdd} onClick={p.onAdd}>
              {tr("添加")}
            </button>
          </div>
          {panel === "tags" && (
            <TagPicker
              tasks={[t]}
              onTag={(name, on) => (onSet({ ...set, tags: on ? [...(set.tags ?? []), name] : set.tags?.filter((g) => g !== name) }), true)}
              onClose={() => setPanel(null)}
            />
          )}
          {panel === "assignees" && shared && (
            <AssigneePicker
              folder={shared}
              chosen={t.assignees}
              onToggle={(user, on) => onSet({ ...set, assignees: on ? [...t.assignees, user] : t.assignees.filter((u) => u !== user) })}
              onClose={() => setPanel(null)}
            />
          )}
          {panel === "pred" && (
            <TaskPicker
              link={{
                task: t,
                dir: "pred",
                onCreate: (title, folder) => {
                  const id = uuidv7();
                  after(id, { made: [...(set.made ?? []), { id, title, folder }] });
                },
              }}
              onPick={(o) => after(o.id)}
              onClose={() => setPanel(null)}
            />
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
