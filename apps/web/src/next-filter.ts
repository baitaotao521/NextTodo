// What “接下来” lists, and apart from it what the calendar shows, picked on this device for each user
// (docs/ui/next.md#接下来的筛选): the tasks in some folders, the root being all of them, and of those the
// ones with any of some tags, none being any, and with any of some badges of each plugin picked by. The menu bar panel goes by the page it shows; the panel hears
// them change in the main window by `storage`. Each widget lists by its own: a desktop one by its window's,
// an Android one by the filter it keeps (`widgetFilter`).

import { useMemo, useSyncExternalStore } from "react";
import type { Filter } from "./api/types/Filter";
import type { FolderId } from "./api/types/FolderId";
import type { PluginId } from "./api/types/PluginId";
import type { Tag } from "./api/types/Tag";
import type { Task } from "./api/types/Task";
import type { Board } from "./domain/board";
import type { Shows } from "./domain/calendar";
import { dueKind } from "./domain/dates";
import { widgetLabel } from "./desktop";
import { keep, onKept } from "./kept";
import { pluginsHere } from "./plugins/on-device";
import { type Paused, pausedNow, usePaused } from "./plugins/safety";
import { tr } from "./i18n";

export interface NextFilter {
  /** `[null]`, the root, for all of them. */
  folders: (FolderId | null)[];
  /** None for any. */
  tags: Tag[];
  /** The texts of badges picked, by plugin, none of one picked by not in it; only of the plugins here
   * that filter by them, none in a widget (docs/design/plugins/runtime.md). */
  badges?: BadgePicks;
}

export type BadgePicks = Record<PluginId, string[]>;

/** For a “接下来” widget, what is to be made within so many days from today, overdue too, by the groups of
 * “接下来” and as the `next` tool's `within`: 0 is today, 7 the next 7 days; none for any time
 * (docs/android/widgets.md#小组件的设置). */
export type Within = 0 | 7;

/** What a widget lists: a filter, by no badges, and for a “接下来” one, `within`. */
export interface WidgetFilter extends Omit<NextFilter, "badges"> {
  within?: Within;
}

/** Whose filter: “接下来”'s, the calendar's or the recap's. */
export type FilterPage = "next" | "calendar" | "recap";

/** What the calendar may leave out besides by its filter, the times repeating tasks will be due later and
 * what has ended (docs/ui/calendar.md). */
export type Shown = "later" | "ended";
const SHOWN: Record<Shown, boolean> = { later: true, ended: true };

const PAGES: FilterPage[] = ["next", "calendar", "recap"];
// The calendar's not `calendar-folders:`, which is what Android writes into the phone's calendar (`mobile.ts`).
const PREFIX: Record<FilterPage, string> = { next: "next", calendar: "calendar-filter", recap: "recap-filter" };

/** Where the folders or the tags of a filter are kept, by user: each page's; the desktop widget `label`'s
 * own, whatever it shows, with its `within` (docs/desktop.md#桌面小组件). */
const key = (part: "folders" | "tags" | "badges" | "within" | Shown, page: FilterPage, user: string, label: string | null) =>
  label ? `widget-${part}:${label}:${user}` : `${PREFIX[page]}-${part}:${user}`;

/** Calls `l` whenever a filter changes, in this window or another. */
export const onFilters = (l: () => void) => onKept((key) => (key === null || /^(next|calendar-filter|recap-filter|widget)-(folders|tags|badges|within|later|ended):/.test(key)) && l());

type Kept = [string | null, string | null, string | null];
// A widget's by no badges.
const stored = (page: FilterPage, user: string, label = widgetLabel): Kept => [
  localStorage.getItem(key("folders", page, user, label)),
  localStorage.getItem(key("tags", page, user, label)),
  label ? null : localStorage.getItem(key("badges", page, user, null)),
];

/** The plugins here whose badges the lists can be filtered by. */
export const badgeFilters = (board: Board, paused: Paused) => pluginsHere(board, paused).filter((p) => p.package!.manifest.badges?.filter);

/** The filter as kept, without the folders deleted, no longer shared with the user or out of the folder
 * tree, all of them when none is left; tags no task has any more stay (docs/design/tags.md#筛选), and so do
 * badges, but not those of a plugin not filtering by them here, as while it is off or loading plugins is `paused`. */
function live(board: Board, { folders, tags, badges }: NextFilter, paused: Paused): NextFilter {
  const kept = folders.filter((f) => board.inTree(f));
  const by = badgeFilters(board, paused);
  // Each text once, as an agent may give one twice.
  const picked = Object.entries(badges ?? {})
    .filter(([p, texts]) => texts.length > 0 && by.some((f) => f.id === p))
    .map(([p, texts]) => [p, [...new Set(texts)]]);
  return { folders: kept.length ? kept : [null], tags, ...(picked.length > 0 && { badges: Object.fromEntries(picked) }) };
}

const parsed = ([picked, tagged, badged]: Kept): NextFilter => ({
  folders: JSON.parse(picked ?? "[null]") as (FolderId | null)[],
  tags: JSON.parse(tagged ?? "[]") as Tag[],
  ...(badged !== null && { badges: JSON.parse(badged) as BadgePicks }),
});

export const nextFilter = (board: Board) => live(board, parsed(stored("next", board.me)), pausedNow());

/** What an Android widget lists, `chosen` as `chosenFilter` gives it; all of them without
 * (docs/android/widgets.md#小组件的设置). */
export function widgetFilter(board: Board, chosen?: string): WidgetFilter {
  const f = chosen ? (JSON.parse(chosen) as WidgetFilter) : { folders: [null], tags: [] };
  const { folders, tags } = live(board, { folders: f.folders, tags: f.tags }, null);
  return { folders, tags, ...(f.within !== undefined && { within: f.within }) };
}

/** `filter` as a widget keeps it, none for all: as the app picked it, to be handed the lists of. */
export const chosenFilter = ({ folders, tags, within }: WidgetFilter) =>
  narrows({ folders, tags }) || within !== undefined ? JSON.stringify({ folders, tags, ...(within !== undefined && { within }) }) : undefined;

/** The desktop widget `label`'s `within`, kept for `user`; none outside a widget. */
export function useWithin(user: string, label = widgetLabel): Within | undefined {
  const kept = useSyncExternalStore(onFilters, () => (label ? localStorage.getItem(key("within", "next", user, label)) : null));
  return kept === null ? undefined : (Number(kept) as Within);
}

export const setWithin = (user: string, label: string, within: Within | undefined) =>
  keep(key("within", "next", user, label), within === undefined ? null : String(within));

/** Whether task `t` is to be made `within` (`Within`) as of `now`, by the deadline it is to make
 * (docs/design/dates.md#后续的截止). */
export const madeWithin = (board: Board, within: Within | undefined, now: Date) => (t: Task) => {
  if (within === undefined) return true;
  const due = board.making(t);
  const kind = due && dueKind(due, now);
  return kind === "overdue" || kind === "today" || (within === 7 && kind === "week");
};

/** `page`'s filter; in the desktop widget `label`, the widget's. */
export function useFilter(board: Board, page: FilterPage, label = widgetLabel): NextFilter {
  const kept = useSyncExternalStore(onFilters, () => JSON.stringify(stored(page, board.me, label)));
  const paused = usePaused();
  return useMemo(() => live(board, parsed(JSON.parse(kept) as Kept), paused), [board, kept, paused]);
}

/** `to.badges` takes the place of all picked before, those of plugins not filtering here too; none for a
 * widget's. */
export function setFilter(user: string, page: FilterPage, to: Partial<NextFilter>, label = widgetLabel) {
  if (to.folders) keep(key("folders", page, user, label), to.folders.includes(null) ? null : JSON.stringify(to.folders));
  if (to.tags) keep(key("tags", page, user, label), to.tags.length ? JSON.stringify(to.tags) : null);
  if ("badges" in to && !label) keep(key("badges", page, user, null), to.badges && Object.keys(to.badges).length ? JSON.stringify(to.badges) : null);
}

/** The desktop widgets `labels` put there before each had its own filter take “接下来”'s, each user's;
 * once. */
export function splitWidgetFilters(labels: string[]) {
  if (localStorage.getItem(SPLIT) !== null) return;
  for (const k of Object.keys(localStorage)) {
    const next = /^next-(folders|tags):(.+)$/.exec(k);
    if (next) for (const label of labels) keep(key(next[1] as "folders" | "tags", "next", next[2], label), localStorage.getItem(k));
  }
  localStorage.setItem(SPLIT, "1");
}

const SPLIT = "widget-filters";

/** The desktop widget `label` is taken off: its filters go, each user's. */
export const forgetWidgetFilter = (label: string) =>
  Object.keys(localStorage)
    .filter((k) => ["folders", "tags", "within"].some((part) => k.startsWith(`widget-${part}:${label}:`)))
    .forEach((k) => keep(k, null));

/** On this device, a tag renamed keeps its place in the filters under its new name `to`, the desktop
 * widgets' too; one deleted stays, with no tasks (docs/design/tags.md#筛选). Returns how to put the filters
 * back as they were, as the renaming is undone, each unless its tags have been changed since. */
export function retagFilter(user: string, from: Tag, to: Tag): () => void {
  const widgets = Object.keys(localStorage).filter((k) => k.startsWith("widget-tags:") && k.endsWith(`:${user}`));
  const undos = [...PAGES.map((page) => key("tags", page, user, null)), ...widgets].map((k) => {
    const was = localStorage.getItem(k);
    const had = JSON.parse(was ?? "[]") as Tag[];
    if (!had.includes(from)) return () => {};
    const renamed = JSON.stringify([...new Set(had.map((g) => (g === from ? to : g)))]);
    keep(k, renamed);
    return () => {
      if (localStorage.getItem(k) === renamed) keep(k, was);
    };
  });
  return () => undos.forEach((undo) => undo());
}

export const narrows = (f: NextFilter) => !f.folders.includes(null) || f.tags.length > 0 || f.badges !== undefined;

const tagged = (tags: Tag[], t: Task) => !tags.length || tags.some((g) => t.tags?.includes(g));

const badged = (board: Board, badges: BadgePicks | undefined, t: Task) =>
  Object.entries(badges ?? {}).every(([p, texts]) => board.badges(t.id).some((b) => b.plugin === p && texts.includes(b.text)));

/** Whether `filter` lets task `t` through. */
export const passes = (board: Board, { folders, tags, badges }: NextFilter, t: Task) =>
  folders.some((f) => board.inSubtree(t.folder_id, f)) && tagged(tags, t) && badged(board, badges, t);

/** What the calendars show: of the tasks on the user's calendar, those the calendar's filter lets
 * through, and what it is set to show besides. */
export function useCalendarShows(board: Board): Shows {
  const filter = useFilter(board, "calendar");
  const later = useShown(board.me, "later");
  const ended = useShown(board.me, "ended");
  return { task: (t) => board.onCalendar(t) && passes(board, filter, t), later, ended };
}

/** Whether the calendar shows `part`, as `user` picked on this device; in a desktop widget, which has no
 * such choice, as it does by default. */
export const useShown = (user: string, part: Shown) => useSyncExternalStore(onFilters, () => shownHere(user, part));

/** `useShown`'s, read once. */
export function shownHere(user: string, part: Shown) {
  const kept = widgetLabel === null ? localStorage.getItem(key(part, "calendar", user, null)) : null;
  return kept === null ? SHOWN[part] : kept === "on";
}

/** Kept only when not as by default. */
export const setShown = (user: string, part: Shown, on: boolean) => keep(key(part, "calendar", user, null), on === SHOWN[part] ? null : on ? "on" : "off");

/** Whether `filter` lets ready task `t` through to “接下来”: not from within a folder hidden from it, unless
 * picked there. */
export const listedIn =
  (board: Board, { folders, tags, badges }: NextFilter) =>
  (t: Task) =>
    folders.some((f) => board.inNext(t, f)) && tagged(tags, t) && badged(board, badges, t);

/** The ready tasks `filter` lets through to “接下来”. */
export const readyIn = (board: Board, filter: NextFilter): Task[] => board.next().filter(listedIn(board, filter));

/** A filter saved, or a way's (views/Channels.tsx), as one to go by, its folders deleted or no longer
 * shared left out. */
export const savedFilter = (board: Board, f: Omit<Filter, "name">): NextFilter =>
  live(board, { folders: f.folders?.length ? f.folders : [null], tags: f.tags ?? [], ...(f.badges && { badges: f.badges }) }, pausedNow());

/** `filter` as one is saved: what it leaves out of all, none when nothing. */
export const keptFilter = ({ folders, tags, badges }: NextFilter): Omit<Filter, "name"> => ({
  ...(!folders.includes(null) && { folders: folders.filter((f) => f !== null) }),
  ...(tags.length > 0 && { tags }),
  ...(badges && { badges }),
});

export const MAX_FILTERS = 20;

const same = <T>(a: T[], b: T[]) => a.length === b.length && a.every((x) => b.includes(x));

const sameBadges = (a: BadgePicks = {}, b: BadgePicks = {}) => same(Object.keys(a), Object.keys(b)) && Object.entries(a).every(([p, texts]) => same(texts, b[p]));

/** Whether two filters let the same through. */
export const sameFilter = (a: NextFilter, b: NextFilter) => same(a.folders, b.folders) && same(a.tags, b.tags) && sameBadges(a.badges, b.badges);

/** What `filter` picks: the folders' names, then the tags as `#早上`, then the badges' texts. */
export const filterParts = (board: Board, filter: NextFilter) => [
  ...(filter.folders.includes(null) ? [] : filter.folders.map((f) => board.folderName(f))),
  ...filter.tags.map((g) => `#${g}`),
  ...Object.values(filter.badges ?? {}).flat(),
];

/** `within` in words: none for any time. */
export const withinName = (within: Within | undefined) => (within === undefined ? undefined : within === 7 ? tr("7 天内") : tr("今天"));

/** What a widget lists, as its row in the settings writes it: `今天 · 工作、#早上`, or `全部`. */
export const widgetFilterName = (board: Board, filter: WidgetFilter) =>
  [withinName(filter.within), filterParts(board, filter).join(tr("、"))].filter(Boolean).join(" · ") || tr("全部");

/** Of the filters `saved`, the one `filter` is, as each picks here, by badges only where the filter can be
 * `byBadges`; not one picking nothing here, which is all. */
export function savedOne(board: Board, filter: NextFilter, saved: readonly Filter[], byBadges: boolean): Filter | undefined {
  return saved.find((f) => {
    const { badges, ...picked } = savedFilter(board, f);
    const here = byBadges && badges ? { ...picked, badges } : picked;
    return narrows(here) && sameFilter(here, filter);
  });
}

/** What `filter` picks, in a few words: a saved one's name when it is the same, else its parts, or how
 * many when more than two (docs/design/tags.md#筛选). */
export function filterName(board: Board, filter: NextFilter, saved: readonly Filter[], byBadges: boolean): string {
  const named = savedOne(board, filter, saved, byBadges);
  if (named) return named.name;
  const parts = filterParts(board, filter);
  return parts.length > 2 ? tr("{{count}} 项筛选", { count: parts.length }) : parts.join(tr("、"));
}
