// Runs in a plugin's frame, put there by NextTodo before the plugin's own scripts: makes the global `nt`
// (api.ts) of the messages to and from NextTodo (protocol.ts). Built into a script of its own
// (vite.config.ts, `?script`), so it imports types only.

import type { Events, Nt } from "./api";
import type { Call, FromFrame, Look, Start, ToFrame } from "./protocol";

const start: Start = JSON.parse(document.currentScript!.dataset.nt!);
const send = (m: FromFrame) => parent.postMessage(m, "*");

function look({ dark, variables }: Look) {
  const root = document.documentElement;
  root.style.colorScheme = dark ? "dark" : "light";
  for (const [name, value] of Object.entries(variables)) root.style.setProperty(name, value);
}
look(start.look);

const waiting = new Map<number, { resolve(value: unknown): void; reject(e: Error): void }>();
let calls = 0;
function call<T>(name: Call, ...args: unknown[]): Promise<T> {
  const id = calls++;
  send({ nt: "call", id, call: name, args });
  return new Promise((resolve, reject) => waiting.set(id, { resolve: resolve as (value: unknown) => void, reject }));
}

const listeners = new Map<keyof Events, Set<(value: never) => void>>();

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
  notify: {
    schedule: (n) => call("notify.schedule", n),
    cancel: (id) => call("notify.cancel", id),
  },
  ui: {
    open: (id) => call("ui.open", id),
    toast: (text) => call("ui.toast", text),
    confirm: (text) => call("ui.confirm", text),
    pickTask: () => call("ui.pickTask"),
    pickFolder: () => call("ui.pickFolder"),
    pickDate: () => call("ui.pickDate"),
    choose: (options, { at, value }) => {
      const { x, y, width, height } = at.getBoundingClientRect();
      return call("ui.choose", options, { at: { x, y, width, height }, value });
    },
    openUrl: (url) => call("ui.openUrl", url),
    close: () => call("ui.close"),
  },
  format: {
    date: (date) => call("format.date", date),
    due: (due, countdown) => call("format.due", due, countdown ?? false),
    markdown: (text) => call("format.markdown", text),
  },
};
Object.defineProperty(globalThis, "nt", { value: nt });

// Using it is not being idle, for the privacy lock: said at most once a second.
let active = 0;
for (const type of ["keydown", "pointerdown"])
  addEventListener(
    type,
    () => {
      if (Date.now() - active < 1000) return;
      active = Date.now();
      send({ nt: "active" });
    },
    { capture: true, passive: true },
  );

addEventListener("error", (e) => send({ nt: "error", message: String(e.message) }));
addEventListener("unhandledrejection", (e) => send({ nt: "error", message: String(e.reason instanceof Error ? e.reason.message : e.reason) }));

addEventListener("load", () => {
  new ResizeObserver(() => send({ nt: "height", px: Math.ceil(document.documentElement.getBoundingClientRect().height) })).observe(document.documentElement);
  send({ nt: "ready" });
});
