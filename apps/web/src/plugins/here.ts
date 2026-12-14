// The community's plugins that run on this device (docs/design/plugins.md#启用和设备): installed, turned on
// here, asking for a version of the API this NextTodo has; none while loading them is paused.

import { app, phoneApp } from "../api/http";
import { inPanel, inReminderCard } from "../desktop";
import { inCard } from "../mobile";
import type { Page } from "../api/types/Page";
import type { Board } from "../domain/board";
import type { Plugin } from "../api/types/Plugin";
import { useView } from "../session";
import { pluginPageUrl, pluginUrl } from "../views/nav";
import { onHere, said } from "../views/plugin-switches";
import { API_VERSION } from "./api";
import { kept, onNotices } from "./notices";
import { onPaused, pausedHere, usePaused } from "./safety";

/** Whether this NextTodo has API `api`, `1.3` asking for 1.3 or a later 1.x (docs/design/plugins.md#接口和版本). */
export function supports(api: string): boolean {
  const [major, minor] = api.split(".").map(Number);
  const [has, upTo] = API_VERSION.split(".").map(Number);
  return major === has && minor <= upTo;
}

/** Whether plugins run in this window: not in the desktop app's menu bar panel, widget and reminder card, nor in
 * Android's quick add card (docs/design/plugins.md#不做). */
const runsPlugins = !inPanel && !inReminderCard && !inCard;

/** Whether plugin `p` is for this device: installed, turned on here, asking for an API this NextTodo has. */
export const onDevice = (board: Board, p: Plugin) => !!p.package && supports(p.package.manifest.api) && onHere(board, p.id);

/** In the order they were installed, as what they add is listed. */
export function useRunning(): Plugin[] {
  const { board } = useView();
  const paused = usePaused();
  if (paused || !runsPlugins) return [];
  return board.snapshot.plugins.filter((p) => onDevice(board, p)).sort((a, b) => a.package!.installed_at - b.package!.installed_at);
}

/** A plugin's page, with its plugin. */
export interface PluginPageOf {
  plugin: Plugin;
  page: Page;
}

/** The folder views of the plugins running here. */
export function usePluginViews(): PluginPageOf[] {
  return useRunning().flatMap((plugin) => (plugin.package!.manifest.views ?? []).map((page) => ({ plugin, page })));
}

/** The pages of the plugins running here. */
export function usePluginPages(): PluginPageOf[] {
  return useRunning().flatMap((plugin) => (plugin.package!.manifest.pages ?? []).map((page) => ({ plugin, page })));
}

/** Whether plugins can send notifications here. */
export const canNotify = phoneApp || app === "desktop";

/** A plugin's notification as the apps hand it to the device: `key`, which it is; `made`, when it was scheduled, for
 * the app to tell one scheduled for now from one handed over before; `from`, the plugin's name, none where the content
 * is hidden, it being the title then; `open`, the address tapping it opens. */
export interface DeviceNotice {
  key: string;
  at: number;
  made: number;
  title: string;
  body: string;
  from?: string;
  open: string;
}

/** The plugins' notifications for the app to show (docs/design/plugins.md#运行): of plugins for this device, as
 * their data still is, while loading them isn't paused; `hidden`, saying only whose they are. */
export function deviceNotices(board: Board, user: string, hidden: boolean): DeviceNotice[] {
  if (pausedHere()) return [];
  return kept(user, Date.now()).flatMap((n) => {
    const p = board.snapshot.plugins.find((p) => p.id === n.plugin);
    if (!p || !onDevice(board, p) || p.package!.generation !== n.generation || !p.package!.manifest.permissions?.includes("notify")) return [];
    const m = p.package!.manifest;
    const page = m.pages?.[0];
    const open = `nexttodo://page${page ? pluginPageUrl(p.id, page.id) : pluginUrl(p.id)}`;
    return [{ key: `${p.id} ${n.id}`, at: n.at, made: n.made, ...(hidden ? { title: said(m.name), body: "" } : { title: n.title, body: n.body, from: said(m.name) }), open }];
  });
}

/** Calls `f` as what `deviceNotices` gives may change but with the board: the user's notifications, or loading
 * plugins paused; returns how to stop. */
export function onDeviceNotices(user: string, f: () => void) {
  const unnoticed = onNotices(user, f);
  const unpaused = onPaused(f);
  return () => {
    unnoticed();
    unpaused();
  };
}
