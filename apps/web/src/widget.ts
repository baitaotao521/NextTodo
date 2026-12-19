// How the desktop widget looks (docs/desktop.md#桌面小组件): the background, opacity and text colour of
// the Android widgets (domain/widget-look.ts), whether tasks name their folder, how due dates are written
// and whether the quick add bar shows, kept on this computer. Its colours on its page are paint-widget.ts's; its text size is its zoom
// (zoom.ts).

import { useSyncExternalStore } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { inWidget, widgetLabel, widgetLockedKey, widgetThroughKey } from "./desktop";
import type { WidgetDue, WidgetFolders, WidgetLook } from "./domain/widget-look";
import { keep, onKept } from "./kept";
import { invoke } from "./native";

/** Its tasks are two lines whatever its size, so a folder is shown or not, never `auto`. Without the quick
 * add bar, a + in the header brings it. */
export type DesktopLook = Pick<WidgetLook, "background" | "opacity" | "text" | "due"> & { folders: Exclude<WidgetFolders, "auto">; quickAdd: boolean };

const KEY = "nexttodo.widgetLook";

/** See-through for the most part, as it is wanted on the desktop. */
const DEFAULT: DesktopLook = { background: "system", opacity: 70, text: "auto", folders: "show", due: "follow", quickAdd: true };

/** Calls `l` as the look changes: chosen in the main window's settings, for the widget's. */
export const onLook = (l: () => void) => onKept((key) => (key === null || key === KEY) && l());

/** The same object until it changes, as React wants of what it subscribes to. */
let last: { saved: string | null; look: DesktopLook } | undefined;
export function desktopLook(): DesktopLook {
  const saved = localStorage.getItem(KEY);
  if (last?.saved !== saved) last = { saved, look: saved === null ? DEFAULT : { ...DEFAULT, ...(JSON.parse(saved) as Partial<DesktopLook>) } };
  return last.look;
}

export const setDesktopLook = (look: DesktopLook) => keep(KEY, JSON.stringify(look));

export const useDesktopLook = () => useSyncExternalStore(onLook, desktopLook);

/** How due dates are written in this window: as its look says in a widget, as “倒数日” elsewhere. */
export function useWidgetDue(): WidgetDue {
  const look = useDesktopLook();
  return inWidget ? look.due : "follow";
}

/** Whether rows that name their folder do in this window: not in a widget set to leave it out. */
export function useFolderPaths() {
  const look = useDesktopLook();
  return !inWidget || look.folders === "show";
}

/** Whether the pointer goes through the widget `label` to the desktop under it, set in the main window's
 * settings and kept on this computer (docs/desktop.md#桌面小组件). */
export function useThrough(label: string): [boolean, (on: boolean) => void] {
  const key = widgetThroughKey(label);
  const on = useSyncExternalStore(onKept, () => localStorage.getItem(key) !== null);
  return [on, (to) => keep(key, to ? "on" : null)];
}

/** Whether the pointer goes through this window, a widget set so. */
export const useThroughHere = () => useSyncExternalStore(onKept, () => widgetLabel !== null && localStorage.getItem(widgetThroughKey(widgetLabel)) !== null);

/** Whether the widget `label` stays where it is and as large, set in the main window's settings and kept on this
 * computer (docs/desktop.md#桌面小组件). */
export function useLockedInPlace(label: string): [boolean, (on: boolean) => void] {
  const key = widgetLockedKey(label);
  const on = useSyncExternalStore(onKept, () => localStorage.getItem(key) !== null);
  return [on, (to) => keep(key, to ? "on" : null)];
}

/** Where a drag moves this window, as Tauri's `data-tauri-drag-region` has it: nowhere in a widget locked in place. */
export function useDragRegion(): "deep" | undefined {
  const locked = useSyncExternalStore(onKept, () => widgetLabel !== null && localStorage.getItem(widgetLockedKey(widgetLabel)) !== null);
  return locked ? undefined : "deep";
}

/** Has the app keep this widget's size, locked in place, as it loads and as the setting changes. */
export function followLockedInPlace(label: string) {
  const key = widgetLockedKey(label);
  let was: boolean | undefined;
  const tell = () => {
    const now = localStorage.getItem(key) !== null;
    if (now === was) return;
    was = now;
    void getCurrentWindow().setResizable(!now);
  };
  onKept((k) => (k === null || k === key) && tell());
  tell();
}

/** Has the app let the pointer through this widget as it loads and as the setting changes. */
export function followThrough(label: string) {
  const key = widgetThroughKey(label);
  let was: boolean | undefined;
  const tell = () => {
    const now = localStorage.getItem(key) !== null;
    if (now === was) return;
    was = now;
    void invoke("widget_through", { through: now });
  };
  onKept((k) => (k === null || k === key) && tell());
  tell();
}
