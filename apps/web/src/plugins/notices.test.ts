// The plugins' notifications kept on this device (docs/design/plugins/runtime.md): one in place of the same plugin's
// of the same id, at most `MOST` to come for each plugin, kept till 72 hours after their time.

import { afterEach, expect, test, vi } from "vitest";
import type { FileId } from "../api/types/FileId";
import type { PluginId } from "../api/types/PluginId";
import { MOST, cancel, kept, lastMade, schedule, scheduled, takeTaps, tap } from "./notices";

const HOUR = 3600_000;
const now = Date.UTC(2026, 11, 10, 12);
const notice = (plugin: string, id: string, at: number, generation = "g") => ({ plugin: plugin as PluginId, generation: generation as FileId, id, at, title: id, body: "" });
const listed = (user: string, at: number) => kept(user, at).map((n) => `${n.plugin} ${n.id} ${(n.at - now) / HOUR}`);

afterEach(() => {
  localStorage.clear();
  vi.useRealTimers();
});

test("one takes the place of the same plugin's of the same id", () => {
  vi.useFakeTimers({ now });
  schedule("u", notice("a", "x", now + HOUR));
  schedule("u", notice("b", "x", now + HOUR));
  schedule("u", notice("a", "x", now + 2 * HOUR));
  expect(listed("u", now)).toEqual(["b x 1", "a x 2"]);
  cancel("u", "a" as PluginId, "x");
  expect(listed("u", now)).toEqual(["b x 1"]);
});

test("a plugin lists its own still to come, of its data now", () => {
  vi.useFakeTimers({ now });
  schedule("u", notice("a", "old", now + HOUR, "f"));
  schedule("u", notice("a", "came", now + HOUR));
  schedule("u", notice("a", "x", now + 2 * HOUR));
  schedule("u", { ...notice("a", "y", now + 3 * HOUR), body: "说明" });
  schedule("u", { ...notice("a", "quiet", now + 4 * HOUR), card: false });
  schedule("u", { ...notice("a", "rest", now + 5 * HOUR), window: true });
  schedule("u", notice("b", "z", now + HOUR));
  vi.setSystemTime(now + HOUR);
  expect(scheduled("u", "a" as PluginId, "g" as FileId)).toEqual([
    { id: "x", at: now + 2 * HOUR, title: "x" },
    { id: "y", at: now + 3 * HOUR, title: "y", body: "说明" },
    { id: "quiet", at: now + 4 * HOUR, title: "quiet", card: false },
    { id: "rest", at: now + 5 * HOUR, title: "rest", window: true },
  ]);
});

test("one for before now is for now", () => {
  vi.useFakeTimers({ now });
  schedule("u", notice("a", "x", now - HOUR));
  expect(listed("u", now)).toEqual(["a x 0"]);
});

test("each is made after the one before on this device, in a millisecond and with the clock back too", () => {
  vi.useFakeTimers({ now });
  schedule("u", notice("a", "x", now + HOUR));
  schedule("v", notice("a", "y", now + HOUR));
  vi.setSystemTime(now - HOUR);
  schedule("u", notice("b", "z", now + HOUR));
  expect([...kept("u", now), ...kept("v", now)].map((n) => n.made - now).sort()).toEqual([0, 1, 2]);
  expect(lastMade()).toBe(now + 2);
});

test("a plugin has at most MOST to come; those come, and other plugins', are not counted", () => {
  vi.useFakeTimers({ now });
  schedule("u", notice("a", "came", now + HOUR));
  vi.setSystemTime(now + 2 * HOUR);
  for (let i = 0; i < MOST; i++) expect(schedule("u", notice("a", `${i}`, now + 3 * HOUR))).toBe(true);
  expect(schedule("u", notice("a", "more", now + 3 * HOUR))).toBe(false);
  expect(schedule("u", notice("a", "0", now + 4 * HOUR))).toBe(true);
  expect(schedule("u", notice("b", "more", now + 3 * HOUR))).toBe(true);
});

test("those of a plugin's data before go as it schedules one with its data anew", () => {
  vi.useFakeTimers({ now });
  for (let i = 0; i < MOST; i++) schedule("u", notice("a", `${i}`, now + HOUR));
  schedule("u", notice("b", "x", now + HOUR));
  expect(schedule("u", notice("a", "new", now + HOUR, "h"))).toBe(true);
  expect(listed("u", now)).toEqual(["b x 1", "a new 1"]);
});

test("each is kept till 72 hours after its time, for its user", () => {
  vi.useFakeTimers({ now });
  schedule("u", notice("a", "x", now + HOUR));
  schedule("v", notice("a", "y", now + HOUR));
  expect(listed("u", now + 73 * HOUR - 1)).toEqual(["a x 1"]);
  expect(listed("u", now + 73 * HOUR)).toEqual([]);
  expect(listed("v", now)).toEqual(["a y 1"]);
});

test("a tap is kept for the plugin on a notification the user has, with that button, which goes then", () => {
  vi.useFakeTimers({ now });
  schedule("u", { ...notice("a", "x", now), actions: [{ action: "rest", title: "休息" }] });
  schedule("u", notice("a", "y", now));
  schedule("u", notice("b", "z", now));
  const made = (id: string) => kept("u", now).find((n) => n.id === id)!.made;
  const [x, y, z] = ["x", "y", "z"].map(made);
  tap("u", { plugin: "a" as PluginId, id: "x", made: x, action: "more" }, true);
  tap("u", { plugin: "a" as PluginId, id: "x", made: x - 1, action: null }, true);
  tap("u", { plugin: "a" as PluginId, id: "x", made: x, action: "rest" }, true);
  tap("u", { plugin: "a" as PluginId, id: "x", made: x, action: null }, true);
  tap("u", { plugin: "a" as PluginId, id: "y", made: y, action: null }, true);
  tap("u", { plugin: "b" as PluginId, id: "z", made: z, action: null }, true);
  expect(listed("u", now)).toEqual([]);
  const taken = (plugin: string) => takeTaps("u", plugin as PluginId, "g" as FileId).map((t) => `${t.id} ${t.action}`);
  expect(taken("a")).toEqual(["x rest", "y null"]);
  expect(taken("a")).toEqual([]);
  expect(taken("b")).toEqual(["z null"]);
});

test("a tap on a plugin without a background takes the notification off, keeping nothing for it", () => {
  vi.useFakeTimers({ now });
  schedule("u", notice("a", "x", now));
  const [x] = kept("u", now);
  tap("u", { plugin: x.plugin, id: x.id, made: x.made, action: null }, false);
  expect(listed("u", now)).toEqual([]);
  expect(takeTaps("u", "a" as PluginId, "g" as FileId)).toEqual([]);
});

test("a tap is not kept on a notification cancelled or scheduled again, and goes as the plugin's data is anew", () => {
  vi.useFakeTimers({ now });
  schedule("u", notice("a", "x", now));
  schedule("u", notice("a", "y", now));
  schedule("u", notice("b", "z", now, "f"));
  const [x, y, z] = kept("u", now);
  cancel("u", "a" as PluginId, "x");
  vi.setSystemTime(now + 1);
  schedule("u", notice("a", "y", now + HOUR));
  for (const n of [x, y, z]) tap("u", { plugin: n.plugin, id: n.id, made: n.made, action: null }, true);
  expect(takeTaps("u", "a" as PluginId, "g" as FileId)).toEqual([]);
  expect(takeTaps("u", "b" as PluginId, "g" as FileId)).toEqual([]);
});
