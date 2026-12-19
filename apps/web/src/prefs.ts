// The settings that go with the account (docs/ui/settings.md#跟着账号的设置), which the user's data holds.
// Each device kept its own before; it still has them, for until the account's are known: in a copy from
// before the update, or from a server too old to keep them (docs/design/updates.md). And how this device
// looks, its own, which the account has the latest pick of for a device without its own to start from.

import type { Op } from "./api/types/Op";
import type { PluginThemeId } from "./api/types/PluginThemeId";
import type { Prefs } from "./api/types/Prefs";
import type { Region } from "./api/types/Region";
import type { WeekStart } from "./api/types/WeekStart";
import { type Accent, accentOf } from "./domain/accent";
import type { Board } from "./domain/board";
import { type LanguageSetting, keepLanguage, language, languageOf, systemLanguage } from "./i18n";
import { reloadWhenIdle } from "./reload";
import { keep, onKept, useKept, useKeptOn } from "./kept";
import type { Session } from "./session";

/** Where this device keeps how it looks, each once it has its own: not where pages of the versions in
 * which the look went with the account, still open, keep it as the account's changes. */
export const ACCENT = "nexttodo.lookAccent";
export const THEME = "nexttodo.lookTheme";
/** The plugin's theme picked, `{plugin, theme}` or `null`; and its look, kept by plugins/theme.ts where it can
 * be used, for every page to load in (theme.ts). */
const PLUGIN_THEME_PICKED = "nexttodo.lookPluginTheme";
export const PLUGIN_THEME = "nexttodo.lookPluginColors";
const TIME_GRID = "nexttodo.lookTimeGrid";
const TASK_COLORS = "nexttodo.lookTaskColors";

/** Where this device kept its settings before they went with the account, and its look while it went with
 * the account. */
const DEFAULT_REMINDERS = "nexttodo.defaultReminders";
const KEPT_ACCENT = "nexttodo.accent";
const KEPT_THEME = "nexttodo.theme";
const KEPT_PLUGIN_THEME = "nexttodo.pluginTheme";
const KEPT_TIME_GRID = "nexttodo.timeGrid";
const HOLIDAY_MARKS = "nexttodo.holidayMarks";
const KEEP_DONE = "nexttodo.keepDone";
const fixedAddTo = (user: string) => `nexttodo.addToFixed:${user}`;

/** Set once this device's own have gone into an account: from then on it has the account's. */
const MOVED = "nexttodo.prefsMoved";

const on = (key: string) => {
  const kept = localStorage.getItem(key);
  return kept === null ? undefined : kept !== "off";
};

/** This device's own, those it has. */
function devicePrefs(user: string): Prefs {
  const read = (key: string) => {
    const kept = localStorage.getItem(key);
    return kept === null ? undefined : JSON.parse(kept);
  };
  const fixed = localStorage.getItem(fixedAddTo(user));
  return {
    reminders: read(DEFAULT_REMINDERS),
    accent: localStorage.getItem(KEPT_ACCENT) ?? undefined,
    time_grid: on(KEPT_TIME_GRID),
    keep_done: read(KEEP_DONE),
    add_to: fixed === null ? undefined : { folder: JSON.parse(fixed) },
  };
}

/** The fields of how a device looks, as `prefs.set` sets them. */
export type Look = Pick<Extract<Op, { op: "prefs.set" }>, "accent" | "theme" | "plugin_theme" | "time_grid" | "task_colors">;

/** Keeps the fields of `look` given as this device's own, `null` the default: kept as such, for the
 * account's not to take its place (`followPrefs`). */
export function keepLook(look: Look) {
  const flag = (on: boolean | null) => (on === false ? "off" : "on");
  if (look.accent !== undefined) keep(ACCENT, look.accent ?? "emerald");
  if (look.theme !== undefined) keep(THEME, look.theme ?? "default");
  if (look.plugin_theme !== undefined) keep(PLUGIN_THEME_PICKED, JSON.stringify(look.plugin_theme));
  if (look.time_grid !== undefined) keep(TIME_GRID, flag(look.time_grid));
  if (look.task_colors !== undefined) keep(TASK_COLORS, flag(look.task_colors));
}

export const accent = (): Accent => accentOf(localStorage.getItem(ACCENT));
export const usePluginThemePicked = (): PluginThemeId | null => JSON.parse(useKept(PLUGIN_THEME_PICKED)[0] ?? "null") as PluginThemeId | null;
export const taskColorsOn = () => localStorage.getItem(TASK_COLORS) !== "off";

/** Whether this device's lists show the first line of a task's description under its title
 * (docs/ui.md#事项行). */
const ROW_NOTES = "nexttodo.lookRowNotes";
export function useRowNotes(): [boolean, (on: boolean) => void] {
  return useKeptOn(ROW_NOTES);
}
/** Whether a click on the blank of the middle column closes the details in a column beside it, on this device
 * (docs/ui.md#布局). */
export const useBlankCloses = () => useKeptOn("nexttodo.blankClosesDetails");
export const useTaskColorsOn = () => useKept(TASK_COLORS)[0] !== "off";
export const useTimeGridOn = () => useKept(TIME_GRID)[0] !== "off";
/** Calls `l` as the folder colours' switch here changes; returns how to stop. */
export const onTaskColors = (l: () => void) => onKept((key) => (key === null || key === TASK_COLORS) && l());

/** Keeps how this device looked while the look went with the account as its own, before anything reads it
 * (docs/ui/settings.md#跟着账号的设置): the accent and the theme it kept as the account's changed, with the
 * plugin's theme it could use, and from before the account had them, the time grid. Each once, where it has
 * none of its own yet: a plugin's look, none at times, goes with the theme. */
export function keepShown() {
  // What it kept as `key`, now its own; none where it had nothing or has its own.
  const keptAs = (key: string, kept: string) => {
    const value = localStorage.getItem(kept);
    if (value === null || localStorage.getItem(key) !== null) return null;
    localStorage.setItem(key, value);
    return value;
  };
  keptAs(ACCENT, KEPT_ACCENT);
  const look = keptAs(THEME, KEPT_THEME) === null ? null : keptAs(PLUGIN_THEME, KEPT_PLUGIN_THEME);
  if (look !== null) {
    const { plugin, theme } = JSON.parse(look) as PluginThemeId;
    localStorage.setItem(PLUGIN_THEME_PICKED, JSON.stringify({ plugin, theme }));
  }
  if (localStorage.getItem(MOVED) === null) keptAs(TIME_GRID, KEPT_TIME_GRID);
}

/** The settings in effect: the account's, or else, until they are known, this device's. */
export const prefsOf = (board: Board): Prefs => board.snapshot.prefs ?? devicePrefs(board.me);

/** The day the calendars' weeks start on. */
export const weekStartOf = (p: Prefs): WeekStart => p.week_start ?? "monday";

/** Whose days off a 每个法定工作日 set now goes by (docs/design/repeat.md#其他地区). */
export const regionOf = (p: Prefs): Region => p.holiday_region ?? "CN";

type Following = Pick<Session, "store" | "user">;

type Zoning = Pick<Session, "store" | "connection" | "watchConnection">;

/** Once caught up with the server and in front, sets what `here` says of this device where the account's
 * settings have otherwise: as the account has them then, not as the copy here does, which another device
 * may have changed since. One left in the background tells as it comes back, not as it reconnects there. */
function tellHere(session: Zoning, here: (prefs: Prefs) => Omit<Extract<Op, { op: "prefs.set" }>, "op"> | null) {
  // Whether it was caught up, and so it is.
  const told = () => {
    if (session.connection !== "online" || document.hidden) return false;
    const prefs = session.store.getView().board.snapshot.prefs;
    const fields = prefs && here(prefs);
    if (fields) session.store.commit([{ op: "prefs.set", ...fields }]);
    return true;
  };
  if (told()) return;
  const stop = session.watchConnection(() => {
    if (told()) stop();
  });
}

/** Has the account's time zone be this device's, for email reminders to come on time by its clock
 * (docs/design/push.md#什么时候发). */
export function zoneHere(session: Zoning) {
  tellHere(session, (p) => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return p.time_zone === zone ? null : { time_zone: zone };
  });
}

/** Has the account's system language be this device's, for what the server writes while the account's
 * language follows the systems (docs/design/languages.md#用哪种). */
export function systemLanguageHere(session: Zoning) {
  tellHere(session, (p) => {
    const spoken = systemLanguage();
    return p.system_language === spoken ? null : { system_language: spoken };
  });
}

/** Once the account's settings are known, has this device's own go into it where it has none yet, this
 * device take the account's look where it has none of its own (docs/ui/settings.md#跟着账号的设置), and the
 * language kept on this device follow the account's; returns how to stop. */
export function followPrefs({ store, user }: Following): () => void {
  let moving = false;
  let spoken: LanguageSetting | undefined;
  const follow = () => {
    const prefs = store.getView().board.snapshot.prefs;
    if (!prefs) return;
    if (!moving && localStorage.getItem(MOVED) === null) {
      moving = true;
      // Its days off marked or not, the holidays plugin's on all devices or none now.
      const mine = { ...devicePrefs(user.id), holidays: on(HOLIDAY_MARKS) };
      // Only into what is not set when the server makes it, which may know more than this copy: another
      // device's may have gone in first. Tried again on the next change, should saving it here fail.
      if (Object.values(mine).some((v) => v !== undefined)) store.commit([{ op: "prefs.set", ...mine, if_unset: true }]);
      void store.saved().then((saved) => (saved ? localStorage.setItem(MOVED, "1") : (moving = false)));
    }
    // What it has neither set itself nor kept from before (`keepShown`), as it showed it then: a plugin's theme
    // picked, too, which could not be used here then, if on the theme it kept (the account's `theme` is its
    // base). Picked here, the theme and a plugin's are set together.
    const from = <T>(key: string, account: T | undefined) => (localStorage.getItem(key) === null ? (account ?? null) : undefined);
    const base = prefs.theme ?? "default";
    keepLook({
      accent: from(ACCENT, prefs.accent),
      theme: from(THEME, prefs.theme),
      plugin_theme: from(PLUGIN_THEME_PICKED, (localStorage.getItem(THEME) ?? base) === base ? prefs.plugin_theme : null),
      time_grid: from(TIME_GRID, prefs.time_grid),
      task_colors: from(TASK_COLORS, prefs.task_colors),
    });
    // Kept as the account's changes, for the page to load in it, and another window behind on it not to
    // put back what it had. Each window loads again in it as it hears of it.
    const setting = prefs.language ?? "system";
    if (setting !== spoken) keepLanguage((spoken = setting));
    if (languageOf(setting) !== language) void reloadWhenIdle(store);
  };
  follow();
  return store.subscribe(follow);
}
