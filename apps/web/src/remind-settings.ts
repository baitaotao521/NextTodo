// What is done about reminders (docs/design/dates.md#提醒): those a task gets as it is given a due date, which
// go with the account (`prefs.ts`); and, which each device keeps its own of, as it does the theme,
// whether reminders show the task's description or hide what they are of, the daily digest, how often a
// reminder left unhandled comes again, and in the desktop app whether reminders show on its own card.

import { useSyncExternalStore } from "react";
import type { DefaultReminders } from "./api/types/DefaultReminders";
import type { Due } from "./api/types/Due";
import { follow, inOrder } from "./domain/dates";
import type { Remind } from "./api/types/Remind";
import { keep, onKept } from "./kept";
import type { Board } from "./domain/board";
import { prefsOf } from "./prefs";
import type { Telling } from "./api/types/Telling";
import { app, desktopOs } from "./api/http";
const HIDE = "nexttodo.hideReminders";
const NOTES = "nexttodo.remindNotes";

/** Calls `f` each time these settings change; returns how to stop. */
export const onRemindSettings = (f: () => void) =>
  onKept((key) => (key === null || key === HIDE || key === NOTES || key === DIGEST || key === AGAIN || key === CARD) && f());

/** Reads what is kept under `key`, or else `none`: the same object until what is kept changes, here
 * or in another window, as React wants of what it subscribes to. */
function kept<T>(key: string, none: string): () => T {
  let last: { saved: string | null; value: T } | undefined;
  return () => {
    const saved = localStorage.getItem(key);
    if (last?.saved !== saved) last = { saved, value: JSON.parse(saved ?? none) };
    return last.value;
  };
}

export const defaultReminders = (board: Board): DefaultReminders => prefsOf(board).reminders ?? { timed: [], dated: [] };

/** The defaults by a due date at a time (`true`) or on a date alone, to `follow` it with. */
export const dueDefaults =
  (board: Board) =>
  (timed: boolean): Remind[] => {
    const d = defaultReminders(board);
    return timed ? d.timed : d.dated;
  };

/** The defaults by a start at a time (`true`) or on a date alone, to `follow` it with. */
export const startDefaults =
  (board: Board) =>
  (timed: boolean): Remind[] => {
    const d = defaultReminders(board);
    return (timed ? d.timed_start : d.dated_start) ?? [];
  };

/** A due date on the calendar with the defaults for a timed or untimed task. */
export function dueWithDefaults(board: Board, date: string, time?: string): Due {
  const reminders = inOrder(follow([], null, time !== undefined, dueDefaults(board), 0), time);
  return { date, ...(time !== undefined && { time }), ...(reminders.length > 0 && { reminders }) };
}

/** Those for AI organizing to give the tasks it makes with a due date or a start and no reminders
 * (docs/ai.md#提示词和结果): none when there are none. */
export function jobReminders(board: Board): DefaultReminders | undefined {
  const d = defaultReminders(board);
  return d.timed.length || d.dated.length || d.timed_start?.length || d.dated_start?.length ? d : undefined;
}

const hideReminders = () => localStorage.getItem(HIDE) === "1";

export const setHideReminders = (on: boolean) => keep(HIDE, on ? "1" : null);

/** Whether reminders show the first line of the task's description, unless they hide what they are of. */
const remindNotes = () => localStorage.getItem(NOTES) === "1";

export const setRemindNotes = (on: boolean) => keep(NOTES, on ? "1" : null);

/** How much reminders say here; `hide`, as when the app is locked, only that something is due. */
export const telling = (hide: boolean): Telling => (hide || hideReminders() ? "hidden" : remindNotes() ? "described" : "brief");

/** The daily digest's time of the day; `on`, that an older version turned it on here, for the daily summary
 * plugin of each account to take in: of those `moved`, it has (`watchOldDigest`). */
export interface Digest {
  on: boolean;
  time: string;
  moved?: string[];
}

const DIGEST = "nexttodo.digest";

export const dailyDigest = kept<Digest>(DIGEST, '{"on":false,"time":"21:00"}');

export const setDailyDigest = (d: Digest) => keep(DIGEST, JSON.stringify(d));

/** Minutes after which a reminder not handled comes again, as the settings offer them; none for never
 * (docs/design/dates.md#提醒). */
export const AGAIN_MINUTES = [5, 10, 30] as const;

const AGAIN = "nexttodo.remindAgain";

export const remindAgain = (): number | null => {
  const m = Number(localStorage.getItem(AGAIN));
  return (AGAIN_MINUTES as readonly number[]).includes(m) ? m : null;
};

export const setRemindAgain = (minutes: number | null) => keep(AGAIN, minutes === null ? null : String(minutes));

/** The desktop app's own reminder card, on macOS and Windows, where it is on unless turned off
 * (docs/desktop.md#弹窗提醒); Linux under Wayland can't place a window or keep it on top. */
export const cardHere = app === "desktop" && desktopOs !== "Linux";

const CARD = "nexttodo.reminderCard";

/** Whether reminders show on the card here, rather than as notifications. */
export const cardShown = () => cardHere && localStorage.getItem(CARD) !== "off";

export const setCardShown = (on: boolean) => keep(CARD, on ? null : "off");

export const useHideReminders = () => useSyncExternalStore(onRemindSettings, hideReminders);
export const useRemindNotes = () => useSyncExternalStore(onRemindSettings, remindNotes);
export const useDailyDigest = () => useSyncExternalStore(onRemindSettings, dailyDigest);
export const useRemindAgain = () => useSyncExternalStore(onRemindSettings, remindAgain);
export const useCardShown = () => useSyncExternalStore(onRemindSettings, cardShown);
