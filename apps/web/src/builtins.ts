// The built-in plugins (docs/design/plugins.md#内置插件) as this device has them: on where the account
// turns them on.

import type { BuiltIn } from "./api/types/BuiltIn";
import type { Region } from "./api/types/Region";
import { thisDevice, thisKind } from "./devices";
import type { Board } from "./domain/board";
import { builtInOn, covers, enabling, turned } from "./domain/plugins";
import { prefsOf, regionOf } from "./prefs";
import { dailyDigest, setDailyDigest } from "./remind-settings";
import { devicesKept, onServerVersions } from "./server-update";
import type { Session } from "./session";

/** Whether built-in plugin `b` is on on this device. */
export const builtInHere = (board: Board, b: BuiltIn): boolean =>
  covers(builtInOn(board.snapshot.plugins, b), thisDevice(board.me), thisKind);

/** Whose days off calendars mark here: none while the holidays plugin is off. */
export const markedRegion = (board: Board): Region | undefined => (builtInHere(board, "holidays") ? regionOf(prefsOf(board)) : undefined);

/** When the daily digest comes here: none while the daily summary plugin is off, unless an older version
 * turned it on here and the account's plugin has yet to take that in. */
export function digestTime(board: Board): string | null {
  const { on, time, moved } = dailyDigest();
  return (on && !moved?.includes(board.me)) || builtInHere(board, "daily_summary") ? time : null;
}

/** The daily digest an older version turned on here turns the account's daily summary plugin on for this
 * device too: once it is on the list and the copy here has caught up with a server that knows plugins, not
 * to put an older copy's in place of what another device did. Done for the account once that is saved.
 * Returns how to stop. */
export function watchOldDigest(session: Session): () => void {
  let saving = false;
  const move = () => {
    const { board } = session.store.getView();
    const { on, moved = [] } = dailyDigest();
    const me = thisDevice(board.me);
    const devices = board.snapshot.devices ?? [];
    if (saving || !on || moved.includes(board.me) || session.leaving || session.connection !== "online" || devicesKept() !== "all" || !devices.some((d) => d.id === me)) return;
    const was = enabling(board.snapshot.plugins, "daily_summary");
    const next = turned(was, me, thisKind, devices, true);
    if (next !== was.on) session.store.commit([{ op: "plugin.enable", plugin: "daily_summary", on: next }]);
    saving = true;
    void session.store.saved().then((saved) => {
      saving = false;
      const digest = dailyDigest();
      if (saved) setDailyDigest({ ...digest, moved: [...(digest.moved ?? []), board.me] });
    });
  };
  move();
  const [offStore, offConnection, offVersions] = [session.store.subscribe(() => queueMicrotask(move)), session.watchConnection(move), onServerVersions(move)];
  return () => {
    offStore();
    offConnection();
    offVersions();
  };
}
