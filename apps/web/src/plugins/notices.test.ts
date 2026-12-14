// The plugins' notifications kept on this device (docs/design/plugins.md#运行): one in place of the same plugin's
// of the same id, at most `MOST` to come for each plugin, kept till 72 hours after their time.

import { afterEach, expect, test, vi } from "vitest";
import type { FileId } from "../api/types/FileId";
import type { PluginId } from "../api/types/PluginId";
import { MOST, cancel, kept, lastMade, schedule } from "./notices";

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
