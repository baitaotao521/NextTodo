// A plugin's frame (docs/design/plugins.md#运行): the file of its package for where it shows, run apart from
// NextTodo in a sandbox, its calls answered as its permissions allow. Which plugin and place a message is
// from is the frame it came from, never what it says.

import { useContext, useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Select as Choice } from "radix-ui";
import { useLocation } from "wouter";
import { ApiError } from "../api/http";
import type { Badge } from "../api/types/Badge";
import type { BadgeColor } from "../api/types/BadgeColor";
import type { Due } from "../api/types/Due";
import type { FileId } from "../api/types/FileId";
import type { FolderId } from "../api/types/FolderId";
import type { Manifest } from "../api/types/Manifest";
import type { Op } from "../api/types/Op";
import type { Plugin } from "../api/types/Plugin";
import type { PluginData } from "../api/types/PluginData";
import type { PluginId } from "../api/types/PluginId";
import type { TaskId } from "../api/types/TaskId";
import { MAX_OPS, Rejected } from "../domain/apply";
import { dateOf, day, dueLabel, isoDate } from "../domain/dates";
import { type Checked, checkDate, checkDescription, checkTime } from "../domain/text";
import { language, tr } from "../i18n";
import { input } from "../lock";
import { useSession, useUndo, useView } from "../session";
import type { Files } from "../sync/files";
import { exclusive } from "../sync/locks";
import { onThemeChange, useDark, useTheme } from "../theme";
import { useBack } from "../ui/back";
import { SelectMenu } from "../ui/controls";
import { Modal, RootContext, forUser, useFeedback } from "../ui/feedback";
import { useWide } from "../ui/hooks";
import { Calendar } from "../views/due";
import { folderUrl, useSelection } from "../views/nav";
import { FolderPicker, TaskPicker } from "../views/pickers";
import { said, useTurn } from "../views/plugin-switches";
import type { Context, Data, ErrorCode, Place } from "./api";
import { srcdoc } from "./frame";
import { look } from "./look";
import { files as unzip } from "./package";
import type { FromFrame, ToFrame } from "./protocol";
import { onTaskEvents } from "./events";
import { readOps } from "./ops";
import { type Served, devFile, useServed } from "./dev";
import { canNotify } from "./here";
import { MOST, cancel, schedule } from "./notices";
import { running } from "./safety";

/** Where in a plugin a frame shows: the place, and the id in plugin.json of its page, view, panel or
 * menu item. */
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
  const places = { page: m.pages, view: m.views, panel: m.panels, menu: m.menus }[place] ?? [];
  return places.find((p) => p.id === id)!.file;
}

/** Each package's files, read once for all its frames; read again after failing, offline say. */
const unpacked = new Map<FileId, Promise<Map<string, Uint8Array<ArrayBuffer>>>>();
function packageFiles(files: Files, file: FileId) {
  let found = unpacked.get(file);
  if (!found) {
    found = files.blob({ file, type: "application/zip" }).then(async (b) => unzip(new Uint8Array(await b.arrayBuffer())));
    found.catch(() => unpacked.delete(file));
    unpacked.set(file, found);
  }
  return found;
}

/** Hands `path` in package `file` to `got` once it is read, none when the package has no such file; read again
 * once online, should the package not have been kept here then. Until what it gives is called. */
function readPackage(files: Files, file: FileId, path: string, got: (bytes: Uint8Array<ArrayBuffer> | undefined) => void) {
  let live = true;
  const read = () =>
    void packageFiles(files, file).then(
      (all) => live && got(all.get(path)),
      (e: unknown) => {
        if (!(e instanceof ApiError)) throw e;
      },
    );
  read();
  addEventListener("online", read);
  return () => {
    live = false;
    removeEventListener("online", read);
  };
}

/** `path`, a picture in package `file`, as its address: an icon is an SVG, whatever its name; a screenshot a PNG
 * or JPEG, which browsers tell by its bytes. None till it is read: the puzzle piece meanwhile, for an icon. */
export function usePackageImage(file: FileId, path: string, kind: "icon" | "screenshot"): string | undefined {
  const { files } = useSession();
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    let made: string | undefined;
    const stop = readPackage(files, file, path, (picture) => {
      if (!picture || made) return;
      made = URL.createObjectURL(new Blob([picture], { type: kind === "icon" ? "image/svg+xml" : "" }));
      setUrl(made);
    });
    return () => {
      stop();
      if (made) URL.revokeObjectURL(made);
      setUrl(undefined);
    };
  }, [files, file, path, kind]);
  return url;
}

/** `path`, a text file in package `file`; none till it is read, nor when the package has no such file. */
export function usePackageText(file: FileId, path: string): string | undefined {
  const { files } = useSession();
  const [text, setText] = useState<string>();
  useEffect(() => {
    const stop = readPackage(files, file, path, (bytes) => bytes && setText(new TextDecoder().decode(bytes)));
    return () => {
      stop();
      setText(undefined);
    };
  }, [files, file, path]);
  return text;
}

/** Why a call is turned down, as the frame is told. */
class Refused {
  constructor(
    readonly code: ErrorCode,
    readonly message: string,
  ) {}
}

/** `v`, text of 1 to `max` characters, as a call's argument must be. */
function text(v: unknown, max: number): string {
  if (typeof v !== "string" || !v.trim() || v.length > max) throw new Refused("invalid", tr("文字不能为空，最多 {{count}} 字", { count: max }));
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

function due(v: unknown): Due {
  const d = v as Partial<Due> | null;
  if (typeof d !== "object" || d === null) throw new Refused("invalid", tr("截止应为 {date, time?}"));
  return { date: checked(d.date, checkDate), ...(d.time !== undefined && { time: checked(d.time, checkTime) }) };
}

const COLORS: BadgeColor[] = ["primary", "error", "warn", "neutral"];

/** `v`, a badge as `nt.badges.set` takes it, its text left for the store to check as the server does. */
function badge(v: unknown): Badge | null {
  if (v === null) return null;
  const b = v as Partial<Record<keyof Badge, unknown>> | undefined;
  const color = COLORS.find((c) => c === b?.color);
  if (typeof b?.text !== "string" || !color) throw new Refused("invalid", tr("小标签应为 {text, color} 或 null，color 为 primary、error、warn、neutral 之一"));
  return { text: b.text, color };
}

/** Whether `v` is JSON as it is: what a frame sends may be any value a structured clone carries. */
function json(v: unknown): boolean {
  if (v === null || typeof v === "boolean" || typeof v === "string") return true;
  if (typeof v === "number") return Number.isFinite(v);
  if (Array.isArray(v)) return v.every(json);
  return typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype && Object.values(v).every(json);
}

/** When each plugin wrote on this device in the last minute, at most `WRITES` times, in all its frames in all
 * pages (docs/design/plugins.md#运行). */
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

const CODES: readonly string[] = ["forbidden", "invalid", "not_found", "conflict"] satisfies ErrorCode[];

/** Where a frame is and what it runs on now, as it is told. */
function useFrameContext({ place, id }: At, on: On): Context {
  const { user } = useSession();
  const wide = useWide();
  const base = useTheme();
  const dark = useDark();
  return { place, ...(id && { id }), ...on, user: user.id, language, theme: { base, dark }, layout: wide ? "wide" : "narrow", can: { notify: canNotify } };
}

/** What a frame shows and where: on what, closing the dialog it is in, and whether it is as tall as what it
 * shows (`fit`) or fills where it is put. */
interface Shown {
  plugin: Plugin;
  at: At;
  on?: On;
  onClose?(): void;
  fit?: boolean;
}

/** Plugin `plugin`'s frame `at`, on `on`; in developer mode with its pages from the dev server, anew each time it
 * builds the plugin, calls under way going with the frame they came from. */
export function PluginFrame(p: Shown & { onError(message: string): void }) {
  const served = useServed(p.plugin);
  return <Frame key={served && `${served.address} ${served.version}`} {...p} served={served} />;
}

function Frame({ plugin, at, on = {}, onClose, fit, onError, served }: Shown & { onError(message: string): void; served?: Served }) {
  const session = useSession();
  const { files, user, store } = session;
  const [going] = useState(session.goingAsNow);
  const { board } = useView();
  const { snack, confirm } = useFeedback();
  const undo = useUndo();
  const [, navigate] = useLocation();
  const { select } = useSelection();
  const k = plugin.package!;
  const m = k.manifest;
  const frame = useRef<HTMLIFrameElement>(null);
  const [doc, setDoc] = useState<string | null>(null);
  const [tall, setTall] = useState(0);
  const context = useFrameContext(at, on);
  const may = (p: "read" | "write" | "notify") => !!m.permissions?.includes(p) || (p === "read" && !!m.permissions?.includes("write"));
  const key = useId();
  useEffect(() => running(key, plugin.id), [key, plugin.id]);
  // NextTodo's panel the frame waits on, its choice told by `done`.
  const [picking, setPicking] = useState<{ kind: "task" | "folder" | "date"; done(picked: string | null): void } | null>(null);
  // NextTodo's dropdown the frame waits on, for `nt.ui.choose`.
  const [choosing, setChoosing] = useState<Choosing | null>(null);
  const pick = (kind: "task" | "folder" | "date") =>
    new Promise<string | null>((resolve) =>
      setPicking({
        kind,
        done(picked) {
          setPicking(null);
          resolve(picked);
        },
      }),
    );

  const fail = useEffectEvent((message: string) => onError(message));
  // What the frame is on as it starts, and again as it has loaded: as it may be by then, the package read.
  const now = useEffectEvent(() => context);
  const load = useEffectEvent(async () => {
    const path = fileAt(m, at);
    const html = served ? await devFile(served, path) : (await packageFiles(files, k.file)).get(path);
    if (!html) throw new Error(tr("插件包中缺少 {{file}}", { file: path }));
    return srcdoc(new TextDecoder().decode(html), { network: m.network ?? [], context: now(), look: look() });
  });
  useEffect(() => {
    let live = true;
    load().then(
      (made) => live && setDoc(made),
      (e: unknown) => live && fail(forUser(tr("读取插件包"), e)),
    );
    return () => void (live = false);
  }, [k.file, at.place, at.id]);

  const commit = (ops: Op[], signal: AbortSignal, by?: PluginId) => {
    if (signal.aborted) throw signal.reason;
    try {
      return store.commit(ops, by);
    } catch (e) {
      if (!(e instanceof Rejected)) throw e;
      throw new Refused(CODES.includes(e.code) ? (e.code as ErrorCode) : "invalid", e.message);
    }
  };
  // The data as it is when asked, a change just taken in from another page with it (events.ts).
  const kept = () => store.getView().board.snapshot.plugin_data.filter((d) => d.plugin === plugin.id);
  const answer = useEffectEvent(async (call: string, args: unknown[], signal: AbortSignal): Promise<unknown> => {
    switch (call) {
      case "data": {
        if (!may("read")) throw new Refused("forbidden", tr("插件无读取事项的权限"));
        const { board } = store.getView();
        const s = board.snapshot;
        const data: Data = {
          user,
          folders: s.folders,
          tasks: s.tasks.map((t) => ({ ...t, status: board.status(t) })),
          dependencies: s.dependencies,
          completions: s.completions,
          shares: s.shares,
          people: s.people,
        };
        return data;
      }
      case "apply": {
        if (!may("write")) throw new Refused("forbidden", tr("插件无修改事项的权限"));
        await wrote(plugin.id);
        const read = await readOps(args[0]);
        if (!read.ok) throw new Refused(read.code, read.message);
        if (!read.ops.length) return;
        const { id, effects } = commit(read.ops, signal, plugin.id);
        const deleted = effects.filter((e) => e.kind === "task" && !e.after).length;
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
        await wrote(plugin.id);
        return void commit([{ op: "plugin.set", plugin: plugin.id, generation: k.generation, key: text(args[0], 200), value }], signal);
      }
      case "badges.list":
        return store.getView().board.snapshot.plugin_badges.filter((b) => b.plugin === plugin.id).map(({ task, text, color }) => ({ task, badge: { text, color } }));
      case "badges.set": {
        const given = typeof args[0] === "string" ? { [args[0]]: args[1] } : args[0];
        if (typeof given !== "object" || given === null || Array.isArray(given)) throw new Refused("invalid", tr("应为事项 ID 和小标签，或一组 {事项 ID: 小标签}"));
        const ops: Op[] = Object.entries(given).map(([task, b]) => ({ op: "plugin.badge", plugin: plugin.id, generation: k.generation, task, badge: badge(b) }));
        if (ops.length > MAX_OPS) throw new Refused("invalid", tr("每次最多 {{max}} 个操作，本次有 {{count}} 个", { count: ops.length, max: MAX_OPS }));
        if (!ops.length) return;
        await wrote(plugin.id);
        return void commit(ops, signal);
      }
      case "notify.schedule":
      case "notify.cancel": {
        if (!may("notify")) throw new Refused("forbidden", tr("插件无发送通知的权限"));
        if (!canNotify) throw new Refused("unsupported", tr("这台设备无法发送通知"));
        if (call === "notify.cancel") {
          const id = text(args[0], 64);
          await wrote(plugin.id);
          if (signal.aborted) throw signal.reason;
          return cancel(user.id, plugin.id, id);
        }
        const n = (args[0] ?? {}) as { id?: unknown; at?: unknown; title?: unknown; body?: unknown };
        const [id, title] = [text(n.id, 64), text(n.title, 100)];
        const body = n.body === undefined || n.body === "" ? "" : text(n.body, 500);
        const now = Date.now();
        if (typeof n.at !== "number" || !Number.isInteger(n.at) || n.at > now + AHEAD_MS) throw new Refused("invalid", tr("时间应为 30 天以内的 Unix 毫秒"));
        await wrote(plugin.id);
        if (signal.aborted) throw signal.reason;
        // Signed out or switched away, the app has the last `made` of the user's: none after it.
        if (!going()) throw new Refused("failed", tr("已退出登录"));
        if (!schedule(user.id, { plugin: plugin.id, generation: k.generation, id, at: n.at, title, body }))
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
        if (board.hasFolder(id)) return navigate(folderUrl(id));
        throw new Refused("not_found", tr("事项或文件夹不存在"));
      }
      case "ui.pickTask":
        return pick("task");
      case "ui.pickFolder":
        return pick("folder");
      case "ui.pickDate":
        return pick("date");
      case "ui.choose": {
        const items = options(args[0]);
        const how = args[1] as { at?: unknown; value?: unknown } | null;
        const shown = frame.current!;
        const at = placed(how?.at, shown.getBoundingClientRect());
        const value = typeof how?.value === "string" ? how.value : undefined;
        return new Promise<string | null>((resolve) =>
          setChoosing({
            items,
            value,
            at,
            frame: shown,
            done(chosen) {
              setChoosing(null);
              resolve(chosen);
            },
          }),
        );
      }
      case "ui.openUrl": {
        const url = text(args[0], 2000);
        if (!/^https?:\/\//i.test(url)) throw new Refused("invalid", tr("仅可打开 http 和 https 网址"));
        // Seen and agreed to first: what a plugin read could go in the address, to a site it may not reach.
        if (at.place === "background") throw new Refused("unsupported", tr("后台无法打开网页"));
        if ((await confirm({ title: tr("打开网页？"), body: tr("“{{name}}”请求打开 {{url}}", { name: said(m.name), url }), ok: tr("打开") })) && !signal.aborted) window.open(url, "_blank", "noopener");
        return;
      }
      case "ui.close":
        if (!onClose) throw new Refused("unsupported", tr("仅对话框可关闭自身"));
        return onClose();
      case "format.date":
        return dateOf(day(checked(args[0], checkDate)), new Date());
      case "format.due":
        return dueLabel(due(args[0]), new Date(), args[1] === true);
      case "format.markdown":
        return (await import("./markdown")).markdownHtml(checked(args[0], checkDescription));
      default:
        throw new Refused("unsupported", tr("这台设备上的 NextTodo 尚不支持 {{call}}", { call }));
    }
  });

  const send = (m: ToFrame) => frame.current?.contentWindow?.postMessage(m, "*");
  const started = useEffectEvent(() => {
    send({ nt: "event", event: "context", value: now() });
    send({ nt: "look", look: look() });
  });
  useEffect(() => {
    // Ends as the frame goes: what it asked for and is still waited on, a lock or a confirmation, does nothing
    // then.
    const gone = new AbortController();
    const heard = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const m = e.data as FromFrame;
      if (m?.nt === "error") return fail(String(m.message));
      // Only as the user did something just now, in the frame or elsewhere on the page: a frame can say so
      // whenever it likes. Firefox before 120 can't tell, and so doesn't count it.
      if (m?.nt === "active") return "userActivation" in navigator && navigator.userActivation.isActive && input();
      if (m?.nt === "height") return Number.isFinite(m.px) && setTall(Math.max(0, m.px));
      if (m?.nt === "ready") return started();
      if (m?.nt !== "call" || typeof m.id !== "number") return;
      answer(String(m.call), Array.isArray(m.args) ? m.args : [], gone.signal).then(
        (ok) => send({ nt: "reply", id: m.id, ok }),
        (e: unknown) => {
          if (gone.signal.aborted) return;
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
  useEffect(() => onThemeChange(() => send({ nt: "look", look: look() })), []);
  const reads = may("read");
  useEffect(() => {
    if (reads) return onTaskEvents(store, user.id, (events) => events.forEach(([event, value]) => send({ nt: "event", event, value })));
  }, [reads, store, user.id]);
  // Drawn again as the data it can read changes, whatever changed it: all of it with `read`, else its own;
  // the background is not shown.
  const own = useRef<PluginData[]>(undefined);
  useEffect(() => {
    if (at.place === "background") return;
    const [was, now] = [own.current, board.snapshot.plugin_data.filter((d) => d.plugin === plugin.id)];
    own.current = now;
    if (reads || !was || now.length !== was.length || now.some((d, i) => d !== was[i])) send({ nt: "event", event: "data", value: undefined });
  }, [at.place, reads, board, plugin.id]);

  if (doc === null) return null;
  return (
    <>
      <iframe ref={frame} className="plugin-frame" style={fit ? { height: tall } : undefined} data-empty={(fit && tall === 0) || undefined} sandbox="allow-scripts" srcDoc={doc} title={said(m.name)} />
      {picking?.kind === "task" && <TaskPicker onPick={(t) => picking.done(t.id)} onClose={() => picking.done(null)} />}
      {picking?.kind === "folder" && <FolderPicker mode="plugin" onPick={picking.done} onClose={() => picking.done(null)} />}
      {picking?.kind === "date" && <PickDate onDone={picking.done} />}
      {choosing && <Choose {...choosing} />}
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

function PickDate({ onDone }: { onDone(date: string | null): void }) {
  const [date, setDate] = useState(() => isoDate(new Date()));
  return (
    <Modal title={tr("选择日期")} onClose={() => onDone(null)}>
      <Calendar value={date} onChange={setDate} onPicked={onDone} />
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
