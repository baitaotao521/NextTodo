// The plugins' panels (docs/ui/plugins.md#面板): in a task's details under its description, and at the top of
// “接下来”; one block each, as tall as what it shows, up to half the screen. Each can be turned off on this
// device.

import type { Panel } from "../api/types/Panel";
import type { Plugin } from "../api/types/Plugin";
import type { TaskId } from "../api/types/TaskId";
import { tr } from "../i18n";
import { useKept } from "../kept";
import { useRunning } from "../plugins/here";
import { PluginBlock } from "../plugins/host";
import { Switch } from "../ui/controls";

/** The panels turned off on this device, each `<plugin ID> <panel ID>`, and how to turn one on or off. */
function useHidden(): [string[], (plugin: Plugin, panel: Panel, shown: boolean) => void] {
  const [kept, keep] = useKept("nexttodo.hiddenPanels");
  const hidden: string[] = kept ? JSON.parse(kept) : [];
  return [
    hidden,
    (plugin, panel, shown) => {
      const key = `${plugin.id} ${panel.id}`;
      keep(JSON.stringify(shown ? hidden.filter((k) => k !== key) : [...hidden, key]));
    },
  ];
}

export function PluginPanels({ at, task }: { at: "detail" | "next"; task?: TaskId }) {
  const [hidden] = useHidden();
  const panels = useRunning()
    .flatMap((plugin) => (plugin.package!.manifest.panels ?? []).filter((p) => p.at === at).map((panel) => ({ plugin, panel })))
    .filter(({ plugin, panel }) => !hidden.includes(`${plugin.id} ${panel.id}`));
  return panels.map(({ plugin, panel }) => (
    <div key={`${plugin.id} ${panel.id}`} className="plugin-panel">
      <PluginBlock plugin={plugin} at={{ place: "panel", id: panel.id }} on={{ task }} fit />
    </div>
  ));
}

/** “显示”: a switch for each of plugin `plugin`'s panels, on this device. */
export function PanelSwitches({ plugin }: { plugin: Plugin }) {
  const [hidden, show] = useHidden();
  const panels = plugin.package!.manifest.panels ?? [];
  if (!panels.length) return null;
  return (
    <>
      <h2 className="group-title">{tr("显示")}</h2>
      <div className="group settings">
        {panels.map((panel) => (
          <Switch
            key={panel.id}
            label={panel.at === "next" ? tr("在“接下来”顶部显示") : tr("在事项详情中显示")}
            on={!hidden.includes(`${plugin.id} ${panel.id}`)}
            onChange={(on) => show(plugin, panel, on)}
          />
        ))}
      </div>
      <p className="group-note">{tr("仅对这台设备生效")}</p>
    </>
  );
}
