// This app or browser among the user's devices, which plugins are turned on for
// (docs/design/plugins.md#启用和设备), and which the others lock and unlock if it is a web or desktop app
// (docs/design.md#远程锁定和解锁).

import { v7 as uuidv7 } from "uuid";
import { app, deviceName, phoneApp } from "./api/http";
import type { Device } from "./api/types/Device";
import type { DeviceApp } from "./api/types/DeviceApp";
import type { DeviceId } from "./api/types/DeviceId";
import type { DeviceKind } from "./api/types/DeviceKind";
import type { Op } from "./api/types/Op";
import { isLocked, lockFrom, onLock, privacyLock, unlock } from "./lock";
import { invoke } from "./native";
import { devicesKept, onServerVersions } from "./server-update";
import type { Session } from "./session";
import type { Store } from "./sync/store";

/** As `UNLOCK_WITHIN_MS` in crates/core/src/model/device.rs: an unlock not done by then is not done. */
export const UNLOCK_WITHIN_MS = 2 * 60_000;

/** This device's id in `user`'s list: one for each account, as another signed in here later has the
 * device anew. */
export function thisDevice(user: string): DeviceId {
  const key = `nexttodo.device.${user}`;
  let id = localStorage.getItem(key);
  if (!id) localStorage.setItem(key, (id = uuidv7()));
  return id;
}

/** Which app this is. */
export const thisApp: DeviceApp = app === "android" || app === "ios" || app === "harmony" ? app : app === "desktop" ? "desktop" : "browser";

/** A phone or a computer: a browser by the system it runs on, an iPad's saying it is a Mac's but for its
 * touch screen. */
export const thisKind: DeviceKind =
  thisApp !== "browser"
    ? thisApp === "desktop"
      ? "computer"
      : "phone"
    : /Android|iPhone|iPad|iPod|HarmonyOS|OpenHarmony/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
      ? "phone"
      : "computer";

/** Whether device `d` is locked and unlocked from the others: a web or desktop app, which has the
 * privacy lock; the local user's only with a PIN, having no password to unlock it by. */
export const lockable = (d: Device, local: boolean) => (d.app === "browser" || d.app === "desktop") && (d.pin !== false || !local);

/** The user's devices, none from a server too old to keep them. */
export const devicesOf = (store: Store): Device[] | undefined => store.getView().board.snapshot.devices;

/** Asked to lock, and not done yet; or to unlock, and not done yet, nor too late. */
export const pending = (d: Device, now: number) => d.request && (d.request.lock || now - d.request.at < UNLOCK_WITHIN_MS) ? d.request : null;

let named: Promise<string> | undefined;

/** How this device shows up among the user's, also as the one asking another to lock: the desktop app
 * adds the computer's name, for the user's computers of one system to tell apart. */
export const thisDeviceName = () =>
  (named ??= app === "desktop" ? invoke<string | null>("computer_name").then((computer) => (computer ? `${deviceName()} · ${computer}` : deviceName())) : Promise.resolve(deviceName()));

/** The requests done here in the last day, as when each was asked and done: every tab and window does
 * each once, not again as one hears of it late. */
const DONE = "nexttodo.device.done";
const DAY_MS = 86_400_000;

/** The device that unlocked this one last, for the app to tell as it shows again. */
let unlockedBy: string | null = null;

export function takeUnlockedBy() {
  const by = unlockedBy;
  unlockedBy = null;
  return by;
}

/** How device `d` shows: by the name the user gave it among the devices signed in, if they did. */
export const shownName = (d: Device) => d.alias ?? d.name;

/** Asks device `d` from this one, `me` on the list as it is if it is there, to lock, or to unlock if it
 * is locked, as of now. */
export async function requestOf(d: Device, me: Device | undefined): Promise<Extract<Op, { op: "device.request" }>> {
  return { op: "device.request", id: d.id, lock: !d.locked, by: me ? shownName(me) : await thisDeviceName(), at: Date.now() };
}

/** Keeps this device on the user's list as it is, and does what its others ask of it, as the server keeps
 * the list (`devicesKept`). A server before every device was on the list keeps only web and desktop apps,
 * which say only whether they are the desktop app, and before those without the privacy lock on, only those
 * with it on, the local user's too. Not knowing it yet, it goes by the oldest, but takes nothing off: the
 * server may well keep it. One window of the desktop app does it, every tab of a browser. */
export function watchDevices(session: Session): () => void {
  const id = thisDevice(session.user.id);
  // Said once as it starts, for the server to know which session it is of, then as it changes: on the
  // list, it may go by the name the user gave that session instead.
  let said: string | null = null;
  const sync = (name: string) => {
    const devices = devicesOf(session.store);
    // Signing out, it is coming off the list.
    if (!devices || session.leaving) return;
    const kept = devicesKept();
    if (kept !== "all" && phoneApp) return;
    const all = kept === "all";
    const mine = devices.find((d) => d.id === id);
    const pin = privacyLock() !== null;
    if (!pin && (kept === null || kept === "locked" || (kept === "computers" && session.user.local))) {
      if (mine && kept !== null) session.store.commit([{ op: "device.remove", id }]);
      return;
    }
    const asked = mine?.request;
    const done: [asked: number, done: number][] = JSON.parse(localStorage.getItem(DONE) ?? "[]");
    if (asked && !done.some(([at]) => at === asked.at)) {
      const now = Date.now();
      localStorage.setItem(DONE, JSON.stringify([...done.filter(([, when]) => now - when < DAY_MS), [asked.at, now]]));
      if (asked.lock) {
        // The local user's not without a PIN, having no password to unlock it by: asked before it was off.
        if (!isLocked() && (pin || !session.user.local)) lockFrom(asked.by);
      } else if (Date.now() - asked.at < UNLOCK_WITHIN_MS && isLocked()) {
        unlockedBy = asked.by;
        unlock();
      }
    }
    const locked = isLocked();
    const changed = !mine || said !== name || (mine.pin !== false) !== pin || mine.locked !== locked || (all && (mine.app !== thisApp || mine.kind !== thisKind));
    if (asked || changed) {
      // Without `pin` when on, as an older server takes it, which knows no app nor kind.
      const which = all ? { app: thisApp, kind: thisKind } : { desktop: app === "desktop" };
      session.store.commit([{ op: "device.set", id, name, ...which, ...(!pin && { pin }), locked, ...(asked && { answered: asked.at }) }]);
      said = name;
    }
  };
  let stopped = false;
  let off = () => {};
  void thisDeviceName().then((name) => {
    if (stopped) return;
    // Later: what it does changes the data and the lock, which tell it again.
    const later = () => queueMicrotask(() => stopped || sync(name));
    const [offStore, offLock, offVersions] = [session.store.subscribe(later), onLock(later), onServerVersions(later)];
    off = () => (offStore(), offLock(), offVersions());
    sync(name);
  });
  return () => {
    stopped = true;
    off();
  };
}
