// A task's details: title, folder, who is to do it, due date, description, attachments, what it
// waits for and what waits for it.

import { AppWindow, CalendarCheck, KeyRound, type LucideIcon, User } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import type { Attachment } from "../api/types/Attachment";
import type { Completion } from "../api/types/Completion";
import type { Task } from "../api/types/Task";
import type { TaskId } from "../api/types/TaskId";
import type { TaskFields } from "../domain/apply";
import type { Board, Dated } from "../domain/board";
import { completionDateOps, completionTimeOps, lateness } from "../domain/calendar";
import { day, dueIn, formatDay, formatDue, formatMoment, isoDate, isoTime, spanIn, startLabel, took, upperFirst } from "../domain/dates";
import { readdable } from "../domain/jobs";
import { skippable } from "../domain/repeat";
import { type Dropped, draggingFiles, dropped, filesIn, reference } from "../attach";
import { inPanel, openMain } from "../desktop";
import { appended } from "../domain/text";
import { useBuiltIn, useCommit, useSession, useUndo, useView } from "../session";
import { Check } from "../ui/controls";
import { Modal, Tip, useFeedback } from "../ui/feedback";
import { useWide } from "../ui/hooks";
import { Icon, Plus, X } from "../ui/icons";
import { tint } from "../ui/tint";
import { useTaskActions } from "./actions";
import { useAddFiles, useAttachments, useLinkDropped } from "./attachments";
import { Calendar as DatePicker, DatesEditor, TimeRow } from "./due";
import { useTaskColor } from "./folder-look";
import { useMarks } from "./marks";
import { folderUrl, inMainWindow, useSelection } from "./nav";
import { FolderPicker, TaskPicker } from "./pickers";
import { dueClass } from "./rows";
import { AssigneePicker } from "./share";
import { TagPicker } from "./tags";
import { startTipSeen } from "./start-tip";
import { source, Title, DescriptionSection, DescriptionView } from "./detail-text";
import { FolderPath, PropChips } from "./detail-head";
import { tr } from "../i18n";
import { PluginPanels } from "./PluginPanels";
import { PluginTaskMenu } from "./plugin-menus";

const STATUS = { ready: tr("可做"), waiting: tr("等待中"), paused: tr("已暂停"), done: tr("已完成"), dropped: tr("已放弃") };

type Panel = "folder" | "tags" | "assignees" | "start" | "from" | "due" | "pred" | "succ" | "completions" | "doneAt" | null;

/** `后续“开会”11月30日 14:00 开始`: the task after one that it is to make, by the start of its span or its due date. */
function byLabel(by: Dated, now: Date): string {
  const f = by.due.from;
  const v = { title: by.title, when: formatDue(f ?? by.due, now) };
  if (f) return f.time ? tr("后续“{{title}}”{{when}} 开始", v) : tr("后续“{{title}}”{{when}}开始", v);
  return by.due.time ? tr("后续“{{title}}”{{when}} 截止", v) : tr("后续“{{title}}”{{when}}截止", v);
}

/** Who made a change, followed by a space before the Chinese. */
/** `创建于 11月2日 10:29`, `Bob 创建于 …`: when, and by whom when not the user themselves. */
function made(board: Board, user: string, via: string | null, at: number, now: Date) {
  const who = source(board, user, via);
  const when = formatMoment(at, now);
  return who ? tr("{{who}} 创建于 {{when}}", { who, when }) : tr("创建于 {{when}}", { when });
}

/** `，修改于 …`, `，Bob 修改于 …`. */
function edited(board: Board, user: string, via: string | null, at: number, now: Date) {
  const who = source(board, user, via);
  const when = formatMoment(at, now);
  return who ? tr("，{{who}} 修改于 {{when}}", { who, when }) : tr("，修改于 {{when}}", { when });
}

/** `closing`: the desktop pane is sliding away with this task still in it. Its panels close at once,
 * so their focus trap does not hold on to focus that has moved on, such as to a quick add. */
export function Detail({ id, now, closing, onClose }: { id: TaskId; now: Date; closing?: boolean; onClose?: () => void }) {
  const { board } = useView();
  const t = board.task(id);
  const actions = useTaskActions();
  const ai = useBuiltIn("ai");
  const color = useTaskColor();
  const commit = useCommit();
  const { snack } = useFeedback();
  const { pop } = useMarks();
  const { select } = useSelection();
  const [location] = useLocation();
  const wide = useWide();
  const [panel, setPanel] = useState<Panel>(null);
  const update = (fields: TaskFields) => commit([{ op: "task.update", id, ...fields }]);
  const { store } = useSession();
  const undo = useUndo();
  /** Puts text where the description is being edited, while it is. */
  const editing = useRef<((text: string) => boolean) | null>(null);
  /** Puts `text` in the description, saying so with `done`: where it is being edited, else on a line of
   * its own after what is there. */
  const put = (text: string, done: string) => {
    if (editing.current) {
      if (!editing.current(text)) return;
    } else {
      // Deleted meanwhile, as while the files were being picked.
      const task = store.getView().board.task(id);
      if (!task) return snack(tr("该事项已删除"));
      const c = appended(task.description, text);
      if (!c.ok) return snack(c.error);
      if (!update({ description: c.value })) return;
    }
    snack(done);
  };
  const refer = (a: Attachment) => put(reference(a), tr("已在描述中引用"));
  const link = (links: string) => put(links, tr("已在描述中添加链接"));
  const addFiles = useAddFiles();
  const add = (files: File[]) => addFiles(id, files);
  // In a folder shared with the user only to view: everything shows, nothing changes; a panel open
  // when it came to be so closes.
  const viewing = !!t && !board.editable(t.folder_id);
  const listed = !!t && board.shows(t.folder_id, "tree");
  if ((closing || viewing) && panel) setPanel(null);
  const attachments = useAttachments(id, refer, link, add, !viewing);
  const linkDropped = useLinkDropped();
  const take = ({ files, folders }: Dropped) => {
    if (files.length) void add(files);
    linkDropped(folders, link);
  };
  const dropping = useFileDrop(id, viewing ? null : take);
  if (!t) return <div className="detail-empty">{tr("该事项已删除")}</div>;
  const status = board.status(t);
  const shared = board.sharedRoot(t.folder_id);
  // None while paused, nor overdue (docs/design/repeat.md#暂停); till the start of a span, till then.
  const countdown = t.due && status !== "paused" && t.done_at === null ? (spanIn(t.due, now, status === "ready") ?? dueIn(t.due, now)) : null;
  // The deadline of a task after it that it is to make (docs/design/dates.md#后续的截止).
  const by = board.dueBy().get(t.id);
  const spent = took(t);
  const lastDone = store.lastDone(t);
  const undoLastDone = () => {
    const r = commit([{ op: "completion.undo", task_id: t.id }]);
    if (r) snack({ text: tr("已撤销上一次完成"), action: tr("撤销"), onAction: () => undo(r.id) });
  };
  // The times a repeating task was done, also once it no longer repeats.
  const done = board.completionsOf(t);
  const today = board.doneToday(t, isoDate(now));
  const record = (t.due?.repeat || done) && (
    <Prop
      icon={CalendarCheck}
      label={tr("完成记录")}
      value={completionsLabel(done, today, now)}
      cls={done ? "" : "muted"}
      onClick={done && !viewing ? () => setPanel("completions") : undefined}
    />
  );

  return (
    <div className="detail" {...dropping.handlers}>
      {dropping.on && <div className="drop-cover">{tr("松开添加附件")}</div>}
      <div className="d-crumb" data-drag>
        <FolderPath
          board={board}
          folder={t.folder_id}
          // Out of the folder tree, it can't be moved, nor shown in its folder (docs/design/plugins/folders.md).
          onClick={viewing || !listed ? undefined : () => setPanel("folder")}
          // On a phone, not while the folder is the page under the details.
          onReveal={listed && (wide || location !== folderUrl(t.folder_id)) ? () => actions.reveal(t) : undefined}
        />
        {t.number > 0 && <span className="d-number">{board.label(t)}</span>}
        <PluginTaskMenu task={t.id} />
        {inPanel && (
          <Tip label={tr("在主窗口打开")}>
            <button className="icon-btn" onClick={() => void openMain(inMainWindow(location, t.id))}>
              <Icon of={AppWindow} />
            </button>
          </Tip>
        )}
        {onClose && (
          <Tip label={tr("关闭")}>
            <button className="icon-btn" onClick={onClose}>
              <Icon of={X} />
            </button>
          </Tip>
        )}
      </div>
      <div className="d-head" data-drag>
        <Check status={status} color={color(t)} large pop={pop.has(t.id)} onToggle={viewing ? undefined : () => actions.toggle(t)} />
        <div className="d-title-wrap">
          {viewing ? <h2 className="d-title">{t.title}</h2> : <Title key={t.id} task={t} onSave={(title) => update({ title })} />}
          <div className="d-status">
            <span className={`pill ${status}`}>{STATUS[status]}</span>
            {/* What it waits for. */}
            {status === "waiting" && board.waitingOn(t) > 0 && <span>{tr("尚有 {{count}} 项前置未完成", { count: board.waitingOn(t) })}</span>}
            {status === "waiting" && board.notStarted(t) && <span>{upperFirst(startLabel(t.start!, t.start_time, now))}</span>}
            {countdown && <span className={dueClass(t, now) === "overdue" ? "overdue" : undefined}>{countdown}</span>}
            {t.due?.repeat && today && <span>{tr("今天已完成")}</span>}
            {spent && <span>{tr("用时 {{v1}}", { v1: spent })}</span>}
            {by &&
              (t.due ? (
                <span className="m-warn">
                  {by.due.from
                    ? tr("晚于后续“{{title}}”的开始（{{v1}}）", { title: by.title, v1: formatDue(by.due.from, now) })
                    : tr("晚于后续“{{title}}”的截止（{{v1}}）", { title: by.title, v1: formatDue(by.due, now) })}
                </span>
              ) : (
                <span>{byLabel(by, now)}</span>
              ))}
            {t.due?.repeat?.moved_from && <span>{tr("仅修改本次，原为{{v1}}", { v1: formatDue({ date: t.due.repeat.moved_from }, now) })}</span>}
          </div>
          {/* Anew for another task, as on a phone: its reminders' menu and dialog are this one's. */}
          <PropChips key={`${t.id} chips`} board={board} task={t} now={now} shared={!!shared} onOpen={viewing ? undefined : setPanel} update={update} />
        </div>
      </div>

      {viewing ? (
        <DescriptionView text={t.description} attachments={board.attachments(t.id)} onAttachment={attachments.open} />
      ) : (
        <DescriptionSection
          key={t.id}
          task={t}
          attachments={board.attachments(t.id)}
          onEditing={(insert) => (editing.current = insert)}
          onSave={(description) => update({ description })}
          onFiles={add}
          onAttachment={attachments.open}
        />
      )}
      {attachments.section}
      <PluginPanels at="detail" task={t.id} />

      <Links
        title={tr("前置")}
        note={tr("以下事项完成后，才能开始此项")}
        board={board}
        list={board.before(t)}
        onOpen={(o) => select(o.id)}
        edit={!viewing && { remove: (o) => actions.unlink(o.id, t.id), add: () => setPanel("pred"), label: tr("添加前置") }}
      />
      <Links
        title={tr("后续")}
        note={tr("此项完成后，才能开始以下事项")}
        board={board}
        list={board.after(t)}
        onOpen={(o) => select(o.id)}
        edit={!viewing && { remove: (o) => actions.unlink(t.id, o.id), add: () => setPanel("succ"), label: tr("添加后续") }}
      />

      <p className="provenance">
        <Icon of={t.created_via ? KeyRound : User} size={14} />
        {made(board, t.created_by, t.created_via, t.created_at, now)}
        {t.updated_at !== t.created_at && edited(board, t.updated_by, t.updated_via, t.updated_at, now)}
      </p>
      {(record || !viewing) && (
        <div className="group detail-actions">
          {record}
          {!viewing && (
            <>
              {ai && readdable(board, t) && (
                <button className="row end-repeat" onClick={() => actions.readd(t)}>
                  <div className="row-inner">{tr("AI 重新添加")}</div>
                </button>
              )}
              <button className="row end-repeat" onClick={() => actions.copy(t)}>
                <div className="row-inner">{tr("复制一份")}</div>
              </button>
              {lastDone && (
                <button className="row end-repeat" onClick={undoLastDone}>
                  <div className="row-inner">{tr("撤销上一次完成")}</div>
                </button>
              )}
              {!t.paused && skippable(t, isoDate(now)) && (
                <button className="row end-repeat" onClick={() => actions.skip(t)}>
                  <div className="row-inner">{tr("跳过这一次")}</div>
                </button>
              )}
              {t.due?.repeat && t.done_at === null && (
                <button className="row end-repeat" onClick={() => (t.paused ? actions.resume(t) : actions.pause(t))}>
                  <div className="row-inner">{t.paused ? tr("恢复", { context: "pause" }) : tr("暂停")}</div>
                </button>
              )}
              {t.due?.repeat && (
                <button className="row end-repeat" onClick={() => actions.endRepeat(t)}>
                  <div className="row-inner">{tr("结束重复并完成")}</div>
                </button>
              )}
              {t.done_at === null && (
                <button className="row end-repeat" onClick={() => actions.drop(t)}>
                  <div className="row-inner">{tr("放弃事项")}</div>
                </button>
              )}
              <button className="row danger" onClick={() => actions.remove(t)}>
                <div className="row-inner">{tr("删除事项")}</div>
              </button>
            </>
          )}
        </div>
      )}

      {panel === "folder" && (
        <FolderPicker
          mode="move"
          current={t.folder_id}
          onPick={(f) => actions.move(t, f)}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === "tags" && <TagPicker tasks={[t]} onTag={(name, on) => !!update(on ? { tag: [name] } : { untag: [name] })} onClose={() => setPanel(null)} />}
      {panel === "assignees" && shared && (
        <AssigneePicker
          folder={shared}
          chosen={t.assignees}
          onToggle={(user, on) => update(on ? { assign: [user] } : { unassign: [user] })}
          onClose={() => setPanel(null)}
        />
      )}
      {(panel === "due" || panel === "from" || panel === "start") && (
        <DatesEditor
          task={t}
          tab={panel}
          prereqs={board.before(t).length > 0}
          endedAs={status === "done" || status === "dropped" ? STATUS[status] : null}
          onSave={(f) => update(f) && f.start && startTipSeen(board.me)}
          onClose={() => setPanel(null)}
        />
      )}
      {(panel === "pred" || panel === "succ") && (
        <TaskPicker
          link={{ task: t, dir: panel, onCreate: (title, folder) => actions.linkNew(t, panel, title, folder) }}
          onPick={(o) => (panel === "pred" ? actions.link(o.id, t.id) : actions.link(t.id, o.id))}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === "doneAt" && t.done_at !== null && (
        <DoneAtEditor at={t.done_at} dropped={t.dropped} now={now} onClose={() => setPanel(null)} onSave={(done_at) => {
          if (done_at === t.done_at) return;
          const r = commit(completionTimeOps(board, t, done_at));
          if (r) snack({ text: t.dropped ? tr("已修改放弃时间") : tr("已修改完成时间"), action: tr("撤销"), onAction: () => undo(r.id) });
        }} />
      )}
      {panel === "completions" && done && (
        <Completions records={board.completions(t.id).filter((c) => !c.deleted)} count={done.count} now={now} onClose={() => setPanel(null)} onSave={(c, done) => {
          if (c.done === done) return;
          const r = commit(completionDateOps(board, t, c, done));
          if (r) snack({ text: tr("已修改完成日期"), action: tr("撤销"), onAction: () => undo(r.id) });
        }} />
      )}
    </div>
  );
}

function DoneAtEditor({ at, dropped, now, onSave, onClose }: { at: number; dropped: boolean; now: Date; onSave(at: number): void; onClose(): void }) {
  const [date, setDate] = useState(() => isoDate(new Date(at)));
  const [time, setTime] = useState(() => isoTime(new Date(at)));
  const today = isoDate(now);
  const [error, setError] = useState(false);
  const save = () => {
    const picked = new Date(`${date}T${time}`).getTime();
    if (picked > Date.now()) return setError(true);
    onSave(date === isoDate(new Date(at)) && time === isoTime(new Date(at)) ? at : picked);
    onClose();
  };
  return (
    <Modal title={dropped ? tr("放弃时间") : tr("完成时间")} onClose={onClose} footer={
      <>
        {error && <p className="form-error" role="alert">{tr("时间不能晚于当前时间")}</p>}
        <button className="filled-btn" onClick={save}>{tr("保存")}</button>
      </>
    }>
      <DatePicker value={date} max={today} onChange={(d) => {
        setDate(d);
        if (d === today && time > isoTime(now)) setTime(isoTime(now));
        setError(false);
      }} />
      <div className="group">
        <TimeRow value={time} max={date === today ? isoTime(now) : undefined} onChange={(t) => {
          if (date === today && t > isoTime(now)) return setError(true);
          setTime(t);
          setError(false);
        }} />
      </div>
    </Modal>
  );
}

/** The times a repeating task was done, the latest first, `count` in all: those done before there were
 * records are only counted. */
function Completions({ records, count, now, onClose, onSave }: { records: Completion[]; count: number; now: Date; onClose(): void; onSave(record: Completion, date: string): void }) {
  const [editing, setEditing] = useState<Completion | null>(null);
  const [date, setDate] = useState("");
  if (editing) {
    return (
      <Modal title={tr("完成日期")} onClose={() => setEditing(null)}>
        <DatePicker value={date} max={isoDate(now)} onChange={setDate} onPicked={(picked) => {
          onSave(editing, picked);
          setEditing(null);
        }} />
      </Modal>
    );
  }
  const unrecorded = count - records.length;
  return (
    <Modal title={tr("完成记录")} onClose={onClose}>
      <div className="group">
        {records.map((c) => (
          <button key={`${c.due} ${c.again}`} className="row prop" onClick={() => { setEditing(c); setDate(c.done); }}>
            <div className="row-inner controls">
              <span className="row-name">{upperFirst(formatDay(day(c.done).getTime(), now))}</span>
              <span className="row-value">
                {tr("截止{{v1}} · {{v2}}", { v1: formatDue({ date: c.due }, now), v2: lateness(c) })}
              </span>
            </div>
          </button>
        ))}
      </div>
      {unrecorded > 0 && <p className="group-note">{tr("更早的 {{count}} 次无记录", { count: unrecorded })}</p>}
    </Modal>
  );
}

/** A property of the task; one without `onClick` is only shown. */
function Prop({ icon, label, value, cls = "", onClick }: { icon: LucideIcon; label: string; value: string; cls?: string; onClick?(): void }) {
  const inner = (
    <div className="row-inner">
      <Icon of={icon} />
      <span className="row-name">{label}</span>
      <span className={`row-value long ${cls}`}>{value}</span>
    </div>
  );
  return onClick ? (
    <button className="row prop" onClick={onClick}>
      {inner}
    </button>
  ) : (
    <div className="row prop">{inner}</div>
  );
}

/** `共 12 次，上次是昨天`, `共 12 次，今天已完成`. */
function completionsLabel(done: Task["completions"], today: boolean, now: Date): string {
  if (!done) return tr("暂无完成记录");
  const { count, last } = done;
  return tr("共 {{count}} 次，{{v1}}", { count, v1: today ? tr("今天已完成") : tr("上次是{{v1}}", { v1: formatDay(day(last).getTime(), now) }) });
}

/** What is dropped on the details is for `take`, and files pasted while nothing that takes text has the
 * focus; while files are dragged over, `on`. One dropped in the description's editor goes there. None of
 * it without `take`, where the task can only be viewed. */
function useFileDrop(task: TaskId, take: ((d: Dropped) => void) | null) {
  const [on, setOn] = useState(false);
  // Entering a child of the details leaves the one before.
  const depth = useRef(0);
  const latest = useRef(take);
  useEffect(() => {
    latest.current = take;
  });
  const taking = take !== null;
  useEffect(() => {
    if (!taking) return;
    const paste = (e: ClipboardEvent) => {
      const files = filesIn(e.clipboardData);
      if (!files.length || (e.target as Element).closest("input, textarea, [contenteditable]")) return;
      e.preventDefault();
      latest.current?.({ files, folders: [] });
    };
    document.addEventListener("paste", paste);
    return () => document.removeEventListener("paste", paste);
  }, [task, taking]);
  // Not those over a dialog opened from here, which come by React's tree too: they are the quick add's.
  const ours = (e: React.DragEvent) => draggingFiles(e) && e.target instanceof Node && e.currentTarget.contains(e.target);
  const handlers = {
    onDragEnter: (e: React.DragEvent) => {
      if (!ours(e)) return;
      depth.current++;
      setOn(true);
    },
    onDragLeave: (e: React.DragEvent) => {
      if (ours(e) && --depth.current === 0) setOn(false);
    },
    onDragOver: (e: React.DragEvent) => ours(e) && e.preventDefault(),
    onDrop: (e: React.DragEvent) => {
      if (!ours(e)) return;
      depth.current = 0;
      setOn(false);
      const d = dropped(e.dataTransfer);
      // The description's editor has taken the files.
      const taken = e.defaultPrevented;
      e.preventDefault();
      latest.current?.(taken ? { files: [], folders: d.folders } : d);
    },
  };
  return { on, handlers: taking ? handlers : {} };
}

/** A task's prerequisites or the tasks after it, under `title`. `edit`: removing and adding them, unless
 * the task can only be viewed; then the section is there only with some. */
export function Links({
  title,
  note,
  board,
  list,
  onOpen,
  edit,
}: {
  title: string;
  note: string;
  board: Board;
  list: Task[];
  onOpen(t: Task): void;
  edit: false | { remove(t: Task): void; add(): void; label: string };
}) {
  const color = useTaskColor();
  if (!edit && !list.length) return null;
  return (
    <>
      <div className="d-sec">
        <div>
          <h3>{title}</h3>
          <p>{note}</p>
        </div>
      </div>
      <div className="group">
        {list.map((o) => {
          const status = board.status(o);
          return (
            <div key={o.id} className={`row dep ${status}`} onClick={() => onOpen(o)}>
              <div className="row-inner">
                <span {...tint(`dot ${status}`, color(o))} />
                <button type="button" className="dep-main">
                  <span className="dep-title">{o.title}</span>
                  <span className="dep-path">{board.place(o.folder_id)}</span>
                </button>
                {edit && (
                  <Tip label={tr("移除此依赖")}>
                    <button
                      className="icon-btn sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        edit.remove(o);
                      }}
                    >
                      <Icon of={X} size={16} />
                    </button>
                  </Tip>
                )}
              </div>
            </div>
          );
        })}
        {edit && (
          <button className="row add-row" onClick={edit.add}>
            <div className="row-inner">
              <Icon of={Plus} />
              {edit.label}
            </div>
          </button>
        )}
      </div>
    </>
  );
}
