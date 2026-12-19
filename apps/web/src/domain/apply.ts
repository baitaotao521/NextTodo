// Applies operations to a local copy the way the server does (`crates/server/src/mutate/`), and
// yields the same kind of effects, so the app shows a change at once and can undo it locally.
// What only the server knows stays unknown: a new task's number, or that of one moved to someone
// else's, is 0 until the server's copy arrives. Sharing and leaving a folder go to the server
// directly (`views/share.tsx`), as the people to add are only known there.

import { generateKeyBetween, generateNKeysBetween } from "fractional-indexing";
import type { AiJob } from "../api/types/AiJob";
import type { AiJobId } from "../api/types/AiJobId";
import type { Attachment } from "../api/types/Attachment";
import type { AttachmentId } from "../api/types/AttachmentId";
import type { Completion } from "../api/types/Completion";
import type { Dependency } from "../api/types/Dependency";
import type { Device } from "../api/types/Device";
import type { DeviceId } from "../api/types/DeviceId";
import type { Due } from "../api/types/Due";
import type { Effect } from "../api/types/Effect";
import type { Folder } from "../api/types/Folder";
import type { FolderId } from "../api/types/FolderId";
import type { Mutation } from "../api/types/Mutation";
import type { MutationId } from "../api/types/MutationId";
import type { Op } from "../api/types/Op";
import type { Person } from "../api/types/Person";
import type { BuiltIn } from "../api/types/BuiltIn";
import type { Enabled } from "../api/types/Enabled";
import type { FileId } from "../api/types/FileId";
import type { Package } from "../api/types/Package";
import type { Plugin } from "../api/types/Plugin";
import type { PluginBadge } from "../api/types/PluginBadge";
import type { PluginMark } from "../api/types/PluginMark";
import type { ReminderHandle } from "../api/types/ReminderHandle";
import type { PluginData } from "../api/types/PluginData";
import type { PluginFolder } from "../api/types/PluginFolder";
import type { PluginId } from "../api/types/PluginId";
import type { Prefs } from "../api/types/Prefs";
import type { Previous } from "../api/types/Previous";
import type { Remind } from "../api/types/Remind";
import type { Repeat } from "../api/types/Repeat";
import type { Role } from "../api/types/Role";
import type { Share } from "../api/types/Share";
import type { Tag } from "../api/types/Tag";
import type { Snapshot } from "../api/types/Snapshot";
import type { Task } from "../api/types/Task";
import type { TaskId } from "../api/types/TaskId";
import { type Board, type Now, cmp, compareCompletion, comesRound, holdsUp } from "./board";
import { copyName } from "./copy";
import { MAX_TAG_STYLES, MAX_TAGS, renamedStyles } from "./tags";
import { MAX_REMINDERS, startInOrder, timesInOrder } from "./dates";
import { lunarDate } from "./lunar";
import { BUILT_INS, builtIn, defaultOn, fenced, namedAmong, outOfTree, placesIn, showsIn } from "./plugins";
import { moveTo, movedOn, nextDue, nextStart, occurrence, plus, shifted } from "./repeat";
import { UserError, tr } from "../i18n";

/** What a `task.update` changes. */
export type TaskFields = Omit<Extract<Op, { op: "task.update" }>, "op" | "id">;

/** A user's data as a copy has it: without the settings that go with the account until they are known,
 * from a server too old to keep them say (`prefs.ts`); without the devices from a server too old for the
 * privacy lock's. */
export type Base = Omit<Snapshot, "prefs" | "devices"> & Partial<Pick<Snapshot, "prefs" | "devices">>;

/** A user's data, keyed for changes. */
export interface Data {
  folders: Map<FolderId, Folder>;
  tasks: Map<TaskId, Task>;
  deps: Map<string, Dependency>;
  completions: Map<string, Completion>;
  attachments: Map<AttachmentId, Attachment>;
  jobs: Map<AiJobId, AiJob>;
  shares: Map<FolderId, Share>;
  people: Map<string, Person>;
  prefs?: Prefs;
  devices?: Map<DeviceId, Device>;
  plugins: Map<PluginId, Plugin>;
  /** By `dataKey`. */
  pluginData: Map<string, PluginData>;
  /** By `badgeKey`. */
  badges: Map<string, PluginBadge>;
  /** By `markKey`. */
  marks: Map<string, PluginMark>;
  handles: Map<TaskId, ReminderHandle>;
}

/** What one change may hold, as `MAX_OPS` in crates/core/src/ops.rs has it. */
export const MAX_OPS = 1000;

/** The most a plugin keeps, as `PLUGIN_DATA_MAX` in crates/core/src/model/plugin.rs has it and counts it. */
const PLUGIN_DATA_MAX = 1 << 20;

/** The most days a plugin marks, as `MARKS_MAX` in crates/core/src/model/plugin.rs has it. */
const MARKS_MAX = 2000;
const bytes = (s: string) => new TextEncoder().encode(s).length;
export const dataSize = (d: { key: string; value: unknown }) => bytes(d.key) + bytes(JSON.stringify(d.value));

// Plugin ids have no spaces.
export const dataKey = (plugin: PluginId, key: string) => `${plugin} ${key}`;
export const badgeKey = (plugin: PluginId, task: TaskId) => `${plugin} ${task}`;
export const markKey = (plugin: PluginId, day: string) => `${plugin} ${day}`;

const depKey = (before: TaskId, after: TaskId) => `${before}>${after}`;
export const completionKey = (c: Pick<Completion, "task_id" | "due" | "again">) => `${c.task_id} ${c.due} ${c.again}`;

function completionReplacement(previous: Effect | undefined, next: Effect): Completion | undefined {
  if (previous?.kind !== "completion" || !previous.before || previous.after || next.kind !== "completion" || next.before || !next.after) return;
  const [b, a] = [previous.before, next.after];
  if (completionKey(b) === completionKey(a) && (b.done !== a.done || !b.deleted !== !a.deleted)) return b;
}

export function fromSnapshot(s: Base): Data {
  return {
    folders: new Map(s.folders.map((f) => [f.id, f])),
    tasks: new Map(s.tasks.map((t) => [t.id, t])),
    deps: new Map(s.dependencies.map((d) => [depKey(d.before, d.after), d])),
    completions: new Map(s.completions.map((c) => [completionKey(c), c])),
    attachments: new Map(s.attachments.map((a) => [a.id, a])),
    jobs: new Map(s.ai_jobs.map((j) => [j.id, j])),
    shares: new Map(s.shares.map((sh) => [sh.folder_id, sh])),
    people: new Map(s.people.map((p) => [p.id, p])),
    prefs: s.prefs,
    devices: s.devices && new Map(s.devices.map((d) => [d.id, d])),
    plugins: new Map(s.plugins.map((p) => [p.id, p])),
    pluginData: new Map(s.plugin_data.map((d) => [dataKey(d.plugin, d.key), d])),
    badges: new Map(s.plugin_badges.map((b) => [badgeKey(b.plugin, b.task), b])),
    marks: new Map(s.plugin_marks.map((m) => [markKey(m.plugin, m.day), m])),
    handles: new Map(s.reminder_handles.map((h) => [h.task, h])),
  };
}

export function toSnapshot(d: Data): Base {
  return {
    folders: [...d.folders.values()],
    tasks: [...d.tasks.values()],
    dependencies: [...d.deps.values()],
    completions: [...d.completions.values()],
    attachments: [...d.attachments.values()],
    ai_jobs: [...d.jobs.values()],
    shares: [...d.shares.values()],
    people: [...d.people.values()],
    prefs: d.prefs,
    devices: d.devices && [...d.devices.values()],
    plugins: [...d.plugins.values()],
    plugin_data: [...d.pluginData.values()],
    plugin_badges: [...d.badges.values()],
    plugin_marks: [...d.marks.values()],
    reminder_handles: [...d.handles.values()],
  };
}

export function copy(d: Data): Data {
  return {
    folders: new Map(d.folders),
    tasks: new Map(d.tasks),
    deps: new Map(d.deps),
    completions: new Map(d.completions),
    attachments: new Map(d.attachments),
    jobs: new Map(d.jobs),
    shares: new Map(d.shares),
    people: new Map(d.people),
    prefs: d.prefs,
    devices: d.devices && new Map(d.devices),
    plugins: new Map(d.plugins),
    pluginData: new Map(d.pluginData),
    badges: new Map(d.badges),
    marks: new Map(d.marks),
    handles: new Map(d.handles),
  };
}

/** Sets each changed entity to how the effect left it. */
export function replay(d: Data, effects: Effect[]) {
  for (const e of effects) set(d, e, "after");
}

/** Puts each changed entity back to how it was before, newest change first. */
export function revert(d: Data, effects: Effect[]) {
  for (const e of [...effects].reverse()) set(d, e, "before");
}

function set(d: Data, e: Effect, side: "before" | "after") {
  switch (e.kind) {
    case "folder": {
      const [id, v] = [(e.before ?? e.after)!.id, e[side]];
      if (v) d.folders.set(id, v);
      else d.folders.delete(id);
      return;
    }
    case "task": {
      const [id, v] = [(e.before ?? e.after)!.id, e[side]];
      if (v) d.tasks.set(id, v);
      else d.tasks.delete(id);
      return;
    }
    case "dependency": {
      const dep = (e.before ?? e.after)!;
      const [key, v] = [depKey(dep.before, dep.after), e[side]];
      if (v) d.deps.set(key, v);
      else d.deps.delete(key);
      return;
    }
    case "completion": {
      const [key, v] = [completionKey((e.before ?? e.after)!), e[side]];
      if (v) d.completions.set(key, v);
      else d.completions.delete(key);
      return;
    }
    case "attachment": {
      const [id, v] = [(e.before ?? e.after)!.id, e[side]];
      if (v) d.attachments.set(id, v);
      else d.attachments.delete(id);
      return;
    }
    case "ai_job": {
      const [id, v] = [(e.before ?? e.after)!.id, e[side]];
      if (v) d.jobs.set(id, v);
      else d.jobs.delete(id);
      return;
    }
    case "share": {
      const [id, v] = [(e.before ?? e.after)!.folder_id, e[side]];
      if (v) d.shares.set(id, v);
      else d.shares.delete(id);
      return;
    }
    case "person": {
      const [id, v] = [(e.before ?? e.after)!.id, e[side]];
      if (v) d.people.set(id, v);
      else d.people.delete(id);
      return;
    }
    case "prefs":
      d.prefs = e[side];
      return;
    case "device": {
      const [id, v] = [(e.before ?? e.after)!.id, e[side]];
      if (v) (d.devices ??= new Map()).set(id, v);
      else d.devices?.delete(id);
      return;
    }
    case "plugin": {
      const [id, v] = [(e.before ?? e.after)!.id, e[side]];
      if (v) d.plugins.set(id, v);
      else d.plugins.delete(id);
      return;
    }
    case "plugin_data": {
      const [was, v] = [(e.before ?? e.after)!, e[side]];
      if (v) d.pluginData.set(dataKey(was.plugin, was.key), v);
      else d.pluginData.delete(dataKey(was.plugin, was.key));
      return;
    }
    case "plugin_badge": {
      const [was, v] = [(e.before ?? e.after)!, e[side]];
      if (v) d.badges.set(badgeKey(was.plugin, was.task), v);
      else d.badges.delete(badgeKey(was.plugin, was.task));
      return;
    }
    case "plugin_mark": {
      const [was, v] = [(e.before ?? e.after)!, e[side]];
      if (v) d.marks.set(markKey(was.plugin, was.day), v);
      else d.marks.delete(markKey(was.plugin, was.day));
      return;
    }
    case "reminder_handle": {
      const [was, v] = [(e.before ?? e.after)!, e[side]];
      if (v) d.handles.set(was.task, v);
      else d.handles.delete(was.task);
    }
  }
}

/** Why the server would turn the operations down, in its words. */
export class Rejected extends UserError {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface Context {
  /** The user making the change. */
  me: string;
  /** The plugin making it, which may change its own folders (docs/design/plugins/folders.md). */
  plugin?: PluginId;
  now: number;
  /** The day and time on the device that made it. */
  local: Now;
  /** What an earlier mutation changed, for undoing it; `undefined` when this copy does not know. */
  effectsOf(id: MutationId): Effect[] | undefined;
  /** What the changes after mutation `id`, up to the one being made, did, as far as this copy knows. */
  effectsAfter(id: MutationId): Effect[][];
  /** The plugin that made mutation `id`, if one did, as far as this copy knows, and where in what it did what
   * went on in plugins' hidden folders is, as `hiddenIn` had it then. */
  pluginOf(id: MutationId): { plugin: PluginId; hidden: number[] } | null;
  /** Of the changes before this one, the one to undo to take back the last time `t` was done (`lastDone`), its
   * records as `record` has them now. */
  lastDone(t: Task, record: (c: Completion) => Completion | undefined): MutationId | undefined;
}

/** The day and time on the device that made `m`, as the server takes them (`mutate::local`): as given
 * with it, or with a task done in it, or else UTC's at `at`. */
export function localOf(m: Mutation, at: number): Now {
  if (m.today) return { today: m.today, ...(m.time && { time: m.time }) };
  for (const op of m.ops) if (op.op === "task.update" && op.today) return { today: op.today };
  const utc = new Date(at).toISOString();
  return { today: utc.slice(0, 10), time: utc.slice(11, 16) };
}

/** Applies the operations to `d` and returns what changed. On failure `d` is left as it was. */
export function apply(d: Data, ops: Op[], cx: Context): Effect[] {
  const a = new Applier(d, cx, ops);
  try {
    for (const op of ops) a.op(op);
    a.settle();
  } catch (e) {
    revert(d, a.effects);
    throw e;
  }
  return a.effects;
}

/** Where something is, as far as who can see it: the user's own data, or a folder its owner shares. */
interface Space {
  owner: string;
  /** The shared folder. */
  root: FolderId | null;
  members: string[];
  /** Those of the members who can only view it. */
  viewers: string[];
  /** The plugin whose hidden folder it is in (docs/design/plugins/folders.md). */
  hidden: PluginId | null;
}

const sees = (space: Space, user: string) => space.owner === user || space.members.includes(user);
const edits = (space: Space, user: string) => sees(space, user) && !space.viewers.includes(user);

/** The people `users` may be assigned to a task in `space`: some of those it is shared with. */
function checkAssignees(space: Space, users: string[]) {
  if (!users.length) return;
  if (!space.root) throw new Rejected("invalid", tr("仅共享文件夹中的事项可设负责人"));
  if (!users.every((u) => edits(space, u))) throw new Rejected("invalid", tr("负责人须是该文件夹的共享人或可编辑的成员"));
}

class Applier {
  /** Writing what the rules give, which plugins' folders bar to no one (docs/design/plugins/folders.md). */
  private unbarred = false;
  readonly effects: Effect[] = [];
  /** How many tasks the change makes in each folder with no place given. */
  private readonly unplaced = new Map<FolderId | null, number>();
  /** Where those go before the others, the keys left for them once the first is made. */
  private readonly tops = new Map<FolderId | null, string[]>();

  constructor(
    private readonly d: Data,
    private readonly cx: Context,
    ops: Op[],
  ) {
    for (const op of ops) {
      if (op.op === "task.create" && op.sort_key === undefined) this.unplaced.set(op.folder_id ?? null, (this.unplaced.get(op.folder_id ?? null) ?? 0) + 1);
    }
  }

  /** As mutate/writes.rs has it: where a task made in `folder`, among `keys`, with no place given goes. */
  private newTaskKey(folder: FolderId | null, keys: string[]): string {
    if (this.d.prefs?.new_tasks === "bottom") return lastKey(keys);
    let left = this.tops.get(folder);
    if (!left) this.tops.set(folder, (left = firstKeys(keys, this.unplaced.get(folder)!)));
    return left.shift()!;
  }

  op(op: Op) {
    const now = this.cx.now;
    switch (op.op) {
      case "folder.create": {
        if (this.d.folders.has(op.id)) throw new Rejected("conflict", tr("文件夹 ID 已存在"));
        const parent = op.parent_id ?? null;
        const by = this.cx.plugin;
        if (op.access && !by) throw new Rejected("forbidden", tr("只有插件能有自己的文件夹"));
        if (op.show && !op.access) throw unownedShow();
        if (op.show && op.access === "hidden") throw hiddenShow();
        if (parent) this.folder(parent);
        const keys = [...this.d.folders.values()].filter((f) => f.parent_id === parent).map((f) => f.sort_key);
        const sort_key = op.sort_key ?? lastKey(keys);
        this.createFolder({
          id: op.id,
          parent_id: parent,
          name: op.name,
          sort_key,
          color: op.color ?? null,
          icon: op.icon ?? null,
          description: op.description ?? "",
          created_at: now,
          updated_at: now,
          ...(op.sort_by && { sort_by: op.sort_by }),
          ...(op.access && by && { plugin: { id: by, access: op.access, ...(op.show && { show: placesIn(op.show) }) } }),
        });
        return;
      }
      case "folder.update": {
        const before = this.folder(op.id);
        const f = { ...before };
        if (op.name !== undefined) f.name = op.name;
        if (op.parent_id !== undefined) f.parent_id = op.parent_id;
        if (op.sort_key !== undefined) f.sort_key = op.sort_key;
        if (op.sort_by !== undefined) f.sort_by = op.sort_by ?? undefined;
        if (op.color !== undefined) f.color = op.color;
        if (op.icon !== undefined) f.icon = op.icon;
        if (op.description !== undefined) f.description = op.description;
        if (op.show !== undefined) {
          // As in mutate/ops.rs: not another's, shared.
          if (!f.plugin || f.plugin.id !== this.cx.plugin || this.ownerIn(f.id) !== this.cx.me) throw unownedShow();
          if (op.show && f.plugin.access === "hidden") throw hiddenShow();
          const { show: _, ...plugin } = f.plugin;
          f.plugin = { ...plugin, ...(op.show && { show: placesIn(op.show) }) };
          // As in mutate/ops.rs: in the folder tree or out of it as it was made.
          if (outOfTree(f) !== outOfTree(before)) throw new Rejected("invalid", tr("插件的文件夹在不在文件夹树里显示，建好就不能改"));
        }
        this.updateFolder(before, f);
        return;
      }
      case "folder.delete":
        this.folder(op.id);
        this.deleteFolder(op.id);
        return;
      case "task.create": {
        if (this.d.tasks.has(op.id)) throw new Rejected("conflict", tr("事项 ID 已存在"));
        if (op.due && op.due_after) throw bothDue();
        if (op.done_at !== undefined) {
          checkDoneAt(op.done_at, now);
          if (!op.done) throw new Rejected("invalid", tr("新建事项时，仅标为完成的事项可指定完成时间"));
          if (op.due?.repeat) throw new Rejected("invalid", tr("重复的事项须修改完成记录中的日期"));
        }
        const folder = op.folder_id ?? null;
        if (folder) this.folder(folder);
        const keys = [...this.d.tasks.values()].filter((t) => t.folder_id === folder).map((t) => t.sort_key);
        const assignees = [...new Set(op.assignees)].sort();
        checkAssignees(this.space(folder), assignees);
        this.createTask({
          id: op.id,
          number: 0,
          folder_id: folder,
          title: op.title,
          description: op.description ?? "",
          done_at: op.done ? (op.done_at ?? now) : null,
          dropped: false,
          start: op.start ?? null,
          start_time: op.start_time,
          start_reminders: byStart(op.start_time, op.start_reminders ?? []),
          remind_at: listed(timesInOrder(op.remind_at ?? [])),
          due_after: op.due_after,
          due: op.due ?? null,
          sort_key: op.sort_key ?? this.newTaskKey(folder, keys),
          assignees,
          tags: listed(retag([], op.tags ?? [], [])),
          created_at: now,
          updated_at: now,
          created_by: this.cx.me,
          updated_by: this.cx.me,
          created_via: null,
          updated_via: null,
        });
        return;
      }
      case "task.update": {
        const before = this.task(op.id);
        const t = { ...before };
        if (op.folder_id !== undefined) t.folder_id = op.folder_id;
        if (op.title !== undefined) t.title = op.title;
        if (op.description !== undefined) t.description = op.description;
        if (op.start !== undefined) {
          // The time goes with the date; a new date keeps it.
          if (op.start === null) t.start_time = undefined;
          t.start = op.start;
        }
        if (op.start_time !== undefined) t.start_time = op.start_time ?? undefined;
        t.start_reminders = op.start_reminders ? byStart(t.start_time, op.start_reminders) : fitStart(t);
        if (op.remind_at) t.remind_at = listed(timesInOrder(op.remind_at));
        if (op.due !== undefined && op.due_after !== undefined) throw bothDue();
        if (op.due !== undefined) {
          // As given, before doing it the last time could take the repeat away.
          checkRepeat(t.title, op.due);
          t.due = op.due;
          t.due_after = undefined;
          t.unlocked_on = undefined;
        }
        if (op.due_after !== undefined) {
          // As in mutate/ops.rs: turned to or from counting after the prerequisites, the due date goes.
          if (!t.due_after !== (op.due_after === null)) {
            t.unlocked_on = undefined;
            t.due = null;
          }
          t.due_after = op.due_after ?? undefined;
        }
        // Paused only while it repeats, the repeat taken off with the due date or before it ends
        // (docs/design/repeat.md#暂停).
        if (!t.due?.repeat) t.paused = undefined;
        if (op.paused !== undefined) {
          if (op.paused && (!t.due?.repeat || t.done_at !== null)) throw new Rejected("invalid", tr("只有待办的重复事项能暂停"));
          t.paused = op.paused || undefined;
        }
        if (op.sort_key !== undefined) t.sort_key = op.sort_key;
        if (op.assign?.length || op.unassign?.length) {
          if (t.folder_id !== before.folder_id && t.folder_id) this.folder(t.folder_id);
          checkAssignees(this.space(t.folder_id), op.assign ?? []);
          t.assignees = [...new Set([...t.assignees, ...(op.assign ?? [])])].filter((u) => !op.unassign?.includes(u)).sort();
        }
        if (op.tag?.length || op.untag?.length) t.tags = listed(retag(t.tags ?? [], op.tag ?? [], op.untag ?? []));
        if (op.done_at !== undefined) {
          checkDoneAt(op.done_at, now);
          if (t.due?.repeat) throw new Rejected("invalid", tr("重复的事项须修改完成记录中的日期"));
          if (op.done === false || (op.done !== true && t.done_at === null)) {
            throw new Rejected("invalid", tr("仅已结束或标为完成的事项可指定完成时间"));
          }
        }
        let record: Completion | undefined;
        // Done from a list behind the task: that time of a repeating one is done already, or gone
        // (docs/api.md#改动).
        const time = occurrence(before);
        const behind = !!op.occurrence && (!!t.paused || (!!time && (op.occurrence.due !== time.due || op.occurrence.completions !== time.completions)));
        if (op.done && t.paused && !op.occurrence) throw new Rejected("invalid", tr("“{{title}}”已暂停，请先恢复", { title: t.title }));
        // Done once given up, it was done after all, ending when it did; not a time of a repeating one
        // a list behind showed, which giving it up ended (docs/api.md#改动).
        if (op.done && t.dropped) {
          if (!op.occurrence) t.dropped = false;
        }
        else if (op.done !== undefined && op.done !== (t.done_at !== null) && !(op.done && behind)) {
          t.dropped = false;
          const repeat = t.due?.repeat;
          // Done, a repeating task stays open, due next time; done the last time, it is done
          // (docs/design/repeat.md#重复).
          if (op.done && t.due && repeat) {
            if (!op.today) throw new Rejected("invalid", tr("完成重复的事项须提供今天的日期"));
            record = { task_id: t.id, due: t.due.date, done: op.today, again: this.nextAgain(t.id, t.due.date) };
            const date = nextDue(repeat, t.due.date, op.today);
            if (date) {
              // When it can be done from keeps as far before it, at the same time
              // (docs/design/dates.md#可做时间); the span moves with it.
              if (t.start) t.start = nextStart(t.due, t.start, t.start_time, date);
              t.due = movedOn(t.due, date);
            } else {
              const { repeat: ended, ...rest } = t.due;
              t.due = rest;
              t.done_at = now;
            }
            t.completions = { count: (t.completions?.count ?? 0) + 1, last: op.today };
          } else t.done_at = op.done ? now : null;
        }
        if (op.done_at !== undefined) t.done_at = op.done_at;
        this.updateTask(before, t);
        if (record) this.recordCompletion(record);
        return;
      }
      case "task.drop": {
        const before = this.task(op.id);
        // Done already, it ends given up as it did; for good, with no next time (docs/design.md#放弃).
        const t = { ...before, done_at: before.done_at ?? now, dropped: true };
        if (t.due?.repeat) {
          const { repeat, ...rest } = t.due;
          t.due = rest;
        }
        this.updateTask(before, t);
        return;
      }
      case "task.delete":
        this.task(op.id);
        this.deleteTask(op.id);
        return;
      case "completion.update": {
        const before = this.task(op.task_id);
        const old = this.d.completions.get(completionKey(op));
        if (!old || old.deleted) throw new Rejected("not_found", tr("该完成记录不存在"));
        if (op.done < "1970-01-01") throw new Rejected("invalid", tr("完成日期不能早于 1970-01-01"));
        if (op.done > this.cx.local.today) throw new Rejected("invalid", tr("完成日期不能晚于今天"));
        if (op.done === old.done) return;
        const others = [...this.d.completions.values()].filter((c) => c.task_id === op.task_id && c !== old);
        const latest = !others.some((c) => compareCompletion(c, old) > 0);
        const t = { ...before };
        this.deleteCompletion(old);
        this.recordCompletion({ ...old, done: op.done });
        if (t.completions) t.completions = { ...t.completions, last: others.reduce((last, c) => c.done > last ? c.done : last, op.done) };
        if (latest && t.due?.repeat?.from === "done") {
          const next = nextDue(t.due.repeat, op.due, op.done);
          const date = next ?? op.due;
          if (t.start) t.start = shifted(t.start, t.due.date, date);
          if (next) {
            t.due = moveTo(t.due, date);
          } else {
            const { repeat, ...due } = t.due;
            t.due = moveTo(due, date);
            t.done_at = now;
          }
        }
        this.updateTask(before, t);
        return;
      }
      case "completion.delete":
      case "completion.restore": {
        // The record alone: how often the task was done stays as doing it and undoing that left it, which undoing
        // goes by; what is shown leaves deleted records out (`Board.completionsOf`, docs/design/repeat.md#重复).
        const deleted = op.op === "completion.delete";
        this.task(op.task_id);
        const old = this.d.completions.get(completionKey(op));
        if (!old) throw new Rejected("not_found", tr("该完成记录不存在"));
        if (!!old.deleted === deleted) return;
        this.deleteCompletion(old);
        const { deleted: _, ...kept } = old;
        this.recordCompletion(deleted ? { ...kept, deleted } : kept);
        return;
      }
      case "completion.undo": {
        const t = this.task(op.task_id);
        const id = this.cx.lastDone(t, (c) => this.d.completions.get(completionKey(c)));
        if (!id) throw new Rejected("conflict", tr("“{{title}}”没有能撤销的那次完成", { title: t.title }));
        // As "undo".
        const unbarred = this.unbarred;
        this.unbarred = this.cx.pluginOf(id) === null;
        this.undo(id);
        this.unbarred = unbarred;
        return;
      }
      case "dep.add":
        if (op.before === op.after) throw new Rejected("invalid", tr("事项不能依赖自己"));
        if (this.space(this.task(op.before).folder_id).hidden !== this.space(this.task(op.after).folder_id).hidden) {
          throw new Rejected("invalid", tr("插件 hidden 的文件夹里的事项只能和这个插件 hidden 的文件夹里的事项相连"));
        }
        if (!this.together(op.before, op.after)) {
          throw new Rejected("invalid", tr("只能连接同一处的事项：私人事项之间，或同一个共享文件夹中的事项之间"));
        }
        if (this.d.deps.has(depKey(op.before, op.after))) throw new Rejected("conflict", tr("该依赖已存在"));
        this.createDependency({ before: op.before, after: op.after, created_at: now });
        return;
      case "dep.remove": {
        this.task(op.before);
        const dep = this.d.deps.get(depKey(op.before, op.after));
        if (!dep) throw new Rejected("not_found", tr("该依赖不存在"));
        this.deleteDependency(dep);
        return;
      }
      case "attachment.add": {
        // Whether its file is there, and is the user's, only the server knows.
        if (this.d.attachments.has(op.id)) throw new Rejected("conflict", tr("附件 ID 已存在"));
        if ((op.task_id === undefined) === (op.job_id === undefined)) {
          throw new Rejected("invalid", tr("附件须属于一个事项或一条 AI 整理请求：task_id 和 job_id 须且只能指定一个"));
        }
        const a: Attachment = {
          id: op.id,
          task_id: op.task_id ?? null,
          job_id: op.job_id ?? null,
          name: op.name,
          type: op.type,
          size: op.size,
          created_at: now,
          file: op.id,
        };
        this.createAttachment(a);
        return;
      }
      case "attachment.update": {
        const before = this.attachment(op.id);
        if (op.task_id !== undefined && op.job_id !== undefined) {
          throw new Rejected("invalid", tr("附件只能改属一个事项或一条 AI 整理请求：task_id 和 job_id 只能指定一个"));
        }
        const a = { ...before };
        if (op.name !== undefined) a.name = op.name;
        if (op.task_id !== undefined) [a.task_id, a.job_id] = [op.task_id, null];
        if (op.job_id !== undefined) {
          if (this.job(op.job_id).state === "running") throw new Rejected("conflict", tr("正在整理，请稍后再修改"));
          [a.task_id, a.job_id] = [null, op.job_id];
        }
        this.updateAttachment(before, a);
        return;
      }
      case "attachment.save": {
        // Whether its file is there, and is the user's, only the server knows.
        if (this.d.attachments.has(op.file)) throw new Rejected("conflict", tr("附件 ID 已存在"));
        const before = [...this.d.attachments.values()].find((a) => a.file === op.was);
        const saved = { file: op.file, type: op.type, size: op.size };
        if (before) this.updateAttachment(before, { ...before, ...saved });
        else this.createAttachment({ id: op.file, task_id: op.task_id, job_id: null, name: op.name, created_at: now, ...saved });
        return;
      }
      case "attachment.delete":
        this.deleteAttachment(this.attachment(op.id));
        return;
      case "ai_job.create": {
        if (this.d.jobs.has(op.id)) throw new Rejected("conflict", tr("请求 ID 已存在"));
        const folder = op.folder_id ?? null;
        if (folder) this.folder(folder);
        this.createJob({
          id: op.id,
          folder_id: folder,
          kind: op.kind ?? "organize",
          text: op.text,
          local_time: op.local_time,
          ...(op.day && { day: op.day }),
          ...(op.time && { time: op.time }),
          ...(op.apply && { apply: true }),
          ...(op.reminders && { reminders: op.reminders }),
          state: "waiting",
          error: null,
          suggestions: null,
          chat: op.chat ?? false,
          created_at: now,
          updated_at: now,
        });
        return;
      }
      case "ai_job.retry": {
        const before = this.job(op.id);
        if (before.state === "running") throw new Rejected("conflict", tr("正在整理，请稍后再修改"));
        if (before.state === "waiting") throw new Rejected("conflict", tr("这条请求已在等待整理"));
        const { reminders: _, to_tidy: _toTidy, ...kept } = before;
        const j: AiJob = { ...kept, state: "waiting", error: null, suggestions: null, ...(op.reminders && { reminders: op.reminders }) };
        if (op.text !== undefined) j.text = op.text;
        if (op.folder_id !== undefined) {
          if (op.folder_id) this.folder(op.folder_id);
          j.folder_id = op.folder_id;
        }
        this.updateJob(before, j);
        return;
      }
      case "ai_job.delete": {
        const j = this.job(op.id);
        if (op.if_updated_at !== undefined && op.if_updated_at !== j.updated_at) throw new Rejected("conflict", tr("整理结果已更新"));
        this.deleteJob(j);
        return;
      }
      case "share.add":
      case "share.remove":
      case "share.role":
        throw new Rejected("offline", tr("添加、移除成员和改权限需要联网"));
      case "prefs.set": {
        const was = this.d.prefs;
        if (!was) throw new Rejected("invalid", tr("服务器尚不支持保存此设置"));
        // In the order the server writes them, for `same`.
        const to = <T,>(was: T | undefined, now: T | null | undefined) => (now === undefined || (op.if_unset && was !== undefined) ? was : (now ?? undefined));
        const prefs = {
          language: to(was.language, op.language),
          reminders: to(was.reminders, op.reminders),
          accent: to(was.accent, op.accent),
          theme: to(was.theme, op.theme),
          // One of NextTodo's own themes picked puts it back.
          plugin_theme: op.theme !== undefined && op.plugin_theme === undefined && !op.if_unset ? undefined : to(was.plugin_theme, op.plugin_theme),
          week_start: to(was.week_start, op.week_start),
          time_grid: to(was.time_grid, op.time_grid),
          holiday_region: to(was.holiday_region, op.holiday_region),
          task_colors: to(was.task_colors, op.task_colors),
          countdown_all: to(to(was.countdown_all, op.countdown), op.countdown_all),
          keep_done: to(was.keep_done, op.keep_done),
          keep_chains: to(was.keep_chains, op.keep_chains),
          add_to: to(was.add_to, op.add_to),
          new_tasks: to(was.new_tasks, op.new_tasks),
          root_sort_by: to(was.root_sort_by, op.root_sort_by),
          hidden_from_next: to(was.hidden_from_next, op.hidden_from_next),
          calendar_only_mine: to(was.calendar_only_mine, op.calendar_only_mine),
          tidy_prompts: to(was.tidy_prompts, op.tidy_prompts),
          ai_pictures: to(was.ai_pictures, op.ai_pictures),
          tag_styles: to(was.tag_styles, op.tag_styles),
          filters: to(was.filters, op.filters),
          time_zone: to(was.time_zone, op.time_zone),
          system_language: to(was.system_language, op.system_language),
        } satisfies Record<keyof Prefs, unknown>;
        checkStyles(prefs, "invalid");
        if (!same(was, prefs)) this.push({ kind: "prefs", before: was, after: prefs });
        // Older apps' switches, now the built-in plugins' (docs/design/plugins.md#内置插件).
        const all = (on: boolean): Enabled => (on ? "all" : "none");
        const older: [BuiltIn, Enabled | undefined][] = [
          ["lunar", op.lunar === undefined ? undefined : all(op.lunar !== false)],
          ["holidays", op.holidays === undefined ? undefined : all(op.holidays !== false)],
          ["countdown", op.countdown === true ? "all" : undefined],
        ];
        for (const [b, on] of older) if (on && !(op.if_unset && this.d.plugins.has(b))) this.setPlugin(this.d.plugins.get(b), { id: b, on });
        return;
      }
      case "tag.rename":
        this.retagAll(op.from, op.to);
        return;
      case "tag.delete":
        this.retagAll(op.name, null);
        return;
      case "device.set": {
        const was = this.devices().get(op.id);
        const request = was?.request?.at === op.answered ? undefined : was?.request;
        // As `DeviceApp::said` and `DeviceKind::said`: an older app says only whether it is the desktop app.
        const [app, kind] = [op.app ?? (op.desktop ? "desktop" : "browser"), op.kind ?? "computer"];
        this.setDevice(was, { id: op.id, name: op.name, app, kind, pin: op.pin !== false, ...(was?.alias && { alias: was.alias }), ...(was?.note && { note: was.note }), locked: op.locked, ...(request && { request }) });
        return;
      }
      case "device.request": {
        const was = this.devices().get(op.id);
        if (!was) throw new Rejected("not_found", tr("这台设备已不在列表中"));
        if (was.app !== "browser" && was.app !== "desktop") throw new Rejected("invalid", tr("仅可远程锁定网页和桌面 App"));
        this.setDevice(was, { ...was, request: { lock: op.lock, by: op.by, at: op.at } });
        return;
      }
      case "device.alias": {
        const was = this.devices().get(op.id);
        if (!was) throw new Rejected("not_found", tr("这台设备已不在列表中"));
        const { alias: _, ...own } = was;
        this.setDevice(was, op.alias ? { ...own, alias: op.alias } : own);
        return;
      }
      case "device.note": {
        const was = this.devices().get(op.id);
        if (!was) throw new Rejected("not_found", tr("这台设备已不在列表中"));
        const { note: _, ...rest } = was;
        this.setDevice(was, op.note ? { ...rest, note: op.note } : rest);
        return;
      }
      case "device.remove": {
        const was = this.devices().get(op.id);
        if (was) this.push({ kind: "device", before: was, after: null });
        return;
      }
      case "plugin.enable": {
        const [b, was] = [builtIn(op.plugin), this.d.plugins.get(op.plugin)];
        if (!b && !was) throw new Rejected("not_found", tr("未安装该插件"));
        if (b && BUILT_INS[b].server && op.on !== "all" && op.on !== "none") {
          throw new Rejected("invalid", tr("该插件由服务端运行，仅可在所有设备上启用（all）或停用（none）"));
        }
        const on = this.enabled(op.on);
        if (on !== "none") this.notBlocked(was);
        // Turned on, what it may do is agreed to.
        const package_ = was?.package && on !== "none" ? { ...was.package, unconfirmed: undefined } : was?.package;
        this.setPlugin(was, { ...was, id: op.plugin, on, package: package_ });
        return;
      }
      case "plugin.scope": {
        if (builtIn(op.plugin)) throw new Rejected("invalid", tr("内置插件没有可读写的范围"));
        const was = this.d.plugins.get(op.plugin);
        if (!was) throw new Rejected("not_found", tr("未安装该插件"));
        const { scope: _, ...rest } = was;
        this.setPlugin(was, op.folders ? { ...rest, scope: op.folders } : rest);
        return;
      }
      case "plugin.auto_update": {
        if (builtIn(op.plugin) || op.plugin.startsWith("file/")) throw new Rejected("invalid", tr("只有从 GitHub 安装的插件会自动更新"));
        const was = this.d.plugins.get(op.plugin);
        if (!was) throw new Rejected("not_found", tr("未安装该插件"));
        const { auto_update: _, ...rest } = was;
        this.setPlugin(was, op.on ? rest : { ...rest, auto_update: false });
        return;
      }
      case "plugin.install": {
        // Whether its file is there and is the user's, its id the one its name or where it was downloaded from
        // gives, and the release it is, only the server knows.
        if (builtIn(op.plugin)) throw new Rejected("invalid", tr("内置插件无需安装"));
        const was = this.d.plugins.get(op.plugin);
        const had = was?.package;
        const pending = had?.pending?.file === op.file ? had.pending : undefined;
        const on = op.on !== undefined ? this.enabled(op.on) : (was?.on ?? defaultOn(op.manifest));
        // Turned on, what it may do is agreed to; left off, one imported is still to be.
        const unconfirmed = had?.unconfirmed && on === "none" ? true : undefined;
        const package_: Package =
          had?.file === op.file
            ? { ...had, manifest: op.manifest, size: op.size, unconfirmed }
            : {
                manifest: op.manifest,
                file: op.file,
                size: op.size,
                installed_at: had?.installed_at ?? now,
                updated_at: now,
                generation: had?.generation ?? op.file,
                ...(pending && { release: pending.release }),
                ...(unconfirmed && { unconfirmed }),
                // Not one the blocklist has, which going back would turn on again.
                ...(had && !had.blocked && { previous: this.previous(op.plugin, had) }),
              };
        const after = { id: op.plugin, on, package: package_, ...(was?.scope && { scope: was.scope }), ...(was?.auto_update === false && { auto_update: false }) };
        if (on !== "none") this.notBlocked(after);
        this.setPlugin(was, after);
        return;
      }
      case "plugin.rollback": {
        const was = this.d.plugins.get(op.plugin);
        const had = was?.package;
        if (!was || !had) throw new Rejected("not_found", tr("未安装该插件"));
        const previous = had.previous;
        if (!previous) throw new Rejected("conflict", tr("该插件无可退回的版本"));
        if (op.generation === had.generation) throw new Rejected("invalid", tr("generation 须为新生成的 ID"));
        const data = new Map(Object.entries(previous.data));
        for (const d of [...this.d.pluginData.values()]) {
          if (d.plugin === op.plugin && !data.has(d.key)) this.push({ kind: "plugin_data", before: d, after: null });
        }
        for (const [key, value] of data) {
          const before = this.d.pluginData.get(dataKey(op.plugin, key));
          const after: PluginData = { plugin: op.plugin, key, value };
          if (!same(before, after)) this.push({ kind: "plugin_data", before: before ?? null, after });
        }
        for (const b of [...this.d.badges.values()]) {
          if (b.plugin === op.plugin && !(b.task in previous.badges)) this.push({ kind: "plugin_badge", before: b, after: null });
        }
        for (const [task, badge] of Object.entries(previous.badges)) {
          // On the tasks still there.
          if (!this.d.tasks.has(task)) continue;
          const before = this.d.badges.get(badgeKey(op.plugin, task));
          const after: PluginBadge = { plugin: op.plugin, task, ...badge };
          if (!same(before, after)) this.push({ kind: "plugin_badge", before: before ?? null, after });
        }
        const marks = previous.marks ?? {};
        for (const m of [...this.d.marks.values()]) {
          if (m.plugin === op.plugin && !(m.day in marks)) this.push({ kind: "plugin_mark", before: m, after: null });
        }
        for (const [day, mark] of Object.entries(marks)) {
          const before = this.d.marks.get(markKey(op.plugin, day));
          const after: PluginMark = { plugin: op.plugin, day, ...mark };
          if (!same(before, after)) this.push({ kind: "plugin_mark", before: before ?? null, after });
        }
        const package_: Package = {
          manifest: previous.manifest,
          file: previous.file,
          size: previous.size,
          installed_at: had.installed_at,
          updated_at: now,
          generation: op.generation,
          ...(previous.release && { release: previous.release }),
          ...(had.unconfirmed && { unconfirmed: true }),
          ...(had.pending && { pending: had.pending }),
          ...(had.blocked && { blocked: had.blocked }),
          declined: had.manifest.version,
        };
        this.setPlugin(was, { ...was, package: package_ });
        return;
      }
      case "plugin.remove": {
        if (builtIn(op.plugin)) throw new Rejected("invalid", tr("内置插件不可删除，可停用"));
        for (const b of [...this.d.badges.values()]) if (b.plugin === op.plugin) this.push({ kind: "plugin_badge", before: b, after: null });
        for (const m of [...this.d.marks.values()]) if (m.plugin === op.plugin) this.push({ kind: "plugin_mark", before: m, after: null });
        // Kept from a removal before, the data goes now unless kept again.
        if (!op.keep_data) for (const d of [...this.d.pluginData.values()]) if (d.plugin === op.plugin) this.push({ kind: "plugin_data", before: d, after: null });
        // Its hidden folders go with its data, the others stay as the user's own: as the rules have it, which
        // plugins' folders bar nothing to.
        const unbarred = this.unbarred;
        this.unbarred = true;
        // By ID, as the server goes through them, to name copies alike.
        const theirs = [...this.d.folders.values()].filter((f) => f.plugin?.id === op.plugin && this.ownerIn(f.id) === this.cx.me);
        for (const { id } of theirs.sort((x, y) => cmp(x.id, y.id))) {
          const f = this.d.folders.get(id);
          if (f?.plugin?.access === "hidden") {
            if (!op.keep_data) this.deleteFolder(id);
          } else if (f) {
            this.updateFolder(f, this.disowned(f));
          }
        }
        this.unbarred = unbarred;
        const was = this.d.plugins.get(op.plugin);
        if (was) this.push({ kind: "plugin", before: was, after: null });
        return;
      }
      case "plugin.set": {
        this.installed(op.plugin, op.generation);
        const was = this.d.pluginData.get(dataKey(op.plugin, op.key));
        if (op.value === null) {
          if (was) this.push({ kind: "plugin_data", before: was, after: null });
          return;
        }
        const after: PluginData = { plugin: op.plugin, key: op.key, value: op.value };
        const others = [...this.d.pluginData.values()].filter((d) => d.plugin === op.plugin && d.key !== op.key);
        if (others.reduce((n, d) => n + dataSize(d), dataSize(after)) > PLUGIN_DATA_MAX) {
          throw new Rejected("invalid", tr("插件的数据不可超过 1 MB"));
        }
        if (!same(was, after)) this.push({ kind: "plugin_data", before: was ?? null, after });
        return;
      }
      case "plugin.badge": {
        this.installed(op.plugin, op.generation);
        // Their own, as seeing the task is enough.
        if (!this.d.tasks.has(op.task)) throw new Rejected("not_found", tr("事项不存在"));
        const was = this.d.badges.get(badgeKey(op.plugin, op.task));
        if (!op.badge) {
          if (was) this.push({ kind: "plugin_badge", before: was, after: null });
          return;
        }
        const text = op.badge.text.trim();
        if (!text || [...text].length > 8 || /[\n\r]/.test(text)) throw new Rejected("invalid", tr("小标签的文字应为 1 到 8 个字，仅一行"));
        const { place, rank } = op.badge;
        const after: PluginBadge = { plugin: op.plugin, task: op.task, text, color: op.badge.color, ...(place && { place }), ...(rank !== undefined && { rank }) };
        if (!same(was, after)) this.push({ kind: "plugin_badge", before: was ?? null, after });
        return;
      }
      case "plugin.mark": {
        this.installed(op.plugin, op.generation);
        const was = this.d.marks.get(markKey(op.plugin, op.day));
        if (!op.mark) {
          if (was) this.push({ kind: "plugin_mark", before: was, after: null });
          return;
        }
        const text = op.mark.text.trim();
        if (!text || [...text].length > 4 || /[\n\r]/.test(text)) throw new Rejected("invalid", tr("日历上的标记应为 1 到 4 个字，仅一行"));
        if (!was && [...this.d.marks.values()].filter((m) => m.plugin === op.plugin).length >= MARKS_MAX) {
          throw new Rejected("invalid", tr("每个插件最多标记 2000 天"));
        }
        const after: PluginMark = { plugin: op.plugin, day: op.day, text, color: op.mark.color };
        if (!same(was, after)) this.push({ kind: "plugin_mark", before: was ?? null, after });
        return;
      }
      case "reminder.handle": {
        if (op.until !== undefined && op.until <= op.at) throw new Rejected("invalid", tr("推迟到的时刻要晚于提醒的时刻"));
        const t = this.d.tasks.get(op.task);
        if (!t) throw new Rejected("not_found", tr("事项不存在"));
        // Ended, it has none to handle, nor once reopened.
        if (t.done_at !== null) return;
        const was = this.d.handles.get(op.task);
        const after: ReminderHandle = { task: op.task, at: op.at, ...(op.until !== undefined && { until: op.until }) };
        if (!same(was, after)) this.push({ kind: "reminder_handle", before: was ?? null, after });
        return;
      }
      case "undo": {
        // As `Cx::undo`: a change not by a plugin went into plugins' view-only and hidden folders only as the
        // rules have it, and so does undoing it.
        const unbarred = this.unbarred;
        this.unbarred = this.cx.pluginOf(op.mutation) === null;
        this.undo(op.mutation);
        this.unbarred = unbarred;
        return;
      }
    }
  }

  /** Plugin `id`'s version `k` as it is now, with its data and badges, to go back to. */
  private previous(id: PluginId, k: Package): Previous {
    const data = Object.fromEntries([...this.d.pluginData.values()].filter((d) => d.plugin === id).map((d) => [d.key, d.value]));
    const badges = Object.fromEntries([...this.d.badges.values()].filter((b) => b.plugin === id).map(({ plugin: _, task, ...badge }) => [task, badge]));
    const marks = Object.fromEntries([...this.d.marks.values()].filter((m) => m.plugin === id).map((m) => [m.day, { text: m.text, color: m.color }]));
    return { manifest: k.manifest, file: k.file, size: k.size, ...(k.release && { release: k.release }), data, badges, marks };
  }

  /** Checks that plugin `p` may be turned on: the blocklist has not its version. */
  private notBlocked(p: Plugin | undefined) {
    if (p?.package?.blocked) throw new Rejected("invalid", tr("该插件在停用名单上，无法启用"));
  }

  /** Checks that plugin `id` is installed, its data that of `generation`. */
  private installed(id: PluginId, generation: FileId) {
    const k = this.d.plugins.get(id)?.package;
    if (!k) throw new Rejected("not_found", tr("未安装该插件"));
    if (k.generation !== generation) throw new Rejected("conflict", tr("插件的数据已被替换，本次改动未保存"));
  }

  private setPlugin(was: Plugin | undefined, p: Plugin) {
    if (!same(was, p)) this.push({ kind: "plugin", before: was ?? null, after: p });
  }

  /** `on` as `Enabled` keeps it: the devices listed in order, each once, the user's. */
  private enabled(on: Enabled): Enabled {
    if (!Array.isArray(on)) return on;
    if (on.length === 0) throw new Rejected("invalid", tr("设备 ID 的列表不可为空；不在任何设备上启用时用 none"));
    for (const id of on) {
      if (!this.d.devices?.has(id)) throw new Rejected("not_found", tr("设备 {{id}} 不在设备列表中", { id }));
    }
    return [...new Set(on)].sort();
  }

  private devices() {
    if (!this.d.devices) throw new Rejected("invalid", tr("服务器版本过旧，无法远程锁定"));
    return this.d.devices;
  }

  private setDevice(was: Device | undefined, d: Device) {
    if (!same(was, d)) this.push({ kind: "device", before: was ?? null, after: d });
  }

  /** As in mutate/ops.rs: tag `to` in place of `tag` on the tasks the user may change, or with none
   * taken off; their style follows, and their kept filters when it is renamed. */
  private retagAll(tag: Tag, to: Tag | null) {
    if (to === tag) return;
    for (const t of [...this.d.tasks.values()]) {
      const root = this.root(t.folder_id);
      if (!t.tags?.includes(tag) || (root && this.d.shares.get(root)!.viewers.includes(this.cx.me)) || this.barred(t.folder_id)) continue;
      this.updateTask(t, { ...t, tags: listed(renamed(t.tags, tag, to)) });
    }
    const was = this.d.prefs;
    if (!was) return;
    const prefs = {
      ...was,
      tag_styles: was.tag_styles && renamedStyles(was.tag_styles, tag, to),
      filters: was.filters && to !== null ? was.filters.map((f) => ({ ...f, tags: f.tags && renamed(f.tags, tag, to) })) : was.filters,
    };
    if (!same(was, prefs)) this.push({ kind: "prefs", before: was, after: prefs });
  }

  /** Whether tasks `a` and `b` are in the same place, where they can be linked: both private, or in
   * the same shared folder. */
  private together(a: TaskId, b: TaskId): boolean {
    // As `Space` has it: the same shared folder, and the same plugin's hidden folders or none.
    const at = (t: TaskId) => {
      const f = this.task(t).folder_id;
      const area = this.area(f);
      return [this.root(f), area?.access === "hidden" ? area.id : null];
    };
    return same(at(a), at(b));
  }

  /** The shared folder `f` is in, or is. */
  private root(f: FolderId | null): FolderId | null {
    for (let cur = f; cur !== null; cur = this.d.folders.get(cur)!.parent_id) if (this.d.shares.has(cur)) return cur;
    return null;
  }

  /** Whose folder `f` is: the owner of the shared folder it is in, else the user's. */
  private ownerIn(f: FolderId | null): string {
    const root = this.root(f);
    return (root === null ? undefined : this.d.shares.get(root)?.owner) ?? this.cx.me;
  }

  /** Where what is in folder `f` is, to be changed: not where the user can only view it, which every
   * change of anything finds out by (docs/design/sharing.md). */
  private space(f: FolderId | null): Space {
    const root = this.root(f);
    const share = root ? this.d.shares.get(root)! : undefined;
    if (share?.viewers.includes(this.cx.me)) throw new Rejected("forbidden", tr("只能查看该共享文件夹，不能修改"));
    if (this.barred(f) === "view") throw new Rejected("forbidden", tr("只能查看插件的文件夹，不能修改"));
    const area = this.area(f);
    const hidden = area?.access === "hidden" ? area.id : null;
    return { owner: share?.owner ?? this.cx.me, root, members: share?.members ?? [], viewers: share?.viewers ?? [], hidden };
  }

  private area(f: FolderId | null): PluginFolder | undefined {
    return areaIn(this.d, f);
  }

  /** As `Cx::area_of`: the plugin's fenced folder what is in folder `f`, as it is to be, is in. */
  private areaOf(f: Folder): PluginFolder | undefined {
    return f.parent_id === null ? lockedArea(f) : this.area(f.parent_id);
  }

  /** What the one making the change can't do in folder `f`, another than the plugin whose folder it is:
   * change it, in a view-only one, or see it, in a hidden one. */
  private barred(f: FolderId | null): "view" | "hidden" | undefined {
    if (this.unbarred) return undefined;
    const area = this.area(f);
    return area && area.access !== "edit" && area.id !== this.cx.plugin ? area.access : undefined;
  }

  /** Folder `f` as it comes back, as `Cx::unclaimed` has it: a plugin's, the plugin removed since, as the
   * user's own; but a hidden one. Someone else's, as the server knows their plugins. */
  private unclaimed(f: Folder): Folder {
    if (!f.plugin || f.plugin.access === "hidden" || this.d.plugins.get(f.plugin.id)?.package || this.ownerIn(f.parent_id) !== this.cx.me) return f;
    return this.disowned(f);
  }

  /** As `Cx::disowned`: plugin folder `f` as the user's own, its plugin gone; one out of the folder tree, its
   * name apart from the user's, takes one free among them. */
  private disowned(f: Folder): Folder {
    const { plugin: _, ...own } = f;
    return namedAmong(f) ? { ...own, name: copyName(f.name, (n) => this.nameTaken(own, n)) } : own;
  }

  /** The folders in the subtree rooted at `id`, it first, each before its subfolders. */
  private subtree(id: FolderId): Folder[] {
    const list = [this.d.folders.get(id)!];
    for (let i = 0; i < list.length; i++) for (const f of this.d.folders.values()) if (f.parent_id === list[i].id) list.push(f);
    return list;
  }

  private subtreeTasks(id: FolderId): Task[] {
    const inside = new Set(this.subtree(id).map((f) => f.id));
    return [...this.d.tasks.values()].filter((t) => t.folder_id !== null && inside.has(t.folder_id));
  }

  private folder(id: FolderId): Folder {
    const f = this.d.folders.get(id);
    if (!f || this.barred(id) === "hidden") throw new Rejected("not_found", tr("文件夹不存在"));
    this.space(id);
    return f;
  }

  private task(id: TaskId): Task {
    const t = this.d.tasks.get(id);
    if (!t || this.barred(t.folder_id) === "hidden") throw new Rejected("not_found", tr("事项不存在"));
    this.space(t.folder_id);
    return t;
  }

  private job(id: AiJobId): AiJob {
    const j = this.d.jobs.get(id);
    if (!j) throw new Rejected("not_found", tr("AI 整理请求不存在"));
    return j;
  }

  private attachment(id: AttachmentId): Attachment {
    const a = this.seenAttachment(id);
    if (!a) throw new Rejected("not_found", tr("附件不存在"));
    return a;
  }

  /** What `a` belongs to, which has to be there. */
  private holder(a: Attachment) {
    if (a.task_id !== null) this.task(a.task_id);
    else this.job(a.job_id!);
  }

  private createAttachment(a: Attachment) {
    this.holder(a);
    this.push({ kind: "attachment", before: null, after: a });
  }

  private updateAttachment(before: Attachment, after: Attachment) {
    if (same(before, after)) return;
    this.holder(before);
    if (after.task_id !== before.task_id || after.job_id !== before.job_id) this.holder(after);
    this.push({ kind: "attachment", before, after });
  }

  private deleteAttachment(a: Attachment) {
    this.holder(a);
    this.push({ kind: "attachment", before: a, after: null });
  }

  private deleteJob(j: AiJob) {
    for (const a of [...this.d.attachments.values()]) if (a.job_id === j.id) this.deleteAttachment(a);
    this.push({ kind: "ai_job", before: j, after: null });
  }

  /** Job `j` back as it was, gone since, in its folder if that is still there. */
  private jobBack(j: AiJob) {
    if (j.folder_id !== null && !this.d.folders.has(j.folder_id)) throw new Rejected("not_found", tr("AI 整理请求原所在的文件夹已删除"));
    this.space(j.folder_id);
    this.createJob(was(j, this.cx.now));
  }

  private createJob(j: AiJob) {
    this.jobTarget(j.folder_id);
    this.push({ kind: "ai_job", before: null, after: j });
  }

  private updateJob(before: AiJob, after: AiJob) {
    if (same(before, after)) return;
    if (after.folder_id !== before.folder_id) this.jobTarget(after.folder_id);
    this.push({ kind: "ai_job", before, after: { ...after, updated_at: this.cx.now } });
  }

  /** As `Cx::job_target`: AI's results don't go in a plugin's hidden folder. */
  private jobTarget(f: FolderId | null) {
    if (this.area(f)?.access === "hidden") throw new Rejected("invalid", tr("AI 整理不能用在插件隐藏的文件夹里"));
  }

  private push(e: Effect) {
    this.effects.push(e);
    set(this.d, e, "after");
  }

  /** As `Cx::settle` in mutate/mod.rs: of the tasks due some days after their prerequisites are done that
   * the change concerns, gives those with all of them done the day it was made, and takes that back
   * from those a prerequisite came to hold up in it, but for a repeating one done before, its time come
   * round again (docs/design/dates.md#前置完成后的截止). */
  settle() {
    const local = this.cx.local;
    const concerned = new Set<TaskId>();
    // A prerequisite that came to hold up a task, and the task, as `depKey` has them.
    const held = new Set<string>();
    // Tasks that came to hold up those after them, or stopped.
    const turned: [TaskId, boolean][] = [];
    for (const e of this.effects) {
      if (e.kind === "task" && e.after) {
        if (e.after.due_after) concerned.add(e.after.id);
        const holds = holdsUp(e.after, local);
        if (e.before && holds !== holdsUp(e.before, local)) turned.push([e.after.id, holds]);
      } else if (e.kind === "dependency") {
        const dep = (e.before ?? e.after)!;
        concerned.add(dep.after);
        if (e.after) held.add(depKey(dep.before, dep.after));
      }
    }
    for (const [id, holds] of turned) {
      for (const dep of this.d.deps.values()) {
        if (dep.before !== id) continue;
        concerned.add(dep.after);
        if (holds) held.add(depKey(dep.before, dep.after));
      }
    }
    for (const id of concerned) {
      const t = this.d.tasks.get(id);
      if (!t?.due_after) continue;
      const holding = [...this.d.deps.values()].filter((dep) => dep.after === id && holdsUp(this.d.tasks.get(dep.before)!, local));
      // As the rules have it, in a plugin's view-only folder too.
      const unbarred = this.unbarred;
      this.unbarred = true;
      if (!t.unlocked_on && !holding.length) this.updateTask(t, { ...t, unlocked_on: local.today });
      else if (t.unlocked_on && holding.some((dep) => held.has(depKey(dep.before, id)) && !comesRound(this.d.tasks.get(dep.before)!))) {
        this.updateTask(t, { ...t, unlocked_on: undefined });
      }
      this.unbarred = unbarred;
    }
  }

  /** Whether another folder beside `f`, among the names it is to be unique among, is called `name`. */
  private nameTaken(f: Folder, name: string) {
    return [...this.d.folders.values()].some((o) => {
      // Folders others share are at the top of no tree of the user's.
      const elsewhere = this.d.shares.get(o.id)?.owner !== undefined && this.d.shares.get(o.id)!.owner !== this.cx.me;
      return o.id !== f.id && o.parent_id === f.parent_id && o.name === name && !elsewhere && namedAmong(o) === namedAmong(f);
    });
  }

  private checkName(f: Folder) {
    if (this.nameTaken(f, f.name)) throw new Rejected("conflict", tr("同一层级已有名为“{{name}}”的文件夹", { name: f.name }));
  }

  /** As `Cx::placed`: a plugin's fenced folder at the root, and none in one. */
  private placed(f: Folder) {
    if (!f.plugin || f.parent_id === null) return;
    if (lockedArea(f)) throw atRoot();
    if (this.area(f.parent_id)) throw nested();
  }

  private createFolder(f: Folder) {
    this.placed(f);
    this.space(f.parent_id);
    this.checkName(f);
    this.push({ kind: "folder", before: null, after: f });
  }

  /** Changes a folder. One moved into or out of a shared folder takes along everything in it; its
   * tasks lose the dependencies on what stays behind, and the assignees who can't see them now. */
  private updateFolder(before: Folder, after: Folder) {
    if (same(before, after)) return;
    const from = this.space(before.id);
    const shared = from.root === before.id;
    // Its description and how it lists its tasks are of what is in it, which the members who can edit
    // change too.
    if (shared && from.owner !== this.cx.me && !same({ ...after, description: before.description, sort_by: before.sort_by }, before)) {
      throw new Rejected("forbidden", tr("仅共享人可改名、移动或删除共享的文件夹"));
    }
    let to = from;
    if (after.parent_id !== before.parent_id && after.parent_id !== null) {
      this.folder(after.parent_id);
      for (let cur: FolderId | null = after.parent_id; cur !== null; cur = this.d.folders.get(cur)!.parent_id) {
        if (cur === after.id) throw new Rejected("folder_cycle", tr("文件夹不能移入自身或其子文件夹"));
      }
    }
    if (after.parent_id !== before.parent_id) {
      const there = this.space(after.parent_id);
      if (there.root && this.subtree(before.id).some((f) => this.d.shares.has(f.id))) {
        throw new Rejected("invalid", tr("共享的文件夹不能移入另一个共享的文件夹"));
      }
      this.placed(after);
      stays(this.areaOf(before), this.areaOf(after));
      // A shared folder takes its space along.
      if (!shared) to = there;
    }
    if (after.parent_id !== before.parent_id || after.name !== before.name) this.checkName(after);
    if (from.root !== to.root) {
      this.cutOff(before.id);
      this.carry(before.id, from, to);
    }
    this.push({ kind: "folder", before, after: { ...after, updated_at: this.cx.now } });
  }

  /** Removes the dependencies between the tasks in the subtree rooted at `id` and those outside it. */
  private cutOff(id: FolderId) {
    const inside = new Set(this.subtreeTasks(id).map((t) => t.id));
    for (const dep of [...this.d.deps.values()]) {
      if (inside.has(dep.before) !== inside.has(dep.after)) this.deleteDependency(dep);
    }
  }

  /** Makes the tasks in the subtree rooted at `id`, moved from `from` to `to`, belong there: to `to`'s
   * owner, numbered anew if that is someone else, assigned only to people there. */
  private carry(id: FolderId, from: Space, to: Space) {
    for (const t of this.subtreeTasks(id)) {
      const after = { ...t, assignees: t.assignees.filter((u) => to.root && edits(to, u)) };
      if (to.owner !== from.owner) after.number = 0;
      if (!same(t, after)) this.push({ kind: "task", before: t, after });
    }
  }

  /** Removes everything in the subtree: dependencies, attachments, completion records, tasks, AI jobs, then folders deepest first, so that
   * undo brings it all back in reverse order. Shared folders inside go first. A shared folder stops
   * being shared first, its tasks assigned to nobody before, so that bringing it back shares it again
   * and then assigns them again. */
  private deleteFolder(id: FolderId) {
    this.space(id);
    const share = this.d.shares.get(id);
    if (share) {
      if (share.owner !== this.cx.me) throw new Rejected("forbidden", tr("仅共享人可改名、移动或删除共享的文件夹"));
      for (const t of this.subtreeTasks(id)) if (t.assignees.length) this.push({ kind: "task", before: t, after: { ...t, assignees: [] } });
      this.push({ kind: "share", before: share, after: null });
    } else if (!this.root(id)) {
      for (const f of this.subtree(id)) if (this.d.shares.has(f.id)) this.deleteFolder(f.id);
    }
    const depth = new Map<FolderId, number>([[id, 0]]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const f of this.d.folders.values()) {
        if (!depth.has(f.id) && f.parent_id !== null && depth.has(f.parent_id)) {
          depth.set(f.id, depth.get(f.parent_id)! + 1);
          grew = true;
        }
      }
    }
    const tasks = [...this.d.tasks.values()].filter((t) => t.folder_id !== null && depth.has(t.folder_id));
    const ids = new Set(tasks.map((t) => t.id));
    for (const dep of [...this.d.deps.values()].filter((dep) => ids.has(dep.before) || ids.has(dep.after))) {
      this.push({ kind: "dependency", before: dep, after: null });
    }
    for (const a of [...this.d.attachments.values()].filter((a) => a.task_id !== null && ids.has(a.task_id))) this.deleteAttachment(a);
    for (const c of [...this.d.completions.values()]) if (ids.has(c.task_id)) this.deleteCompletion(c);
    for (const b of [...this.d.badges.values()]) if (ids.has(b.task)) this.push({ kind: "plugin_badge", before: b, after: null });
    for (const h of [...this.d.handles.values()]) if (ids.has(h.task)) this.push({ kind: "reminder_handle", before: h, after: null });
    for (const t of tasks) this.push({ kind: "task", before: t, after: null });
    for (const j of [...this.d.jobs.values()].filter((j) => j.folder_id !== null && depth.has(j.folder_id))) this.deleteJob(j);
    const folders = [...depth].sort((a, b) => b[1] - a[1]).map(([f]) => this.d.folders.get(f)!);
    for (const f of folders) this.push({ kind: "folder", before: f, after: null });
  }

  private createTask(task: Task) {
    const t = dueAfter(task);
    checkTask(t);
    const space = this.space(t.folder_id);
    this.push({ kind: "task", before: null, after: { ...t, assignees: t.assignees.filter((u) => space.root && edits(space, u)) } });
  }

  /** Changes a task. One moved into or out of a shared folder loses its dependencies and the
   * assignees who can't see it now, and belongs to the owner of where it is. */
  private updateTask(before: Task, changed: Task) {
    const given = dueAfter(changed);
    // Paused only while it repeats and is to do (docs/design/repeat.md#暂停), however it came to end.
    const after = given.paused && (given.done_at !== null || !given.due?.repeat) ? { ...given, paused: undefined } : given;
    if (same(before, after)) return;
    checkTask(after);
    if (after.folder_id !== before.folder_id && after.folder_id !== null) this.folder(after.folder_id);
    const [from, to] = [this.space(before.folder_id), this.space(after.folder_id)];
    if (after.folder_id !== before.folder_id) stays(this.area(before.folder_id), this.area(after.folder_id));
    if (from.root !== to.root) {
      for (const dep of [...this.d.deps.values()]) if (dep.before === before.id || dep.after === before.id) this.deleteDependency(dep);
    }
    const t = { ...after, assignees: after.assignees.filter((u) => to.root && edits(to, u)) };
    // The number the new owner gives it, or gives back, comes with the server's copy.
    if (to.owner !== from.owner) t.number = 0;
    this.push({ kind: "task", before, after: { ...t, updated_at: this.cx.now, updated_by: this.cx.me, updated_via: null } });
    // Done, or a time of it done or moved, its reminders seen or put off count no more, nor once it is reopened, nor as
    // the next time's at the same moment (docs/design/dates.md#提醒).
    const movedOn = (before.done_at === null && t.done_at !== null) || !same(occurrence(before), occurrence(t));
    const handled = movedOn && this.d.handles.get(t.id);
    if (handled) this.push({ kind: "reminder_handle", before: handled, after: null });
  }

  private deleteTask(id: TaskId) {
    for (const dep of [...this.d.deps.values()].filter((dep) => dep.before === id || dep.after === id)) {
      this.push({ kind: "dependency", before: dep, after: null });
    }
    for (const a of [...this.d.attachments.values()]) if (a.task_id === id) this.deleteAttachment(a);
    for (const c of [...this.d.completions.values()]) if (c.task_id === id) this.deleteCompletion(c);
    for (const b of [...this.d.badges.values()]) if (b.task === id) this.push({ kind: "plugin_badge", before: b, after: null });
    const handled = this.d.handles.get(id);
    if (handled) this.push({ kind: "reminder_handle", before: handled, after: null });
    this.push({ kind: "task", before: this.task(id), after: null });
  }

  private createDependency(dep: Dependency) {
    const path = this.chain(dep.after, dep.before);
    if (path) {
      const titles = [dep.before, ...path].map((id) => `“${this.task(id).title}”`).join(" → ");
      throw new Rejected("cycle", tr("添加该依赖将形成循环：{{titles}}", { titles }));
    }
    this.push({ kind: "dependency", before: null, after: dep });
  }

  private deleteDependency(dep: Dependency) {
    this.push({ kind: "dependency", before: dep, after: null });
  }

  /** The `again` of a new record of the time task `id` was due on `due`: after those it has. */
  private nextAgain(id: TaskId, due: string) {
    let next = 0;
    for (const c of this.d.completions.values()) if (c.task_id === id && c.due === due) next = Math.max(next, c.again + 1);
    return next;
  }

  /** Records a time its task was done. */
  private recordCompletion(c: Completion) {
    this.task(c.task_id);
    this.push({ kind: "completion", before: null, after: c });
  }

  private deleteCompletion(c: Completion) {
    this.task(c.task_id);
    this.push({ kind: "completion", before: c, after: null });
  }

  /** Shares the user's folder `root` with `user` too, if it can be, checked as `Cx::add_member` does.
   * The first time, its tasks lose their dependencies on those outside it. */
  private addMember(root: FolderId, user: string) {
    const space = this.space(root);
    const area = this.area(root);
    if (area && !showsIn(area, "tree")) throw new Rejected("invalid", tr("插件隐藏或不在文件夹树里显示的文件夹不能共享"));
    if (space.root !== null && space.root !== root) throw new Rejected("invalid", tr("共享的文件夹中的文件夹不能再共享"));
    const share = this.d.shares.get(root);
    if (!share) {
      const { name } = this.d.folders.get(root)!;
      if (this.subtree(root).some((f) => this.d.shares.has(f.id))) throw new Rejected("invalid", tr("“{{name}}”中已有共享的文件夹，不能再共享", { name }));
      const named = (s: Share) => s.owner === this.cx.me && this.d.folders.get(s.folder_id)!.name === name;
      if ([...this.d.shares.values()].some(named)) throw new Rejected("conflict", tr("已共享过名为“{{name}}”的文件夹，请先改名", { name }));
      this.cutOff(root);
    }
    const members = [...(share?.members ?? []), user].sort();
    this.push({ kind: "share", before: share ?? null, after: { folder_id: root, owner: this.cx.me, members, viewers: share?.viewers ?? [] } });
  }

  /** Takes `user` of the user's shared folder `root` off the tasks they were to do, everyone off them
   * when `everyone`. */
  private unassign(root: FolderId, user: string, everyone: boolean) {
    for (const t of this.subtreeTasks(root)) {
      const assignees = t.assignees.filter((u) => !everyone && u !== user);
      if (assignees.length !== t.assignees.length) this.push({ kind: "task", before: t, after: { ...t, assignees } });
    }
  }

  /** Lets `user` change what is in the user's shared folder `root`, or only view it, then off the
   * tasks they were to do. */
  private setRole(root: FolderId, user: string, role: Role) {
    const share = this.d.shares.get(root)!;
    const others = share.viewers.filter((v) => v !== user);
    const viewers = role === "view" ? [...others, user].sort() : others;
    if (role === "view") this.unassign(root, user, false);
    if (viewers.length !== share.viewers.length) this.push({ kind: "share", before: share, after: { ...share, viewers } });
  }

  /** Takes `user` off the user's shared folder `root`, and off the tasks they were to do. Once nobody
   * is left, it is no longer shared, and nobody is assigned anything. */
  private removeMember(root: FolderId, user: string) {
    const share = this.d.shares.get(root)!;
    const last = share.members.length === 1;
    this.unassign(root, user, last);
    const [members, viewers] = [share.members, share.viewers].map((list) => list.filter((m) => m !== user));
    this.push({ kind: "share", before: share, after: last ? null : { ...share, members, viewers } });
  }

  /** A shortest chain of dependencies from `from` to `to`. */
  private chain(from: TaskId, to: TaskId): TaskId[] | undefined {
    const next = new Map<TaskId, TaskId[]>();
    for (const dep of this.d.deps.values()) next.set(dep.before, [...(next.get(dep.before) ?? []), dep.after]);
    const prev = new Map<TaskId, TaskId | null>([[from, null]]);
    const queue = [from];
    for (let i = 0; i < queue.length; i++) {
      if (queue[i] === to) {
        const path = [];
        for (let n: TaskId | null = to; n !== null; n = prev.get(n)!) path.unshift(n);
        return path;
      }
      for (const n of next.get(queue[i]) ?? []) {
        if (!prev.has(n)) {
          prev.set(n, queue[i]);
          queue.push(n);
        }
      }
    }
    return undefined;
  }

  /** How often task `task` was done, as each change since changed it, in order, up to this one so
   * far: `rest`, what came after in mutation `id`, then the mutations after it. */
  private completionsSince(id: MutationId, task: TaskId, rest: Effect[]) {
    return [rest, ...this.cx.effectsAfter(id), this.effects].flatMap((batch) => countChanges(batch, task));
  }

  /** Restores what a mutation changed, newest change first, as the server does: removed entities
   * come back unchanged; changes whose target is already gone or back are skipped; bringing
   * something back into a folder or onto a task that is gone fails. */

  /** As `Cx::visible_task`: task `id`, unless it is gone or in a plugin's hidden folder this change doesn't see;
   * in one the user can only view, turned down. */
  private seenTask(id: TaskId): Task | undefined {
    const t = this.d.tasks.get(id);
    if (!t || this.barred(t.folder_id) === "hidden") return;
    this.space(t.folder_id);
    return t;
  }

  /** As `Cx::visible_folder`: folder `id`, as `seenTask` has tasks. */
  private seenFolder(id: FolderId): Folder | undefined {
    const f = this.d.folders.get(id);
    if (!f || this.barred(id) === "hidden") return;
    this.space(id);
    return f;
  }

  /** As `Cx::visible_attachment`: attachment `id`, as `seenTask` has its task. */
  private seenAttachment(id: AttachmentId): Attachment | undefined {
    const a = this.d.attachments.get(id);
    return a && (a.task_id === null ? this.d.jobs.has(a.job_id!) : this.seenTask(a.task_id)) ? a : undefined;
  }

  private undo(id: MutationId) {
    const effects = this.cx.effectsOf(id);
    if (!effects) throw new Rejected("not_found", tr("待撤销的改动不存在或已过期"));
    const now = this.cx.now;
    // A folder it made goes empty, in turn, freeing its name for one it deleted. Holding what was put
    // in it since, it waits for the end: what it made goes in turn before, what else stays, and the
    // folder with that.
    const ours = new Set(effects.flatMap((e) => (e.kind === "folder" && !e.before ? [e.after!.id] : [])));
    // Nothing in it but folders in `only`, and in them the same: no task, no AI job.
    const onlyFoldersOf = (id: FolderId, only: Set<FolderId>) => {
      const inside = this.subtree(id);
      const ids = new Set(inside.map((f) => f.id));
      return inside.every((f) => only.has(f.id)) && ![...this.d.tasks.values(), ...this.d.jobs.values()].some((x) => x.folder_id !== null && ids.has(x.folder_id));
    };
    const made: FolderId[] = [];
    // The tasks this brings back, or sets back to how often they were done: only their records come
    // back, one back from elsewhere having those it came back with. A deletion took the records out
    // before the task, so going backwards the task comes back first; a count is known up front, as a
    // time done again before a time kept a record each had its earlier record taken out after the
    // count went up.
    const counted = new Set(effects.flatMap((e) => (e.kind === "task" && e.before && e.after && !same(e.before.completions, e.after.completions) ? [e.before.id] : [])));
    // Made by it, a task goes with its records: whatever they are now.
    const madeTasks = new Set(effects.flatMap((e) => (e.kind === "task" && !e.before && e.after ? [e.after.id] : [])));
    const edited = new Set(effects.flatMap((e, i) => {
      const record = completionReplacement(effects[i - 1], e);
      return record ? [record.task_id] : [];
    }));
    let skip: number | undefined;
    // As `Cx::undo`: undone by others than the plugin that made it, what went on in its hidden folders stays.
    const by = this.cx.pluginOf(id);
    const unseen = new Set(by && by.plugin !== this.cx.plugin ? by.hidden : []);
    for (const [i, e] of [...effects.entries()].reverse()) {
      if (i === skip || unseen.has(i)) continue;
      if (e.kind === "folder") {
        if (!e.before) {
          const id = e.after!.id;
          if (this.seenFolder(id)) {
            if (onlyFoldersOf(id, new Set([id]))) this.deleteFolder(id);
            else made.push(id);
          }
        } else if (!e.after) {
          const f = e.before;
          // Its ID taken again by one it made, which still holds what was put in it since.
          if (made.includes(f.id)) throw new Rejected("conflict", tr("文件夹“{{name}}”无法恢复：取代它的文件夹中已加入内容，请先移出", { name: f.name }));
          if (this.d.folders.has(f.id)) continue;
          if (f.parent_id !== null && !this.d.folders.has(f.parent_id)) {
            throw new Rejected("not_found", tr("文件夹“{{name}}”原所在的文件夹已删除", { name: f.name }));
          }
          this.createFolder({ ...this.unclaimed(f), updated_at: now });
        } else {
          const cur = this.seenFolder(e.before.id);
          if (cur) {
            const restored = restore(cur, e.before, e.after, ["parent_id", "name", "sort_key", "sort_by", "color", "icon", "description"]);
            // Where it shows, which its plugin set, while it is as that left it: not one made again with its ID
            // since, nor one whose plugin is gone; a plugin's folder made the user's stays theirs.
            const shown = !!e.before.plugin && !!e.after.plugin && !same(e.before.plugin, e.after.plugin) && same(cur.plugin, e.after.plugin);
            this.updateFolder(cur, shown ? { ...restored, plugin: e.before.plugin } : restored);
          }
        }
      } else if (e.kind === "task") {
        if (!e.before) {
          if (this.seenTask(e.after!.id)) this.deleteTask(e.after!.id);
        } else if (!e.after) {
          const t = e.before;
          if (this.d.tasks.has(t.id)) continue;
          if (t.folder_id !== null && !this.d.folders.has(t.folder_id)) {
            throw new Rejected("not_found", tr("“{{title}}”原所在的文件夹已删除", { title: t.title }));
          }
          counted.add(t.id);
          this.createTask({ ...t, updated_at: now, updated_by: this.cx.me, updated_via: null });
        } else {
          const cur = this.seenTask(e.before.id);
          const fields = ["folder_id", "title", "description", "done_at", "dropped", "paused", "start", "start_time", "start_reminders", "remind_at", "due_after", "unlocked_on", "completions", "sort_key"] as const;
          const { before, after } = e;
          // A date correction may reschedule a repeat even when its summary stays the same.
          const moved = edited.has(before.id) && (!same(before.due, after.due) || before.start !== after.start || before.done_at !== after.done_at);
          if (
            cur &&
            (moved || !same(before.completions, after.completions)) &&
            (!same(cur.completions, after.completions) ||
              !stillLast(before.completions, after.completions, this.completionsSince(id, cur.id, effects.slice(i + 1))))
          ) {
            throw new Rejected("conflict", tr("“{{title}}”此后又完成或撤销过，请先撤销之后的那次", { title: cur.title }));
          }
          if (cur) {
            const restored = restore(cur, e.before, e.after, fields);
            if (before.done_at !== null && after.done_at !== null && before.dropped === after.dropped && cur.done_at !== after.done_at) {
              restored.done_at = cur.done_at;
            }
            restored.start_time = restored.start ? restored.start_time : undefined;
            // A due date `due_after` gave is given again.
            const set = (t: Task) => (t.due_after ? null : t.due);
            const undone: Task = {
              ...restored,
              // A time without its date, which was cleared since, goes too, and reminders by when it can be done
              // from with nothing to go by; so does the day prerequisites were done, without a due date
              // counting from it, and giving up one open since.
              start_reminders: fitStart(restored),
              unlocked_on: restored.due_after ? restored.unlocked_on : undefined,
              dropped: restored.dropped && restored.done_at !== null,
              due: restoreDue(set(cur), set(e.before), set(e.after)),
              assignees: restorePeople(cur.assignees, e.before.assignees, e.after.assignees),
              tags: listed(restoreTags(cur.tags ?? [], e.before.tags ?? [], e.after.tags ?? [])),
            };
            // Set back part by part, the times may no longer fit together (docs/design/history.md).
            try {
              checkTimes(undone);
            } catch (e) {
              throw e instanceof Rejected ? new Rejected("conflict", tr("之后又改了时间，无法撤销")) : e;
            }
            this.updateTask(cur, undone);
          }
        }
      } else if (e.kind === "attachment") {
        if (!e.before) {
          const cur = this.seenAttachment(e.after!.id);
          if (cur) this.deleteAttachment(cur);
        } else if (!e.after) {
          const a = e.before;
          if (this.d.attachments.has(a.id)) continue;
          // Whether its file is still kept, only the server knows.
          if (a.task_id !== null ? !this.d.tasks.has(a.task_id) : !this.d.jobs.has(a.job_id!)) {
            throw new Rejected("not_found", tr("附件“{{name}}”所属的事项已删除", { name: a.name }));
          }
          this.createAttachment(a);
        } else {
          const cur = this.seenAttachment(e.before.id);
          // What it belongs to is one thing, in two fields, as the server has it.
          const moved = e.before.task_id !== e.after.task_id || e.before.job_id !== e.after.job_id;
          const holder = moved ? { task_id: e.before.task_id, job_id: e.before.job_id } : {};
          // The file it had, with what that is; whether it is still kept, only the server knows.
          const file = e.before.file !== e.after.file ? { file: e.before.file, type: e.before.type, size: e.before.size } : {};
          if (cur) this.updateAttachment(cur, { ...restore(cur, e.before, e.after, ["name"]), ...holder, ...file });
        }
      } else if (e.kind === "ai_job") {
        if (!e.before) {
          if (this.d.jobs.has(e.after!.id)) this.deleteJob(this.job(e.after!.id));
        } else if (!e.after) {
          if (!this.d.jobs.has(e.before.id)) this.jobBack(e.before);
        } else if (e.after.state === "failed" && (e.before.to_tidy || e.after.to_tidy) && e.before.folder_id === e.after.folder_id) {
          // Left for tidying with the tasks organizing added, or that undone, failed either way (not a
          // retry): as it was, while as it was left, if brought back since; back if gone, deleted or
          // handed to tidying (docs/ai.md#添加).
          const cur = this.d.jobs.get(e.after.id);
          if (!cur) this.jobBack(e.before);
          else if (same({ ...cur, updated_at: e.after.updated_at }, e.after)) this.updateJob(cur, was(e.before, now));
        }
        // Starting, failing and retrying are the job's own course, not undone.
      } else if (e.kind === "share") {
        const { folder_id, owner } = (e.before ?? e.after)!;
        if (owner !== this.cx.me) throw new Rejected("forbidden", tr("仅共享人可添加、移除成员或修改权限"));
        if (!this.d.folders.has(folder_id)) continue;
        // Those it added go, those it took off come back as they were, and those whose role it changed
        // have it back, as far as nothing has done so since.
        const unshared: Pick<Share, "members" | "viewers"> = { members: [], viewers: [] };
        const [b, a] = [e.before ?? unshared, e.after ?? unshared];
        const share = this.d.shares.get(folder_id);
        const [now, viewing] = [share?.members ?? [], share?.viewers ?? []];
        const role = (u: string): Role => (b.viewers.includes(u) ? "view" : "edit");
        for (const u of a.members.filter((u) => !b.members.includes(u) && now.includes(u))) this.removeMember(folder_id, u);
        for (const u of b.members.filter((u) => !a.members.includes(u) && !now.includes(u))) {
          this.addMember(folder_id, u);
          this.setRole(folder_id, u, role(u));
        }
        for (const u of b.members.filter((u) => a.members.includes(u) && now.includes(u))) {
          const became = a.viewers.includes(u);
          if (b.viewers.includes(u) !== became && viewing.includes(u) === became) this.setRole(folder_id, u, role(u));
        }
        // Names are not undone, nor are settings (docs/ui/settings.md#跟着账号的设置), but for what renaming
        // or deleting a tag changed in the tag styles and kept filters, and dragging the root's tasks in its
        // sort, each as long as it is as it left it.
        // Put back beside those set since, the styles may be too many; the filters are never taken away.
      } else if (e.kind === "prefs") {
        const cur = this.d.prefs;
        if (!cur || !e.before || !e.after) continue;
        const prefs = {
          ...cur,
          tag_styles: putBack(cur.tag_styles, e.before.tag_styles, e.after.tag_styles, (s) => s.name),
          filters: putBack(cur.filters, e.before.filters, e.after.filters, (f) => f.name),
          root_sort_by: cur.root_sort_by === e.after.root_sort_by ? e.before.root_sort_by : cur.root_sort_by,
        };
        checkStyles(prefs, "conflict");
        if (!same(cur, prefs)) this.push({ kind: "prefs", before: cur, after: prefs });
      } else if (e.kind === "person" || e.kind === "device" || e.kind === "plugin" || e.kind === "plugin_data" || e.kind === "plugin_badge" || e.kind === "plugin_mark" || e.kind === "reminder_handle") {
        continue;
      } else if (e.kind === "completion") {
        const cur = this.d.completions.get(completionKey((e.before ?? e.after)!));
        if (!e.before) {
          const added = e.after!;
          const replaced = completionReplacement(effects[i - 1], e);
          if (replaced) skip = i - 1;
          if (cur && this.seenTask(cur.task_id)) {
            if (!madeTasks.has(cur.task_id) && !sameRecord(cur, added)) throw new Rejected("conflict", tr("该完成记录此后又被修改，请先撤销之后的改动"));
            this.deleteCompletion(cur);
            if (replaced) this.recordCompletion(replaced);
          }
        } else if (!cur && counted.has(e.before.task_id) && this.seenTask(e.before.task_id)) this.recordCompletion(e.before);
      } else if (!e.before) {
        const dep = this.d.deps.get(depKey(e.after!.before, e.after!.after));
        if (dep && this.seenTask(dep.before)) this.deleteDependency(dep);
      } else if (!e.after) {
        const dep = e.before;
        if (!this.seenTask(dep.before) || !this.seenTask(dep.after)) {
          throw new Rejected("not_found", tr("待恢复的依赖所关联的事项已删除"));
        }
        // Moved apart since, they can't be linked again.
        if (!this.d.deps.has(depKey(dep.before, dep.after)) && this.together(dep.before, dep.after)) this.createDependency(dep);
      }
    }
    for (const id of made) if (this.d.folders.has(id) && onlyFoldersOf(id, ours)) this.deleteFolder(id);
  }
}

/** `cur` with the people added between `before` and `after` taken off again and those taken off put
 * back, leaving those changed since. */
function restorePeople(cur: string[], before: string[], after: string[]): string[] {
  const kept = cur.filter((u) => !after.includes(u) || before.includes(u));
  return [...new Set([...kept, ...before.filter((u) => !after.includes(u))])].sort();
}

/** As in mutate/check.rs: `tags` with `add` after them and `remove` taken off, each once. */
function retag(tags: Tag[], add: Tag[], remove: Tag[]): Tag[] {
  return [...new Set([...tags, ...add])].filter((t) => !remove.includes(t));
}

/** `tags` with `to` in place of `tag`, or without it, each once. */
function renamed(tags: Tag[], tag: Tag, to: Tag | null): Tag[] {
  return [...new Set(tags.flatMap((t) => (t !== tag ? [t] : to !== null ? [to] : [])))];
}

/** As in mutate/undo.rs: `cur` with a change from `before` to `after` undone, as it was when none
 * changed since. */
function restoreTags(cur: Tag[], before: Tag[], after: Tag[]): Tag[] {
  if (same(cur, after)) return before;
  return [...new Set([...cur.filter((t) => !after.includes(t) || before.includes(t)), ...before.filter((t) => !after.includes(t))])];
}

/** `n` keys in order after everything in `keys`, for things new or moved to the end. */
export function lastKeys(keys: string[], n: number): string[] {
  return generateNKeysBetween(keys.reduce<string | null>((max, k) => (max === null || cmp(k, max) > 0 ? k : max), null), null, n);
}

/** A key after everything in `keys`, for something new at the end. */
export const lastKey = (keys: string[]): string => lastKeys(keys, 1)[0];

const SMALLEST_INTEGER = "A" + "0".repeat(26);

/** A key before `key`, as SortKey::before has it: the library would give the smallest integer, which is
 * no key. */
function keyBefore(key: string): string {
  const less = generateKeyBetween(null, key);
  return less === SMALLEST_INTEGER ? `${less}V` : less;
}

/** `n` keys in order before everything in `keys`, for tasks new at the top. */
function firstKeys(keys: string[], n: number): string[] {
  const first = keys.reduce<string | null>((min, k) => (min === null || cmp(k, min) < 0 ? k : min), null);
  if (first === null) return generateNKeysBetween(null, null, n);
  const made: string[] = [];
  let key = first;
  while (made.length < n) made.unshift((key = keyBefore(key)));
  return made;
}

/** `n` keys in order for tasks new among `keys`: before them or after, as `prefs` have new tasks. */
export const newKeys = (keys: string[], n: number, prefs: Prefs | undefined): string[] =>
  prefs?.new_tasks === "bottom" ? lastKeys(keys, n) : firstKeys(keys, n);

/** `n` keys in order for tasks new in `folder`, before the others there or after them. */
export const newTaskKeys = (board: Board, folder: FolderId | null, n: number): string[] =>
  newKeys(board.contents(folder).map((t) => t.sort_key), n, board.snapshot.prefs);

/** How `effects`, one change, took how often task `id` was done, in order: before each change of it and after. */
function countChanges(effects: Effect[], id: TaskId): [Task["completions"], Task["completions"]][] {
  return effects.flatMap((e): [Task["completions"], Task["completions"]][] =>
    e.kind === "task" && e.before && e.after?.id === id && !same(e.before.completions, e.after.completions) ? [[e.before.completions, e.after.completions]] : [],
  );
}

/** Whether a change that took how often a task was done from `before` to `after` is still the last
 * that counts, as `later`, how changes since took it, have it: each since took back the one before it
 * that still counted, or counted itself (docs/design/history.md). As `still_last` in
 * crates/server/src/mutate/undo.rs; both are checked against fixtures/undo-done.json. */
export function stillLast<T>(before: T, after: T, later: [T, T][]): boolean {
  const counting = stillCounting([[before, after], ...later]);
  return counting.length === 1 && counting[0] === 0;
}

/** Which of `changes`, in order, still count: those no change after took back. */
function stillCounting<T>(changes: [T, T][]): number[] {
  const counting: number[] = [];
  changes.forEach(([b, a], i) => {
    const top = counting.at(-1);
    if (top !== undefined && same(changes[top], [a, b])) counting.pop();
    else counting.push(i);
  });
  return counting;
}

/** The change of `log` (in order, with what each did) whose undoing takes back the last time task `t` was done,
 * as "撤销上一次完成" (docs/ui/dialogs.md) and `completion.undo` do: the last that did it once more and still
 * counts, as undoing checks it, of that task alone, as undoing one of several done together would take back what
 * was done to the others since, too; not one that made the task, undoing which deletes it. Once the task is done
 * for good, only the one that did that: taking back an earlier time would not bring it back to repeating. What of
 * a change undoing it leaves (`unseen`: in another plugin's hidden folders) is no other change. The records it
 * left are as it left them, which `record` gives now: else undoing it fails. */
export function lastDone(
  log: [MutationId, Effect[]][],
  t: Task,
  unseen: (id: MutationId) => number[],
  record: (c: Completion) => Completion | undefined,
): MutationId | undefined {
  if (t.done_at === null ? t.due?.repeat === undefined : t.dropped) return;
  const changes = log.flatMap(([id, effects]) => countChanges(effects, t.id).map((c) => ({ id, effects, c })));
  const last = stillCounting(changes.map(({ c }) => c)).at(-1);
  if (last === undefined) return;
  const { id, effects, c: [was, now] } = changes[last];
  const its = (e: Effect) =>
    (e.kind === "task" && e.before && e.after?.id === t.id) ||
    (e.kind === "completion" && (e.before ?? e.after)!.task_id === t.id) ||
    (e.kind === "reminder_handle" && (e.before ?? e.after)!.task === t.id);
  const left = unseen(id);
  if ((now?.count ?? 0) <= (was?.count ?? 0) || !same(now, t.completions) || !effects.every((e, i) => left.includes(i) || its(e))) return;
  const records = new Map<string, Completion | null>();
  for (const e of effects) if (e.kind === "completion" && (e.before ?? e.after)!.task_id === t.id) records.set(completionKey((e.before ?? e.after)!), e.after);
  if (![...records.values()].every((c) => !c || sameRecord(record(c), c))) return;
  return t.done_at === null || id === doneBy(log, t.id) ? id : undefined;
}

/** The change of `log` that marked task `task` done as it is now, the last of its being done and reopened that
 * still counts: undoing reopening it takes that back, as undoing the last time it was done takes that back, told
 * apart by how often it was done changing with it; changing when it was done changes it with the one that marked
 * it done then. */
function doneBy(log: [MutationId, Effect[]][], task: TaskId): MutationId | undefined {
  const turns: { id: MutationId; was: number | null; now: number | null; counted: boolean }[] = [];
  for (const [id, effects] of log) {
    for (const e of effects) {
      if (e.kind !== "task" || !e.before || e.after?.id !== task) continue;
      const [was, now, counted] = [e.before.done_at, e.after.done_at, !same(e.before.completions, e.after.completions)];
      const top = turns.at(-1);
      if (was !== null && now !== null) {
        if (top?.now === was) top.now = now;
      } else if (was !== now) {
        if (top && top.was === now && top.now === was && top.counted === counted) turns.pop();
        else turns.push({ id, was, now, counted });
      }
    }
  }
  const top = turns.at(-1);
  return top?.was === null ? top.id : undefined;
}

/** Whether record `now` is still as `was`: there, on the same day, deleted or not alike. */
const sameRecord = (now: Completion | undefined, was: Completion) => now?.done === was.done && !now.deleted === !was.deleted;

/** `cur` with the fields that changed from `before` to `after` set back to `before`, so that undoing
 * a change leaves later changes to other fields alone. */
function restore<T extends object>(cur: T, before: T, after: T, fields: readonly (keyof T)[]): T {
  const restored = { ...cur };
  for (const f of fields) if (!same(before[f], after[f])) restored[f] = before[f];
  return restored;
}

/** `cur`'s due date with what changed from `before` to `after` set back, part by part: the date, the
 * time with the reminders, the start of its span with the reminders by it, and the repeat, the day this
 * time was moved from going with the date under the same repeat. Undoing moving a repeating task on so
 * keeps reminders or a repeat changed since, or cleared since with the due date; without a date to go on,
 * the other parts have nothing to come back to. The parts may not fit together, changed since
 * (`checkTimes`). As `restore_due` in Rust. */
function restoreDue(cur: Due | null, before: Due | null, after: Due | null): Due | null {
  if (!before || !after) return same(before, after) ? cur : before;
  const date = before.date !== after.date ? before.date : cur?.date;
  if (!date) return null;
  const at = before.time !== after.time || !same(before.reminders, after.reminders) ? before : cur;
  const from = !same(before.from, after.from) ? before.from : cur?.from;
  const rule = (d: Due | null): Repeat | undefined => {
    if (!d?.repeat) return undefined;
    const { moved_from: _, ...r } = d.repeat;
    return r;
  };
  const moved = (d: Due | null) => [d?.date, d?.repeat?.moved_from];
  const dated = before.date !== after.date;
  // The day it was moved from comes back with its date, or alone unless changed since.
  const back = dated || (!same(moved(before), moved(after)) && same(moved(cur), moved(after)));
  const repeat =
    !same(rule(before), rule(after)) || (back && same(rule(cur), rule(before))) ? before.repeat : dated ? rule(cur) : cur?.repeat;
  return {
    date,
    ...(at?.time && { time: at.time }),
    ...(at?.reminders && { reminders: at.reminders }),
    ...(repeat && { repeat }),
    ...(from && { from }),
  };
}

/** A due date it can repeat from: not after the last day it repeats on, and in the lunar calendar's
 * table for a repeat by it. */
function checkRepeat(title: string, due: Due | null) {
  if (due?.repeat?.until && due.repeat.until < due.date) throw new Rejected("invalid", tr("“{{title}}”的重复到不能早于截止日期", { title }));
  if (due?.repeat?.lunar && !lunarDate(due.date)) throw new Rejected("invalid", tr("“{{title}}”的按农历重复的截止日期应在 1900-01-31 到 2101-01-28 之间", { title }));
}

function checkStyles(prefs: Prefs, code: "invalid" | "conflict") {
  if ((prefs.tag_styles?.length ?? 0) > MAX_TAG_STYLES) throw new Rejected(code, tr("设置中的标签最多 {{MAX_TAG_STYLES}} 个", { MAX_TAG_STYLES }));
}

function checkDoneAt(at: number, now: number) {
  if (at < 0) throw new Rejected("invalid", tr("完成时间不能早于 1970-01-01"));
  if (at > now) throw new Rejected("invalid", tr("完成时间不能晚于当前时间"));
}

const bothDue = () => new Rejected("invalid", tr("due 和 due_after 只能指定一个：截止日期，或前置完成后几天内"));

/** `t` with the due date its `due_after` gives it, when it has that: none while its prerequisites are
 * not all done, then counting from the day they were, or its start if later (docs/design/dates.md#前置完成后的截止). */
export function dueAfter(t: Task): Task {
  if (!t.due_after) return t;
  const on = t.unlocked_on;
  if (!on) return { ...t, due: null };
  const { days, ...timing } = t.due_after;
  return { ...t, due: { date: dueAfterOn(on, t.start, days), ...timing } };
}

/** The due date `days` after `on`, the day the prerequisites were all done, or after `start` if later. */
export const dueAfterOn = (on: string, start: string | null, days: number) => plus(start && start > on ? start : on, days);

/** Reminders by when it can be done from, at `time`, as given, as the server keeps them. */
function byStart(time: string | undefined, given: Remind[]): Remind[] | undefined {
  if (time === undefined && given.some((r) => "before" in r)) throw new Rejected("invalid", tr("提前多久的提醒需要具体的可做时间"));
  return listed(startInOrder(given));
}

/** `t`'s reminders by when it can be done from that still have something to go by: none without that, those
 * so long before only with its time (docs/design/dates.md#提醒). */
const fitStart = (t: Task) => listed((t.start_reminders ?? []).filter((r) => t.start && (t.start_time || "days" in r)));

/** A list as the server has it: none when empty. */
const listed = <T>(l: T[]) => (l.length ? l : undefined);

/** What the server rejects too, so that a change it would refuse isn't applied here meanwhile. */
function checkTask(t: Task) {
  if (t.done_at !== null && t.due?.repeat) throw new Rejected("invalid", (t.dropped ? tr("“{{title}}”已放弃，无法设置重复，请先重新打开", { title: t.title }) : tr("“{{title}}”已完成，无法设置重复，请先重新打开", { title: t.title })));
  checkRepeat(t.title, t.due);
  if ((t.tags?.length ?? 0) > MAX_TAGS) throw new Rejected("invalid", tr("“{{title}}”的标签最多 {{MAX_TAGS}} 个", { title: t.title, MAX_TAGS }));
  const reminders =
    ((t.due_after ?? t.due)?.reminders?.length ?? 0) + (t.due?.from?.reminders?.length ?? 0) + (t.start_reminders?.length ?? 0) + (t.remind_at?.length ?? 0);
  if (reminders > MAX_REMINDERS) throw new Rejected("invalid", tr("“{{title}}”的提醒最多 {{MAX_REMINDERS}} 个", { title: t.title, MAX_REMINDERS }));
  // Some time before needs a time of day to count back from, as `Due` in Rust has it.
  const untimed = (d: { time?: string; reminders?: Remind[] } | undefined) => d && !d.time && d.reminders?.some((r) => "before" in r);
  if (untimed(t.due_after ?? t.due ?? undefined)) throw new Rejected("invalid", tr("提前多久的提醒需要具体的截止时间"));
  if (untimed(t.due?.from)) throw new Rejected("invalid", tr("提前多久的提醒需要具体的开始时间"));
  if (!t.start) {
    if (t.start_time) throw new Rejected("invalid", tr("可做时间要先有日期才能设几点"));
    if (t.start_reminders) throw new Rejected("invalid", tr("按可做时间算的提醒需要先设可做时间"));
  }
  checkTimes(t);
}

/** That `t`'s span starts before it is due, and it has none while due some days after its prerequisites
 * (docs/design/dates.md#时段), and it can be done from no later than it is due, a due date without a time lasting
 * all day (docs/design/dates.md#可做时间). As `check_times` in Rust. */
function checkTimes(t: Task) {
  const from = t.due?.from;
  if (t.due && from) {
    if (t.due_after) throw new Rejected("invalid", tr("前置完成后截止的不能设开始"));
    if (!from.time !== !t.due.time) throw new Rejected("invalid", tr("“{{title}}”：{{problem}}", { title: t.title, problem: tr("开始和截止要么都有几点，要么都只有日期") }));
    if (from.date > t.due.date || (from.date === t.due.date && (from.time ?? "") >= (t.due.time ?? ""))) {
      throw new Rejected("invalid", tr("“{{title}}”：{{problem}}", { title: t.title, problem: tr("开始要早于截止") }));
    }
  }
  if (!t.start) return;
  const late = () => new Rejected("invalid", tr("“{{title}}”的可做时间不能晚于截止", { title: t.title }));
  // Due the day they are done, it may come to be due the day it can be done from (docs/design/dates.md#前置完成后的截止).
  if (t.due_after?.days === 0 && t.due_after.time && t.start_time && t.start_time > t.due_after.time) throw late();
  if (t.due && t.start > t.due.date) throw late();
  if (t.due?.time && t.start_time && t.start === t.due.date && t.start_time > t.due.time) throw late();
}

/** Job `j` as it was before what is undone: what was being organized, failed, as what came of it was
 * thrown away or is undone now; its suggestions to look at, not to be taken again. */
function was(j: AiJob, now: number): AiJob {
  const { apply: _, ...rest } = j.state === "running" ? { ...j, state: "failed" as const, error: "已撤销" } : j;
  return { ...rest, updated_at: now };
}

/** As `put_back` in crates/core/src/model/prefs.rs: `now`, with what a change made of `before` into `after`
 * put back entry by entry, told apart by `key`: each it changed that is still as it left it. One it took
 * away comes back where it was: after the one before it then that is still there, else first. None stand
 * for an empty list. */
function putBack<T>(now: T[] | undefined, before: T[] | undefined, after: T[] | undefined, key: (x: T) => string): T[] | undefined {
  const find = (list: T[] | undefined, k: string) => list?.find((x) => key(x) === k);
  let back = now ?? [];
  for (const k of new Set([...(before ?? []), ...(after ?? [])].map(key))) {
    const [b, a] = [find(before, k), find(after, k)];
    if (same(b, a) || !same(find(now, k), a)) continue;
    if (b === undefined) back = back.filter((x) => key(x) !== k);
    else if (find(back, k)) back = back.map((x) => (key(x) === k ? b : x));
    else {
      const earlier = before!.slice(0, before!.findIndex((x) => key(x) === k)).reverse();
      const at = earlier.map((x) => back.findIndex((y) => key(y) === key(x))).find((i) => i >= 0) ?? -1;
      back = [...back.slice(0, at + 1), b, ...back.slice(at + 1)];
    }
  }
  return same(back, now ?? []) ? now : back;
}

/** The plugin's fenced folder `f` is, or is in, as in store::plugin_area: one at the root
 * (docs/design/plugins/folders.md). */
function areaIn(d: Data, f: FolderId | null): PluginFolder | undefined {
  if (f === null) return undefined;
  let root = d.folders.get(f)!;
  while (root.parent_id !== null) root = d.folders.get(root.parent_id)!;
  return lockedArea(root);
}

/** The plugin's, `f` being its fenced folder. */
function lockedArea(f: Folder): PluginFolder | undefined {
  return f.plugin && fenced(f.plugin) ? f.plugin : undefined;
}

/** As `Cx::stays`: what is in a plugin's fenced folder stays in it, and nothing comes in from outside. */
function stays(was: PluginFolder | undefined, is: PluginFolder | undefined) {
  if (!same(was, is)) throw new Rejected("invalid", tr("不能移进或移出插件 view、hidden 或不在文件夹树里显示的文件夹"));
}

const atRoot = () => new Rejected("invalid", tr("插件 view、hidden 或不在文件夹树里显示的文件夹只能在根目录"));
const nested = () => new Rejected("invalid", tr("插件 view、hidden 或不在文件夹树里显示的文件夹里不能再有插件的文件夹"));
/** As `ops::unowned_show`. */
const unownedShow = () => new Rejected("invalid", tr("只有插件自己的文件夹能设置 show，且只有这个插件能改"));
const hiddenShow = () => new Rejected("invalid", tr("hidden 的文件夹不显示在任何地方，不能设置 show"));

/** As `mutate::hidden`: where in `effects`, made in `d` as it is now, what went on in plugins' hidden folders is,
 * what was deleted known by what they say of it. */
export function hiddenIn(d: Data, effects: Effect[]): number[] {
  const gone = new Map(effects.flatMap((e) => (e.kind === "folder" && e.before && !e.after ? [[e.before.id, e.before]] : [])));
  const tasks = new Map(effects.flatMap((e) => (e.kind === "task" ? [[(e.after ?? e.before)!.id, (e.after ?? e.before)!]] : [])));
  const folder = (f: FolderId | null): boolean => {
    for (let at = f; at !== null; ) {
      const g = gone.get(at);
      if (!g) return areaIn(d, at)?.access === "hidden";
      if (g.plugin?.access === "hidden") return true;
      at = g.parent_id;
    }
    return false;
  };
  const placed = (f: Folder) => f.plugin?.access === "hidden" || folder(f.parent_id);
  const task = (id: TaskId) => {
    const t = tasks.get(id) ?? d.tasks.get(id);
    return t !== undefined && folder(t.folder_id);
  };
  const hidden = (e: Effect): boolean => {
    switch (e.kind) {
      case "folder":
        return e.before && e.after ? placed(e.before) && placed(e.after) : placed((e.before ?? e.after)!);
      case "task":
        return e.before && e.after ? folder(e.before.folder_id) && folder(e.after.folder_id) : folder((e.before ?? e.after)!.folder_id);
      case "dependency":
        return task((e.before ?? e.after)!.before) && task((e.before ?? e.after)!.after);
      case "completion":
        return task((e.before ?? e.after)!.task_id);
      case "attachment": {
        const a = (e.after ?? e.before)!;
        return a.task_id !== null && task(a.task_id);
      }
      case "plugin_badge":
      case "reminder_handle":
        return task((e.after ?? e.before)!.task);
      default:
        return false;
    }
  };
  return effects.flatMap((e, i) => (hidden(e) ? [i] : []));
}

/** Equal as data: entities and their fields are plain JSON, their keys in whatever order they were given, as the
 * server compares them. */
export function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a, sorted) === JSON.stringify(b, sorted);
}

const sorted = (_: string, v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => cmp(x, y))) : v);
