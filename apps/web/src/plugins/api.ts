// What a plugin sees of NextTodo: the global `nt` in its frames (docs/design/plugins.md#运行). Promised to
// plugins as it is, within a major version of the API only added to; published with the entities' types
// as @nexttodo/plugin (packages/plugin).

import type { BadgeColor } from "../api/types/BadgeColor.js";
import type { Completion } from "../api/types/Completion.js";
import type { Dependency } from "../api/types/Dependency.js";
import type { Due } from "../api/types/Due.js";
import type { Folder } from "../api/types/Folder.js";
import type { FolderId } from "../api/types/FolderId.js";
import type { Op } from "../api/types/Op.js";
import type { Person } from "../api/types/Person.js";
import type { Share } from "../api/types/Share.js";
import type { Task } from "../api/types/Task.js";
import type { TaskId } from "../api/types/TaskId.js";
import type { User } from "../api/types/User.js";

/** The version of the API this NextTodo has: `api` in plugin.json asks for one of its major version up
 * to it. */
export const API_VERSION = "1.0";

/** Where a frame of a plugin shows (docs/design/plugins.md#扩展点). */
export type Place = "page" | "view" | "panel" | "menu" | "settings" | "background";

/** What a task is, as the lists show it (docs/design.md#派生状态). */
export type Status = "ready" | "waiting" | "paused" | "done" | "dropped";

export interface Context {
  place: Place;
  /** The page's, view's, panel's or menu item's id in plugin.json; none for the settings and background. */
  id?: string;
  /** The task of a detail panel or a task's menu item. */
  task?: TaskId;
  /** The folder of a folder view or a folder's menu item. */
  folder?: FolderId;
  /** The user signed in. */
  user: string;
  language: "zh" | "en";
  theme: { base: "default" | "plain" | "paper" | "glass"; dark: boolean };
  /** As the app's own: narrow on phones and narrow windows. */
  layout: "narrow" | "wide";
  /** What this device can do. */
  can: { notify: boolean };
}

export interface Data {
  user: User;
  folders: Folder[];
  /** With their status, as the lists have it. */
  tasks: (Task & { status: Status })[];
  dependencies: Dependency[];
  completions: Completion[];
  shares: Share[];
  people: Person[];
}

/** What plugins with `write` may change (docs/design/plugins.md#权限). */
export type PluginOp = Extract<Op, { op: `folder.${string}` | `task.${string}` | `dep.${string}` | `tag.${string}` | "completion.update" }>;

/** A badge on a task's row and in its details: drawn by NextTodo, the text at most 8 characters. */
export interface Badge {
  text: string;
  color: BadgeColor;
}

export interface Notification {
  /** The plugin's own, to cancel it by; scheduling it again moves it. */
  id: string;
  /** When, in milliseconds since 1970. */
  at: number;
  title: string;
  body?: string;
}

/** Why a call failed: what it was not allowed, an id it did not know, too many writes, or what this
 * device can't do. */
export type ErrorCode = "forbidden" | "invalid" | "not_found" | "conflict" | "too_fast" | "unsupported" | "failed";

/** Thrown by calls that fail. */
export interface NtError extends Error {
  code: ErrorCode;
}

/** JSON, as a plugin's data is kept. */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export interface Events {
  /** The context changed; the background hears it too. */
  context: Context;
  /** The data it can read changed, from anywhere: with `read` any of it, without its own; only frames on show
   * hear it, to draw again. */
  data: undefined;
  /** Done in this device's interface while the plugin runs; with `read`. */
  "task.created": Task;
  "task.completed": Task;
  "task.updated": Task;
  "task.deleted": Task;
}

export interface Nt {
  readonly context: Context;
  on<E extends keyof Events>(event: E, listener: (value: Events[E]) => void): () => void;
  /** The copy on this device; with `read`. */
  data(): Promise<Data>;
  /** Made together, one step to undo; with `write`. */
  apply(ops: PluginOp[]): Promise<void>;
  /** A new id for what `apply` creates: a UUIDv7, the only kind the server takes. */
  id(): string;
  /** The plugin's own data, up to 1 MB, on all the user's devices. */
  storage: {
    get(key: string): Promise<NonNullable<Json> | undefined>;
    /** Not `null`: `remove` takes a key away. */
    set(key: string, value: NonNullable<Json>): Promise<void>;
    remove(key: string): Promise<void>;
    keys(): Promise<string[]>;
  };
  badges: {
    /** One per task and plugin; null takes it off. */
    set(task: TaskId, badge: Badge | null): Promise<void>;
    /** Several tasks' at once, a single write. */
    set(badges: Record<TaskId, Badge | null>): Promise<void>;
    /** Those it has on the tasks the user sees. */
    list(): Promise<{ task: TaskId; badge: Badge }[]>;
  };
  /** With `notify`, where `context.can.notify`. */
  notify: {
    schedule(n: Notification): Promise<void>;
    cancel(id: string): Promise<void>;
  };
  ui: {
    /** Opens a task's details or a folder in NextTodo. */
    open(id: TaskId | FolderId): Promise<void>;
    toast(text: string): Promise<void>;
    confirm(text: string): Promise<boolean>;
    pickTask(): Promise<TaskId | null>;
    pickFolder(): Promise<FolderId | null>;
    /** A day, `YYYY-MM-DD`. */
    pickDate(): Promise<string | null>;
    /** One of `options`, the `value` of the one chosen, from NextTodo's dropdown menu under element `at`;
     * `value` is ticked. `null` when none is. */
    choose(options: { value: string; label: string }[], how: { at: Element; value?: string }): Promise<string | null>;
    /** In the system's browser. */
    openUrl(url: string): Promise<void>;
    /** Closes the dialog the plugin is in. */
    close(): Promise<void>;
  };
  /** As NextTodo writes them, in the interface's language. */
  format: {
    /** `YYYY-MM-DD`, as “11月27日”. */
    date(date: string): Promise<string>;
    /** As a task's row writes its due date, “11月27日截止” or, `countdown`, “还剩 5 天”. */
    due(due: Due, countdown?: boolean): Promise<string>;
    /** Markdown, a description say, as NextTodo shows it: HTML with no script in it, for `<nt-markdown>`. */
    markdown(text: string): Promise<string>;
  };
}
