// On the user's list of devices, saying what it is (docs/design/plugins.md#启用和设备); locked and unlocked
// from the user's other devices (docs/design.md#远程锁定和解锁).

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Device } from "./api/types/Device";
import type { Op } from "./api/types/Op";
import type { Session } from "./session";

vi.stubGlobal("addEventListener", () => {});
vi.stubGlobal("document", { documentElement: {}, activeElement: null, addEventListener: () => {} });
vi.stubGlobal("HTMLElement", class {});
// Which devices the server keeps on the list, by its version.
let kept: "all" | "computers" | "locked" | null = "all";
vi.mock("./server-update", () => ({ devicesKept: () => kept, onServerVersions: () => () => {} }));

const { isLocked, lockNow, lockedBy, turnOff, turnOn, unlock } = await import("./lock");
const { lockable, takeUnlockedBy, thisDevice, watchDevices } = await import("./devices");

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const settled = () => new Promise((resolve) => setTimeout(resolve));

const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  kept = "all";
});

/** The user's session in a tab, with `devices` as the server has them, and what it is asked to change,
 * which goes in as the store has it: a request answered goes. */
function session(devices: Device[], local = false) {
  const listeners = new Set<() => void>();
  const made: Op[] = [];
  const arrive = async (now: Device[]) => {
    devices = now;
    for (const f of listeners) f();
    await settled();
  };
  const store = {
    getView: () => ({ board: { snapshot: { devices } } }),
    subscribe: (f: () => void) => (listeners.add(f), () => listeners.delete(f)),
    commit(ops: Op[]) {
      made.push(...ops);
      for (const op of ops) {
        if (op.op === "device.set") {
          void arrive([{ id: op.id, name: op.name, app: op.app ?? (op.desktop ? "desktop" : "browser"), kind: op.kind ?? "computer", pin: op.pin, locked: op.locked }]);
        }
        if (op.op === "device.remove") void arrive([]);
      }
    },
  };
  const tab = { user: { id: "u", local }, store, leaving: false };
  const watch = async () => {
    stops.push(watchDevices(tab as unknown as Session));
    // Its name, and what each change brings back.
    await settled();
  };
  return { made, watch, arrive, tab };
}

const me = (fields: Partial<Device> = {}): Device => ({ id: thisDevice("u"), name: "Chrome · macOS", app: "browser", kind: "computer", pin: true, locked: false, ...fields });

beforeEach(async () => {
  turnOff();
  await turnOn("2580", "7KQ2-M9XD-4TPW-H3RC");
});

test("the device is on the list with what it is and whether it has the privacy lock on", async () => {
  const s = session([]);
  await s.watch();
  expect(s.made).toMatchObject([{ op: "device.set", id: thisDevice("u"), app: "browser", kind: "computer", locked: false }]);
  expect(s.made[0]).not.toHaveProperty("pin");
  turnOff();
  await settled();
  expect(s.made.at(-1)).toMatchObject({ op: "device.set", pin: false, locked: false });
});

test("the local user's device stays on the list as the lock is turned off, not to be locked from elsewhere", async () => {
  const s = session([], true);
  await s.watch();
  turnOff();
  await settled();
  expect(s.made.at(-1)).toMatchObject({ op: "device.set", pin: false });
  expect(lockable(s.tab.store.getView().board.snapshot.devices[0], true)).toBe(false);
});

test("a server before every device was on the list hears only whether it is the desktop app, and only with a PIN", async () => {
  kept = "locked";
  const s = session([]);
  await s.watch();
  expect(s.made).toEqual([{ op: "device.set", id: thisDevice("u"), name: expect.any(String), desktop: false, locked: false }]);
  turnOff();
  await settled();
  expect(s.made.at(-1)).toEqual({ op: "device.remove", id: thisDevice("u") });
});

test("a server keeping web and desktop apps without a PIN, but not which app, hears of one and answers what it asks", async () => {
  kept = "computers";
  turnOff();
  const s = session([me({ pin: false, request: { lock: true, by: "iPad", at: 5 } })]);
  await s.watch();
  expect([isLocked(), lockedBy()]).toEqual([true, "iPad"]);
  expect(s.made).toEqual([{ op: "device.set", id: thisDevice("u"), name: expect.any(String), desktop: false, pin: false, locked: true, answered: 5 }]);
});

test("while the server's version is not known it goes by the oldest server, taking nothing off the list", async () => {
  kept = null;
  const s = session([me({ request: { lock: true, by: "iPad", at: 7 } })]);
  await s.watch();
  expect([isLocked(), lockedBy()]).toEqual([true, "iPad"]);
  const set = { op: "device.set", id: thisDevice("u"), name: expect.any(String), desktop: false };
  expect(s.made).toEqual([{ ...set, locked: true, answered: 7 }]);
  unlock();
  await settled();
  expect(s.made).toEqual([{ ...set, locked: true, answered: 7 }, { ...set, locked: false }]);
  turnOff();
  await settled();
  expect(s.made).toHaveLength(2);
});

test("the local user's device is not locked from another once its PIN is off, having no password to unlock it by", async () => {
  turnOff();
  const s = session([me({ request: { lock: true, by: "iPad", at: 8 } })], true);
  await s.watch();
  expect(isLocked()).toBe(false);
  expect(s.made).toEqual([expect.objectContaining({ op: "device.set", pin: false, locked: false, answered: 8 })]);
});

test("without a PIN it locks only as asked from another device, for the password to unlock", async () => {
  turnOff();
  lockNow();
  expect(isLocked()).toBe(false);
  const s = session([me({ pin: false, request: { lock: true, by: "iPhone", at: 2 } })]);
  await s.watch();
  expect([isLocked(), lockedBy()]).toEqual([true, "iPhone"]);
  expect(s.made).toMatchObject([{ op: "device.set", pin: false, locked: true, answered: 2 }]);
});

test("named otherwise among the devices signed in, it does not give its own name again", async () => {
  const s = session([]);
  await s.watch();
  await s.arrive([me({ name: "公司电脑" })]);
  expect(s.made).toHaveLength(1);
});

test("asked from another device it locks, names that one, and answers", async () => {
  const s = session([me({ request: { lock: true, by: "iPhone", at: 1 } })]);
  await s.watch();
  expect([isLocked(), lockedBy()]).toEqual([true, "iPhone"]);
  expect(s.made).toMatchObject([{ op: "device.set", locked: true, answered: 1 }]);
});

test("an unlock asked in the last two minutes unlocks it, one asked before does not", async () => {
  lockNow();
  const at = Date.now() - 3 * MINUTE;
  const s = session([me({ locked: true, request: { lock: false, by: "iPhone", at } })]);
  await s.watch();
  expect(isLocked()).toBe(true);
  expect(s.made).toMatchObject([{ op: "device.set", locked: true, answered: at }]);
  await s.arrive([me({ locked: true, request: { lock: false, by: "iPhone", at: Date.now() - MINUTE } })]);
  expect([isLocked(), takeUnlockedBy()]).toEqual([false, "iPhone"]);
  expect(s.made.at(-1)).toMatchObject({ op: "device.set", locked: false });
});

test("a request done in one tab is not done again in another that hears of it late", async () => {
  // Asked while this device was offline for two days.
  const lock = { lock: true, by: "iPhone", at: Date.now() - 2 * DAY };
  const first = session([me({ request: lock })]);
  await first.watch();
  expect(isLocked()).toBe(true);
  // Unlocked since, as asked from another device.
  await first.arrive([me({ locked: true, request: { lock: false, by: "iPad", at: Date.now() } })]);
  expect(isLocked()).toBe(false);
  const late = session([me({ request: lock })]);
  await late.watch();
  expect(isLocked()).toBe(false);
  expect(late.made).toMatchObject([{ op: "device.set", locked: false, answered: lock.at }]);
});

test("signing out, it does not come back on the list as it comes off", async () => {
  const s = session([]);
  await s.watch();
  s.tab.leaving = true;
  await s.arrive([]);
  expect(s.made).toMatchObject([{ op: "device.set" }]);
});
