// Which folders the folder page has unfolded in place (docs/ui.md#布局), kept on this device for each
// user: one set for the main window and the menu bar panel, and one of its own for each desktop widget.
// Other windows hear changes by `storage`.

import { useSyncExternalStore } from "react";
import type { FolderId } from "../api/types/FolderId";
import { widgetLabel } from "../desktop";
import { keep, onKept } from "../kept";

const PREFIX = "nexttodo.openFolders:";

const key = (user: string) => (widgetLabel ? `${PREFIX}${widgetLabel}:${user}` : PREFIX + user);
const parse = (saved: string | null) => new Set<FolderId>(saved ? JSON.parse(saved) : []);
const stored = (user: string) => parse(localStorage.getItem(key(user)));
const store = (user: string, open: Set<FolderId>) => keep(key(user), open.size ? JSON.stringify([...open]) : null);

export const useOpenFolders = (user: string) => parse(useSyncExternalStore(onKept, () => localStorage.getItem(key(user))));

/** Unfolds `folder`, or folds it away. Only it: another window may know of folders this one doesn't yet. */
export function setFolderOpen(user: string, folder: FolderId, open: boolean) {
  const all = stored(user);
  if (open) all.add(folder);
  else all.delete(folder);
  store(user, all);
}

/** Folds `folders` away. */
export function foldAway(user: string, folders: FolderId[]) {
  const all = stored(user);
  for (const f of folders) all.delete(f);
  store(user, all);
}

/** Forgets what the desktop widget `label` had unfolded, as it is removed. */
export function forgetWidgetFolders(label: string) {
  for (const k of Object.keys(localStorage)) if (k.startsWith(`${PREFIX}${label}:`)) keep(k, null);
}
