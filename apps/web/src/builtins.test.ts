// The daily digest an older version turned on here, which the daily summary plugin of each account takes in
// (docs/design/plugins.md#内置插件).

import { afterEach, expect, test, vi } from "vitest";
import type { Device } from "./api/types/Device";
import type { Enabled } from "./api/types/Enabled";
import type { Op } from "./api/types/Op";
import type { Plugin } from "./api/types/Plugin";
import type { Board } from "./domain/board";
import type { Session } from "./session";

vi.mock("./server-update", () => ({ devicesKept: () => "all", onServerVersions: () => () => {} }));

const { digestTime, watchOldDigest } = await import("./builtins");
const { thisDevice, thisKind } = await import("./devices");
const { dailyDigest, setDailyDigest } = await import("./remind-settings");

const settled = () => new Promise((resolve) => setTimeout(resolve));

const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  localStorage.clear();
});

/** User `user`'s session on this device, listed with `others`, the daily summary on where `on` says as the copy
 * here has it; connecting, until `connect`ed, and saving what is made as `saves` says. */
function session(user: string, others: Device[], on: Enabled | null, saves = true) {
  const device: Device = { id: thisDevice(user), name: "Android", app: "android", kind: thisKind, pin: false, locked: false };
  let plugins: Plugin[] = on === null ? [] : [{ id: "daily_summary", on }];
  const listeners = new Set<() => void>();
  const watchers = new Set<() => void>();
  const made: Op[] = [];
  const board = () => ({ me: user, snapshot: { devices: [device, ...others], plugins } }) as unknown as Board;
  const tab = {
    connection: "connecting",
    leaving: false,
    store: {
      getView: () => ({ board: board() }),
      subscribe: (f: () => void) => (listeners.add(f), () => listeners.delete(f)),
      saved: () => Promise.resolve(saves),
      commit(ops: Op[]) {
        made.push(...ops);
        for (const op of ops) if (op.op === "plugin.enable") plugins = [{ id: op.plugin, on: op.on }];
        for (const f of listeners) f();
      },
    },
    watchConnection: (w: () => void) => (watchers.add(w), () => watchers.delete(w)),
  };
  const connect = async () => {
    tab.connection = "online";
    for (const w of watchers) w();
    await settled();
  };
  stops.push(watchOldDigest(tab as unknown as Session));
  return { made, connect, board, device };
}

const desk: Device = { id: "desk", name: "Mac", app: "desktop", kind: "computer", pin: false, locked: false };
const tab: Device = { ...desk, id: "tab", name: "Chrome · Windows", app: "browser" };

test("an older version's digest turns the plugin on for this device too, once caught up with the server", async () => {
  setDailyDigest({ on: true, time: "21:00" });
  const s = session("a", [desk, tab], ["desk"]);
  await settled();
  // The copy here may be older than what another device did.
  expect(s.made).toEqual([]);
  expect(digestTime(s.board())).toBe("21:00");
  await s.connect();
  expect(s.made).toEqual([{ op: "plugin.enable", plugin: "daily_summary", on: [s.device.id, "desk"].sort() }]);
  expect(dailyDigest().moved).toEqual(["a"]);
  expect(digestTime(s.board())).toBe("21:00");
});

test("the other accounts here keep the digest until theirs take it in", async () => {
  setDailyDigest({ on: true, time: "21:00" });
  await session("a", [], null).connect();
  const b = session("b", [], null);
  expect(digestTime(b.board())).toBe("21:00");
  await b.connect();
  expect(dailyDigest().moved).toEqual(["a", "b"]);
});

test("not saved here, it is done again: the plugin is not turned on twice", async () => {
  setDailyDigest({ on: true, time: "21:00" });
  const s = session("a", [], null, false);
  await s.connect();
  expect(dailyDigest().moved).toBeUndefined();
  await s.connect();
  expect(s.made).toHaveLength(1);
});

test("once taken in, the plugin alone says whether the digest comes", async () => {
  setDailyDigest({ on: true, time: "21:00", moved: ["a"] });
  const s = session("a", [], "none");
  await s.connect();
  expect(s.made).toEqual([]);
  expect(digestTime(s.board())).toBeNull();
});
