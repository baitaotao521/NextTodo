// Connecting again: at the same address after a connection is lost, and where a computer the phone is
// paired with is now, when it was not reached at all (docs/local/lan.md#地址变了).

import { v7 as uuidv7 } from "uuid";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ClientMessage } from "../api/types/ClientMessage";
import { serve } from "../plugins/actions";
import type { Connection } from "./socket";
import { Socket } from "./socket";
import { Store } from "./store";

/** The page's window, as the socket listens on it. */
const page = new EventTarget();
vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible" }));
vi.stubGlobal("addEventListener", page.addEventListener.bind(page));
vi.stubGlobal("removeEventListener", page.removeEventListener.bind(page));

/** The connections made, newest last. */
let made: FakeSocket[] = [];
class FakeSocket {
  onopen?: () => void;
  onclose?: () => void;
  onmessage?: (e: { data: string }) => void;
  constructor(readonly url: string) {
    made.push(this);
  }
  closed = false;
  /** What was sent on it. */
  sent: ClientMessage[] = [];
  send(text: string) {
    this.sent.push(JSON.parse(text));
  }
  close() {
    this.closed = true;
  }
}
vi.stubGlobal("WebSocket", FakeSocket);

beforeEach(() => {
  made = [];
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

/** A socket to `ws://old` that moves to `ws://new` when `relocate` finds it there. */
function connect(relocate?: () => Promise<boolean>, saved: () => Promise<unknown> = async () => {}) {
  const store = new Store("me", Store.empty(), {
    save: () => saved().then(() => true),
    send: (m) => socket.send(m),
    uploaded: () => true,
    awaiting() {},
    dropped() {},
    rejected() {},
    arrived() {},
    confirmed() {},
  });
  let url = "ws://old";
  const statuses: Connection[] = [];
  const looked = vi.fn(async () => {
    const moved = await relocate!();
    if (moved) url = "ws://new";
    return moved;
  });
  const socket = new Socket(store, {
    url: () => url,
    user: "me",
    resync: async () => {},
    signedOut() {},
    status: (c) => statuses.push(c),
    ...(relocate && { relocate: looked }),
  });
  socket.start();
  return { socket, store, looked, statuses };
}

/** Lets what the socket waits on settle, with no time passing. */
const settled = () => vi.advanceTimersByTimeAsync(0);

test("a computer not reached at all is looked for, and connected to at once where it is now", async () => {
  const { socket, looked, statuses } = connect(async () => true);
  await settled();
  made[0].onclose!();
  await settled();
  expect(looked).toHaveBeenCalledOnce();
  expect(made.map((s) => s.url)).toEqual(["ws://old", "ws://new"]);
  expect(statuses).not.toContain("offline");
  socket.stop();
});

test("a computer found nowhere else is tried again later at its address, looked for again then", async () => {
  const { socket, looked, statuses } = connect(async () => false);
  await settled();
  made[0].onclose!();
  await settled();
  expect([made.length, statuses.at(-1)]).toEqual([1, "offline"]);
  await vi.advanceTimersByTimeAsync(1000);
  expect(made.map((s) => s.url)).toEqual(["ws://old", "ws://old"]);
  made[1].onclose!();
  await settled();
  expect(looked).toHaveBeenCalledTimes(2);
  socket.stop();
});

test("a connection lost after it opened is made again at the same address, nothing looked for", async () => {
  const { socket, looked } = connect(async () => true);
  await settled();
  made[0].onopen!();
  made[0].onclose!();
  await vi.advanceTimersByTimeAsync(1000);
  expect(looked).not.toHaveBeenCalled();
  expect(made.map((s) => s.url)).toEqual(["ws://old", "ws://old"]);
  socket.stop();
});

test("a connection closed as the socket stops is not looked for elsewhere", async () => {
  const { socket, looked } = connect(async () => true);
  await settled();
  socket.stop();
  made[0].onclose!();
  await vi.advanceTimersByTimeAsync(60_000);
  expect([looked.mock.calls.length, made.length]).toEqual([0, 1]);
});

test("without a computer to look for, a server not reached is tried again later", async () => {
  const { socket } = connect();
  await settled();
  made[0].onclose!();
  await settled();
  expect(made.length).toBe(1);
  await vi.advanceTimersByTimeAsync(1000);
  expect(made.length).toBe(2);
  socket.stop();
});

test("a server that takes the connection and never answers is given up on, as a request would be", async () => {
  const { socket, statuses } = connect();
  await settled();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(made[0].closed).toBe(true);
  made[0].onclose!();
  expect(statuses.at(-1)).toBe("offline");
  socket.stop();
});

test("a connection that opened is kept however long the server takes to answer", async () => {
  const { socket } = connect();
  await settled();
  made[0].onopen!();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(made[0].closed).toBe(false);
  socket.stop();
});

test("the plugins whose actions run here are told as they change, and runs answered", async () => {
  const day = { type: "object", properties: { day: { type: "string" } }, required: ["day"] };
  const actions = [
    { id: "today", description: { en: "Today's focus" }, params: day, changes: false },
    { id: "broken", description: { en: "Refers to nothing" }, params: { type: "object", properties: { day: { $ref: "#/$defs/day" } } } },
  ];
  const { socket } = connect();
  await settled();
  made[0].onopen!();
  made[0].onmessage!({ data: JSON.stringify({ type: "changes", seq: 0, changes: [] }) });
  const stop = serve({
    plugin: "file/pomodoro",
    actions,
    run: async (action, args) => (action.id === "today" ? { ok: { minutes: 50, args } } : { unhandled: true }),
  });
  const run = (id: string, action: string, args: unknown) =>
    made[0].onmessage!({ data: JSON.stringify({ type: "run", id, plugin: "file/pomodoro", action, args }) });
  const ran = () => made[0].sent.flatMap((m) => (m.type === "ran" ? [m] : []));
  run("r1", "today", { day: "2026-12-14" });
  run("r2", "today", { day: 14 });
  run("r3", "broken", { day: "2026-12-14" });
  await vi.waitFor(() => expect(ran()).toHaveLength(3));
  stop();
  run("r4", "today", { day: "2026-12-14" });
  await vi.waitFor(() => expect(ran()).toHaveLength(4));
  expect(made[0].sent.filter((m) => m.type === "runs")).toEqual([
    { type: "runs", plugins: ["file/pomodoro"] },
    { type: "runs", plugins: [] },
  ]);
  expect(ran().toSorted((a, b) => a.id.localeCompare(b.id))).toEqual([
    { type: "ran", id: "r1", result: { minutes: 50, args: { day: "2026-12-14" } } },
    { type: "ran", id: "r2", error: { code: "invalid", message: expect.stringContaining("params") } },
    { type: "ran", id: "r3", error: { code: "failed", message: expect.stringContaining("params") } },
    { type: "ran", id: "r4", error: { code: "unavailable", message: expect.any(String) } },
  ]);
  socket.stop();
});

test("a page put away or frozen runs no actions until it is back", async () => {
  const { socket } = connect();
  await settled();
  made[0].onopen!();
  made[0].onmessage!({ data: JSON.stringify({ type: "changes", seq: 0, changes: [] }) });
  const stop = serve({ plugin: "file/pomodoro", actions: [], run: async () => ({ unhandled: true }) });
  page.dispatchEvent(new Event("pagehide"));
  page.dispatchEvent(new Event("pageshow"));
  document.dispatchEvent(new Event("freeze"));
  document.dispatchEvent(new Event("resume"));
  const told = made[0].sent.flatMap((m) => (m.type === "runs" ? [m.plugins] : []));
  expect(told).toEqual([["file/pomodoro"], [], ["file/pomodoro"], [], ["file/pomodoro"]]);
  stop();
  socket.stop();
});

test("a run is answered once the server took the changes made in it, or turned one down", async () => {
  const { socket, store } = connect();
  await settled();
  made[0].onopen!();
  made[0].onmessage!({ data: JSON.stringify({ type: "changes", seq: 0, changes: [] }) });
  const action = { id: "start", description: { en: "Start one" }, params: { type: "object" } };
  const stop = serve({
    plugin: "file/pomodoro",
    actions: [action],
    run: async (_, args, id) => {
      const { wait, own } = args as { wait?: boolean; own?: boolean };
      // As its own data and badges go: not from the plugin, but in the run all the same.
      store.commit([{ op: "task.create", id: uuidv7(), title: "番茄" }], own ? undefined : "file/pomodoro", id);
      if (wait) await new Promise<void>((r) => (answer = r));
      return { ok: null };
    },
  });
  let answer!: () => void;
  const said = (type: string) => made[0].sent.filter((m) => m.type === type);
  for (const [run, answer] of [
    ["r1", { type: "ack", seq: 0 }],
    ["r2", { type: "reject", code: "conflict", message: "这次动作的运行已经结束" }],
  ] as const) {
    made[0].onmessage!({ data: JSON.stringify({ type: "run", id: run, plugin: "file/pomodoro", action: "start", args: { own: run === "r2" } }) });
    await vi.waitFor(() => expect(said("mutate")).toHaveLength(run === "r1" ? 1 : 2));
    await settled();
    expect(said("ran")).toHaveLength(run === "r1" ? 0 : 1);
    const { mutation } = said("mutate").at(-1) as { mutation: { id: string } };
    expect("run" in mutation).toBe(run === "r1");
    made[0].onmessage!({ data: JSON.stringify({ ...answer, id: mutation.id }) });
    await vi.waitFor(() => expect(said("ran")).toHaveLength(run === "r1" ? 1 : 2));
  }
  // Turned down before the plugin answered.
  made[0].onmessage!({ data: JSON.stringify({ type: "run", id: "r3", plugin: "file/pomodoro", action: "start", args: { wait: true } }) });
  await vi.waitFor(() => expect(said("mutate")).toHaveLength(3));
  const { mutation } = said("mutate").at(-1) as { mutation: { id: string } };
  made[0].onmessage!({ data: JSON.stringify({ type: "reject", code: "conflict", message: "冲突", id: mutation.id }) });
  await settled();
  answer();
  await vi.waitFor(() => expect(said("ran")).toHaveLength(3));
  expect(said("ran")).toEqual([
    { type: "ran", id: "r1", result: null },
    { type: "ran", id: "r2", error: { code: "failed", message: expect.any(String) } },
    { type: "ran", id: "r3", error: { code: "failed", message: expect.any(String) } },
  ]);
  stop();
  socket.stop();
});
