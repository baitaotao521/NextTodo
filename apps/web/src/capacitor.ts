// Capacitor's plugins, as the phone apps use them: Capacitor's own on Android and iOS; in the HarmonyOS app,
// which Capacitor does not run in, the same calls over the app's bridge (docs/harmonyos.md#和网页端的桥).

import { App as CapacitorApp, type AppPlugin } from "@capacitor/app";
import { Capacitor, CapacitorHttp as CapacitorHttpPlugin, type PluginListenerHandle, registerPlugin as registerCapacitorPlugin } from "@capacitor/core";
import { Preferences as CapacitorPreferences, type PreferencesPlugin } from "@capacitor/preferences";

/** What the HarmonyOS app answers a call with. */
type Answer = { value?: unknown } | { error: string; code?: string };

declare global {
  interface Window {
    /** The WebView's own `fetch`, which Capacitor keeps before it sends `fetch` through CapacitorHttp. */
    CapacitorWebFetch: typeof fetch;
    /** The HarmonyOS app's object in the page: runs `plugin.method` with the JSON `args`, and answers call
     * `id` through `nextTodoHarmony.settle`. */
    NextTodoHarmony?: { call(id: number, plugin: string, method: string, args: string): void };
    /** Where the HarmonyOS app answers calls and tells of its events. */
    nextTodoHarmony?: { settle(id: number, answer: Answer): void; emit(event: string, data: unknown): void };
  }
}

/** In the HarmonyOS app. */
const harmony = "NextTodoHarmony" in globalThis;

/** The phone app this runs in, if any. */
export const phone = harmony ? "harmony" : Capacitor.isNativePlatform() ? (Capacitor.getPlatform() as "android" | "ios") : null;

const calls = new Map<number, { resolve: (value: unknown) => void; reject: (e: Error) => void }>();
const listeners = new Map<string, Set<(data: unknown) => void>>();
let lastCall = 0;

if (harmony) {
  window.nextTodoHarmony = {
    settle(id, answer) {
      const call = calls.get(id);
      calls.delete(id);
      if ("error" in answer) call?.reject(Object.assign(new Error(answer.error), { code: answer.code }));
      else call?.resolve(answer.value);
    },
    emit(event, data) {
      for (const listener of listeners.get(event) ?? []) listener(data);
    },
  };
}

/** The HarmonyOS app's plugin `plugin`, as Capacitor's `registerPlugin` gives one: each method takes one
 * object and answers with a promise, failing with an `Error` that has the native `code`; `addListener`
 * hears the app's events. */
function bridged<T>(plugin: string): T {
  // Told, the app sends what it kept for the event (`Shell.keep`).
  const addListener = async (event: string, listener: (data: unknown) => void): Promise<PluginListenerHandle> => {
    const heard = listeners.get(event) ?? new Set();
    listeners.set(event, heard.add(listener));
    await method("addListener")({ eventName: event });
    return { remove: async () => void heard.delete(listener) };
  };
  const method =
    (name: string) =>
    (args: unknown = {}) =>
      new Promise((resolve, reject) => {
        const id = ++lastCall;
        calls.set(id, { resolve, reject });
        window.NextTodoHarmony?.call(id, plugin, name, JSON.stringify(args));
      });
  return new Proxy({}, { get: (_, name) => (name === "addListener" ? addListener : typeof name === "string" ? method(name) : undefined) }) as T;
}

/** The app's own plugin `name` (`NextTodo`). */
export const registerPlugin = <T>(name: string): T => (harmony ? bridged<T>(name) : registerCapacitorPlugin<T>(name));

export const Preferences: Pick<PreferencesPlugin, "get" | "set" | "remove"> = harmony ? bridged("Preferences") : CapacitorPreferences;

export const App: Pick<AppPlugin, "addListener" | "getState" | "minimizeApp"> = harmony ? bridged("App") : CapacitorApp;

/** Requests by native HTTP, which the server needs no CORS for. */
export const CapacitorHttp: Pick<typeof CapacitorHttpPlugin, "request"> = harmony ? bridged("Http") : CapacitorHttpPlugin;

/** The WebView's own `fetch`: in the HarmonyOS app `fetch` itself, which no plugin takes over. */
export const webFetch: typeof fetch = (input, init) => (harmony ? fetch(input, init) : window.CapacitorWebFetch(input, init));

/** Where the page fetches a file the app wrote, at `path` on the device. */
export const convertFileSrc = (path: string) => (harmony ? `https://localhost/_file_${path.split("/").map(encodeURIComponent).join("/")}` : Capacitor.convertFileSrc(path));
