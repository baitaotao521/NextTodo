// A phone paired with a computer finds it again when its address changes (docs/local/lan.md#地址变了),
// but what it finds or learns after the user has signed out, or in somewhere else, is not taken.

import { beforeEach, expect, test, vi } from "vitest";

const found = vi.hoisted(() => ({ answer: (() => {}) as (found: { server?: string }) => void }));
const kept = vi.hoisted(() => new Map<string, string>());

vi.mock("@capacitor/core", async (actual) => {
  const core = await actual<typeof import("@capacitor/core")>();
  return {
    ...core,
    Capacitor: { ...core.Capacitor, isNativePlatform: () => true, getPlatform: () => "android" },
    registerPlugin: () => ({ findComputer: () => new Promise((answer) => (found.answer = answer)) }),
  };
});
vi.mock("@capacitor/preferences", () => ({
  Preferences: {
    get: async ({ key }: { key: string }) => ({ value: kept.get(key) ?? null }),
    set: async ({ key, value }: { key: string; value: string }) => void kept.set(key, value),
    remove: async ({ key }: { key: string }) => void kept.delete(key),
  },
}));
vi.stubGlobal("location", { pathname: "/" });

const http = await import("./api/http");
const mobile = await import("./mobile");

/** Signed in to the computer at 192.168.1.5, which the app knows by its id. */
async function paired() {
  http.setServer("192.168.1.5:7878");
  await http.keepSession("old session");
  await http.keepComputer("9f2c41d07be34a6c8e15b0d2a7f36c58");
}

/** Signed out, and in to another server, before an answer from the one before comes. */
async function elsewhere() {
  await http.dropSession();
  http.setServer("todo.example.com");
  await http.keepSession("new session");
}

/** The session as the app keeps it for the native parts. */
const session = () => JSON.parse(kept.get("session") ?? "null") as { server: string; token?: string; computer?: string } | null;

beforeEach(() => kept.clear());

test("a computer found at another address is connected to there from then on", async () => {
  await paired();
  const finding = mobile.findComputer();
  found.answer({ server: "http://192.168.1.9:7878" });
  expect(await finding).toBe(true);
  expect([http.serverUrl(), http.syncToken(), session()]).toEqual([
    "http://192.168.1.9:7878",
    "old session",
    { server: "http://192.168.1.9:7878", token: "old session", computer: "9f2c41d07be34a6c8e15b0d2a7f36c58" },
  ]);
});

test("a computer found as another window signed in elsewhere is not where that one connects", async () => {
  await paired();
  const finding = mobile.findComputer();
  const signedIn = { server: "https://todo.example.com", token: "new session" };
  kept.set("session", JSON.stringify(signedIn));
  found.answer({ server: "http://192.168.1.9:7878" });
  await finding;
  expect(session()).toEqual(signedIn);
});

test("a session kept as pages before kept it goes on in one entry, its computer learned again, but not over one moved before", async () => {
  kept.set("server", "http://192.168.1.5:7878");
  kept.set("token", "old session");
  // Perhaps the session's before, left by a sign-in cut off.
  kept.set("computer", "9f2c41d07be34a6c8e15b0d2a7f36c58");
  await http.loadServer();
  expect([http.serverUrl(), http.syncToken(), http.pairedComputer(), [...kept.keys()]]).toEqual(["http://192.168.1.5:7878", "old session", undefined, ["session"]]);
  // Cut off as the entries before were removed: the session since stays.
  kept.set("server", "http://192.168.1.5:7878");
  kept.set("session", JSON.stringify({ server: "https://todo.example.com", token: "new session" }));
  await http.loadServer();
  expect([http.serverUrl(), http.syncToken(), [...kept.keys()]]).toEqual(["https://todo.example.com", "new session", ["session"]]);
});

test("a computer found after signing in to another server is not where the app connects", async () => {
  await paired();
  const finding = mobile.findComputer();
  await elsewhere();
  found.answer({ server: "http://192.168.1.9:7878" });
  expect(await finding).toBe(false);
  expect([http.serverUrl(), http.syncToken(), session()]).toEqual(["https://todo.example.com", "new session", { server: "https://todo.example.com", token: "new session" }]);
});

test("the app's own server is no computer to look for", async () => {
  await paired();
  http.connectLocal("http://127.0.0.1:53000", "local session");
  expect(await mobile.findComputer()).toBe(false);
});

test("a computer's id heard after signing in to another server is not kept for it", async () => {
  await paired();
  http.setServer("192.168.1.5:7878");
  await http.keepSession("old session");
  let answer: (setup: Response) => void = () => {};
  vi.stubGlobal("fetch", () => new Promise<Response>((a) => (answer = a)));
  const learning = mobile.learnComputer({ local: true } as Parameters<typeof mobile.learnComputer>[0]);
  await elsewhere();
  answer(new Response(JSON.stringify({ needed: false, pairing: true, computer: "9f2c41d07be34a6c8e15b0d2a7f36c58" })));
  await learning;
  expect([http.pairedComputer(), session()?.computer]).toEqual([undefined, undefined]);
});
