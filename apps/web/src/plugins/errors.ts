// What went wrong in the plugins' backgrounds on this device, the latest 20 of each, which their pages
// list (docs/ui/plugins.md#出错); nobody is interrupted by it.

import { useSyncExternalStore } from "react";
import type { PluginId } from "../api/types/PluginId";

const KEY = "nexttodo.pluginErrors";
const KEPT = 20;

export interface Logged {
  at: number;
  message: string;
}

const listeners = new Set<() => void>();
let read = localStorage.getItem(KEY);
let all: Record<PluginId, Logged[]> = JSON.parse(read ?? "{}");

function latest(): Record<PluginId, Logged[]> {
  const now = localStorage.getItem(KEY);
  // Written in another tab meanwhile.
  if (now !== read) [read, all] = [now, JSON.parse(now ?? "{}")];
  return all;
}

export function logError(plugin: PluginId, message: string) {
  const was = latest();
  all = { ...was, [plugin]: [{ at: Date.now(), message }, ...(was[plugin] ?? [])].slice(0, KEPT) };
  read = JSON.stringify(all);
  localStorage.setItem(KEY, read);
  for (const l of listeners) l();
}

const none: Logged[] = [];

/** Plugin `plugin`'s, the latest first. */
export function useErrors(plugin: PluginId): Logged[] {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => void listeners.delete(l)),
    () => latest()[plugin] ?? none,
  );
}
