// The plugins' panels (docs/ui/plugins.md#面板): in a task's details under its description, at the top of
// “接下来”, and in the desktop app's menu bar panel; one block each, as tall as what it shows, up to half the screen.
// Each can be turned off on this device, and put in another order (docs/ui/settings.md#面板).

import { useCallback } from "react";
import type { Panel } from "../api/types/Panel";
import type { PanelAt } from "../api/types/PanelAt";
import { app, desktopOs } from "../api/http";
import type { Plugin } from "../api/types/Plugin";
import type { TaskId } from "../api/types/TaskId";
import { tr } from "../i18n";
import { keep, useKept } from "../kept";
import { reach } from "../domain/plugins";
import { usePanelPlugins } from "../plugins/here";
import { useView } from "../session";
import { PluginBlock } from "../plugins/host";
import { Switch } from "../ui/controls";

const PREFIX = "nexttodo.pluginPanels:";
/** The panels turned off here before each user had their own: for all users on this device at once. */
const SHARED = "nexttodo.hiddenPanels";

/** What is kept of the panels on this device for each user, each panel by its `key`: the order they were put in,
 * of those not here now too, which keep their place; those turned off. */
interface Kept {
  order: string[];
  hidden: string[];
}

const read = (kept: string | null, shared: string | null): Kept => ({ order: [], hidden: shared ? JSON.parse(shared) : [], ...(kept && JSON.parse(kept)) });

export function useKeptPanels(): [Kept, (change: Partial<Kept>) => void] {
  const { board } = useView();
  const key = PREFIX + board.me;
  // Onto what is kept as it is changed: another window may have changed something else just before.
  const change = useCallback((change: Partial<Kept>) => keep(key, JSON.stringify({ ...read(localStorage.getItem(key), localStorage.getItem(SHARED)), ...change })), [key]);
  return [read(useKept(key)[0], useKept(SHARED)[0]), change];
}

/** How panel `panel` of `plugin` is kept. */
const keyOf = (plugin: Plugin, panel: Panel) => `${plugin.id} ${panel.id}`;

/** A plugin's panel, with its plugin, and how it is kept. */
export interface PanelOf {
  plugin: Plugin;
  panel: Panel;
  key: string;
}

/** The panels at `at` of `plugins`, in the order kept here, those never put in it last, as the plugins are. */
export function panelsAt(plugins: Plugin[], at: PanelAt, order: string[]): PanelOf[] {
  const place = ({ key }: PanelOf) => {
    const i = order.indexOf(key);
    return i < 0 ? order.length : i;
  };
  return plugins.flatMap((plugin) => panelsHere(plugin).filter((p) => p.at === at).map((panel) => ({ plugin, panel, key: keyOf(plugin, panel) }))).sort((a, b) => place(a) - place(b));
}

export function PluginPanels({ at, task }: { at: PanelAt; task?: TaskId }) {
  const [{ order, hidden }] = useKeptPanels();
  const { board, all } = useView();
  // In a task's details, not by a plugin whose scope leaves the task out.
  const folder = task && (board.task(task)?.folder_id ?? null);
  const plugins = usePanelPlugins(at).filter((plugin) => folder === undefined || reach(all, plugin)(folder));
  const panels = panelsAt(plugins, at, order).filter(({ key }) => !hidden.includes(key));
  return panels.map(({ plugin, panel, key }) => (
    <div key={key} className="plugin-panel">
      <PluginBlock plugin={plugin} at={{ place: "panel", id: panel.id }} on={{ task }} fit />
    </div>
  ));
}

const LABELS: Record<PanelAt, () => string> = {
  detail: () => tr("在事项详情中显示"),
  next: () => tr("在“接下来”顶部显示"),
  tray: () => (desktopOs === "macOS" ? tr("在菜单栏小窗中显示") : tr("在托盘小窗中显示")),
};

const PLACES: Record<PanelAt, () => string> = {
  next: () => tr("“接下来”顶部"),
  detail: () => tr("事项详情"),
  tray: () => (desktopOs === "macOS" ? tr("菜单栏小窗") : tr("托盘小窗")),
};

/** Where panels at `at` go, as the settings' “面板” say. */
export const placeName = (at: PanelAt) => PLACES[at]();

/** Plugin `plugin`'s panels that can show on this device: those in the menu bar panel on computers alone. */
export const panelsHere = (plugin: Plugin) => (plugin.package!.manifest.panels ?? []).filter((p) => p.at !== "tray" || app === "desktop");

/** “显示”: a switch for each of plugin `plugin`'s panels, on this device. */
export function PanelSwitches({ plugin }: { plugin: Plugin }) {
  const [{ hidden }, keep] = useKeptPanels();
  const panels = panelsHere(plugin);
  if (!panels.length) return null;
  return (
    <>
      <h2 className="group-title">{tr("显示")}</h2>
      <div className="group settings">
        {panels.map((panel) => (
          <Switch
            key={panel.id}
            label={LABELS[panel.at]()}
            on={!hidden.includes(keyOf(plugin, panel))}
            onChange={(on) => keep({ hidden: on ? hidden.filter((k) => k !== keyOf(plugin, panel)) : [...hidden, keyOf(plugin, panel)] })}
          />
        ))}
      </div>
      <p className="group-note">{tr("仅对这台设备生效")}</p>
    </>
  );
}
