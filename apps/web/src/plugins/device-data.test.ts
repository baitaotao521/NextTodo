// What a plugin keeps on this device alone (docs/design/plugins/data.md): by user, plugin and its data's
// generation, keys apart, counted as its data is.

import { afterEach, expect, test } from "vitest";
import type { PluginId } from "../api/types/PluginId";
import { deviceData, forgetDeviceData, forgetOtherDeviceData } from "./device-data";

const habits = "juniexd/habits" as PluginId;

afterEach(() => localStorage.clear());

test("what one window keeps stays as another keeps another key", () => {
  const [one, two] = [deviceData("u", habits, "g"), deviceData("u", habits, "g")];
  one.set("width", 480);
  two.set("view", "month");
  expect(one.keys().sort()).toEqual(["view", "width"]);
  expect(two.get("width")).toBe(480);
});

test("keys are only keys", () => {
  const data = deviceData("u", habits, "g");
  data.set("__proto__", 1);
  expect(data.keys()).toEqual(["__proto__"]);
  expect(data.get("constructor")).toBeUndefined();
});

test("generations keep apart: a window still showing the old one neither sees nor touches the new one's", () => {
  const [old, now] = [deviceData("u", habits, "old"), deviceData("u", habits, "new")];
  old.set("width", 480);
  expect([now.get("width"), now.keys()]).toEqual([undefined, []]);
  now.set("width", 600);
  old.set("view", "week");
  old.remove("width");
  expect([now.get("width"), now.keys(), now.sizeWith("a", 1)]).toEqual([600, ["width"], 1 + 1 + 5 + 3]);
});

test("counted as nt.storage counts, the key's own value in place of what is kept", () => {
  const data = deviceData("u", habits, "g");
  data.set("a", "xx");
  expect(data.sizeWith("b", 1)).toBe(1 + 4 + 1 + 1);
  expect(data.sizeWith("a", 1)).toBe(1 + 1);
});

test("forgotten for a user signing out, or for all but those still signed in", () => {
  for (const user of ["a", "b", "c"]) deviceData(user, habits, "g").set("width", 1);
  forgetDeviceData("a");
  forgetOtherDeviceData(["b"]);
  expect(["a", "b", "c"].map((u) => deviceData(u, habits, "g").get("width"))).toEqual([undefined, 1, undefined]);
});
