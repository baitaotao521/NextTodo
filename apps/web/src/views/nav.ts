// Where the user is. The selected task is `?t=<id>` on top of the page's address, so that the back
// button (Android's too) closes its details.

import { useEffect, useSyncExternalStore } from "react";
import { useLocation, useSearchParams } from "wouter";
import { useHistoryState } from "wouter/use-browser-location";
import type { ChannelKind } from "../api/types/ChannelKind";
import type { FolderId } from "../api/types/FolderId";
import type { Task } from "../api/types/Task";
import type { PluginId } from "../api/types/PluginId";
import type { MutationId } from "../api/types/MutationId";
import type { TaskId } from "../api/types/TaskId";
import { keepAdded } from "../added";
import { inWidget, openMain } from "../desktop";
import { useView } from "../session";
import { scale } from "../zoom";

/** A section of the settings, a page of its own (views/Settings.tsx). */
export type SettingsSection =
  | "account"
  | "local"
  | "log"
  | "lock"
  | "appearance"
  | "lists"
  | "tags"
  | "reminders"
  | "widget"
  | "system"
  | "plugins"
  | "ai"
  | "agent"
  | "server"
  | "about";

export const settingsUrl = (section?: SettingsSection) => (section ? `/settings/${section}` : "/settings");

/** The page of a way reminders also go out by, under “提醒” (views/Channels.tsx). */
export const channelUrl = (kind: ChannelKind) => `${settingsUrl("reminders")}/${kind}`;

/** A plugin's page, under “插件” (views/PluginSettings.tsx); not ending in the repository's name, which may have a dot
 * (docs/web.md#部署). */
export const pluginUrl = (id: PluginId) => `${settingsUrl("plugins")}/${id}/details`;

/** An installed plugin's own settings, under its page. */
export const pluginSettingsUrl = (id: PluginId) => `${settingsUrl("plugins")}/${id}/settings`;

/** Where plugins are added: no plugin's id. */
export const addPluginUrl = `${settingsUrl("plugins")}/add`;

/** The link that installs a plugin, `?repo=` saying which (docs/ui/settings.md#插件): no plugin's page. */
export const ADD_PLUGIN_LINK = "/plugins/add";

/** A plugin's page (views/PluginPages.tsx). */
export const pluginPageUrl = (id: PluginId, page: string) => `/plugins/${id}/${page}`;

/** Task `id`'s details in the main window, on the page of the panel's or a widget's at `location`: the
 * calendar for its views. */
export const inMainWindow = (location: string, id: TaskId) => `${location.startsWith("/calendar/") || location === "/agenda" ? "/calendar" : location}?open=${id}`;

/** Whether this window has the room for the details and the day's list: a widget smaller than 300 × 400,
 * as its window is sized, has the main window show them, as Android's widgets do
 * (docs/desktop.md#桌面小组件). */
export const opensHere = () => !inWidget || (sized(visualViewport!.width, 300) && sized(visualViewport!.height, 400));

/** Whether `css` pixels of the page are `size` of the window or more, zoomed, to a hundredth of a pixel:
 * the rest is rounding. */
const sized = (css: number, size: number) => Math.round(css * scale() * 100) >= size * 100;

export function useSelection(): { selected: TaskId | null; select(id: TaskId): void; close(): void } {
  const [params] = useSearchParams();
  const [location, navigate] = useLocation();
  const selected = params.get("t");
  return {
    selected,
    select(id) {
      if (!opensHere()) return void openMain(inMainWindow(location, id));
      // Opening pushes an entry for back to close; switching to another task replaces it.
      navigate(`${location}?t=${id}`, selected ? { replace: true, state: history.state } : { state: { sheet: true } });
    },
    close() {
      if (history.state?.sheet) history.back();
      else navigate(location, { replace: true });
    },
  };
}

/** Keeps `tasks`, added in `change` by `user`, for the page that lists them (views/added.tsx), and gives
 * its address. */
export function addedUrl(user: string, change: MutationId, tasks: TaskId[]) {
  keepAdded(user, change, tasks);
  return `/added/${change}`;
}

/** The change whose added tasks `location` shows, or undefined for another page. */
export const addedAt = (location: string) => location.match(/^\/added\/([^/]+)$/)?.[1];

export const folderUrl = (id: string | null) => (id ? `/folders/${id}` : "/folders");

/** The AI chat about a folder (`null` for the root), a full page of its own. */
export const chatUrl = (folder: string | null) => (folder ? `/chat/${folder}` : "/chat");

/** The page of a folder's attachments, or the root's (docs/ui/attachments.md#附件页): the root's not under
 * `/folders`, where it would read as a folder's page. */
export const attachmentsUrl = (folder: FolderId | null) => (folder ? `/folders/${folder}/attachments` : "/attachments");

/** The folder whose attachments the page at `location` lists, `null` for the root's; none when it is not
 * such a page. */
export function attachmentsAt(location: string): FolderId | null | undefined {
  const m = location.match(/^(?:\/folders\/([^/]+))?\/attachments$/);
  return m ? (m[1] ?? null) : undefined;
}

/** The history entry's state while it asks the page to show a task, “在文件夹中显示”
 * (docs/ui.md#交互细节): in the entry, so that a page slow to load still gets it and it goes with the
 * page; a new one each time it is asked, the same task again too. */
export function useRevealRequest() {
  const state = useHistoryState<{ reveal?: TaskId } | null>();
  return state?.reveal ? state : null;
}

const shown = () => history.replaceState({ ...history.state, reveal: undefined }, "");

/** The task to show in `folder`'s list or graph, and the call to say it has been. Moved away or
 * deleted meanwhile, on another device say, there is none to show. */
export function useShowing(folder: FolderId | null): [Task | null, () => void] {
  const { board } = useView();
  const id = useRevealRequest()?.reveal ?? null;
  const t = id === null ? undefined : board.task(id);
  const gone = id !== null && t?.folder_id !== folder;
  useEffect(() => {
    if (gone) shown();
  }, [gone]);
  return [gone ? null : (t ?? null), shown];
}

/** The history entry's state while it asks folder `folder`'s page to edit its description, “添加描述”
 * (docs/ui.md#文件夹的描述): as `useRevealRequest`. */
export function useDescribeRequest(folder: FolderId) {
  const state = useHistoryState<{ describe?: FolderId } | null>();
  return state?.describe === folder ? state : null;
}

export const described = () => history.replaceState({ ...history.state, describe: undefined }, "");

/** Asks folder `folder`'s page to edit its description, going there, or staying when it is the page. */
export function useDescribe() {
  const [location, navigate] = useLocation();
  return (folder: FolderId) => {
    const to = folderUrl(folder);
    if (location === to) history.replaceState({ ...history.state, describe: folder }, "");
    else navigate(to, { state: { describe: folder } });
  };
}

/** How folders show: as a list, a graph, or a plugin's view, by `pluginViewKey`. */
export type FolderView = "list" | "graph" | `${PluginId} ${string}`;

export const pluginViewKey = (plugin: PluginId, view: string): FolderView => `${plugin} ${view}`;

const VIEW_KEY = "nexttodo.folderView";
const viewListeners = new Set<() => void>();

/** Whether folders show as a list or a graph, remembered on this device. */
export function useFolderView(): [FolderView, (v: FolderView) => void] {
  const view = useSyncExternalStore(
    (l) => {
      viewListeners.add(l);
      return () => viewListeners.delete(l);
    },
    () => (localStorage.getItem(VIEW_KEY) as FolderView | null) ?? "list",
  );
  const setView = (v: FolderView) => {
    localStorage.setItem(VIEW_KEY, v);
    for (const l of viewListeners) l();
  };
  return [view, setView];
}
