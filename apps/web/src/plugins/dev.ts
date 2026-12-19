// Developer mode (docs/design/plugins/develop.md#文档模板和工具), on the web and in the desktop app: the pages of a plugin installed
// from a file taken from its dev server, `npm run dev`, loaded anew each time it is built.

import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import { useSyncExternalStore } from "react";
import { ApiError, api, app } from "../api/http";
import type { Localized } from "../api/types/Localized";
import type { Manifest } from "../api/types/Manifest";
import type { Plugin } from "../api/types/Plugin";
import type { PluginTheme } from "../api/types/PluginTheme";
import { inPanel } from "../desktop";
import { keep, onKept, useKept } from "../kept";

const DEV = "nexttodo.pluginDev";
export const DEV_SERVER = "http://127.0.0.1:5174";

/** The dev server's address while developer mode is on. */
const devServer = () => localStorage.getItem(DEV);
export const useDevServer = () => useKept(DEV)[0];
export const setDevServer = (address: string | null) => keep(DEV, address);

/** The themes in a dev server's plugin.json as the server read them, as it reads an installed package's, and the dev
 * server at `address` that has their files. */
export type DevBuild = { address: string; themes: PluginTheme[] };

/** What the server made of the themes in a dev server's plugin.json: them, or why it wouldn't take them. */
export type DevThemes = DevBuild | { refused: string };

/** A plugin a dev server serves: its plugin.json's name, as built `version` times; its themes, where it has any,
 * once the server read them. */
export type Served = { address: string; name: Localized; version: string; themes?: DevThemes };

/** What the dev server serves: nothing heard yet, or off; it can't be reached; its plugin.json has no name. */
export type Dev = Served | "unreachable" | "nameless" | undefined;

const get = app === "desktop" ? tauriFetch : fetch;

let dev: Dev;
const listeners = new Set<() => void>();
const told = (d: Dev) => {
  dev = d;
  for (const l of listeners) l();
};

/** Whether plugin.json as the dev server has it gives themes. */
function themed(json: unknown) {
  const themes = (json as { themes?: unknown } | null)?.themes;
  return Array.isArray(themes) && themes.length > 0;
}

/** The themes of plugin.json as the dev server has it, read by the server as it reads a package to install:
 * what it refuses isn't shown. Nothing while the server can't be asked, to ask again. */
const readThemes = (address: string, json: unknown) =>
  api<Manifest>("POST", "/plugins/manifest", json).then(
    (m): DevThemes => ({ address, themes: m.themes ?? [] }),
    (e: Error): DevThemes | null => (e instanceof ApiError && e.status === 400 ? { refused: e.field ? `${e.field}：${e.message}` : e.message } : null),
  );

/** `name` in plugin.json as the dev server has it, which the developer may have got wrong. */
function nameIn(json: unknown): Localized | null {
  const name = (json as { name?: unknown } | null)?.name;
  if (typeof name !== "object" || name === null) return null;
  const values = Object.values(name);
  return values.length && values.every((v) => typeof v === "string" && v) ? (name as Localized) : null;
}

/** Asks the dev server how many times it has built, every second while anyone listens, and reads its plugin.json
 * at first and once it built again; in the main window, which alone shows them, has its themes read by the server
 * then. */
async function poll(address: string, stopped: () => boolean) {
  let read: string | undefined;
  // Told last; its plugin.json while the server is still to read its themes; whether the server is being asked.
  let served: Served | undefined;
  let unread: [Served, unknown] | undefined;
  let asking = false;
  while (!stopped()) {
    try {
      const version = await (await get(`${address}/version`)).text();
      if (stopped()) return;
      if (version !== read) {
        // What the server says of the build before is no longer wanted.
        unread = undefined;
        const json: unknown = await (await get(`${address}/plugin.json`)).json();
        if (stopped()) return;
        const name = nameIn(json);
        const shows = !inPanel && themed(json);
        read = version;
        // Till the server read them, those it took before, with their files as they were: the page would show the
        // installed ones in between. Not why it refused them, which may be mended now.
        const took = served?.themes && "themes" in served.themes ? served.themes : undefined;
        const before = shows && served && name && english(served.name) === english(name) ? took : undefined;
        served = name ? { address, name, version, themes: before } : undefined;
        unread = served && shows ? [served, json] : undefined;
        told(served ?? "nameless");
      }
      if (unread && !asking) {
        const [asked, json] = unread;
        asking = true;
        void readThemes(address, json)
          .then((themes) => {
            // Asked again in a second where the server couldn't be asked; nothing of a build since replaced.
            if (themes === null || stopped() || unread?.[0] !== asked) return;
            unread = undefined;
            told((served = { ...asked, themes }));
          })
          .finally(() => (asking = false));
      }
    } catch {
      read = served = unread = undefined;
      if (!stopped()) told("unreachable");
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

let stop: (() => void) | undefined;
const restart = () => {
  stop?.();
  told(undefined);
  const address = devServer();
  if (address === null) return;
  let stopped = false;
  stop = () => void (stopped = true);
  void poll(address, () => stopped);
};

let unkept: (() => void) | undefined;
function subscribe(l: () => void) {
  listeners.add(l);
  if (listeners.size === 1) {
    restart();
    unkept = onKept((key) => (key === null || key === DEV) && restart());
  }
  return () => {
    listeners.delete(l);
    if (listeners.size) return;
    unkept?.();
    stop?.();
    unkept = stop = undefined;
  };
}

export const useDev = () => useSyncExternalStore(subscribe, () => dev);

const english = (name: Localized) => name.en ?? Object.values(name)[0];

/** Whether `dev` serves plugin `p`: one installed from a file, by its English name, as its id was made. */
export const serves = (dev: Dev, p: Plugin): dev is Served =>
  typeof dev === "object" && p.id.startsWith("file/") && english(p.package!.manifest.name) === english(dev.name);

/** What the dev server serves of plugin `p` now, in developer mode. */
export function useServed(p: Plugin): Served | undefined {
  const dev = useDev();
  return serves(dev, p) ? dev : undefined;
}

/** File `path` on the dev server at `on`. */
export async function devFile(on: { address: string }, path: string): Promise<Uint8Array<ArrayBuffer>> {
  const res = await get(`${on.address}/${path.split("/").map(encodeURIComponent).join("/")}`);
  if (!res.ok) throw new Error(`${res.status} ${path}`);
  return new Uint8Array(await res.arrayBuffer());
}
