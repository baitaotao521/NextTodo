// Folders listed on this device by a plugin's badges, for the user alone (docs/design/plugins/runtime.md): the
// folder's own way, shared with all its members, stays; each folder's choice kept here, for each user.

import { useSyncExternalStore } from "react";
import type { FolderId } from "../api/types/FolderId";
import type { Plugin } from "../api/types/Plugin";
import type { PluginId } from "../api/types/PluginId";
import type { Task } from "../api/types/Task";
import type { Board } from "../domain/board";
import { keep, onKept } from "../kept";
import { usePluginsHere } from "../plugins/here";
import { useView } from "../session";

const key = (user: string) => `badge-sorts:${user}`;

type Sorts = Record<string, PluginId>;

const kept = (user: string): Sorts => JSON.parse(localStorage.getItem(key(user)) ?? "{}");

/** The plugins here that folders can be listed by. */
export const useBadgeSorters = () => usePluginsHere().filter((p) => p.package!.manifest.badges?.sort);

/** The plugin each folder, `null` the root, is listed by here; none for by the folder's way, as when that
 * plugin is off. */
export function useBadgeSorts(): (folder: FolderId | null) => Plugin | undefined {
  const { board } = useView();
  const sorts: Sorts = JSON.parse(useSyncExternalStore(onKept, () => localStorage.getItem(key(board.me))) ?? "{}");
  const sorters = useBadgeSorters();
  return (folder) => sorters.find((p) => p.id === sorts[folder ?? "root"]);
}

export function setBadgeSort(user: string, folder: FolderId | null, plugin: PluginId | null) {
  const { [folder ?? "root"]: _, ...rest } = kept(user);
  const to = plugin ? { ...rest, [folder ?? "root"]: plugin } : rest;
  keep(key(user), Object.keys(to).length ? JSON.stringify(to) : null);
}

/** The rank of plugin `p`'s badge on a task, to list by. */
export const rankBy = (board: Board, p: Plugin) => (t: Task) => board.badges(t.id).find((b) => b.plugin === p.id)?.rank;
