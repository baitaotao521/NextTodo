// The app icon (docs/ui.md#换图标): an accent's colour on a deep tile or a white one, or the accent's own,
// following it. On a phone the system knows the icon there is, on a computer the app's native part
// (docs/desktop.md#app-图标); only following is kept here, on this device.

import { App } from "./capacitor";
import { app, desktopOs } from "./api/http";
import { appIcon } from "./desktop";
import { nearestPreset } from "./domain/accent";
import type { AppIcon, IconBase } from "./mobile";
import { NextTodo } from "./native";
import { accentShown, onThemeChange } from "./theme";

const KEY = "nexttodo.app-icon";
/** How long the accent stays before the icon follows it on iOS: a colour of the user's own being dragged
 * changes it many times, and each change of icon comes with the system's alert. */
const SETTLE_MS = 1000;

/** Whether the app can change its icon: the Android and iOS apps can, and the desktop app but not on Linux
 * (docs/harmonyos.md#不做). */
export const iconChanges = app === "android" || app === "ios" || (app === "desktop" && desktopOs !== "Linux");

/** The icon there is. */
export const currentIcon = (): Promise<AppIcon> => (app === "desktop" ? appIcon.get() : NextTodo.appIcon().then(({ icon }) => icon));

export const changeIcon = (icon: AppIcon): Promise<void> => (app === "desktop" ? appIcon.set(icon) : NextTodo.setAppIcon({ icon }));

/** The tile the icon keeps as it follows the accent; none when it does not. */
export const following = () => localStorage.getItem(KEY) as IconBase | null;

/** Follows the accent from now on with the icon on `base`, or with none, no longer. */
export const follow = (base: IconBase | null) => (base ? localStorage.setItem(KEY, base) : localStorage.removeItem(KEY));

export const baseOf = (icon: AppIcon): IconBase => (icon.endsWith("-white") ? "white" : "dark");

/** Has the icon follow the accent, should it: now, and as the accent changes. Android only notes the icon,
 * to change it as the app is left, and a computer changes it at once: so at once. iOS changes it there and then, only while the app is active,
 * not behind an alert or on its way out: once the accent rests, and what changed meanwhile as the app is
 * active again. */
export function followAccent() {
  let active = app !== "ios";
  const update = () => {
    const base = following();
    if (active && base) void changeIcon(`${nearestPreset(accentShown())}-${base}`);
  };
  if (app !== "ios") {
    update();
    onThemeChange(update);
    return;
  }
  const now = ({ isActive }: { isActive: boolean }) => {
    active = isActive;
    update();
  };
  void App.addListener("appStateChange", now);
  void App.getState().then(now);
  let settling: number | undefined;
  onThemeChange(() => {
    clearTimeout(settling);
    settling = window.setTimeout(update, SETTLE_MS);
  });
}
