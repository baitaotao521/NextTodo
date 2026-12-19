// Runs in a plugin's frame, put there by NextTodo before the plugin's own scripts: makes the global `nt`
// (api.ts) of the messages to and from NextTodo (protocol.ts). Built into a script of its own
// (vite.config.ts, `?script`), so it imports types only.

import type { Events, Nt } from "./api";
import type { Backdrop, Call, FromFrame, Look, Start, ThemeFontFile, ToFrame } from "./protocol";

const start: Start = JSON.parse(document.currentScript!.dataset.nt!);
const send = (m: FromFrame) => parent.postMessage(m, "*");

/** The rules of the page's plain buttons and fields, as NextTodo draws its own (look.ts): after frame.css, before the
 * plugin's own styles. */
const plain = document.head.appendChild(document.createElement("style"));

function look({ dark, theme, controls, motion, variables, plain: rules, room }: Look) {
  plain.textContent = rules;
  const root = document.documentElement;
  root.style.colorScheme = dark ? "dark" : "light";
  if (room) {
    root.style.padding = room;
    // Shadows reaching further down than the room below fade out over it rather than end on a line; at the page's end,
    // not the frame's, what stays at the frame's foot as the page scrolls staying as it is.
    const fading = `linear-gradient(#000 calc(100% - ${root.style.paddingBottom}), transparent)`;
    root.style.setProperty("-webkit-mask-image", fading);
    root.style.setProperty("mask-image", fading);
  }
  Object.assign(root.dataset, { ntTheme: theme, ntControls: controls, ntMotion: motion, ntScheme: dark ? "dark" : "light" });
  for (const [name, value] of Object.entries(variables)) root.style.setProperty(name, value);
}
look(start.look);

/** Under the page, what is behind the frame in NextTodo's window, for the cards to frost; its pictures, by their URL
 * there, as this frame reads them. */
let behind: HTMLStyleElement | undefined;
let pictures = new Map<string, string>();
function backdrop(b: Backdrop | null) {
  const own = new Map(Object.entries(b?.pictures ?? {}).map(([url, blob]) => [url, pictures.get(url) ?? URL.createObjectURL(blob)]));
  for (const [url, mine] of pictures) if (!own.has(url)) URL.revokeObjectURL(mine);
  pictures = own;
  behind ??= document.head.appendChild(document.createElement("style"));
  if (!b) return void (behind.textContent = "");
  let image = b.image;
  for (const [url, mine] of own) image = image.replaceAll(url, mine);
  behind.textContent = `:root::before { content: ""; position: fixed; z-index: -1; pointer-events: none;
    left: ${-b.x}px; top: ${-b.y}px; width: ${b.width}px; height: ${b.height}px; background-color: ${b.color};
    background-image: ${image}; background-size: ${b.size}; background-position: ${b.position}; background-repeat: ${b.repeat}; }`;
}

/** The theme's fonts added here, taken off for those of the next. */
let faces: FontFace[] = [];
function fonts(files: ThemeFontFile[]) {
  for (const f of faces) document.fonts.delete(f);
  faces = files.map((f) => new FontFace(f.family, f.bytes, { weight: f.weight, style: f.style }));
  for (const f of faces) document.fonts.add(f);
}

const waiting = new Map<number, { resolve(value: unknown): void; reject(e: Error): void }>();
let calls = 0;
function call<T>(name: Call, ...args: unknown[]): Promise<T> {
  const id = calls++;
  send({ nt: "call", id, call: name, args });
  return new Promise((resolve, reject) => waiting.set(id, { resolve: resolve as (value: unknown) => void, reject }));
}

const listeners = new Map<keyof Events, Set<(value: never) => void>>();
const levels: { back(): void; title: string | null }[] = [];
/** As NextTodo shows them (host.tsx). */
const MOST_LEVELS = 20;
const told = () => send({ nt: "levels", titles: levels.map((l) => l.title) });
const handlers = new Map<string, (args: never) => unknown>();

async function run(id: number, action: string, args: unknown) {
  const handler = handlers.get(action);
  if (!handler) return send({ nt: "ran", id, unhandled: true });
  send({ nt: "running", id });
  try {
    send({ nt: "ran", id, ok: (await handler(args as never)) ?? null });
  } catch (e) {
    send({ nt: "ran", id, error: e instanceof Error ? e.message : String(e) });
  }
}

addEventListener("message", (e) => {
  if (e.source !== parent) return;
  const m = e.data as ToFrame;
  if (m.nt === "reply") {
    const w = waiting.get(m.id);
    waiting.delete(m.id);
    if ("error" in m) w?.reject(Object.assign(new Error(m.error.message), { name: "NtError", code: m.error.code }));
    else w?.resolve(m.ok);
    return;
  }
  if (m.nt === "look") return look(m.look);
  if (m.nt === "fonts") return fonts(m.fonts);
  if (m.nt === "backdrop") return backdrop(m.backdrop);
  if (m.nt === "run") return void run(m.id, m.action, m.args);
  if (m.nt === "back") {
    const level = levels.pop();
    if (!level) return;
    told();
    return level.back();
  }
  if (m.event === "context") Object.assign(nt, { context: m.value });
  const { event, value } = m;
  for (const listener of listeners.get(event) ?? []) (listener as (value: unknown) => void)(value);
});

const nt: Nt = {
  context: start.context,
  on(event, listener) {
    const set = listeners.get(event) ?? new Set();
    listeners.set(event, set.add(listener as (value: never) => void));
    return () => void set.delete(listener as (value: never) => void);
  },
  data: () => call("data"),
  apply: (ops) => call("apply", ops),
  // UUIDv7: the time in milliseconds, the version, random bits with the variant's two in front.
  id: () => {
    const time = Date.now().toString(16).padStart(12, "0");
    const random = [...crypto.getRandomValues(new Uint8Array(10))].map((b) => b.toString(16).padStart(2, "0")).join("");
    const variant = ((parseInt(random[3], 16) & 3) | 8).toString(16);
    return `${time.slice(0, 8)}-${time.slice(8)}-7${random.slice(0, 3)}-${variant}${random.slice(4, 7)}-${random.slice(7, 19)}`;
  },
  storage: {
    get: (key) => call("storage.get", key),
    set: (key, value) => call("storage.set", key, value),
    remove: (key) => call("storage.remove", key),
    keys: () => call("storage.keys"),
  },
  badges: { set: (...args: unknown[]) => call("badges.set", ...args), list: () => call("badges.list") },
  marks: { set: (...args: unknown[]) => call("marks.set", ...args), list: (from: string, to: string) => call("marks.list", from, to) },
  notify: {
    schedule: (n) => call("notify.schedule", n),
    cancel: (id) => call("notify.cancel", id),
    list: () => call("notify.list"),
  },
  ui: {
    open: (id) => call("ui.open", id),
    toast: (text) => call("ui.toast", text),
    confirm: (text) => call("ui.confirm", text),
    pickTask: () => call("ui.pickTask"),
    pickFolder: () => call("ui.pickFolder"),
    pickDate: () => call("ui.pickDate"),
    pickLook: (look) => call("ui.pickLook", look),
    choose: (options, { at, value }) => {
      const { x, y, width, height } = at.getBoundingClientRect();
      return call("ui.choose", options, { at: { x, y, width, height }, value });
    },
    openUrl: (url) => call("ui.openUrl", url),
    close: (result) => call("ui.close", result),
    dialog: (id, { title, args }) => call("ui.dialog", id, { title, args }),
    pickTime: ({ at, value, optional }) => {
      const { x, y, width, height } = at.getBoundingClientRect();
      return call("ui.pickTime", { at: { x, y, width, height }, value, optional });
    },
    onBack: (back, { title } = {}) => {
      if (levels.length === MOST_LEVELS) throw Object.assign(new Error(nt.context.language === "zh" ? "最多 20 层" : "At most 20 levels"), { name: "NtError", code: "invalid" });
      const level = { back, title: title ?? null };
      levels.push(level);
      told();
      return () => {
        if (!levels.includes(level)) return;
        levels.splice(levels.indexOf(level), 1);
        told();
      };
    },
  },
  actions: {
    handle: (id, handler) => void handlers.set(id, handler),
  },
  history: (options) => call("history", options ?? {}),
  undo: (batch) => call("undo", batch),
  files: {
    read: (attachment) => call("files.read", attachment),
    attach: (task, file, name) => call("files.attach", task, file, name),
    open: (options) => call("files.open", options ?? {}),
    save: (file, name) => call("files.save", file, name),
  },
  device: {
    copy: (text) => call("device.copy", text),
    paste: () => call("device.paste"),
    share: (data) => call("device.share", data),
    vibrate: (ms) => call("device.vibrate", ms),
    keepAwake: (on) => call("device.keepAwake", on),
    location: () => call("device.location"),
    storage: {
      get: (key) => call("device.storage.get", key),
      set: (key, value) => call("device.storage.set", key, value),
      remove: (key) => call("device.storage.remove", key),
      keys: () => call("device.storage.keys"),
    },
  },
  dates: {
    next: (repeat, due, today) => call("dates.next", repeat, due, today),
    times: (due, from, to) => call("dates.times", due, from, to),
    day: (date) => call("dates.day", date),
  },
  ai: {
    complete: (request) => call("ai.complete", request),
    available: () => call("ai.available"),
  },
  auth: {
    redirect: start.redirect,
    signIn: (url) => call("auth.signIn", url),
  },
  backup: () => call("backup"),
  plugins: {
    keys: (plugin) => call("plugins.keys", plugin),
    get: (plugin, key) => call("plugins.get", plugin, key),
  },
  format: {
    date: (date) => call("format.date", date),
    due: (due, countdown) => call("format.due", due, countdown ?? false),
    markdown: (text) => call("format.markdown", text),
  },
};
Object.defineProperty(globalThis, "nt", { value: nt });

// Using it is not being idle, for the privacy lock: said at most once a second. Its focus moving is said each
// time, as the page can't see it: a field here may have taken the keyboard (ui/Sheet.tsx).
let active = 0;
const said = () => {
  active = Date.now();
  send({ nt: "active" });
};
for (const type of ["keydown", "pointerdown"]) addEventListener(type, () => Date.now() - active >= 1000 && said(), { capture: true, passive: true });
addEventListener("focus", said, { capture: true });

// After the page's own listeners, whichever element or `window` they are on: one may take it.
addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !e.isComposing) setTimeout(() => e.defaultPrevented || send({ nt: "escape" }));
});

addEventListener("error", (e) => send({ nt: "error", message: String(e.message) }));
addEventListener("unhandledrejection", (e) => send({ nt: "error", message: String(e.reason instanceof Error ? e.reason.message : e.reason) }));

addEventListener("load", () => {
  // Nothing shown, none of the room around it either.
  const root = document.documentElement;
  new ResizeObserver(([e]) => send({ nt: "height", px: e.contentRect.height ? Math.ceil(root.getBoundingClientRect().height) : 0 })).observe(root);
  send({ nt: "ready" });
});
