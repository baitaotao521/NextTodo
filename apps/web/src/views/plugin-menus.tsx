// What plugins add to the menus of tasks and folders (docs/ui/plugins.md#菜单项): after NextTodo's own, set off
// by a line, an item each, opening a dialog the plugin fills.

import { Puzzle } from "lucide-react";
import { type ReactNode, useState } from "react";
import type { FolderId } from "../api/types/FolderId";
import type { PluginId } from "../api/types/PluginId";
import type { TaskId } from "../api/types/TaskId";
import { useRunning } from "../plugins/here";
import { PluginBlock } from "../plugins/host";
import { tr } from "../i18n";
import { Modal } from "../ui/feedback";
import { type MenuItem, MenuButton } from "../ui/menu";
import { PluginIcon } from "./PluginPages";
import { said } from "./plugin-switches";

/** The items for the menu of `on`, none for the root, and the dialog the one chosen opens. */
export function usePluginMenu(on: { task: TaskId } | { folder: FolderId } | null): { items: MenuItem[]; dialog: ReactNode } {
  const running = useRunning();
  // By ID: the plugin as it is now, gone as it stops running here.
  const [open, setOpen] = useState<{ plugin: PluginId; menu: string } | null>(null);
  if (!on) return { items: [], dialog: null };
  const kind = "task" in on ? "task" : "folder";
  const items = running.flatMap((plugin) =>
    (plugin.package!.manifest.menus ?? [])
      .filter((m) => m.on === kind)
      .map((menu): MenuItem => ({ icon: Puzzle, picture: <PluginIcon k={plugin.package!} path={plugin.package!.manifest.icon} />, label: said(menu.title), onSelect: () => setOpen({ plugin: plugin.id, menu: menu.id }) })),
  );
  if (items.length) items[0].apart = true;
  const close = () => setOpen(null);
  const plugin = open && running.find((p) => p.id === open.plugin);
  const menu = open && plugin?.package!.manifest.menus?.find((m) => m.id === open.menu);
  const dialog = plugin && menu && (
    <Modal title={said(menu.title)} onClose={close}>
      <PluginBlock plugin={plugin} at={{ place: "menu", id: menu.id }} on={on} onClose={close} fit />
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
