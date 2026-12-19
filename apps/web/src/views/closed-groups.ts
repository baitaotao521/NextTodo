// Which groups are folded away, of “接下来” by when due or by folder (docs/design.md#接下来), of the panel its filter is picked
// in (docs/ui/next.md#接下来的筛选), the calendar's overdue ones (docs/ui/calendar.md), of the change log, of the tags and the plugins in the settings and of the plugins' pages in
// the sidebar, kept on this device for each user. The menu bar panel and other tabs hear changes by `storage`.

import { useSyncExternalStore } from "react";
import type { DueKind } from "../domain/dates";
import { keep, onKept } from "../kept";

/** A group of “接下来”: by when its tasks are due, or with none. */
export type DueGroup = DueKind | "none";

/** A group of “接下来” by folder: by its ID, `root` for the root. */
export type FolderGroup = `folder:${string}`;

/** A group of the filter's panel; `badges:` and a plugin's ID for its badges. */
export type FilterGroup = "tags" | "folders" | "shared" | `badges:${string}`;

/** The overdue ones in the calendar's lists, the day's and the agenda. */
export type CalendarGroup = "calendar-overdue";

/** A group of the change log, by when (docs/ui/history.md). */
export type LogGroup = "log-today" | "log-yesterday" | "log-earlier";

/** A group of the user's tags in the settings, by its name; none for those in none. */
export type TagsGroup = `tag:${string}`;

/** A group of the plugins in the settings (docs/ui/settings.md#插件). */
export type PluginsGroup = "plugins-built-in" | "plugins-installed" | "plugins-pages" | "plugins-panels";

/** The plugins' pages in the sidebar (docs/ui/plugins.md#页面). */
export type SidebarGroup = "sidebar-plugins";

type Group = DueGroup | FolderGroup | FilterGroup | CalendarGroup | LogGroup | TagsGroup | PluginsGroup | SidebarGroup;

const PREFIX = "nexttodo.closedGroups:";

const stored = (user: string) => localStorage.getItem(PREFIX + user);
const parse = (saved: string | null) => new Set<Group>(saved ? JSON.parse(saved) : []);

export const useClosedGroups = (user: string) => parse(useSyncExternalStore(onKept, () => stored(user)));

export function setGroupClosed(user: string, group: Group, closed: boolean) {
  const all = parse(stored(user));
  if (closed) all.add(group);
  else all.delete(group);
  keep(PREFIX + user, all.size ? JSON.stringify([...all]) : null);
}
