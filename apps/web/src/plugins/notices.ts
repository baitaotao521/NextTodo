// The plugins' notifications (docs/design/plugins/runtime.md), kept on this device for each account: plugins/here.ts
// hands them to the app with the reminders, which shows them when they are due.

import type { FileId } from "../api/types/FileId";
import type { PluginId } from "../api/types/PluginId";
import { forgetOthers, keep, onKept } from "../kept";
import type { NotificationAction } from "./api";

/** A notification plugin `plugin` scheduled while its data was of `generation`; `made`, its place among those
 * scheduled on this device. */
export interface Notice {
  plugin: PluginId;
  generation: FileId;
  id: string;
  at: number;
  title: string;
  body: string;
  actions?: NotificationAction[];
  /** Not on the reminder card. */
  card?: false;
  /** Opens the main window on its page as it comes, where the device can. */
  window?: true;
  made: number;
}

/** Notification `id` of plugin `plugin`, scheduled as `made`, tapped on this device: on its button `action`, or
 * itself with none. Its background is told of it once loaded (docs/design/plugins/runtime.md). */
export interface Tap {
  plugin: PluginId;
  id: string;
  made: number;
  action: string | null;
}

/** A tap kept, with the generation of the plugin's data the notification was scheduled in. */
interface KeptTap extends Tap {
  generation: FileId;
}

const PREFIX = "notices:";
const TAPS = "notice-taps:";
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

/** Plugin `plugin`'s notifications still to come, scheduled while its data was of `generation`. */
export function scheduled(user: string, plugin: PluginId, generation: FileId) {
  const now = Date.now();
  return kept(user, now)
    .filter((n) => n.plugin === plugin && n.generation === generation && n.at > now)
    .map(({ id, at, title, body, actions, card, window }) => ({ id, at, title, ...(body && { body }), ...(actions && { actions }), ...(card === false && { card }), ...(window && { window }) }));
}

/** The notification `t` was tapped on, as the user still has it: not cancelled, nor scheduled again since, with that
 * button. */
const tappedOn = (user: string, t: Tap) =>
  kept(user, Date.now()).find((n) => n.plugin === t.plugin && n.id === t.id && n.made === t.made && (t.action === null || n.actions?.some((a) => a.action === t.action)));

const taps = (user: string): KeptTap[] => JSON.parse(localStorage.getItem(TAPS + user) ?? "[]");
const saveTaps = (user: string, list: KeptTap[]) => keep(TAPS + user, list.length ? JSON.stringify(list) : null);

/** Takes off the notification tap `t` is on, if the user has it, the app taking it away where it shows: it is tapped
 * once. `background`, the tap is kept for the plugin's background. */
export function tap(user: string, t: Tap, background: boolean) {
  const n = tappedOn(user, t);
  if (!n) return;
  if (background) saveTaps(user, [...taps(user), { ...t, generation: n.generation }]);
  save(
    user,
    kept(user, Date.now()).filter((k) => k.plugin !== n.plugin || k.id !== n.id || k.made !== n.made),
  );
}

/** Takes the taps kept for plugin `plugin` while its data is of `generation`: those on its notifications of then;
 * the others of the plugin go. */
export function takeTaps(user: string, plugin: PluginId, generation: FileId): Tap[] {
  const all = taps(user);
  saveTaps(
    user,
    all.filter((t) => t.plugin !== plugin),
  );
  return all.filter((t) => t.plugin === plugin && t.generation === generation);
}

/** Calls `f` as taps are kept, here or in another window; returns how to stop. */
export const onTaps = (user: string, f: () => void) => onKept((key) => (key === null || key === TAPS + user) && f());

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

export const forgetNotices = (user: string) => {
  localStorage.removeItem(PREFIX + user);
  localStorage.removeItem(TAPS + user);
};

export const forgetOtherNotices = (users: string[]) => {
  forgetOthers(PREFIX, users);
  forgetOthers(TAPS, users);
};
