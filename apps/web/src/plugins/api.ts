// What a plugin sees of NextTodo: the global `nt` in its frames (docs/design/plugins/runtime.md). Promised to
// plugins as it is, within a major version of the API only added to; published with the entities' types
// as @nexttodo/plugin (packages/plugin).

import type { AiAnswer } from "../api/types/AiAnswer.js";
import type { AiJob } from "../api/types/AiJob.js";
import type { AiSaid } from "../api/types/AiSaid.js";
import type { AiThinking } from "../api/types/AiThinking.js";
import type { Attachment } from "../api/types/Attachment.js";
import type { AttachmentId } from "../api/types/AttachmentId.js";
import type { BadgeColor } from "../api/types/BadgeColor.js";
import type { BadgePlace } from "../api/types/BadgePlace.js";
import type { Completion } from "../api/types/Completion.js";
import type { Dependency } from "../api/types/Dependency.js";
import type { Due } from "../api/types/Due.js";
import type { Folder } from "../api/types/Folder.js";
import type { FolderColor } from "../api/types/FolderColor.js";
import type { FolderIcon } from "../api/types/FolderIcon.js";
import type { FolderId } from "../api/types/FolderId.js";
import type { LogBatch } from "../api/types/LogBatch.js";
import type { Op } from "../api/types/Op.js";
import type { Person } from "../api/types/Person.js";
import type { PluginId } from "../api/types/PluginId.js";
import type { Prefs } from "../api/types/Prefs.js";
import type { Repeat } from "../api/types/Repeat.js";
import type { Share } from "../api/types/Share.js";
import type { Task } from "../api/types/Task.js";
import type { TaskId } from "../api/types/TaskId.js";
import type { Theme } from "../api/types/Theme.js";
import type { User } from "../api/types/User.js";

/** Where a site a plugin signs in on sends the user back to, which the plugin registers with it: the website's page that
 * hands the result to NextTodo (docs/design/plugins/runtime.md#登录别的网站). */
export const AUTH_REDIRECT = "https://juniexd.github.io/NextTodo/oauth/";

/** Where a frame of a plugin shows (docs/design/plugins.md#扩展点); `dialog` since 1.2. */
export type Place = "page" | "view" | "panel" | "menu" | "dialog" | "settings" | "background";

/** What a task is, as the lists show it (docs/design.md#派生状态). */
export type Status = "ready" | "waiting" | "paused" | "done" | "dropped";

export interface Context {
  /** This plugin's id: `owner/repo` installed from GitHub; from a file, `file/` and its English name in lowercase
   * letters, digits and hyphens. Its own folders have it (docs/design/plugins/folders.md). Since 1.1. */
  plugin: PluginId;
  place: Place;
  /** The page's, view's, panel's, menu item's or dialog's id in plugin.json; none for the settings and background. */
  id?: string;
  /** The task of a detail panel or a task's menu item, and of a dialog one of them opened. */
  task?: TaskId;
  /** The folder of a folder view or a folder's menu item, and of a dialog one of them opened. */
  folder?: FolderId;
  /** What a dialog was opened with, `nt.ui.dialog`'s `args`. Since 1.2. */
  args?: Json;
  /** The user signed in. */
  user: string;
  language: "zh" | "en";
  /** The theme NextTodo is in, the base of a plugin's; whose controls, and as whose dialogs and menus move (since
   * 1.3), which a plugin's theme can take from another. */
  theme: { base: Theme; controls: Theme; motion: Theme; dark: boolean };
  /** As the app's own: narrow on phones and narrow windows. */
  layout: "narrow" | "wide";
  /** What this device can do (docs/design/plugins/runtime.md#这台设备); all but `notify` since 1.2, `location` since 1.3.
   * `notifyActions`, whether its notifications show their buttons; `notifyWindow`, whether one can open the main
   * window (`Notification.window`). */
  can: { notify: boolean; notifyActions: boolean; notifyWindow: boolean; paste: boolean; share: boolean; vibrate: boolean; keepAwake: boolean; location: boolean };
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
  /** Of the tasks it has, without their files, which `nt.files.read` reads. Since 1.2. */
  attachments: Attachment[];
  /** The account's settings, those set (docs/api.md#跟着账号的设置); with `read`. Since 1.2. */
  prefs?: Prefs;
  /** The plugins built in and installed; with `read`. Since 1.2. */
  plugins?: InstalledPlugin[];
  /** AI organizing's jobs, with `read` and no scope. Since 1.2. */
  ai_jobs?: AiJob[];
}

export interface InstalledPlugin {
  id: PluginId;
  /** In the interface's language. */
  name: string;
  /** An installed one's; none for one built in. */
  version?: string;
  /** Whether it is on on this device. */
  on: boolean;
}

/** What a change did to what a plugin can read: the tasks and folders it changed, and who made it, the user on one of
 * their devices, one of their agents, or another member of a shared folder. */
export interface Changed {
  tasks: TaskId[];
  folders: FolderId[];
  by: "user" | "agent" | "member";
}

/** What a day is: in the lunar calendar, its festival and solar term, and in the region the settings name a day off or
 * a working day made up for one. Each as far as the tables go. */
export interface CalendarDay {
  lunar?: { month: number; day: number; leap: boolean; text: string };
  festival?: string;
  solarTerm?: string;
  holiday?: "off" | "work";
  /** The day off's name, outside mainland China, where `festival` names those. */
  holidayName?: string;
}

/** What plugins may hand `nt.apply`, each with the permission it needs (docs/design/plugins/permissions.md): with `write` the
 * tasks, folders, dependencies, tags and times done, which in its own folders need none; since 1.2, with `attach` the
 * attachments, with `settings` the account's settings, with `share` the sharing, sent to the server at once, and with `ai`,
 * which needs `write` too, AI organizing. */
export type PluginOp = Extract<
  Op,
  {
    op:
      | `folder.${string}`
      | `task.${string}`
      | `dep.${string}`
      | `tag.${string}`
      | `completion.${string}`
      | "attachment.update"
      | "attachment.delete"
      | "prefs.set"
      | `share.${string}`
      | `ai_job.${string}`;
  }
>;

/** A mark on a day in the calendar's month: drawn by NextTodo under the date, the text at most 4 characters. */
export interface Mark {
  text: string;
  color: BadgeColor;
}

/** A badge on a task's row and in its details: drawn by NextTodo, the text at most 8 characters. On the row it goes with
 * the tags, under the title, where it is left out when there is no room; with `place: "title"`, right after the title,
 * which is cut short first, the badges taking up to half the row. */
export interface Badge {
  text: string;
  color: BadgeColor;
  place?: BadgePlace;
  /** What the task sorts by where the user lists a folder by this plugin's badges, the smallest first; an integer. */
  rank?: number;
}

export interface Notification {
  /** The plugin's own, to cancel it by; scheduling it again moves it. */
  id: string;
  /** When, in milliseconds since 1970. */
  at: number;
  title: string;
  body?: string;
  /** Two at most, where `context.can.notifyActions`; tapping one, the background hears `notification`. Since 1.2. */
  actions?: NotificationAction[];
  /** `false`: a notification only, not on the reminder card where the user has pop-up reminders on, for what can
   * wait, as "sync done". Since 1.2. */
  card?: boolean;
  /** `true`: as it comes, the main window also comes up in front of the other windows, without the focus, on the
   * plugin's page, where `context.can.notifyWindow`: not when it comes a minute or more late, as after the computer
   * slept, nor while the user is in NextTodo already; on the page it is on where something is typed or asked there.
   * For what the user should stop for, only where the user turned it on in the plugin's settings. Since 1.2. */
  window?: boolean;
}

export interface NotificationAction {
  /** The plugin's own, 1 to 32 characters on one line, not blank, each once. */
  action: string;
  /** 1 to 20 characters on one line, not blank. */
  title: string;
}

/** What `nt.ai.complete` asks: 200,000 characters at most, of `system` and `messages` together. */
export interface AiRequest {
  system?: string;
  /** The chat so far, the user's last: the model's answers put in, to ask on. */
  messages: AiSaid[];
  /** PNG, JPEG, WebP or GIF, up to 5 MB each, 10 and 20 MB together, sent with the last message. */
  images?: Blob[];
  /** For JSON, its shape said in the prompt: `json` of the answer is what the text says, when it is JSON. */
  json?: boolean;
  /** Instead of the config's. */
  thinking?: AiThinking;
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
  /** Done in this device's interface while the plugin runs; with `read`, and not with a scope. */
  "task.created": Task;
  "task.completed": Task;
  "task.updated": Task;
  "task.deleted": Task;
  /** A change to what it can read, wherever it was made, once the server has it: not one a plugin made. In every frame
   * and the background, once each; with `read`, and not with a scope. Since 1.2. */
  changed: Changed;
  /** Its notification `id` tapped on this device, on button `action` or itself (`null`): in the background alone. Since
   * 1.2. */
  notification: { id: string; action: string | null };
}

export interface Nt {
  readonly context: Context;
  on<E extends keyof Events>(event: E, listener: (value: Events[E]) => void): () => void;
  /** The copy on this device; with `read`. */
  data(): Promise<Data>;
  /** Made together, one step to undo; each with its permission (`PluginOp`). */
  apply(ops: PluginOp[]): Promise<void>;
  /** Undoes batch `batch` of `history`, online, as the change log does but held to plugins' folders' `access`: what
   * is in hidden ones stays, view-only ones of other plugins can't be changed. The batch undoing it, none when there
   * was nothing left to undo; with `undo`, which comes with `write`, not with a scope. Since 1.2. */
  undo(batch: number): Promise<number | null>;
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
  /** Marks on days in the calendar, `YYYY-MM-DD`, whatever the time zone (docs/design/plugins/runtime.md): 2000 days at
   * most. Since 1.2. */
  marks: {
    /** One per day and plugin; null takes it off. */
    set(day: string, mark: Mark | null): Promise<void>;
    /** Several days' at once, up to 1000, a single write. */
    set(marks: Record<string, Mark | null>): Promise<void>;
    /** Those it has from `from` to `to`, both in. */
    list(from: string, to: string): Promise<{ day: string; mark: Mark }[]>;
  };
  /** With `notify`, where `context.can.notify`. */
  notify: {
    schedule(n: Notification): Promise<void>;
    cancel(id: string): Promise<void>;
    /** Those still to come on this device, as scheduled: what a background starting again has asked for before. */
    list(): Promise<Notification[]>;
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
    /** A colour and an icon as folders have them, `<nt-glyph>` draws, chosen in NextTodo's own dialog, starting
     * from those given, with `name` (not blank, at most 100 characters) in it; `null` when cancelled, or when
     * another of NextTodo's pickers or menus is still open. Since 1.2. */
    pickLook(look: { name: string; color?: FolderColor | null; icon?: FolderIcon | null }): Promise<{ color: FolderColor | null; icon: FolderIcon | null } | null>;
    /** One of `options`, the `value` of the one chosen, from NextTodo's dropdown menu under element `at`;
     * `value` is ticked. `null` when none is. */
    choose(options: { value: string; label: string }[], how: { at: Element; value?: string }): Promise<string | null>;
    /** In the system's browser. */
    openUrl(url: string): Promise<void>;
    /** Closes the dialog the plugin is in: a menu item's, or one of its own, whose opener `result` goes to (JSON, up to
     * 100 KB; `null` without it). */
    close(result?: Json): Promise<void>;
    /** Opens dialog `id` of plugin.json's `dialogs` over the whole window, as NextTodo's own, `title` (at most 100
     * characters) above it, `args` (JSON, up to 100 KB) in its `nt.context.args`: what it closes with (`close`), `null`
     * when the user closes it. Not in the background; `null` at once while another dialog, picker or menu it opened
     * is still open. Since 1.2. */
    dialog(id: string, options: { title: string; args?: Json }): Promise<Json | null>;
    /** A time of day, `HH:MM`, from NextTodo's own time menu under element `at`, as a task's “时间”: typed, or from two
     * wheels, from `value`, or the next five minutes without it, which closing it at once gives; `""` for none,
     * `optional`. `null` when it is closed on the `value` it started from. Since 1.2. */
    pickTime(how: { at: Element; value?: string; optional?: boolean }): Promise<string | null>;
    /** Registers a level to go back from, a sub-page or a detail opened, in a page, a folder view, a menu item's dialog
     * or one of the plugin's own (docs/design/plugins/runtime.md): going back calls `back` of the latest level and drops it; `title` is shown while
     * it is the latest, its first 100 characters. What it gives drops the level without calling `back`. At most 20 levels:
     * one more throws `invalid`. Since 1.2. */
    onBack(back: () => void, options?: { title?: string }): () => void;
  };
  /** The actions in plugin.json's `agent` that agents run, handled in the background (docs/design/plugins/agent.md);
   * since 1.1. */
  actions: {
    /** `handler` runs action `id` with `args`, checked against its `params`: what it gives, JSON up to 100 KB, goes
     * to the agent, and what it throws, its `message`. One that changes nothing can't write while it runs. */
    handle(id: string, handler: (args: { [key: string]: Json }) => Json | void | Promise<Json | void>): void;
  };
  /** The change log, newest first, as agents' `log` tool gives it: `before` a batch, those before it; `batch`, that one
   * in full; with `read`, not with a scope. Since 1.2. */
  history(options?: { limit?: number; before?: number; batch?: number; plugin?: PluginId; deleted?: boolean }): Promise<LogBatch[]>;
  /** Since 1.2. */
  files: {
    /** The file of an attachment in `nt.data()`. */
    read(attachment: AttachmentId): Promise<Blob>;
    /** Uploads `file` and adds it to task `task` as `name`, named as one added in the app is: a photo's name a
     * system made up, or none, numbered. Up to 20 MB, with `attach`: given once made here, the file uploaded as it syncs. */
    attach(task: TaskId, file: Blob, name: string): Promise<AttachmentId>;
    /** Asks the user for files, as `<input type="file">` with `accept` and `multiple` does: none when they cancel. Only
     * while the user is in the plugin, as `nt.device.paste`. Since 1.2. */
    open(options?: { accept?: string; multiple?: boolean }): Promise<File[]>;
    /** Asks the user to keep `file` as `name`: a download in a browser, saved where they pick in the apps. Only while the
     * user is in the plugin, as `nt.device.paste`. Since 1.2. */
    save(file: Blob, name: string): Promise<void>;
  };
  /** This device (docs/design/plugins/runtime.md#这台设备): what it can't do, where `context.can` says so, throws `unsupported`.
   * Since 1.2. */
  device: {
    copy(text: string): Promise<void>;
    /** The text on the clipboard, `null` with none; with `clipboard`. Only while the user is in the plugin: its page,
     * panel, view or dialog showing, the focus in it, and a real tap or key press just now, called with nothing waited
     * on before. */
    paste(): Promise<string | null>;
    /** In the system's sheet, some text, an address or files; only while the user is in the plugin, as `paste`. Answers
     * once shared or cancelled; on Windows, once the sheet shows. */
    share(data: { title?: string; text?: string; url?: string; files?: File[] }): Promise<void>;
    /** For `ms` milliseconds, 1 to 5000; nothing on a device with no vibration motor. */
    vibrate(ms: number): Promise<void>;
    /** The screen stays on while the plugin's page, panel, view or dialog shows, `false` letting it go; not in the
     * background. */
    keepAwake(on: boolean): Promise<void>;
    /** Where the device is, roughly: latitude and longitude to two decimals, about a kilometre; with `location`, in the
     * background too. Asks the user the first time; throws `forbidden` when they don't allow it. Since 1.3. */
    location(): Promise<{ latitude: number; longitude: number }>;
    /** Its own data on this device alone, as `storage` is but kept here, up to 20 KB counted as `storage` counts: what
     * is of this device, a pane's width say. None again once its data starts anew: rolled back, or removed and installed
     * again, its data kept or not. */
    storage: Nt["storage"];
  };
  /** NextTodo's own reckoning of days, as its lists and calendar have it. Since 1.2. */
  dates: {
    /** The due date after one due on `due` repeating as `repeat` is done on `today`; none after the last time. */
    next(repeat: Repeat, due: string, today: string): Promise<string | null>;
    /** The days from `from` to `to` (`YYYY-MM-DD`, both in) one due as `due` is due, a repeating one going on as if
     * done on each, as the calendar shows them. */
    times(due: Due, from: string, to: string): Promise<string[]>;
    day(date: string): Promise<CalendarDay>;
  };
  /** The user's model, the one in use for AI organizing (docs/design/plugins/runtime.md#调用-ai); with `ai`, where AI organizing
   * is on on this device, or it throws `forbidden`. Since 1.2. */
  ai: {
    /** The model's answer. Throws `unsupported` with images when the model in use sees none; `too_fast` while the
     * plugin's last call is under way, or past 60 calls an hour or 300 a day; `failed` with no model set up, offline,
     * or when the model fails or takes over 5 minutes. */
    complete(request: AiRequest): Promise<AiAnswer>;
    /** The model in use, and whether it sees images; `null` with none set up. */
    available(): Promise<{ model: string; images: boolean } | null>;
  };
  /** Signing in on another site, OAuth 2.0's authorization code with PKCE (docs/design/plugins/runtime.md#登录别的网站): the
   * plugin exchanges the code for its tokens itself, over `network`. Since 1.3. */
  auth: {
    /** The redirect URI to register with the site, and to send with the token request. */
    readonly redirect: string;
    /** Opens the site's sign-in at `url`, its authorization address with the plugin's `client_id`, `scope`,
     * `response_type=code`, a PKCE `code_challenge` and `redirect_uri` set to `redirect`, over HTTPS to a site
     * `network` names, once the user agrees; NextTodo sets `state`. What the site sends back, `state` left out: `{code}`,
     * or `{error, error_description}`. `null` when the user declines, after 10 minutes, or once it is called again. Not
     * in the background nor in the desktop app's menu bar panel, where it throws `unsupported`. */
    signIn(url: string): Promise<Record<string, string> | null>;
  };
  /** The account's own data, as “导出备份” gives it: a `.tar` and its name, for the user to restore with “导入备份”. With
   * `backup`, not with a scope; throws `failed` when the server can't be reached, `too_fast` while the last one is under
   * way, `unsupported` in local mode and on the devices paired with a computer in it. Since 1.3. */
  backup(): Promise<{ name: string; file: Blob }>;
  /** Other plugins' public data, under keys starting `public:`; with `read`, not with a scope. Since 1.2. */
  plugins: {
    keys(plugin: PluginId): Promise<string[]>;
    get(plugin: PluginId, key: string): Promise<NonNullable<Json> | undefined>;
  };
  /** As NextTodo writes them, in the interface's language. */
  format: {
    /** `YYYY-MM-DD`, as “11月27日”. */
    date(date: string): Promise<string>;
    /** As a task's row writes its due date, “11月27日截止” or, `countdown`, “还剩 5 天”; since 1.4, one with a span
     * “12月21日 14:00–15:00”. */
    due(due: Due, countdown?: boolean): Promise<string>;
    /** Markdown, a description say, as NextTodo shows it: HTML with no script in it, for `<nt-markdown>`. */
    markdown(text: string): Promise<string>;
  };
}
