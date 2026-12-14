// The plugins' notifications (docs/design/plugins.md#运行), kept on this device for each account: plugins/here.ts
// hands them to the app with the reminders, which shows them when they are due.

import type { FileId } from "../api/types/FileId";
import type { PluginId } from "../api/types/PluginId";
import { forgetOthers, keep, onKept } from "../kept";

/** A notification plugin `plugin` scheduled while its data was of `generation`; `made`, its place among those
 * scheduled on this device. */
export interface Notice {
  plugin: PluginId;
  generation: FileId;
  id: string;
  at: number;
  title: string;
  body: string;
  made: number;
}

const PREFIX = "notices:";
/** The latest `made` given on this device, to any account; kept on signing out. */
const MADE = "notices-made";
/** How many a plugin may have to come. */
export const MOST = 20;
/** How long after its time one is kept: as long as one missed is shown. */
const KEPT_MS = 72 * 3600_000;

/** The user's, but those past `KEPT_MS` at `now`. */
export function kept(user: string, now: number): Notice[] {
  const all: Notice[] = JSON.parse(localStorage.getItem(PREFIX + user) ?? "[]");
  return all.filter((n) => n.at > now - KEPT_MS);
}

// Read and written at once, by the one page that runs plugins where they can notify.
const save = (user: string, list: Notice[]) => keep(PREFIX + user, list.length ? JSON.stringify(list) : null);

/** Schedules `n`, for now if for before, in place of the plugin's own of the same id and those of its data before;
 * false where the plugin has `MOST` to come. */
export function schedule(user: string, n: Omit<Notice, "made">): boolean {
  const now = Date.now();
  const others = kept(user, now).filter((o) => o.plugin !== n.plugin || (o.generation === n.generation && o.id !== n.id));
  if (others.filter((o) => o.plugin === n.plugin && o.at > now).length >= MOST) return false;
  // The time, but after the one before: two in a millisecond, or with the clock gone back, still in order.
  const made = Math.max(now, lastMade() + 1);
  localStorage.setItem(MADE, `${made}`);
  save(user, [...others, { ...n, at: Math.max(n.at, now), made }]);
  return true;
}

/** The latest `made` given on this device: the app takes one later than it was as it last had the list, due
 * already, for one scheduled for now since, and none other, not those taken off the list since and back again. */
export const lastMade = () => Number(localStorage.getItem(MADE) ?? 0);

/** Takes away plugin `plugin`'s notification `id`, come or to come. */
export const cancel = (user: string, plugin: PluginId, id: string) =>
  save(
    user,
    kept(user, Date.now()).filter((n) => n.plugin !== plugin || n.id !== id),
  );

/** Calls `f` as the user's notifications change, here or in another window; returns how to stop. */
export const onNotices = (user: string, f: () => void) => onKept((key) => (key === null || key === PREFIX + user) && f());

export const forgetNotices = (user: string) => localStorage.removeItem(PREFIX + user);

export const forgetOtherNotices = (users: string[]) => forgetOthers(PREFIX, users);
