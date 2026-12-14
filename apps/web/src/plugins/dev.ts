// Developer mode (docs/design/plugins.md#开发), on the web and in the desktop app: the pages of a plugin installed
// from a file taken from its dev server, `npm run dev`, loaded anew each time it is built.

import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import { useSyncExternalStore } from "react";
import { app } from "../api/http";
import type { Localized } from "../api/types/Localized";
import type { Plugin } from "../api/types/Plugin";
import { keep, onKept, useKept } from "../kept";

const DEV = "nexttodo.pluginDev";
export const DEV_SERVER = "http://127.0.0.1:5174";

/** The dev server's address while developer mode is on. */
const devServer = () => localStorage.getItem(DEV);
export const useDevServer = () => useKept(DEV)[0];
export const setDevServer = (address: string | null) => keep(DEV, address);

/** A plugin a dev server serves: its plugin.json's name, as built `version` times. */
export type Served = { address: string; name: Localized; version: string };

/** What the dev server serves: nothing heard yet, or off; it can't be reached; its plugin.json has no name. */
export type Dev = Served | "unreachable" | "nameless" | undefined;

const get = app === "desktop" ? tauriFetch : fetch;

let dev: Dev;
const listeners = new Set<() => void>();
const told = (d: Dev) => {
  dev = d;
  for (const l of listeners) l();
};

/** `name` in plugin.json as the dev server has it, which the developer may have got wrong. */
function nameIn(json: unknown): Localized | null {
  const name = (json as { name?: unknown } | null)?.name;
  if (typeof name !== "object" || name === null) return null;
  const values = Object.values(name);
  return values.length && values.every((v) => typeof v === "string" && v) ? (name as Localized) : null;
}

/** Asks the dev server how many times it has built, every second while anyone listens, and reads its plugin.json
 * at first and once it built again. */
async function poll(address: string, stopped: () => boolean) {
  let read: string | undefined;
  while (!stopped()) {
    try {
      const version = await (await get(`${address}/version`)).text();
      if (version !== read) {
        const name = nameIn(await (await get(`${address}/plugin.json`)).json());
        read = version;
        if (!stopped()) told(name ? { address, name, version } : "nameless");
      }
    } catch {
      read = undefined;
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

/** File `path` of the plugin `served`. */
export async function devFile(served: Served, path: string): Promise<Uint8Array> {
  const res = await get(`${served.address}/${path}`);
  if (!res.ok) throw new Error(`${res.status} ${path}`);
  return new Uint8Array(await res.arrayBuffer());
}
