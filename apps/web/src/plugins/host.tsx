// A plugin's frame (docs/design/plugins/runtime.md): the file of its package for where it shows, run apart from
// NextTodo in a sandbox, its calls answered as its permissions allow. Which plugin and place a message is
// from is the frame it came from, never what it says.

import { useContext, useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Select as Choice, Popover } from "radix-ui";
import { v7 as uuidv7 } from "uuid";
import { useLocation } from "wouter";
import { ApiError, api, app, fetchExport } from "../api/http";
import { inPanel } from "../desktop";
import { localAiConfig, serverInUse } from "../ai";
import type { AiAnswer } from "../api/types/AiAnswer";
import type { AiAsk } from "../api/types/AiAsk";
import type { AiSaid } from "../api/types/AiSaid";
import type { AiSettings } from "../api/types/AiSettings";
import type { AiThinking } from "../api/types/AiThinking";
import type { Applied } from "../api/types/Applied";
import type { Badge } from "../api/types/Badge";
import type { BadgeColor } from "../api/types/BadgeColor";
import type { Due } from "../api/types/Due";
import type { FileId } from "../api/types/FileId";
import type { BuiltIn } from "../api/types/BuiltIn";
import type { FolderColor } from "../api/types/FolderColor";
import type { FolderId } from "../api/types/FolderId";
import type { LogBatch } from "../api/types/LogBatch";
import type { LogEntry } from "../api/types/LogEntry";
import type { Manifest } from "../api/types/Manifest";
import type { Op } from "../api/types/Op";
import type { Permission } from "../api/types/Permission";
import type { Plugin } from "../api/types/Plugin";
import type { PluginId } from "../api/types/PluginId";
import type { Repeat } from "../api/types/Repeat";
import type { RunId } from "../api/types/RunId";
import type { TaskId } from "../api/types/TaskId";
import { MAX_FILE_SIZE, MAX_SENT, MAX_SENT_SIZE, SENT_PICTURES, addOps, bytesOf, plan } from "../attach";
import { type Base, MAX_OPS, Rejected } from "../domain/apply";
import { Board, nowOf } from "../domain/board";
import { BUILT_INS, reach, reads, seenBy, touched, within } from "../domain/plugins";
import { timesBetween } from "../domain/calendar";
import { festival, holidayIn, holidayName, solarTerm } from "../domain/holidays";
import { lunarDate, lunarText } from "../domain/lunar";
import { nextDue } from "../domain/repeat";
import { dateOf, day, dueLabel, isoDate, nextFive } from "../domain/dates";
import { type Checked, checkDate, checkDescription, checkTime } from "../domain/text";
import { UserError, language, tr } from "../i18n";
import { input, isLocked } from "../lock";
import { base64, writeAttachment } from "../mobile";
import { NextTodo } from "../native";
import { useSession, useUndo, useView } from "../session";
import { dropFiles } from "../sync/files";
import { exclusive } from "../sync/locks";
import { onThemeChange, useControls, useDark, useMotion, useTheme } from "../theme";
import { onThemeFonts, themeFonts } from "./theme";
import { useBack } from "../ui/back";
import { copyText } from "../ui/clipboard";
import { SelectMenu } from "../ui/controls";
import { Modal, RootContext, forUser, useFeedback } from "../ui/feedback";
import { useWide } from "../ui/hooks";
import { pickFiles, saveFile } from "../views/attachments";
import { AI_ACTOR } from "../views/detail-text";
import { folderUrl, useSelection } from "../views/nav";
import { DatePicker, FolderPicker, TaskPicker } from "../views/pickers";
import { type Look, LookDialog, isFolderIcon } from "../views/folder-look";
import { TimeMenu } from "../views/due";
import { parseHex } from "../domain/color";
import { FOLDER_COLORS } from "../domain/folder-color";
import { ABOUT, said, useTurn } from "../views/plugin-switches";
import { AUTH_REDIRECT, type CalendarDay, type Changed, type Context, type Data, type ErrorCode, type InstalledPlugin, type Json, type Mark, type NotificationAction, type Place } from "./api";
import { srcdoc } from "./frame";
import { backdrop, look, paintedBehind } from "./look";
import { packageFiles, readPackage } from "./package";
import type { FromFrame, ToFrame } from "./protocol";
import { type TaskEvent, onTaskEvents } from "./events";
import { NEEDS, type Needed, readOps, readValue } from "./ops";
import { signIn } from "./auth";
import { type Served, devFile, useServed } from "./dev";
import { can } from "./here";
import { onDevice, onHere } from "./on-device";
import { DEVICE_DATA_MAX, deviceData } from "./device-data";
import { MOST, cancel, onTaps, schedule, scheduled, takeTaps } from "./notices";
import { running } from "./safety";
import { type FrameRan, serve } from "./actions";

/** Where in a plugin a frame shows: the place, and the id in plugin.json of its page, view, panel, menu item or
 * dialog. */
export interface At {
  place: Place;
  id?: string;
}

/** What frame `at` is on: the task of a detail panel or a task's menu item, the folder of a folder view or
 * a folder's menu item. */
export interface On {
  task?: TaskId;
  folder?: FolderId;
}

/** The file of `m` shown `at`. */
function fileAt(m: Manifest, { place, id }: At): string {
  if (place === "settings") return m.settings!;
  if (place === "background") return m.background!;
  const places = { page: m.pages, view: m.views, panel: m.panels, menu: m.menus, dialog: m.dialogs }[place] ?? [];
  return places.find((p) => p.id === id)!.file;
}

/** `path`, a picture in package `file`, as its address: an icon is an SVG, whatever its name; a screenshot a PNG
 * or JPEG, which browsers tell by its bytes. None till it is read: the puzzle piece meanwhile, for an icon. */
export function usePackageImage(file: FileId, path: string, kind: "icon" | "screenshot"): string | undefined {
  const session = useSession();
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    let made: string | undefined;
    const stop = readPackage(session, file, path, (picture) => {
      if (!picture || made) return;
      made = URL.createObjectURL(new Blob([picture], { type: kind === "icon" ? "image/svg+xml" : "" }));
      setUrl(made);
    });
    return () => {
      stop();
      if (made) URL.revokeObjectURL(made);
      setUrl(undefined);
    };
  }, [session, file, path, kind]);
  return url;
}

/** `path`, a text file in package `file`; none till it is read, nor when the package has no such file. */
export function usePackageText(file: FileId, path: string): string | undefined {
  const session = useSession();
  const [text, setText] = useState<string>();
  useEffect(() => {
    const stop = readPackage(session, file, path, (bytes) => bytes && setText(new TextDecoder().decode(bytes)));
    return () => {
      stop();
      setText(undefined);
    };
  }, [session, file, path]);
  return text;
}

/** Why a call is turned down, as the frame is told. */
class Refused {
  constructor(
    readonly code: ErrorCode,
    readonly message: string,
  ) {}
}

/** Why a plugin without permission `p` can't do what needs it. */
const denied = (p: Exclude<Needed, "write"> | "undo" | "clipboard" | "backup" | "location") =>
  new Refused(
    "forbidden",
    p === "undo"
      ? tr("插件无撤销改动的权限")
      : p === "backup"
        ? tr("插件无读取备份的权限")
        : p === "clipboard"
          ? tr("插件无读取剪贴板的权限")
          : p === "location"
            ? tr("插件无获取位置的权限")
            : p === "attach"
              ? tr("插件无添加和删除附件的权限")
              : p === "settings"
                ? tr("插件无修改设置的权限")
                : p === "share"
                  ? tr("插件无管理共享的权限")
                  : tr("插件无使用 AI 整理的权限"),
  );

/** What this device does for a plugin, the browser's or the app's native part, its failure as the plugin's error. */
async function device<T>(what: string, done: Promise<T>): Promise<T> {
  try {
    return await done;
  } catch (e) {
    throw new Refused("failed", forUser(what, e));
  }
}

/** Where this device was found last for `nt.device.location`, and when. */
let found: { at: { latitude: number; longitude: number }; when: number } | undefined;

/** Where this device is for `nt.device.location` (docs/design/plugins/runtime.md#这台设备), to about a kilometre: two decimals
 * of a degree; one found in the last ten minutes will do. Null when the user doesn't allow it. */
async function located(): Promise<{ latitude: number; longitude: number } | null> {
  if (found && Date.now() - found.when < 10 * 60_000) return found.at;
  const at = app === "ios" || app === "harmony" ? (await NextTodo.location()).at : await browserLocation();
  if (!at) return null;
  const rough = (degrees: number) => Math.round(degrees * 100) / 100;
  found = { at: { latitude: rough(at.latitude), longitude: rough(at.longitude) }, when: Date.now() };
  return found.at;
}

/** Where the browser says this device is. */
function browserLocation(): Promise<{ latitude: number; longitude: number } | null> {
  return new Promise((resolve, reject) =>
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude }),
      (e) => (e.code === e.PERMISSION_DENIED ? resolve(null) : reject(new Error(e.message))),
      { timeout: 15_000 },
    ),
  );
}

const longText = (s: unknown): s is string | undefined => s === undefined || (typeof s === "string" && s.length <= 10_000);

/** `v`, what `nt.device.share` shares: some text, an address or files, up to 10 of 20 MB at most. */
function shareData(v: unknown): { title?: string; text?: string; url?: string; files: File[] } {
  const o: { title?: unknown; text?: unknown; url?: unknown; files?: unknown } = typeof v === "object" && v !== null ? v : {};
  const files = o.files ?? [];
  const small = (f: unknown): f is File => f instanceof File && f.size <= MAX_FILE_SIZE;
  if (!longText(o.title) || !longText(o.text) || !longText(o.url) || !Array.isArray(files) || files.length > 10 || !files.every(small))
    throw new Refused("invalid", tr("应为 {title, text, url, files}：文字最多 10000 字，文件最多 10 个，每个最大 20 MB"));
  if (o.url !== undefined && !/^https?:\/\//.test(o.url)) throw new Refused("invalid", tr("网址应以 http:// 或 https:// 开头"));
  if (!o.text && !o.url && !files.length) throw new Refused("invalid", tr("要分享的应有文字、网址或文件"));
  return { title: o.title, text: o.text, url: o.url, files };
}

/** The screen kept on for a frame, `nt.device.keepAwake`: wanted (`on`), and the lock had, which the browser lets go as
 * NextTodo goes to the back; `asked`, the latest asking for one, which alone counts. */
interface Awake {
  on: boolean;
  lock: WakeLockSentinel | null;
  asked: number;
}

/** Keeps the screen on for `k`: a lock had meanwhile, or one no longer wanted or asked for again since, let go; none to
 * be had, no longer wanted. */
async function keepOn(k: Awake) {
  const asked = ++k.asked;
  const lock = await navigator.wakeLock.request("screen").catch((e: unknown) => {
    if (asked === k.asked) k.on = false;
    throw e;
  });
  if (!k.on || asked !== k.asked || (k.lock && !k.lock.released)) return void lock.release();
  k.lock = lock;
}

/** `v`, text of 1 to `max` characters, as a call's argument must be: counted as the server counts them, not
 * counted out past 2 code units each. */
function text(v: unknown, max: number): string {
  if (typeof v !== "string" || !v.trim() || v.length > 2 * max || [...v].length > max) throw new Refused("invalid", tr("文字不能为空，最多 {{count}} 字", { count: max }));
  return v;
}

/** `v`, text `check` finds right. */
function checked(v: unknown, check: (s: string) => Checked): string {
  const c = check(typeof v === "string" ? v : String(v));
  if (!c.ok) throw new Refused("invalid", c.error);
  return c.value;
}

/** `v`, the options of `nt.ui.choose`: 1 to 100 `{value, label}`, each `value` once. */
function options(v: unknown): [string, string][] {
  if (!Array.isArray(v) || !v.length || v.length > 100) throw new Refused("invalid", tr("选项应为 1 到 100 个 {value, label}"));
  const all = v.map((o: Partial<Record<"value" | "label", unknown>> | null): [string, string] => [text(o?.value, 200), text(o?.label, 100)]);
  if (new Set(all.map(([value]) => value)).size < all.length) throw new Refused("invalid", tr("选项的 value 不能重复"));
  return all;
}

/** Where on the page a frame's element is, `v` where in the frame. */
function placed(v: unknown, frame: DOMRect): Box {
  const r = v as Partial<Record<keyof Box, unknown>> | null;
  const [x, y, width, height] = [r?.x, r?.y, r?.width, r?.height];
  if (![x, y, width, height].every((n) => typeof n === "number" && Number.isFinite(n))) throw new Refused("invalid", tr("at 应为插件中的一个元素"));
  return { x: frame.x + (x as number), y: frame.y + (y as number), width: width as number, height: height as number };
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What `nt.ui.choose` asked of frame `frame`, `done` told the choice. */
interface Choosing {
  items: [string, string][];
  value?: string;
  at: Box;
  frame: HTMLIFrameElement;
  done(chosen: string | null): void;
}

/** What `nt.ui.pickTime` asked of frame `frame`: from `value`, "" for none, which it can come to if `optional`;
 * `done` told the time. */
interface Timing {
  value: string;
  optional: boolean;
  at: Box;
  frame: HTMLIFrameElement;
  done(time: string | null): void;
}

/** The most bytes of JSON a dialog is opened or closed with. */
const MOST_GIVEN = 100 * 1024;

/** `v`, JSON of `MOST_GIVEN` bytes at most: what a dialog is opened or closed with. */
function given(v: unknown): Json {
  if (!json(v)) throw new Refused("invalid", tr("值应为 JSON"));
  if (new TextEncoder().encode(JSON.stringify(v)).length > MOST_GIVEN) throw new Refused("invalid", tr("值不可超过 100 KB"));
  return v;
}

/** `v`, what `nt.ui.pickLook` starts from: a name, and a colour and an icon as folders have them. */
function lookOf(v: unknown): { name: string; look: Look } {
  const l = v as Partial<Record<"name" | "color" | "icon", unknown>> | null;
  const [color, icon] = [l?.color ?? null, l?.icon ?? null];
  const preset = typeof color === "string" && FOLDER_COLORS.some(([key]) => key === color);
  const own = typeof color === "string" && color.startsWith("#") ? parseHex(color) : null;
  if (color !== null && !preset && !own) throw new Refused("invalid", tr("color 应为文件夹的颜色：预设的名字或 #rrggbb"));
  if (icon !== null && (typeof icon !== "string" || !isFolderIcon(icon))) throw new Refused("invalid", tr("icon 应为文件夹的图标之一"));
  return { name: text(l?.name, 100), look: { color: preset ? (color as FolderColor) : own, icon } };
}

function due(v: unknown): Due {
  const d = v as Partial<Due> | null;
  if (typeof d !== "object" || d === null) throw new Refused("invalid", tr("截止应为 {date, time?}"));
  return { date: checked(d.date, checkDate), ...(d.time !== undefined && { time: checked(d.time, checkTime) }) };
}

/** `v`, of `type` in the ops' schema. */
async function value<T>(type: "Due" | "Repeat", v: unknown): Promise<T> {
  const read = await readValue<T>(type, v);
  if (!read.ok) throw new Refused("invalid", read.message);
  return read.value;
}

/** What the server answers, its refusal as the plugin's error. */
async function asked<T>(what: string, answer: Promise<T>): Promise<T> {
  try {
    return await answer;
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    throw new Refused(e.status === 400 ? "invalid" : e.status === 404 ? "not_found" : "failed", forUser(what, e));
  }
}

const COLORS: BadgeColor[] = ["primary", "error", "warn", "neutral"];

/** `v`, a badge as `nt.badges.set` takes it, its text left for the store to check as the server does. */
function badge(v: unknown): Badge | null {
  if (v === null) return null;
  const b = v as Partial<Record<keyof Badge, unknown>> | undefined;
  const color = COLORS.find((c) => c === b?.color);
  const rank = b?.rank;
  const int32 = (n: unknown) => typeof n === "number" && Number.isInteger(n) && n >= -(2 ** 31) && n < 2 ** 31;
  if (typeof b?.text !== "string" || !color || (b.place !== undefined && b.place !== "title") || (rank !== undefined && !int32(rank)))
    throw new Refused("invalid", tr("小标签应为 {text, color, place?, rank?} 或 null，color 为 primary、error、warn、neutral 之一，place 只能是 title，rank 为整数"));
  return { text: b.text, color, ...(b.place === "title" && { place: "title" }), ...(rank !== undefined && { rank: rank as number }) };
}

/** `v`, a notification's buttons: two at most, each `{action, title}`, its action 1 to 32 characters and given once,
 * its title 1 to 20. */
function noticeActions(v: unknown): NotificationAction[] {
  const fits = (s: unknown, most: number): s is string => typeof s === "string" && s.trim() !== "" && [...s].length <= most && !/[\n\r]/.test(s);
  const given: Partial<Record<keyof NotificationAction, unknown>>[] = Array.isArray(v) ? v : [null];
  const list = given.flatMap((a) => (a && fits(a.action, 32) && fits(a.title, 20) ? [{ action: a.action, title: a.title }] : []));
  if (list.length < given.length || list.length > 2 || new Set(list.map((a) => a.action)).size < list.length)
    throw new Refused("invalid", tr("通知的按钮应为最多两个 {action, title}：action 1 到 32 个字、不重复，title 1 到 20 个字，各一行"));
  return list;
}

/** `v`, a mark as `nt.marks.set` takes it, its text left for the store to check as the server does. */
function mark(v: unknown): Mark | null {
  if (v === null) return null;
  const m = v as Partial<Record<keyof Mark, unknown>> | undefined;
  const color = COLORS.find((c) => c === m?.color);
  if (typeof m?.text !== "string" || !color) throw new Refused("invalid", tr("标记应为 {text, color} 或 null，color 为 primary、error、warn、neutral 之一"));
  return { text: m.text, color };
}

const THINKING: readonly unknown[] = ["off", "low", "high"] satisfies AiThinking[];
/** The most a call to the model takes of images together, as crates/server/src/ai/plugin.rs has it. */
const MAX_SENT_TOTAL = 20 * 1024 * 1024;
/** How long a call to the model is waited for: the server's 5 minutes, and a little. */
const AI_MS = 330_000;
/** The plugins with a call to the model under way here, by user and plugin: another is turned down before its
 * images are read. */
const asking = new Set<string>();
/** Each plugin's sign-in waited on, by user and plugin: a new one ends the last. */
const signing = new Map<string, AbortController>();
/** Each plugin's backup under way, by user and plugin. */
const backingUp = new Set<string>();

/** Whether a plugin connecting to `network` reaches `host`, as its frame's content security policy lets it. */
const reaches = (network: string[], host: string) =>
  network.some((site) => site === "*" || site === host || (site.startsWith("*.") && host.endsWith(site.slice(1))));

/** `s` as an address, `null` when it isn't one. */
function address(s: string): URL | null {
  try {
    return new URL(s);
  } catch {
    return null;
  }
}

/** `v`, a request as `nt.ai.complete` takes it, as the server takes it but for whose it is. */
async function aiAsk(v: unknown): Promise<Omit<AiAsk, "plugin" | "config">> {
  const r: Partial<Record<keyof AiAsk, unknown>> = typeof v === "object" && v !== null ? v : {};
  const { system = "", messages, images = [], json = false, thinking = null } = r;
  const said = (m: unknown): m is AiSaid => {
    const s = m as Partial<AiSaid> | null;
    return typeof s?.content === "string" && (s.role === "user" || s.role === "assistant");
  };
  if (typeof system !== "string" || !Array.isArray(messages) || !messages.every(said) || typeof json !== "boolean" || (thinking !== null && !THINKING.includes(thinking)))
    throw new Refused("invalid", tr("请求应为 {system?, messages, images?, json?, thinking?}：messages 为 [{role, content}]，role 为 user 或 assistant，thinking 为 off、low、high 之一"));
  const pictures = (i: unknown[]): i is Blob[] => i.every((b) => b instanceof Blob && SENT_PICTURES.has(b.type) && b.size <= MAX_SENT_SIZE);
  if (!Array.isArray(images) || !pictures(images) || images.length > MAX_SENT || images.reduce((n, b) => n + b.size, 0) > MAX_SENT_TOTAL)
    throw new Refused("invalid", tr("images 应为 PNG、JPEG、WebP 或 GIF 图片，单张不超过 5 MB，最多 10 张，合起来不超过 20 MB"));
  return {
    system,
    messages: messages.map(({ role, content }) => ({ role, content })),
    images: await Promise.all(
      images.map(async (b) => ({
        type: b.type,
        data: await base64(b).catch(() => {
          throw new Refused("failed", tr("无法读取图片"));
        }),
      })),
    ),
    json,
    thinking: thinking as AiThinking | null,
  };
}

/** Whether `v` is JSON as it is: what a frame sends may be any value a structured clone carries, an object inside itself
 * (`within` it) or an array with holes or more besides. */
function json(v: unknown, within = new Set<object>()): v is Json {
  if (v === null || typeof v === "boolean" || typeof v === "string") return true;
  if (typeof v === "number") return Number.isFinite(v);
  if (typeof v !== "object" || within.has(v)) return false;
  const keys = Object.keys(v);
  if (Array.isArray(v) ? keys.length !== v.length || keys.some((k, i) => k !== String(i)) : Object.getPrototypeOf(v) !== Object.prototype) return false;
  within.add(v);
  const all = Object.values(v).every((e) => json(e, within));
  within.delete(v);
  return all;
}

/** When each plugin wrote on this device in the last minute, at most `WRITES` times, in all its frames in all
 * pages (docs/design/plugins/runtime.md). */
const WRITES_KEY = "nexttodo.pluginWrites";
const WRITES = 60;

const wrote = (plugin: string) =>
  exclusive(WRITES_KEY, async () => {
    const now = Date.now();
    const writes: Record<string, number[]> = JSON.parse(localStorage.getItem(WRITES_KEY) ?? "{}");
    const recent = Object.fromEntries(Object.entries(writes).map(([p, at]) => [p, at.filter((t) => now - t < 60_000)]));
    if ((recent[plugin] ?? []).length >= WRITES) throw new Refused("too_fast", tr("插件写入过于频繁，每分钟最多 {{count}} 次", { count: WRITES }));
    recent[plugin] = [...(recent[plugin] ?? []), now];
    localStorage.setItem(WRITES_KEY, JSON.stringify(Object.fromEntries(Object.entries(recent).filter(([, at]) => at.length))));
  });

/** How far ahead a notification can be scheduled; one before now is sent now. */
const AHEAD_MS = 30 * 24 * 3600_000;
/** How long the server's agent waits for an action's run (runs::WAIT). */
const RUN_MS = 30_000;

/** A run of an action for an agent, and whether the action may change things. */
interface Run {
  id: RunId;
  changes: boolean;
}

const CODES: readonly string[] = ["forbidden", "invalid", "not_found", "conflict"] satisfies ErrorCode[];

/** Where a frame is and what it runs on now, as it is told. */
function useFrameContext(plugin: PluginId, { place, id }: At, on: On, args: Json | undefined): Context {
  const { user } = useSession();
  const wide = useWide();
  const base = useTheme();
  const controls = useControls();
  const motion = useMotion();
  const dark = useDark();
  return { plugin, place, ...(id && { id }), ...on, ...(args !== undefined && { args }), user: user.id, language, theme: { base, controls, motion, dark }, layout: wide ? "wide" : "narrow", can };
}

/** A plugin's levels to go back from (docs/design/plugins/runtime.md): their titles, the latest last, and going back `n` of
 * them. */
export interface Levels {
  titles: (string | null)[];
  back(n?: number): void;
}

/** What each of `levels` is called, `top` the page under them all, the latest last: one without a title goes by the
 * one under it. */
export function levelNames(top: string, levels: Levels | null): string[] {
  const names = [top];
  for (const title of levels?.titles ?? []) names.push(title ?? names.at(-1)!);
  return names;
}

/** The most levels to go back from a frame shows. */
const MOST_LEVELS = 20;
/** A level's title as it is shown, its first 100 characters, found in its first 200 code units without going through a
 * title of any length; `undefined` for what is none. */
const level = (t: unknown) => (t === null ? null : typeof t === "string" ? [...t.slice(0, 200)].slice(0, 100).join("") : undefined);

/** What a frame shows and where: on what, opened with what (a dialog of the plugin's), closing the dialog it is in with
 * what it gives, whether it is as tall as what it shows (`fit`) or fills where it is put, and told of its levels to go
 * back from as they change, none once it is gone. */
interface Shown {
  plugin: Plugin;
  at: At;
  on?: On;
  args?: Json;
  onClose?(result?: Json): void;
  fit?: boolean;
  onLevels?(levels: Levels | null): void;
}

/** Plugin `plugin`'s frame `at`, on `on`; in developer mode with its pages from the dev server, anew each time it
 * builds the plugin, calls under way going with the frame they came from. */
export function PluginFrame(p: Shown & { onError(message: string): void }) {
  const served = useServed(p.plugin);
  // Loaded anew, what it asked for going with it, as an action for an agent takes too long in it: it may still be
  // changing things. And with another package or scope: a frame acts by the one it started with alone (`live`).
  const [loads, setLoads] = useState(0);
  const k = p.plugin.package!;
  const bound = `${k.file} ${k.generation} ${p.plugin.scope?.join(" ")}`;
  return <Frame key={`${served?.address} ${served?.version} ${loads} ${bound}`} {...p} served={served} onStuck={() => setLoads((l) => l + 1)} />;
}

function Frame({ plugin, at, on = {}, args: opened, onClose, fit, onLevels, onError, served, onStuck }: Shown & { onError(message: string): void; served?: Served; onStuck(): void }) {
  const session = useSession();
  const { files, user, store } = session;
  const { board, all } = useView();
  const { snack, confirm } = useFeedback();
  const undo = useUndo();
  const [, navigate] = useLocation();
  const { select } = useSelection();
  const k = plugin.package!;
  const m = k.manifest;
  const frame = useRef<HTMLIFrameElement>(null);
  const [doc, setDoc] = useState<string | null>(null);
  const [tall, setTall] = useState(0);
  const [levels, setLevels] = useState<(string | null)[]>([]);
  const context = useFrameContext(plugin.id, at, on, opened);
  // With the package and scope it rendered with alone: once the data has others for it, the frame does no more and hears
  // no more, till it loads anew with them (PluginFrame's key). Nor once another tab signs in as someone else or locks
  // NextTodo, before this one has caught up: what the server answers then is no longer this user's to show.
  const live = useEffectEvent(() => {
    if (!session.signedIn() || isLocked()) return false;
    const { all, board } = store.getView();
    const record = all.plugins.find((p) => p.id === plugin.id);
    return !!record && onDevice(board, record) && record.package?.file === k.file && record.package.generation === k.generation && record.scope?.join(" ") === plugin.scope?.join(" ");
  });
  const may = (p: Permission) => (p === "read" ? reads(plugin) : !!m.permissions?.includes(p));
  const usingAi = () => {
    if (!may("ai")) throw denied("ai");
    if (!onHere(store.getView().board, "ai")) throw new Refused("forbidden", tr("这台设备未启用 AI 整理"));
  };
  // As the user taps in it, on show (docs/design/plugins/runtime.md#这台设备): the frame has the focus, and the page the browser's
  // activation the tap gives it too, which the frame can't make up.
  const tapped = () => {
    if (at.place === "background" || document.activeElement !== frame.current || !("userActivation" in navigator && navigator.userActivation.isActive))
      throw new Refused("forbidden", tr("只能在用户正操作插件时使用"));
  };
  const awake = useRef<Awake>({ on: false, lock: null, asked: 0 });
  useEffect(() => {
    const k = awake.current;
    // Taken again as NextTodo comes back in front. None to be had, `keepOn` has it off: nothing the user could do.
    const back = () =>
      k.on &&
      document.visibilityState === "visible" &&
      !(k.lock && !k.lock.released) &&
      // eslint-disable-next-line no-restricted-syntax -- done in the background, as docs/web.md#出错 has it: to the console
      keepOn(k).catch((e: unknown) => console.warn("the screen not kept on again", e));
    document.addEventListener("visibilitychange", back);
    return () => {
      document.removeEventListener("visibilitychange", back);
      k.on = false;
      void k.lock?.release();
    };
  }, []);
  const key = useId();
  useEffect(() => running(key, plugin.id), [key, plugin.id]);
  // NextTodo's panel the frame waits on, its choice told by `done`.
  const [picking, setPicking] = useState<{ kind: "task" | "folder" | "date"; done(picked: string | null): void } | null>(null);
  // The colour and icon the frame waits on, for `nt.ui.pickLook`.
  const [looking, setLooking] = useState<{ name: string; look: Look; done(look: Look | null): void } | null>(null);
  // NextTodo's dropdown the frame waits on, for `nt.ui.choose`.
  const [choosing, setChoosing] = useState<Choosing | null>(null);
  // NextTodo's time menu the frame waits on, for `nt.ui.pickTime`.
  const [timing, setTiming] = useState<Timing | null>(null);
  // A dialog of the plugin's it opened, waiting on what it closes with.
  const [dialog, setDialog] = useState<{ id: string; title: string; args?: Json; done(result: Json | null): void } | null>(null);
  // One of those panels, dialogs and menus at a time: asking for another while one is open gets `null` at once.
  const waiting = useRef(false);
  const wait = <T,>(show: (done: (answer: T | null) => void) => void) => {
    if (waiting.current) return Promise.resolve(null);
    waiting.current = true;
    return new Promise<T | null>((resolve) =>
      show((answer) => {
        waiting.current = false;
        resolve(answer);
      }),
    );
  };
  const pick = (kind: "task" | "folder" | "date") =>
    wait<string>((done) =>
      setPicking({
        kind,
        done(picked) {
          setPicking(null);
          done(picked);
        },
      }),
    );

  const fail = useEffectEvent((message: string) => onError(message));
  // What the frame is on as it starts, and again as it has loaded: as it may be by then, the package read.
  const now = useEffectEvent(() => context);
  const looks = useEffectEvent(() => look(at.place, frame.current?.parentElement ?? undefined));
  const load = useEffectEvent(async () => {
    const path = fileAt(m, at);
    const html = served ? await devFile(served, path) : (await packageFiles(files, k.file)).get(path);
    if (!html) throw new Error(tr("插件包中缺少 {{file}}", { file: path }));
    return srcdoc(new TextDecoder().decode(html), { network: m.network ?? [], context: now(), look: looks() });
  });
  useEffect(() => {
    let live = true;
    load().then(
      (made) => live && setDoc(made),
      (e: unknown) => live && fail(forUser(tr("读取插件包"), e)),
    );
    return () => void (live = false);
  }, [k.file, at.place, at.id]);

  // The run of an action for an agent going on in the background: what the plugin asks for meanwhile is in it, its
  // changes made in it, and one that changes nothing changes nothing (docs/design/plugins/agent.md).
  const inRun = useRef<Run | null>(null);
  const writing = (run: Run | null) => {
    if (run && !run.changes) throw new Refused("forbidden", tr("只读的动作运行时不能修改数据"));
  };
  // In the run still going: one asked for in it and made once it is over, its result in, is not.
  // `unnamed`: it doesn't read all the tasks, which a loop going through them would name.
  const commit = (ops: Op[], signal: AbortSignal, by?: PluginId, run?: Run | null, unnamed = false) => {
    if (signal.aborted) throw signal.reason;
    try {
      return store.commit(ops, by, run && run === inRun.current ? run.id : undefined);
    } catch (e) {
      if (!(e instanceof Rejected)) throw e;
      if (e.code === "cycle" && unnamed) throw new Refused("invalid", tr("添加该依赖将形成循环"));
      throw new Refused(CODES.includes(e.code) ? (e.code as ErrorCode) : "invalid", e.message);
    }
  };
  // What only the server makes, sharing and undoing a batch of the change log: straight to it, in this plugin's name, as
  // the app's own sharing is (views/share.tsx), what it made coming back as the copy here syncs. Not once the page has
  // gone.
  const online = async (ops: Op[], signal: AbortSignal, run: Run | null) => {
    if (signal.aborted) throw signal.reason;
    const made = { id: uuidv7(), ops, ...nowOf(new Date()), plugin: plugin.id, ...(run && run === inRun.current && { run: run.id }) };
    return asked(tr("提交改动"), api<Applied>("POST", "/mutations", made, undefined, { user: user.id }));
  };
  // The data as it is when asked, a change just taken in from another page with it (events.ts).
  const kept = () => store.getView().board.snapshot.plugin_data.filter((d) => d.plugin === plugin.id);
  const here = () => deviceData(user.id, plugin.id, k.generation);
  const answer = useEffectEvent(async (call: string, args: unknown[], signal: AbortSignal): Promise<unknown> => {
    const run = inRun.current;
    switch (call) {
      case "data": {
        const { all, board } = store.getView();
        const s = seenBy(all, plugin.id, may("read"), plugin.scope);
        // Its own hidden folders' tasks too, their dependencies kept within them.
        const seen = new Board(seenBy(all, plugin.id, true), board.now, board.me);
        const plugins = (): InstalledPlugin[] => [
          ...(Object.keys(BUILT_INS) as BuiltIn[]).map((b) => ({ id: b, name: ABOUT[b][0], on: onHere(board, b) })),
          ...all.plugins.flatMap(({ id, package: k }) => (k ? [{ id, name: said(k.manifest.name), version: k.manifest.version, on: onHere(board, id) }] : [])),
        ];
        // At the top, those whose folder it doesn't read.
        const ids = new Set(s.folders.map((f) => f.id));
        const data: Data = {
          user,
          folders: s.folders.map((f) => (f.parent_id === null || ids.has(f.parent_id) ? f : { ...f, parent_id: null })),
          tasks: s.tasks.map((t) => ({ ...t, status: seen.status(t) })),
          dependencies: s.dependencies,
          completions: s.completions,
          shares: s.shares,
          people: s.people,
          attachments: s.attachments,
          ...(may("read") && { prefs: all.prefs ?? {}, plugins: plugins(), ...(!plugin.scope && { ai_jobs: s.ai_jobs }) }),
        };
        return data;
      }
      case "apply": {
        writing(run);
        await wrote(plugin.id);
        const read = await readOps(args[0]);
        if (!read.ok) throw new Refused(read.code, read.message);
        if (!live()) return;
        const was = store.getView();
        const limit = plugin.scope;
        // A file handed to an AI request is shown to the model.
        const needs = new Set(read.ops.flatMap((op): Needed[] => (op.op === "attachment.update" && op.job_id !== undefined ? ["attach", "ai"] : [NEEDS[op.op]])));
        for (const p of needs) if (p !== "write" && !may(p)) throw denied(p);
        if (needs.has("ai")) {
          if (!onHere(was.board, "ai")) throw new Refused("forbidden", tr("这台设备未启用 AI 整理"));
          // It picks the folders what it makes goes in, and tidying moves tasks.
          if (!may("write")) throw new Refused("forbidden", tr("插件无修改事项的权限"));
          if (limit) throw new Refused("forbidden", tr("只能修改部分事项的插件不能使用 AI 整理"));
        }
        if (needs.has("share")) {
          if (limit) throw new Refused("forbidden", tr("只能修改部分事项的插件不能管理共享"));
          // Straight to the server, past what the copy here checks of other ops, and ahead of what waits to go.
          if (needs.size > 1) throw new Refused("invalid", tr("共享的操作要单独提交，不能和别的改动放在一起"));
        }
        // Taking back the change that completed it, with all else that change did.
        if ((limit || !may("write")) && read.ops.some((op) => op.op === "completion.undo")) throw new Refused("forbidden", tr("只能修改部分事项的插件不能用 completion.undo，请用 completion.delete"));
        // Without `write`, its own folders only; with a scope, those and the folders in it.
        if (!may("write") && !within(read.ops.filter((op) => NEEDS[op.op] === "write"), was.all, plugin.id)) throw new Refused("forbidden", tr("插件无修改事项的权限"));
        if (limit && !within(read.ops, was.all, plugin.id, limit)) throw new Refused("forbidden", tr("插件只能修改选定的文件夹中的事项"));
        // Moved to another task, one it can't read would be read there.
        const readable = seenBy(was.all, plugin.id, may("read"), limit).attachments;
        if (read.ops.some((op) => op.op === "attachment.update" && op.task_id !== undefined && !readable.some((a) => a.id === op.id)))
          throw new Refused("forbidden", tr("插件只能移动它读得到的附件"));
        if (!read.ops.length) return;
        if (needs.has("share")) return void (await online(read.ops, signal, run));
        const { id, effects } = commit(read.ops, signal, plugin.id, run, !may("read") || !!limit);
        // What the user sees go, not what goes in the plugin's hidden folders.
        const deleted = effects.filter((e) => e.kind === "task" && !e.after && was.board.task(e.before!.id)).length;
        if (deleted) snack({ text: tr("{{actor}} 删除了 {{count}} 项", { actor: tr("插件“{{name}}”", { name: said(m.name) }), count: deleted }), action: tr("撤销"), onAction: () => undo(id) });
        return;
      }
      case "storage.get":
        return kept().find((d) => d.key === args[0])?.value;
      case "storage.keys":
        return kept().map((d) => d.key);
      case "storage.set":
      case "storage.remove": {
        const value = call === "storage.set" ? args[1] : null;
        if (value === undefined || !json(value)) throw new Refused("invalid", tr("值应为 JSON"));
        if (call === "storage.set" && value === null) throw new Refused("invalid", tr("值不能为 null，删除请用 remove"));
        writing(run);
        await wrote(plugin.id);
        if (!live()) return;
        return void commit([{ op: "plugin.set", plugin: plugin.id, generation: k.generation, key: text(args[0], 200), value }], signal, undefined, run);
      }
      case "device.storage.get":
        return here().get(text(args[0], 200));
      case "device.storage.keys":
        return here().keys();
      case "device.storage.remove":
        writing(run);
        if (live()) here().remove(text(args[0], 200));
        return;
      case "device.storage.set": {
        writing(run);
        const [key, value] = [text(args[0], 200), args[1]];
        if (!json(value)) throw new Refused("invalid", tr("值应为 JSON"));
        if (value === null) throw new Refused("invalid", tr("值不能为 null，删除请用 remove"));
        if (here().sizeWith(key, value) > DEVICE_DATA_MAX) throw new Refused("invalid", tr("这台设备上的数据不可超过 20 KB"));
        if (!live()) return;
        try {
          return void here().set(key, value);
        } catch (e) {
          if (!(e instanceof DOMException && e.name === "QuotaExceededError")) throw e;
          throw new Refused("failed", tr("这台设备的存储空间已满"));
        }
      }
      case "badges.list":
        return store.getView().board.snapshot.plugin_badges.filter((b) => b.plugin === plugin.id).map(({ task, text, color, place }) => ({ task, badge: { text, color, ...(place && { place }) } }));
      case "badges.set": {
        const given = typeof args[0] === "string" ? { [args[0]]: args[1] } : args[0];
        if (typeof given !== "object" || given === null || Array.isArray(given)) throw new Refused("invalid", tr("应为事项 ID 和小标签，或一组 {事项 ID: 小标签}"));
        const ops: Op[] = Object.entries(given).map(([task, b]) => ({ op: "plugin.badge", plugin: plugin.id, generation: k.generation, task, badge: badge(b) }));
        if (ops.length > MAX_OPS) throw new Refused("invalid", tr("每次最多 {{max}} 个操作，本次有 {{count}} 个", { count: ops.length, max: MAX_OPS }));
        if (!ops.length) return;
        writing(run);
        await wrote(plugin.id);
        if (!live()) return;
        const limit = plugin.scope;
        if (limit) {
          const seen = new Set(seenBy(store.getView().all, plugin.id, true, limit).tasks.map((t) => t.id));
          if (Object.entries(given).some(([task, b]) => b !== null && !seen.has(task))) throw new Refused("forbidden", tr("插件只能修改选定的文件夹中的事项"));
        }
        return void commit(ops, signal, undefined, run);
      }
      case "marks.list": {
        const [from, to] = [checked(args[0], checkDate), checked(args[1], checkDate)];
        return store
          .getView()
          .board.snapshot.plugin_marks.filter((m) => m.plugin === plugin.id && m.day >= from && m.day <= to)
          .map(({ day, text, color }) => ({ day, mark: { text, color } }));
      }
      case "marks.set": {
        const given = typeof args[0] === "string" ? { [args[0]]: args[1] } : args[0];
        if (typeof given !== "object" || given === null || Array.isArray(given)) throw new Refused("invalid", tr("应为日子和标记，或一组 {日子: 标记}"));
        const ops: Op[] = Object.entries(given).map(([day, m]) => ({ op: "plugin.mark", plugin: plugin.id, generation: k.generation, day: checked(day, checkDate), mark: mark(m) }));
        if (ops.length > MAX_OPS) throw new Refused("invalid", tr("每次最多 {{max}} 个操作，本次有 {{count}} 个", { count: ops.length, max: MAX_OPS }));
        if (!ops.length) return;
        writing(run);
        await wrote(plugin.id);
        if (!live()) return;
        return void commit(ops, signal, undefined, run);
      }
      case "notify.schedule":
      case "notify.cancel":
      case "notify.list": {
        if (!may("notify")) throw new Refused("forbidden", tr("插件无发送通知的权限"));
        if (!can.notify) throw new Refused("unsupported", tr("这台设备无法发送通知"));
        if (call === "notify.list") return scheduled(user.id, plugin.id, k.generation);
        writing(run);
        if (call === "notify.cancel") {
          const id = text(args[0], 64);
          await wrote(plugin.id);
          if (signal.aborted) throw signal.reason;
          if (!live()) return;
          return cancel(user.id, plugin.id, id);
        }
        const n = (args[0] ?? {}) as { id?: unknown; at?: unknown; title?: unknown; body?: unknown; actions?: unknown; card?: unknown; window?: unknown };
        const [id, title] = [text(n.id, 64), text(n.title, 100)];
        const body = n.body === undefined || n.body === "" ? "" : text(n.body, 500);
        const actions = n.actions === undefined ? undefined : noticeActions(n.actions);
        if (actions?.length && !m.background) throw new Refused("invalid", tr("带按钮的通知要有后台：点按钮时交给后台"));
        for (const [name, v] of [["card", n.card], ["window", n.window]] as const)
          if (v !== undefined && typeof v !== "boolean") throw new Refused("invalid", tr("{{name}} 应为 true 或 false", { name }));
        const now = Date.now();
        if (typeof n.at !== "number" || !Number.isInteger(n.at) || n.at > now + AHEAD_MS) throw new Refused("invalid", tr("时间应为 30 天以内的 Unix 毫秒"));
        await wrote(plugin.id);
        if (signal.aborted) throw signal.reason;
        if (!live()) return;
        const notice = { plugin: plugin.id, generation: k.generation, id, at: n.at, title, body, ...(actions?.length && { actions }), ...(n.card === false && { card: false as const }), ...(n.window === true && { window: true as const }) };
        if (!schedule(user.id, notice))
          throw new Refused("invalid", tr("每个插件最多排队 {{count}} 条通知", { count: MOST }));
        return;
      }
      case "ui.toast":
        return snack(text(args[0], 200));
      case "ui.confirm":
        return confirm({ title: said(m.name), body: text(args[0], 500), ok: tr("确定") });
      case "ui.open": {
        const id = text(args[0], 36);
        if (board.task(id)) return select(id);
        if (board.hasFolder(id) && board.shows(id, "tree")) return navigate(folderUrl(id));
        throw new Refused("not_found", tr("事项或文件夹不存在"));
      }
      case "ui.pickTask":
        return pick("task");
      case "ui.pickFolder":
        return pick("folder");
      case "ui.pickDate":
        return pick("date");
      case "ui.pickLook": {
        const asked = lookOf(args[0]);
        return wait<Look>((done) =>
          setLooking({
            ...asked,
            done(look) {
              setLooking(null);
              done(look);
            },
          }),
        );
      }
      case "ui.choose": {
        const items = options(args[0]);
        const how = args[1] as { at?: unknown; value?: unknown } | null;
        const shown = frame.current!;
        const at = placed(how?.at, shown.getBoundingClientRect());
        const value = typeof how?.value === "string" ? how.value : undefined;
        return wait<string>((done) =>
          setChoosing({
            items,
            value,
            at,
            frame: shown,
            done(chosen) {
              setChoosing(null);
              done(chosen);
            },
          }),
        );
      }
      case "ui.pickTime": {
        const how = args[0] as { at?: unknown; value?: unknown; optional?: unknown } | null;
        const shown = frame.current!;
        const at = placed(how?.at, shown.getBoundingClientRect());
        const value = how?.value === undefined || how.value === "" ? "" : checked(how.value, checkTime);
        return wait<string>((done) =>
          setTiming({
            value,
            optional: how?.optional === true,
            at,
            frame: shown,
            done(time) {
              setTiming(null);
              done(time);
            },
          }),
        );
      }
      case "ui.dialog": {
        if (at.place === "background") throw new Refused("unsupported", tr("后台无法打开对话框"));
        const id = text(args[0], 64);
        if (!m.dialogs?.some((d) => d.id === id)) throw new Refused("not_found", tr("plugin.json 的 dialogs 中没有 {{id}}", { id }));
        const how = args[1] as { title?: unknown; args?: unknown } | null;
        const title = text(how?.title, 100);
        const with_ = how?.args === undefined ? undefined : given(how.args);
        return wait<Json>((done) =>
          setDialog({
            id,
            title,
            args: with_,
            done(result) {
              setDialog(null);
              done(result);
            },
          }),
        );
      }
      case "ui.openUrl": {
        const url = text(args[0], 2000);
        if (!/^https?:\/\//i.test(url)) throw new Refused("invalid", tr("仅可打开 http 和 https 网址"));
        // Seen and agreed to first: what a plugin read could go in the address, to a site it may not reach.
        if (at.place === "background") throw new Refused("unsupported", tr("后台无法打开网页"));
        if ((await confirm({ title: tr("打开网页？"), body: tr("“{{name}}”请求打开 {{url}}", { name: said(m.name), url }), ok: tr("打开") })) && !signal.aborted && live()) window.open(url, "_blank", "noopener");
        return;
      }
      case "ui.close":
        if (!onClose) throw new Refused("unsupported", tr("仅对话框可关闭自身"));
        return onClose(args[0] === undefined ? undefined : given(args[0]));
      case "format.date":
        return dateOf(day(checked(args[0], checkDate)), new Date());
      case "format.due":
        return dueLabel(due(args[0]), new Date(), args[1] === true);
      case "format.markdown":
        return (await import("./markdown")).markdownHtml(checked(args[0], checkDescription));
      case "history": {
        if (!may("read") || plugin.scope) throw new Refused("forbidden", tr("插件无读取改动记录的权限"));
        const o = args[0] as Record<string, unknown> | null;
        if (typeof o !== "object" || o === null) throw new Refused("invalid", tr("选项应为 {limit, before, batch, plugin, deleted}"));
        const { limit, before, batch, plugin: by, deleted } = o;
        return (await asked(tr("读取改动记录"), api<{ data: LogBatch[] }>("POST", "/tools/log", { limit, before, batch, plugin: by, deleted }, undefined, { user: user.id }))).data;
      }
      case "undo": {
        writing(run);
        await wrote(plugin.id);
        if (!may("undo")) throw denied("undo");
        if (plugin.scope) throw new Refused("forbidden", tr("只能修改部分事项的插件不能撤销改动"));
        const batch = args[0];
        if (!Number.isSafeInteger(batch)) throw new Refused("invalid", tr("应为 nt.history 中的批次号"));
        const [found] = (await asked(tr("读取改动记录"), api<{ data: LogBatch[] }>("POST", "/tools/log", { batch }, undefined, { user: user.id }))).data;
        if (!found) throw new Refused("not_found", tr("批次 {{batch}} 不存在或已过期", { batch }));
        if (!live()) return;
        const made = await online([{ op: "undo", mutation: found.id }], signal, run);
        return made.effects.length ? made.seq : null;
      }
      case "files.attach": {
        writing(run);
        await wrote(plugin.id);
        if (!may("attach")) throw denied("attach");
        const [task, blob, name] = [text(args[0], 36), args[1], args[2]];
        if (!(blob instanceof Blob) || typeof name !== "string") throw new Refused("invalid", tr("应为事项 ID、文件和名字"));
        if (!live()) return;
        // Checked again once kept: the task may have moved meanwhile.
        const reached = () => !plugin.scope || seenBy(store.getView().all, plugin.id, true, plugin.scope).tasks.some((t) => t.id === task);
        const unreached = () => new Refused("forbidden", tr("插件只能修改选定的文件夹中的事项"));
        if (!reached()) throw unreached();
        // Named as one added in the app is, among those the task has.
        let refused = "";
        const [planned] = plan([new File([blob], name, { type: blob.type })], store.getView().board.attachments(task).map((a) => a.name), (why) => (refused = why));
        if (!planned) throw new Refused("invalid", refused);
        const bytes = await bytesOf(planned).catch((e: unknown) => {
          throw e instanceof UserError ? new Refused("invalid", e.message) : e;
        });
        await files.keep(planned.id, bytes).catch((e: unknown) => {
          throw new Refused("failed", forUser(tr("添加附件"), e));
        });
        if (!live()) return void dropFiles(user.id, [planned.id]);
        try {
          if (!reached()) throw unreached();
          commit(addOps([{ id: planned.id, name: planned.name, type: planned.type, size: bytes.size }], { task_id: task }), signal, plugin.id, run);
        } catch (e) {
          void dropFiles(user.id, [planned.id]);
          throw e;
        }
        return planned.id;
      }
      case "files.read": {
        const id = text(args[0], 36);
        const seen = () => seenBy(store.getView().all, plugin.id, may("read"), plugin.scope).attachments.find((a) => a.id === id);
        const a = seen();
        if (!a) throw new Refused("not_found", tr("附件不存在"));
        const blob = await asked(tr("读取附件"), files.blob(a));
        // Moved out of its reach as it was read.
        if (seen()?.file !== a.file) throw new Refused("not_found", tr("附件不存在"));
        return blob;
      }
      case "files.open": {
        tapped();
        const o: { accept?: unknown; multiple?: unknown } = typeof args[0] === "object" && args[0] !== null ? args[0] : {};
        const { accept = "", multiple = false } = o;
        if (typeof accept !== "string" || typeof multiple !== "boolean") throw new Refused("invalid", tr("选项应为 {accept, multiple}"));
        return device(tr("选择文件"), pickFiles(accept, multiple));
      }
      case "files.save": {
        tapped();
        const file = args[0];
        if (!(file instanceof Blob)) throw new Refused("invalid", tr("应为文件和名字"));
        const as = { id: uuidv7(), name: text(args[1], 255), type: file.type || "application/octet-stream" };
        await device(tr("保存文件"), saveFile(as, file, signal));
        return;
      }
      case "device.copy":
        return device(tr("复制"), copyText(text(args[0], 100_000)));
      case "device.paste": {
        if (!may("clipboard")) throw denied("clipboard");
        if (!can.paste) throw new Refused("unsupported", tr("这台设备无法读取剪贴板"));
        tapped();
        // Asked of the browser before anything is waited on, as it counts the tap only so long.
        const read = app === "android" ? NextTodo.paste().then((r) => r.text ?? "") : navigator.clipboard.readText();
        return (await device(tr("读取剪贴板"), read)) || null;
      }
      case "device.share": {
        if (!can.share) throw new Refused("unsupported", tr("这台设备无法分享"));
        tapped();
        const data = shareData(args[0]);
        if (app === "harmony" && data.files.length && (data.text || data.url)) throw new Refused("unsupported", tr("鸿蒙上无法同时分享文字和文件"));
        if (app === "android" || app === "harmony") {
          const written = async (f: File) => {
            const as = { id: uuidv7(), name: f.name, type: f.type || "application/octet-stream" };
            await writeAttachment(as, f);
            return as;
          };
          const sent = async () => {
            const files = await Promise.all(data.files.map(written));
            if (signal.aborted) throw signal.reason;
            return NextTodo.share({ title: data.title, text: [data.text, data.url].filter(Boolean).join("\n") || undefined, files });
          };
          return device(tr("分享"), sent());
        }
        if (data.files.length && !navigator.canShare({ files: data.files })) throw new Refused("unsupported", tr("这台设备无法分享这类文件"));
        try {
          await navigator.share(data.files.length ? data : { title: data.title, text: data.text, url: data.url });
        } catch (e) {
          if (e instanceof DOMException && e.name === "AbortError") return;
          throw new Refused("failed", forUser(tr("分享"), e));
        }
        return;
      }
      case "device.vibrate": {
        const ms = args[0];
        if (typeof ms !== "number" || !Number.isInteger(ms) || ms < 1 || ms > 5000) throw new Refused("invalid", tr("应为 1 到 5000 毫秒"));
        if (!can.vibrate) throw new Refused("unsupported", tr("这台设备无法震动"));
        if (app === "ios" || app === "harmony") return device(tr("震动"), NextTodo.vibrate({ ms }));
        navigator.vibrate(ms);
        return;
      }
      case "device.keepAwake": {
        const on = args[0];
        if (typeof on !== "boolean") throw new Refused("invalid", tr("应为 true 或 false"));
        if (!can.keepAwake) throw new Refused("unsupported", tr("这台设备无法保持亮屏"));
        if (at.place === "background") throw new Refused("unsupported", tr("后台无法保持亮屏"));
        const k = awake.current;
        k.on = on;
        if (!on) return k.lock?.release();
        if (!k.lock || k.lock.released) await device(tr("保持亮屏"), keepOn(k));
        return;
      }
      case "device.location": {
        if (!may("location")) throw denied("location");
        if (!can.location) throw new Refused("unsupported", tr("这台设备无法获取位置"));
        const at = await device(tr("获取位置"), located());
        if (!at)
          throw new Refused("forbidden", app === null ? tr("未允许获取位置，请检查浏览器和系统的定位设置") : tr("未允许 NextTodo 获取位置，可在系统设置中允许"));
        return at;
      }
      case "ai.complete": {
        usingAi();
        const mine = `${user.id} ${plugin.id}`;
        if (asking.has(mine)) throw new Refused("too_fast", tr("插件上一次调用 AI 还没有回答"));
        asking.add(mine);
        try {
          const ask: AiAsk = { plugin: plugin.id, ...(await aiAsk(args[0])), config: localAiConfig(user.id) };
          if (!live()) return;
          return await api<AiAnswer>("POST", "/ai/complete", ask, AI_MS, { user: user.id }).catch((e: unknown) => {
            if (!(e instanceof ApiError)) throw e;
            const codes: Partial<Record<number, ErrorCode>> = { 400: "invalid", 403: "forbidden", 409: "unsupported", 429: "too_fast" };
            throw new Refused(codes[e.status] ?? "failed", forUser(tr("AI 回答"), e));
          });
        } finally {
          asking.delete(mine);
        }
      }
      case "ai.available": {
        usingAi();
        const c = localAiConfig(user.id) ?? serverInUse(await asked(tr("读取 AI 设置"), api<AiSettings | null>("GET", "/ai/settings", undefined, undefined, { user: user.id })));
        return c ? { model: c.model, images: c.vision } : null;
      }
      case "dates.next":
        return nextDue(await value<Repeat>("Repeat", args[0]), checked(args[1], checkDate), checked(args[2], checkDate));
      case "dates.times":
        return timesBetween(await value<Due>("Due", args[0]), checked(args[1], checkDate), checked(args[2], checkDate));
      case "dates.day": {
        const date = checked(args[0], checkDate);
        const region = store.getView().all.prefs?.holiday_region ?? "CN";
        const [l, f, term, off, name] = [lunarDate(date), festival(date), solarTerm(date), holidayIn(date, region), holidayName(date, region)];
        const d: CalendarDay = {
          ...(l && { lunar: { ...l, text: lunarText(l) } }),
          ...(f && { festival: f }),
          ...(term && { solarTerm: term }),
          ...(off && { holiday: off }),
          ...(name && { holidayName: name }),
        };
        return d;
      }
      case "auth.signIn": {
        if (at.place === "background") throw new Refused("unsupported", tr("后台无法登录其他网站"));
        // Only the main window hears the sign-in coming back (`nexttodo://oauth`, desktop.ts).
        if (inPanel) throw new Refused("unsupported", tr("仅可在主窗口中登录其他网站"));
        const url = address(text(args[0], 8000));
        if (url?.protocol !== "https:") throw new Refused("invalid", tr("登录页须为 https 网址"));
        if (!reaches(m.network ?? [], url.hostname)) throw new Refused("invalid", tr("登录页的网站须在 network 中"));
        if (url.searchParams.get("redirect_uri") !== AUTH_REDIRECT) throw new Refused("invalid", tr("redirect_uri 须为 nt.auth.redirect"));
        // Asking again ends the last one at once, declined or not.
        const mine = `${user.id} ${plugin.id}`;
        signing.get(mine)?.abort();
        const stop = new AbortController();
        signing.set(mine, stop);
        const ended = () => stop.abort();
        signal.addEventListener("abort", ended);
        try {
          const agreed = await confirm({ title: tr("登录其他网站？"), body: tr("“{{name}}”请求登录 {{site}} 上的账号", { name: said(m.name), site: url.hostname }), ok: tr("继续") });
          if (!agreed || stop.signal.aborted || !live()) return null;
          return await signIn(url, stop.signal);
        } finally {
          signal.removeEventListener("abort", ended);
          if (signing.get(mine) === stop) signing.delete(mine);
        }
      }
      case "backup": {
        if (!may("backup")) throw denied("backup");
        if (plugin.scope) throw new Refused("forbidden", tr("限定了范围的插件无法读取备份"));
        // Its backup is made by the app's native part, not by the server (docs/local/backup.md#备份); the devices
        // paired with such a computer use its account too.
        if (user.local) throw new Refused("unsupported", tr("本机模式中无法读取备份"));
        const mine = `${user.id} ${plugin.id}`;
        if (backingUp.has(mine)) throw new Refused("too_fast", tr("插件上一次读取的备份尚未完成"));
        backingUp.add(mine);
        try {
          return await asked(tr("读取备份"), fetchExport(isoDate(new Date())));
        } finally {
          backingUp.delete(mine);
        }
      }
      case "plugins.keys":
      case "plugins.get": {
        if (!may("read") || plugin.scope) throw new Refused("forbidden", tr("插件无读取其他插件数据的权限"));
        const of = text(args[0], 200);
        // Not what one removed left behind; one turned off here may well run elsewhere.
        const { plugins, plugin_data } = store.getView().board.snapshot;
        const shared = plugins.some((p) => p.id === of && p.package) ? plugin_data.filter((d) => d.plugin === of && d.key.startsWith("public:")) : [];
        return call === "plugins.keys" ? shared.map((d) => d.key) : shared.find((d) => d.key === args[1])?.value;
      }
      default:
        throw new Refused("unsupported", tr("这台设备上的 NextTodo 尚不支持 {{call}}", { call }));
    }
  });

  const send = (m: ToFrame) => frame.current?.contentWindow?.postMessage(m, "*");
  // What is behind the frame, for its cards to frost. Gone already as it is taken away, before what it listens to is
  // let go.
  const behind = useEffectEvent(() => {
    const shown = frame.current;
    if (shown && paintedBehind(at.place)) send({ nt: "backdrop", backdrop: backdrop(shown) });
  });
  const back = (n = 1) => {
    for (let i = 0; i < n; i++) send({ nt: "back" });
  };
  // A dialog's levels are its own way back (Modal's `onBack`).
  useBack("page", (at.place === "page" || at.place === "view") && levels.length ? back : null);
  const tellLevels = useEffectEvent((titles: (string | null)[]) => onLevels?.(titles.length ? { titles, back } : null));
  useEffect(() => {
    tellLevels(levels);
    return () => tellLevels([]);
  }, [levels]);
  const [ready, setReady] = useState(false);
  const started = useEffectEvent(() => {
    send({ nt: "event", event: "context", value: now() });
    send({ nt: "look", look: looks() });
    behind();
    if (themeFonts().length) send({ nt: "fonts", fonts: themeFonts() });
    setReady(true);
  });
  // The background, loaded, runs the plugin's actions for agents, one at a time. One that takes too long has the
  // frame loaded anew; those still waiting then, and as the frame goes, are answered at once, and none are run in it
  // after.
  const runs = useRef({ next: 0, answering: new Map<number, { run: Run; answered: (r: FrameRan) => void }>(), stopped: false });
  const stuck = useEffectEvent(() => onStuck());
  // The taps on its notifications, to the background once loaded, between the actions it runs for agents.
  const tellTaps = useEffectEvent(() => {
    if (at.place !== "background" || !ready || runs.current.answering.size || runs.current.stopped || !live()) return;
    for (const t of takeTaps(user.id, plugin.id, k.generation)) send({ nt: "event", event: "notification", value: { id: t.id, action: t.action } });
  });
  useEffect(() => {
    tellTaps();
    return onTaps(user.id, tellTaps);
  }, [ready, user.id]);
  const acts = at.place === "background" && !!m.agent?.actions.length;
  const [actions] = useState(() => m.agent?.actions ?? []);
  useEffect(() => {
    if (!acts || !ready) return;
    const { answering } = runs.current;
    let [last, over] = [Promise.resolve(), false];
    const unserve = serve({
      plugin: plugin.id,
      actions,
      run(action, args, id) {
        const done = last.then(
          () =>
            new Promise<FrameRan>((resolve) => {
              if (over || !live()) return resolve({ error: tr("插件的后台停止了运行") });
              const n = runs.current.next++;
              const run = { id, changes: action.changes ?? true };
              const answered = (r: FrameRan) => {
                clearTimeout(timer);
                answering.delete(n);
                if (inRun.current === run) inRun.current = null;
                resolve(r);
              };
              // The server's agent waits no longer.
              const timer = setTimeout(() => {
                // Loaded again: the taps go to the frame that takes its place.
                runs.current.stopped = true;
                answered({ error: tr("插件没有在 30 秒内回答") });
                end();
                stuck();
              }, RUN_MS);
              answering.set(n, { run, answered });
              send({ nt: "run", id: n, action: action.id, args });
            }),
        );
        last = done.then(() => undefined);
        return done;
      },
    });
    const end = () => {
      if (over) return;
      over = true;
      unserve();
      for (const { answered } of answering.values()) answered({ error: tr("插件的后台停止了运行") });
    };
    return end;
  }, [acts, ready, plugin.id, actions]);
  useEffect(() => {
    // Ends as the frame goes: what it asked for and is still waited on, a lock or a confirmation, does nothing
    // then.
    const gone = new AbortController();
    const heard = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow || !live()) return;
      const m = e.data as FromFrame;
      if (m?.nt === "error") return fail(String(m.message));
      // Only as the user did something just now, in the frame or elsewhere on the page: a frame can say so
      // whenever it likes. Firefox before 120 can't tell, and so doesn't count it.
      if (m?.nt === "active") return "userActivation" in navigator && navigator.userActivation.isActive && input();
      if (m?.nt === "height") return Number.isFinite(m.px) && setTall(Math.max(0, m.px));
      if (m?.nt === "levels") {
        // Dense, as deep as anyone goes, a title a line long.
        const titles = Array.isArray(m.titles) ? Array.from(m.titles.slice(0, MOST_LEVELS), level) : [undefined];
        if (titles.every((t): t is string | null => t !== undefined)) setLevels(titles);
        return;
      }
      // As if pressed here, from the frame the user is in alone.
      if (m?.nt === "escape")
        return live() && document.activeElement === frame.current && frame.current.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      if (m?.nt === "ready") return started();
      if (m?.nt === "running") {
        const going = runs.current.answering.get(m.id);
        if (going) inRun.current = going.run;
        return;
      }
      if (m?.nt === "ran") {
        const going = runs.current.answering.get(m.id);
        if (!going) return;
        going.answered(m);
        return tellTaps();
      }
      if (m?.nt !== "call" || typeof m.id !== "number") return;
      answer(String(m.call), Array.isArray(m.args) ? m.args : [], gone.signal).then(
        (ok) => live() && send({ nt: "reply", id: m.id, ok }),
        (e: unknown) => {
          if (gone.signal.aborted || !live()) return;
          if (!(e instanceof Refused)) throw e;
          send({ nt: "reply", id: m.id, error: { code: e.code, message: e.message } });
        },
      );
    };
    addEventListener("message", heard);
    return () => {
      removeEventListener("message", heard);
      gone.abort();
    };
  }, []);

  const told = JSON.stringify(context);
  useEffect(() => send({ nt: "event", event: "context", value: JSON.parse(told) as Context }), [told]);
  useEffect(
    () =>
      onThemeChange(() => {
        send({ nt: "look", look: looks() });
        behind();
      }),
    [],
  );
  useEffect(() => {
    if (!paintedBehind(at.place)) return;
    // Its size; and the window's and a computer's sidebar's, which move it without changing its size.
    const moved = new ResizeObserver(() => behind());
    for (const e of [frame.current!, document.documentElement, document.querySelector(".sidebar")]) if (e) moved.observe(e);
    return () => moved.disconnect();
  }, [at.place]);
  useEffect(() => onThemeFonts(() => send({ nt: "fonts", fonts: themeFonts() })), []);
  const reading = may("read");
  // What changed, told of: not with a scope, as what was then within it can't be told apart from what is now; it reads
  // what it may now on `data` instead (docs/design/plugins/permissions.md).
  const hears = reading && !plugin.scope;
  const tell = useEffectEvent((events: TaskEvent[]) => {
    if (!live()) return;
    for (const [event, value] of events) send({ nt: "event", event, value });
  });
  useEffect(() => {
    if (hears) return onTaskEvents(store, user.id, tell);
  }, [hears, store, user.id]);
  // Each change but plugins', by what it changed of what it read before these changes or reads after them.
  const heard = useEffectEvent((entries: LogEntry[], before: Base, after: Base) => {
    if (!live()) return;
    const theirs = entries.filter((e) => e.plugin === null);
    touched(
      theirs.map((e) => e.effects),
      before,
      after,
      plugin.id,
    ).forEach((did, i) => {
      const e = theirs[i];
      const changed: Changed = { ...did, by: e.user !== user.id ? "member" : e.actor !== null && e.actor !== AI_ACTOR ? "agent" : "user" };
      if (changed.tasks.length || changed.folders.length) send({ nt: "event", event: "changed", value: changed });
    });
  });
  useEffect(() => {
    if (hears) return store.hear(heard);
  }, [hears, store]);
  // Drawn again as the data it can read changes, whatever changed it: all of it with `read` and no scope, else what it
  // sees, its tasks' states too, which what it can't see changes; the background is not shown.
  const own = useRef<unknown[]>(undefined);
  useEffect(() => {
    if (at.place === "background") return;
    if (reading && !plugin.scope) {
      send({ nt: "event", event: "data", value: undefined });
      return;
    }
    const s = seenBy(all, plugin.id, reading, plugin.scope);
    const states = new Board(seenBy(all, plugin.id, true), board.now, board.me);
    const now = [
      ...all.plugin_data.filter((d) => d.plugin === plugin.id),
      ...[s.folders, s.tasks, s.tasks.map((t) => states.status(t)), s.completions, s.dependencies, s.attachments, s.shares, s.people].flat(),
      ...(reading ? [all.prefs, ...all.plugins] : []),
    ];
    const was = own.current;
    own.current = now;
    if (!was || now.length !== was.length || now.some((d, i) => d !== was[i])) send({ nt: "event", event: "data", value: undefined });
  }, [at.place, reading, all, board, plugin.id, plugin.scope]);

  const reached = plugin.scope && reach(all, plugin);
  return (
    <>
      <iframe
        ref={frame}
        className="plugin-frame"
        // Unseen till its page comes, as blank it may be opaque: in its place meanwhile, for the page made for it.
        style={{ ...(fit && { height: tall }), ...(doc === null && { visibility: "hidden" }) }}
        sandbox="allow-scripts"
        srcDoc={doc ?? undefined}
        title={said(m.name)}
      />
      {picking?.kind === "task" && <TaskPicker only={reached && ((t) => reached(t.folder_id))} onPick={(t) => picking.done(t.id)} onClose={() => picking.done(null)} />}
      {picking?.kind === "folder" && <FolderPicker mode="plugin" only={reached} onPick={picking.done} onClose={() => picking.done(null)} />}
      {picking?.kind === "date" && <DatePicker onPick={picking.done} onClose={() => picking.done(null)} />}
      {looking && <LookDialog name={looking.name} look={looking.look} onSave={looking.done} onClose={() => looking.done(null)} />}
      {choosing && <Choose {...choosing} />}
      {timing && <PickTime {...timing} />}
      {dialog && <PluginDialog plugin={plugin} on={on} {...dialog} />}
    </>
  );
}

/** NextTodo's dropdown, a `Select`'s menu, under `at` on the page; `value` ticked. What it hangs from is
 * in the app's outer element, out of any screen's transform, which `fixed` would be placed in. The choice is
 * told once the menu has closed and given the focus back to `frame`, for what opened it to take it again
 * then, not to have it taken away after. */
function Choose({ items, value, at, frame, done }: Choosing) {
  const root = useContext(RootContext);
  const [open, setOpen] = useState(true);
  const chosen = useRef<string | null>(null);
  useBack("dialog", open ? () => setOpen(false) : null);
  return (
    // Given a value always, for the choice to be told at once: left to itself, it is told later.
    <Choice.Root open={open} value={value ?? ""} onValueChange={(v) => (chosen.current = v)} onOpenChange={setOpen}>
      {createPortal(<Choice.Trigger className="choose-at" tabIndex={-1} aria-hidden style={{ left: at.x, top: at.y, width: at.width, height: at.height }} />, root ?? document.body)}
      <SelectMenu
        items={items}
        align="start"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          frame.focus();
          done(chosen.current);
        }}
      />
    </Choice.Root>
  );
}

/** NextTodo's time menu, as a task's “时间”, under `at` on the page, as `Choose` hangs its menu; the time told once the
 * menu has closed and given the focus back to `frame`, none if it is what it started from. */
function PickTime({ value, optional, at, frame, done }: Timing) {
  const root = useContext(RootContext);
  const [open, setOpen] = useState(true);
  const [time, setTime] = useState(value || nextFive(new Date()));
  return (
    <TimeMenu
      value={time}
      extra={value}
      optional={optional}
      open={open}
      onOpenChange={setOpen}
      onChange={setTime}
      onCloseAutoFocus={(e) => {
        e.preventDefault();
        frame.focus();
        done(time === value ? null : time);
      }}
    >
      {createPortal(<Popover.Anchor className="choose-at" aria-hidden style={{ left: at.x, top: at.y, width: at.width, height: at.height }} />, root ?? document.body)}
    </TimeMenu>
  );
}

/** Dialog `id` of `plugin`'s, opened on `on` with `args`: its `title`, or that of the level it is at; `done` told what
 * it closes with, `null` when the user closes it. */
function PluginDialog({ plugin, on, id, title, args, done }: { plugin: Plugin; on: On; id: string; title: string; args?: Json; done(result: Json | null): void }) {
  const [levels, setLevels] = useState<Levels | null>(null);
  return (
    <Modal title={levelNames(title, levels).at(-1)!} onClose={() => done(null)} onBack={levels ? () => levels.back() : undefined}>
      <PluginBlock plugin={plugin} at={{ place: "dialog", id }} on={on} args={args} onClose={(result) => done(result ?? null)} fit onLevels={setLevels} />
    </Modal>
  );
}

/** Plugin `plugin`'s frame `at`, or, failed, what says so with “重试” and “在这台设备上停用”
 * (docs/ui/plugins.md#出错). */
export function PluginBlock(p: Shown) {
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  const turn = useTurn(p.plugin.id);
  // Another package or data afresh, the frame anew: what ran is gone with what it was.
  const k = p.plugin.package!;
  if (!failed) return <PluginFrame key={`${round} ${k.file} ${k.generation}`} {...p} onError={() => setFailed(true)} />;
  return (
    <div className="plugin-failed">
      <span>{tr("插件出错")}</span>
      <div className="plugin-failed-actions">
        <button
          className="text-btn"
          onClick={() => {
            setFailed(false);
            setRound((r) => r + 1);
          }}
        >
          {tr("重试")}
        </button>
        <button className="text-btn" onClick={() => turn(false)}>
          {tr("在这台设备上停用")}
        </button>
      </div>
    </div>
  );
}
