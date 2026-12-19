// Where plugins are turned on (docs/design/plugins.md#启用和设备), as crates/core/src/model/plugin.rs has it, and what each sees and changes of the user's todos.

import type { AttachmentId } from "../api/types/AttachmentId";
import type { BuiltIn } from "../api/types/BuiltIn";
import type { Device } from "../api/types/Device";
import type { DeviceId } from "../api/types/DeviceId";
import type { DeviceKind } from "../api/types/DeviceKind";
import type { Enabled } from "../api/types/Enabled";
import type { Effect } from "../api/types/Effect";
import type { EnabledKind } from "../api/types/EnabledKind";
import type { Manifest } from "../api/types/Manifest";
import type { Plugin } from "../api/types/Plugin";
import type { Folder } from "../api/types/Folder";
import type { FolderId } from "../api/types/FolderId";
import type { Op } from "../api/types/Op";
import type { PluginFolder } from "../api/types/PluginFolder";
import type { PluginId } from "../api/types/PluginId";
import type { Show } from "../api/types/Show";
import type { TaskId } from "../api/types/TaskId";
import type { Base } from "./apply";

/** The places a plugin's folder may show in, in the order `Show` has them. */
const PLACES: Show[] = ["tree", "next", "calendar", "reminders"];

/** `show` as the server keeps it: each place once, in order. */
export const placesIn = (show: Show[]): Show[] => PLACES.filter((p) => show.includes(p));

/** As `PluginFolder::shows`: whether what is in plugin folder `p` shows in `place`; in a hidden one, nowhere. */
export const showsIn = (p: PluginFolder, place: Show) => p.access !== "hidden" && (p.show?.includes(place) ?? true);

/** As `PluginFolder::fenced`: whether `p` stays at the root, nothing moved in or out and no plugin's folder in it. */
export const fenced = (p: PluginFolder) => p.access !== "edit" || !showsIn(p, "tree");

/** Whether `f` is a plugin's folder kept out of the folder tree. */
export const outOfTree = (f: Folder) => !!f.plugin && !showsIn(f.plugin, "tree");

/** As `Folder::named_among`: the plugin among whose folders `f`'s name is to be unique, "" for the user's. */
export const namedAmong = (f: Folder) => (f.plugin && !showsIn(f.plugin, "tree") ? f.plugin.id : "");

/** Where each built-in plugin is on until the user says otherwise, as `BuiltIn::default_on`; those the
 * server runs are on for all devices or none (`BuiltIn::on_server`). In the order the 插件 page lists them. */
export const BUILT_INS: Record<BuiltIn, { on: Enabled; server?: true }> = {
  calendar: { on: "all" },
  lunar: { on: "all" },
  holidays: { on: "all" },
  countdown: { on: "none" },
  ai: { on: "all" },
  daily_summary: { on: "none" },
  attachments: { on: "all" },
  recap: { on: "none" },
  ical: { on: "all", server: true },
  push: { on: "all", server: true },
};

/** Where a plugin is turned on once installed, unless said, as `Manifest::default_on`: on the devices it is
 * made for; nowhere when it should be on one alone, not knowing which. */
export function defaultOn(m: Manifest): EnabledKind {
  if (m.one_device) return "none";
  const [phone, computer] = [m.screens.includes("phone"), m.screens.includes("computer")];
  return phone && !computer ? "phones" : computer && !phone ? "computers" : "all";
}

export const builtIn = (id: PluginId): BuiltIn | undefined => (Object.hasOwn(BUILT_INS, id) ? (id as BuiltIn) : undefined);

/** Where built-in plugin `b` is turned on, of the user's `plugins`. */
export const builtInOn = (plugins: readonly Plugin[], b: BuiltIn): Enabled => plugins.find((p) => p.id === b)?.on ?? BUILT_INS[b].on;

/** How a plugin is turned on: where; whether the server runs it, for all devices or none; whether, turned on
 * from nowhere, it goes on the one turning it on alone. */
export interface Enabling {
  on: Enabled;
  server?: boolean;
  single?: boolean;
}

/** How plugin `id`, built in or one of the user's `plugins`, is turned on. */
export function enabling(plugins: readonly Plugin[], id: PluginId): Enabling {
  const b = builtIn(id);
  if (b) return { on: builtInOn(plugins, b), server: BUILT_INS[b].server, single: b === "daily_summary" };
  const p = plugins.find((p) => p.id === id);
  return { on: p?.on ?? "none", single: p?.package?.manifest.one_device };
}

/** Whether `on` takes in device `id`, a `kind`. */
export function covers(on: Enabled, id: DeviceId, kind: DeviceKind): boolean {
  if (Array.isArray(on)) return on.includes(id);
  return on === "all" || (on === "phones" && kind === "phone") || (on === "computers" && kind === "computer");
}

/** Where a plugin, turned on as `e` says, is on once turned on (`here`) or off on device `me`, a `kind`, of the
 * user's `devices` (docs/ui/settings.md#插件): there too, or not, the others as they were; all devices once it
 * is on every one. */
export function turned({ on, server, single }: Enabling, me: DeviceId, kind: DeviceKind, devices: readonly Device[], here: boolean): Enabled {
  if (server) return here ? "all" : "none";
  if (covers(on, me, kind) === here) return on;
  if (here && on === "none") return single ? [me] : "all";
  const others = devices.filter((d) => d.id !== me && covers(on, d.id, d.kind)).map((d) => d.id);
  const ids = here ? [...others, me] : others;
  if (!ids.length) return "none";
  return here && devices.every((d) => ids.includes(d.id)) ? "all" : ids.sort();
}

/** Folders `roots` and all in them, of `folders`. */
function below(folders: readonly { id: FolderId; parent_id: FolderId | null }[], roots: readonly FolderId[]) {
  const children = new Map<FolderId | null, FolderId[]>();
  for (const f of folders) {
    const siblings = children.get(f.parent_id);
    if (siblings) siblings.push(f.id);
    else children.set(f.parent_id, [f.id]);
  }
  const all = new Set(roots);
  for (const id of all) for (const child of children.get(id) ?? []) all.add(child);
  return all;
}

/** Whether plugin `p` may read what is not in its own folders: `write` lets it read too. */
export const reads = (p: Plugin) => !!p.package?.manifest.permissions?.some((x) => x === "read" || x === "write");

/** What plugin `plugin` sees of `s`: its own folders and all in them, and with `read` all the rest but
 * other plugins' hidden folders (docs/design/plugins/folders.md), or only folders `scope` and all in them
 * (docs/design/plugins/permissions.md). */
export function seenBy<S extends Base>(s: S, plugin: PluginId, read: boolean, scope?: readonly FolderId[]): S {
  const theirs = below(s.folders, s.folders.filter((f) => f.plugin?.access === "hidden" && f.plugin.id !== plugin).map((f) => f.id));
  const own = below(s.folders, s.folders.filter((f) => f.plugin?.id === plugin).map((f) => f.id));
  const given = scope && below(s.folders, scope);
  const kept = (f: FolderId | null) =>
    f === null ? read && !given : !theirs.has(f) && (own.has(f) || (read && (!given || given.has(f))));
  const tasks = new Set(s.tasks.filter((t) => kept(t.folder_id)).map((t) => t.id));
  const shares = s.shares.filter((sh) => kept(sh.folder_id));
  return {
    ...s,
    folders: s.folders.filter((f) => kept(f.id)),
    tasks: s.tasks.filter((t) => tasks.has(t.id)),
    dependencies: s.dependencies.filter((d) => tasks.has(d.before) && tasks.has(d.after)),
    completions: s.completions.filter((c) => tasks.has(c.task_id)),
    attachments: s.attachments.filter((a) => a.task_id !== null && tasks.has(a.task_id)),
    plugin_badges: s.plugin_badges.filter((b) => tasks.has(b.task)),
    reminder_handles: s.reminder_handles.filter((h) => tasks.has(h.task)),
    ai_jobs: s.ai_jobs.filter((j) => kept(j.folder_id)),
    shares,
    people: read && !given ? s.people : s.people.filter((p) => shares.some((sh) => sh.owner === p.id || sh.members.includes(p.id))),
  };
}

/** Whether plugin `p` reads a folder and what is in it as far as its scope goes: anywhere without one, else in the
 * folders chosen and its own, not at the top (docs/design/plugins/permissions.md). */
export function reach(s: Base, p: Plugin): (f: FolderId | null) => boolean {
  if (!p.scope) return () => true;
  const folders = below(s.folders, [...p.scope, ...s.folders.filter((x) => x.plugin?.id === p.id).map((x) => x.id)]);
  return (f) => f !== null && folders.has(f);
}

/** For each of `changes`, heard together, the tasks and folders it changed of those plugin `plugin` read just before
 * them or reads after, `before` and `after` the data then and now: by its permissions and scope then and now, nothing
 * while it is not installed. Not what it could read only on the way. */
export function touched(changes: readonly (readonly Effect[])[], before: Base, after: Base, plugin: PluginId): { tasks: TaskId[]; folders: FolderId[] }[] {
  const [tasks, folders] = [new Set<TaskId>(), new Set<FolderId>()];
  for (const s of [before, after]) {
    const p = s.plugins.find((p) => p.id === plugin);
    if (!p) continue;
    const seen = seenBy(s, plugin, reads(p), p.scope);
    for (const t of seen.tasks) tasks.add(t.id);
    for (const f of seen.folders) folders.add(f.id);
  }
  return changes.map((effects) => {
    const [t, f] = [new Set<TaskId>(), new Set<FolderId>()];
    const task = (id: TaskId | null | undefined) => id && tasks.has(id) && t.add(id);
    for (const e of effects) {
      if (e.kind === "task") task((e.after ?? e.before)!.id);
      else if (e.kind === "folder" || e.kind === "share") {
        const id = e.kind === "folder" ? (e.after ?? e.before)!.id : (e.after ?? e.before)!.folder_id;
        if (folders.has(id)) f.add(id);
      } else if (e.kind === "completion" || e.kind === "attachment") for (const x of [e.before, e.after]) task(x?.task_id);
      else if (e.kind === "dependency") for (const id of [(e.after ?? e.before)!.before, (e.after ?? e.before)!.after]) task(id);
    }
    return { tasks: [...t], folders: [...f] };
  });
}

/** Whether `ops` change nothing but plugin `plugin`'s own folders, which it may without `write`
 * (docs/design/plugins/folders.md), and folders `also`, which its scope gives it; and what is in them and the
 * attachments of their tasks; and the settings, which are in none. Not sharing, which a plugin with a scope can't
 * manage. Folders it makes its own on the way count. */
export function within(ops: readonly Op[], s: Base, plugin: PluginId, also: readonly FolderId[] = []): boolean {
  const parent = new Map(s.folders.map((f) => [f.id, f.parent_id]));
  const own = new Set([...s.folders.filter((f) => f.plugin?.id === plugin).map((f) => f.id), ...also]);
  const folderOf = new Map(s.tasks.map((t) => [t.id, t.folder_id]));
  // Up the folders as the ops leave them, which may go round, the ops not yet checked.
  const ownFolder = (f: FolderId | null | undefined) => {
    const passed = new Set<FolderId>();
    for (let cur = f ?? null; cur !== null && !passed.has(cur); cur = parent.get(cur) ?? null) {
      if (own.has(cur)) return true;
      passed.add(cur);
    }
    return false;
  };
  const ownTask = (t: TaskId) => folderOf.has(t) && ownFolder(folderOf.get(t));
  const taskOf = new Map(s.attachments.map((a) => [a.id, a.task_id]));
  const ownAttachment = (a: AttachmentId) => {
    const t = taskOf.get(a);
    return !!t && ownTask(t);
  };
  return ops.every((op) => {
    switch (op.op) {
      case "folder.create": {
        const ok = (op.parent_id ?? null) === null ? op.access !== undefined : ownFolder(op.parent_id);
        parent.set(op.id, op.parent_id ?? null);
        if (ok && op.access) own.add(op.id);
        return ok;
      }
      case "folder.update":
        return ownFolder(op.id) && (op.parent_id === undefined || ownFolder(op.parent_id) || (op.parent_id === null && own.has(op.id) && !also.includes(op.id)));
      case "folder.delete":
        return ownFolder(op.id);
      case "task.create":
        folderOf.set(op.id, op.folder_id ?? null);
        return ownFolder(op.folder_id);
      case "task.update":
        return ownTask(op.id) && (op.folder_id === undefined || ownFolder(op.folder_id));
      case "task.drop":
      case "task.delete":
        return ownTask(op.id);
      case "completion.update":
      case "completion.delete":
      case "completion.restore":
        return ownTask(op.task_id);
      case "dep.add":
      case "dep.remove":
        return ownTask(op.before) && ownTask(op.after);
      case "attachment.update":
        return ownAttachment(op.id) && (op.task_id === undefined || ownTask(op.task_id));
      case "attachment.delete":
        return ownAttachment(op.id);
      case "prefs.set":
        return true;
      default:
        return false;
    }
  });
}
