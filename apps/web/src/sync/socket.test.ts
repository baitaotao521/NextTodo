// Connecting again: at the same address after a connection is lost, and where a computer the phone is
// paired with is now, when it was not reached at all (docs/local/lan.md#地址变了).

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Connection } from "./socket";
import { Socket } from "./socket";
import { Store } from "./store";

vi.stubGlobal("document", { visibilityState: "visible", addEventListener() {}, removeEventListener() {} });
vi.stubGlobal("addEventListener", () => {});
vi.stubGlobal("removeEventListener", () => {});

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
  send() {}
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
function connect(relocate?: () => Promise<boolean>) {
  const store = new Store("me", Store.empty(), {
    save: async () => true,
    send() {},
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
  return { socket, looked, statuses };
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
