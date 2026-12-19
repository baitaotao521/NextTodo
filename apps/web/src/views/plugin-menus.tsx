// What plugins add to the menus of tasks and folders (docs/ui/plugins.md#菜单项): after NextTodo's own, set off
// by a line, an item each, opening a dialog the plugin fills.

import { Puzzle } from "../ui/icons";
import { type ReactNode, useState } from "react";
import type { FolderId } from "../api/types/FolderId";
import type { PluginId } from "../api/types/PluginId";
import type { TaskId } from "../api/types/TaskId";
import { reach } from "../domain/plugins";
import { useRunning } from "../plugins/here";
import { useView } from "../session";
import { type Levels, PluginBlock, levelNames } from "../plugins/host";
import { tr } from "../i18n";
import { Modal } from "../ui/feedback";
import { type MenuItem, MenuButton } from "../ui/menu";
import { PluginIcon } from "./PluginPages";
import { said } from "./plugin-switches";

/** The items for the menu of `on`, none for the root, and the dialog the one chosen opens. */
export function usePluginMenu(on: { task: TaskId } | { folder: FolderId } | null): { items: MenuItem[]; dialog: ReactNode } {
  const running = useRunning();
  const { board, all } = useView();
  // By ID: the plugin as it is now, gone as it stops running here.
  const [open, setOpen] = useState<{ plugin: PluginId; menu: string } | null>(null);
  const [levels, setLevels] = useState<Levels | null>(null);
  if (!on) return { items: [], dialog: null };
  const kind = "task" in on ? "task" : "folder";
  // Not by a plugin whose scope leaves it out.
  const folder = "task" in on ? (board.task(on.task)?.folder_id ?? null) : on.folder;
  const reaching = running.filter((plugin) => reach(all, plugin)(folder));
  const items = reaching.flatMap((plugin) =>
    (plugin.package!.manifest.menus ?? [])
      .filter((m) => m.on === kind)
      .map((menu): MenuItem => ({ icon: Puzzle, picture: <PluginIcon k={plugin.package!} path={plugin.package!.manifest.icon} />, label: said(menu.title), onSelect: () => setOpen({ plugin: plugin.id, menu: menu.id }) })),
  );
  if (items.length) items[0].apart = true;
  const close = () => setOpen(null);
  // Closed as its scope comes to leave it out.
  const plugin = open && reaching.find((p) => p.id === open.plugin);
  const menu = open && plugin?.package!.manifest.menus?.find((m) => m.id === open.menu);
  const dialog = plugin && menu && (
    <Modal title={levelNames(said(menu.title), levels).at(-1)!} onClose={close} onBack={levels ? () => levels.back() : undefined}>
      <PluginBlock plugin={plugin} at={{ place: "menu", id: menu.id }} on={on} onClose={close} fit onLevels={setLevels} />
    </Modal>
  );
  return { items, dialog };
}

/** In a task's details, its plugins' items, where a phone has no menu of the task's: none without any. */
export function PluginTaskMenu({ task }: { task: TaskId }) {
  const { items, dialog } = usePluginMenu({ task });
  if (!items.length) return null;
  return (
    <>
      <MenuButton label={tr("插件")} items={items.map((i) => ({ ...i, apart: false }))} />
      {dialog}
    </>
  );
}
