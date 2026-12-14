import { beforeEach, expect, onTestFinished, test, vi } from "vitest";
import type { Prefs } from "./api/types/Prefs";
import type { User } from "./api/types/User";
import { followPrefs, keepLook, keepShown, prefsOf, zoneHere } from "./prefs";
import type { Connection } from "./sync/socket";
import { Store } from "./sync/store";

const ME = "019a4b2c-0000-7000-8000-0000000000ee";
const user: User = { id: ME, username: "me", display_name: "我", is_admin: false, local: false, email: null, qq: null };

/** A window following the settings, its copy having the account's or, `undefined`, not knowing them. */
function following(prefs: Prefs | undefined) {
  const { prefs: _, ...base } = Store.empty().base;
  const store = new Store(ME, { ...Store.empty(), base: { ...base, ...(prefs && { prefs }) } }, {
    save: () => Promise.resolve(true),
    send() {},
    uploaded: () => true,
    awaiting() {},
    dropped() {},
    rejected() {},
    arrived() {},
    confirmed() {},
  });
  const stop = followPrefs({ store, user });
  const made = () => store.queued.flatMap((m) => m.ops);
  const known = (prefs: Prefs) => store.resync({ ...base, seq: 1, user: ME, prefs });
  return { store, made, known, stop };
}

beforeEach(() => localStorage.clear());

test("this device's own settings go into the account once it is known, where it has none", async () => {
  localStorage.setItem("nexttodo.accent", "blue");
  localStorage.setItem("nexttodo.keepDone", "5");
  localStorage.setItem("nexttodo.timeGrid", "off");
  localStorage.setItem(`nexttodo.addToFixed:${ME}`, "null");
  keepShown();
  // A copy from before the update, or from a server too old to keep them: this device's are in effect.
  const first = following(undefined);
  expect(look()).toEqual(["blue", null, null, "off", null]);
  expect(first.made()).toEqual([]);
  expect(prefsOf(first.store.getView().board)).toEqual({ accent: "blue", time_grid: false, keep_done: 5, add_to: { folder: null } });

  first.known({ keep_done: 3, theme: "paper" });
  expect(first.made()).toEqual([{ op: "prefs.set", accent: "blue", time_grid: false, keep_done: 5, add_to: { folder: null }, if_unset: true }]);
  expect(prefsOf(first.store.getView().board)).toEqual({ accent: "blue", time_grid: false, keep_done: 3, add_to: { folder: null }, theme: "paper" });
  // Its look is as it was, and the account's where it had none.
  expect(look()).toEqual(["blue", "paper", "null", "off", "on"]);
  await first.store.saved();
  first.stop();

  // Then the account's, whosever it is: another signing in on this device has theirs, but for the look.
  const second = following({ accent: "#336699", theme: "glass" });
  expect(second.made()).toEqual([]);
  expect(look()).toEqual(["blue", "paper", "null", "off", "on"]);
  expect(prefsOf(second.store.getView().board)).toEqual({ accent: "#336699", theme: "glass" });
});

/** How this device looks: the accent, the theme, a plugin's theme, the time grid and folder colours. */
const look = () => ["Accent", "Theme", "PluginTheme", "TimeGrid", "TaskColors"].map((k) => localStorage.getItem(`nexttodo.look${k}`));

test("this device keeps its look as it showed it, then its own whatever the account has", () => {
  localStorage.setItem("nexttodo.prefsMoved", "1");
  // Kept as the account's changed, and its plugin's theme as it could use it.
  localStorage.setItem("nexttodo.accent", "pink");
  localStorage.setItem("nexttodo.theme", "paper");
  localStorage.setItem("nexttodo.pluginTheme", JSON.stringify({ plugin: "ink", theme: "night", base: "paper", light: {}, dark: {} }));
  // Left from before the account had it: not what it shows.
  localStorage.setItem("nexttodo.timeGrid", "off");
  keepShown();
  expect(look()).toEqual(["pink", "paper", JSON.stringify({ plugin: "ink", theme: "night" }), null, null]);
  const { store } = following({ accent: "pink", theme: "paper", plugin_theme: { plugin: "ink", theme: "night" }, task_colors: false });
  expect(look()).toEqual(["pink", "paper", JSON.stringify({ plugin: "ink", theme: "night" }), "on", "off"]);
  store.commit([{ op: "prefs.set", accent: "blue", theme: null, time_grid: false }]);
  expect(look()).toEqual(["pink", "paper", JSON.stringify({ plugin: "ink", theme: "night" }), "on", "off"]);
});

test("a plugin's theme it could not use as it updated is picked still, and one left since is not kept again", () => {
  localStorage.setItem("nexttodo.prefsMoved", "1");
  // The plugin turned off then: the base shown.
  localStorage.setItem("nexttodo.theme", "paper");
  keepShown();
  following({ theme: "paper", plugin_theme: { plugin: "ink", theme: "night" } });
  expect(look()).toEqual(["emerald", "paper", JSON.stringify({ plugin: "ink", theme: "night" }), "on", "on"]);

  // One of NextTodo's own picked since; a window opening later keeps nothing again, even what an old one
  // keeps as the account's changes.
  keepLook({ theme: "glass", plugin_theme: null });
  localStorage.setItem("nexttodo.pluginTheme", JSON.stringify({ plugin: "ink", theme: "night", base: "paper", light: {}, dark: {} }));
  keepShown();
  expect(look()).toEqual(["emerald", "glass", "null", "on", "on"]);
  expect(localStorage.getItem("nexttodo.lookPluginColors")).toBeNull();

  // On another theme then: not a plugin's on the account's.
  localStorage.clear();
  localStorage.setItem("nexttodo.prefsMoved", "1");
  localStorage.setItem("nexttodo.theme", "glass");
  keepShown();
  following({ theme: "paper", plugin_theme: { plugin: "ink", theme: "night" } });
  expect(look()).toEqual(["emerald", "glass", "null", "on", "on"]);
});

test("what this device set before the account's settings were known stays as it set it", () => {
  localStorage.setItem("nexttodo.prefsMoved", "1");
  const { known } = following(undefined);
  // The time grid turned back on, and one of NextTodo's own themes picked.
  keepLook({ time_grid: true, theme: "glass", plugin_theme: null });
  known({ time_grid: false, theme: "plain", plugin_theme: { plugin: "ink", theme: "night" }, accent: "pink" });
  expect(look()).toEqual(["pink", "glass", "null", "on", "on"]);
});

test("the account's time zone becomes this device's once caught up with the server, as the account has it then, once", () => {
  localStorage.setItem("nexttodo.prefsMoved", "1");
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  // The copy here has this device's, but another device opened since.
  const { store, made, known } = following({ time_zone: here });
  const watchers = new Set<() => void>();
  const session = { store, connection: "connecting" as Connection, watchConnection: (w: () => void) => (watchers.add(w), () => watchers.delete(w)) };
  const connect = (c: Connection) => {
    session.connection = c;
    for (const w of watchers) w();
  };
  zoneHere(session);
  known({ time_zone: "Test/Elsewhere" });
  expect(made()).toEqual([]);
  connect("online");
  expect(made()).toEqual([{ op: "prefs.set", time_zone: here }]);
  // Another device opened since has the last word, until this one opens again.
  store.commit([{ op: "prefs.set", time_zone: "Test/Elsewhere" }]);
  connect("offline");
  connect("online");
  expect(made()).toEqual([
    { op: "prefs.set", time_zone: here },
    { op: "prefs.set", time_zone: "Test/Elsewhere" },
  ]);
});

test("one in the background tells its time zone as it comes back to the front, not as it reconnects there", () => {
  localStorage.setItem("nexttodo.prefsMoved", "1");
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const { store, made } = following({ time_zone: "Test/Elsewhere" });
  const watchers = new Set<() => void>();
  const session = { store, connection: "offline" as Connection, watchConnection: (w: () => void) => (watchers.add(w), () => watchers.delete(w)) };
  const page = document;
  const back = { ...page, hidden: true };
  vi.stubGlobal("document", back);
  onTestFinished(() => {
    vi.stubGlobal("document", page);
  });
  zoneHere(session);
  session.connection = "online";
  for (const w of watchers) w();
  expect(made()).toEqual([]);
  back.hidden = false;
  zoneHere(session);
  expect(made()).toEqual([{ op: "prefs.set", time_zone: here }]);
});
