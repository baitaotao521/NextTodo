// Random sync tests (docs/random-tests.md#同步): devices with the real store and socket, a real server, and every
// step of theirs and of the network between them picked by a seed.

import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { Changes } from "../api/types/Changes";
import type { ClientMessage } from "../api/types/ClientMessage";
import type { Due } from "../api/types/Due";
import type { Mutation } from "../api/types/Mutation";
import type { MutationId } from "../api/types/MutationId";
import type { Op } from "../api/types/Op";
import type { SeqSnapshot } from "../api/types/SeqSnapshot";
import type { ServerMessage } from "../api/types/ServerMessage";
import type { Session } from "../api/types/Session";
import { type Base, Rejected, completionKey } from "../domain/apply";
import { type Connection, Socket } from "./socket";
import { type Hooks, type Saved, Store } from "./store";

process.env.TZ = "UTC";

/** The server, which the Rust check builds: without it, in the web app's own `pnpm check`, this is skipped. */
const SERVER = process.env.SYNC_SERVER;
/** The batch's seed: given, new runs; not, the fixed batch, which must show every kind of step and case. */
const SEED = process.env.RANDOM_SEED;
const BATCH = Number(SEED ?? 1);
const RUNS = Number(process.env.SYNC_RUNS ?? 6);
const STEPS = 300;
/** The devices' clock, which only the test moves on; the server keeps its own. */
const NOW = Date.UTC(2026, 11, 18, 4);
/** Of the accounts on the server this test starts and throws away. */
const PASSWORD = "random-sync-1";
/** How long the server may take to answer: a bound on each wait, never a wait itself. */
const WAIT_MS = 5000;

/** The run's random numbers, which the store's ids are made of too. */
const rng = vi.hoisted(() => ({ next: (): number => 0 }));
vi.mock("uuid", async (original) => {
  const uuid = await original<typeof import("uuid")>();
  const random = () => Uint8Array.from({ length: 16 }, () => Math.floor(rng.next() * 256));
  return { ...uuid, v7: (o?: { msecs?: number }) => uuid.v7({ ...o, random: random() }) };
});

/** sfc32, from the batch's seed and the run's number. */
function seed(a: number, b: number) {
  let c = 0x9e3779b9;
  let d = 1;
  rng.next = () => {
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 2 ** 32;
  };
  for (let i = 0; i < 15; i++) rng.next();
}
const int = (n: number) => Math.floor(rng.next() * n);
const chance = (p: number) => rng.next() < p;
const pick = <T,>(list: readonly T[]) => list[int(list.length)];
function weighted<K extends string>(weights: Record<K, number>): K {
  const entries = Object.entries(weights) as [K, number][];
  let r = rng.next() * entries.reduce((sum, [, w]) => sum + w, 0);
  return entries.find(([, w]) => (r -= w) < 0)?.[0] ?? entries[0][0];
}

// The page the socket listens on, which nothing here sets off.
const page = new EventTarget();
vi.stubGlobal("addEventListener", page.addEventListener.bind(page));
vi.stubGlobal("removeEventListener", page.removeEventListener.bind(page));
vi.stubGlobal("document", Object.assign(new EventTarget(), { documentElement: {}, visibilityState: "visible" }));
const RealWebSocket = WebSocket;

let server: ChildProcess | undefined;
let dir = "";
let api = "";
let admin = "";
/** What went wrong outside a step: the next wait throws it. */
let broken: string | undefined;
/** Where the run is, for the failures. */
let at = "";
/** The cases and kinds of step the runs went through. */
const seen = new Set<string>();
/** The devices of the run, by name. */
const devices = new Map<string, Device>();
/** Copies being downloaded. */
let downloading = 0;

async function call<T>(method: "GET" | "POST", path: string, token?: string, body?: unknown): Promise<T> {
  const res = await fetch(`${api}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(token && { authorization: `Bearer ${token}` }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

/** Waits for the server and what it sets off, after the step's own promises. */
async function until(what: string, done: () => boolean) {
  const end = performance.now() + WAIT_MS;
  do {
    await new Promise((resolve) => setImmediate(resolve));
    if (broken) throw new Error(`${at}: ${broken}`);
    if (performance.now() > end) throw new Error(`${at}: no ${what} within ${WAIT_MS} ms`);
  } while (!done());
}

/** Until the copies asked for are downloaded and the connections asked for are open. */
const settle = () => until("copy or connection", () => !downloading && [...devices.values()].every((d) => d.link?.state !== "opening"));

/** Until the server has pushed what it has to each connection it answered: no step depends on when it does. */
async function pushed() {
  await Promise.all(
    [...devices.values()].map(async ({ link, token }) => {
      if (!link?.answered || link.state !== "open") return;
      const res = await fetch(`${api}/changes?since=${link.received}`, { headers: { authorization: `Bearer ${token}` } });
      if (res.status === 410) return until("resync", () => link.state !== "open");
      if (!res.ok) throw new Error(`${at}: /changes: ${res.status} ${await res.text()}`);
      const { seq, changes } = (await res.json()) as Changes;
      if (changes.length) await until("changes pushed", () => link.state !== "open" || link.received >= seq);
    }),
  );
}

/** A connection, as the page has it: what goes either way waits until a step lets it through. */
class Link {
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  /** `ended`: the server closed it, the page not told yet. `closed`: for the page. */
  state: "opening" | "open" | "ended" | "closed" = "opening";
  /** What the page sent, not let through yet. */
  up: string[] = [];
  /** What came from the server, not handed to the page yet. */
  down: ServerMessage[] = [];
  /** The sequence number of the last changes that came, which the server pushes after. */
  received = 0;
  /** `hello` was answered: with changes, or `resync`. */
  answered = false;
  resynced = false;
  /** The changes the server answered on it. */
  readonly answers = new Set<MutationId>();
  /** The page caught up on it: everything waiting is to go again, and each change made since. */
  synced = false;
  expected: MutationId[] = [];
  readonly sent: Mutation[] = [];
  readonly device: Device;
  private readonly real: WebSocket;

  constructor(url: string) {
    this.device = devices.get(new URL(url).searchParams.get("device")!)!;
    this.device.link = this;
    this.real = new RealWebSocket(url);
    this.real.onopen = () => {
      this.state = "open";
      this.onopen?.();
    };
    this.real.onmessage = (e) => this.arrive(JSON.parse(String(e.data)) as ServerMessage);
    this.real.onclose = () => {
      if (this.state === "opening") broken = `${this.device.name} could not connect`;
      if (this.state === "open") this.state = "ended";
    };
  }

  send(text: string) {
    if (this.state === "closed") return;
    const msg = JSON.parse(text) as ClientMessage;
    if (msg.type === "mutate") {
      this.sent.push(msg.mutation);
      if (this.device.unheard.has(msg.mutation.id)) seen.add("sent again after its acknowledgement was lost");
    }
    this.up.push(text);
  }

  /** The page closes it. */
  close() {
    this.cut();
  }

  /** Lost for the page, with what was on the way either way. */
  cut() {
    if (this.state === "closed") return;
    for (const m of this.down) if (m.type === "ack") this.device.unheard.add(m.id);
    this.real.close();
    this.gone();
  }

  /** Lets the first message the page sent go to the server, and waits for what that sets off there. */
  async release() {
    const text = this.up.shift()!;
    // The server closed it: lost on the way.
    if (this.state !== "open") return;
    this.real.send(text);
    const msg = JSON.parse(text) as ClientMessage;
    if (msg.type === "hello") await until("answer to hello", () => this.state !== "open" || (this.answered && !this.resynced));
    if (msg.type === "mutate") {
      await until("answer to a change", () => this.state !== "open" || this.answers.has(msg.mutation.id));
      await pushed();
    }
  }

  /** Hands the first message from the server to the page; after the last, it hears the server closed it, if it did. */
  deliver() {
    const msg = this.down.shift()!;
    this.device.hear(msg);
    if (msg.type === "changes" && !this.synced) {
      this.synced = true;
      this.expected = [...this.device.unsettled];
    }
    this.onmessage?.({ data: JSON.stringify(msg) });
    if (!this.down.length && this.state === "ended") this.gone();
  }

  private arrive(msg: ServerMessage) {
    if (this.state !== "open") return;
    if (msg.type === "error") broken = `the server told ${this.device.name}: ${msg.code}, ${msg.message}`;
    if (msg.type === "changes") {
      this.received = msg.seq;
      this.answered = true;
    }
    if (msg.type === "resync") this.answered = this.resynced = true;
    if (msg.type === "ack" || msg.type === "reject") this.answers.add(msg.id);
    this.down.push(msg);
  }

  private gone() {
    this.state = "closed";
    this.up = [];
    this.down = [];
    if (this.device.link === this) this.device.link = null;
    // As a browser tells of it: after what the page is doing.
    queueMicrotask(() => this.onclose?.());
  }
}
vi.stubGlobal("WebSocket", Link);

type Account = Session["user"];

/** A page's hooks that do nothing. */
const quiet: Hooks = { save: () => Promise.resolve(true), send() {}, uploaded: () => true, awaiting() {}, rejected() {}, dropped() {}, arrived() {}, confirmed() {} };

/** A device of a user: a page with its store and socket, and what the page has learned, as the messages handed to
 * it say, to check its store by. */
class Device {
  store!: Store;
  socket!: Socket;
  link: Link | null = null;
  status: Connection = "offline";
  /** What the page last saved. */
  saved: Saved;
  /** The sequence number of the copy it has from the server. */
  base: number;
  /** Changes made here whose fate the page has not heard, in the order made: what the saved outbox is to be. */
  unsettled: MutationId[] = [];
  /** Changes made here, as made. */
  readonly made = new Map<MutationId, Mutation>();
  readonly rejected = new Set<MutationId>();
  /** Changes whose acknowledgement was lost with a connection. */
  readonly unheard = new Set<MutationId>();

  constructor(
    readonly name: string,
    readonly user: Account,
    readonly token: string,
    snapshot: SeqSnapshot,
  ) {
    this.saved = { seq: snapshot.seq, base: snapshot, outbox: [], log: [] };
    this.base = snapshot.seq;
    devices.set(name, this);
    this.open();
  }

  /** The page, opened from what it saved. */
  open() {
    this.store = new Store(this.user.id, structuredClone(this.saved), {
      ...quiet,
      save: (copy, queued, settled) => {
        const outbox = [...this.saved.outbox.filter((p) => !settled.includes(p.mutation.id)), ...queued];
        this.saved = structuredClone({ ...copy, outbox });
        return Promise.resolve(true);
      },
      send: (m) => this.socket.send(m),
    });
    this.socket = new Socket(this.store, {
      url: () => `${api.replace("http", "ws")}/sync?device=${this.name}`,
      token: this.token,
      user: this.user.id,
      resync: () => this.download(),
      signedOut: () => (broken = `${this.name} was signed out`),
      status: (c) => (this.status = c),
    });
    this.socket.start();
  }

  async download() {
    downloading++;
    try {
      const snapshot = await call<SeqSnapshot>("GET", "/snapshot", this.token);
      this.store.resync(snapshot);
      this.base = snapshot.seq;
    } finally {
      downloading--;
    }
  }

  /** What the page learns of the fate of its changes from a message, before it handles it. */
  hear(msg: ServerMessage) {
    const settled = (id: MutationId) => (this.unsettled = this.unsettled.filter((u) => u !== id));
    if (msg.type === "changes") {
      for (const e of msg.changes) settled(e.id);
      this.base = msg.seq;
    }
    // Acknowledged as of the copy or before, it is in the copy; after, it is once its changes come.
    if (msg.type === "ack" && msg.seq <= this.base) {
      if (this.unsettled.includes(msg.id)) seen.add("acknowledged, already in a copy downloaded");
      settled(msg.id);
    }
    if (msg.type === "reject") {
      this.rejected.add(msg.id);
      settled(msg.id);
    }
  }

  /** The saved outbox is what the page has not heard the fate of; opened again, the page shows what it does now. */
  check() {
    expect(this.saved.outbox.map((p) => p.mutation.id), `${at}: ${this.name}'s saved outbox`).toEqual(this.unsettled);
    const again = new Store(this.user.id, structuredClone(this.saved), quiet);
    expect(again.getView().all, `${at}: ${this.name} opened again`).toEqual(this.store.getView().all);
  }

  /** What went on its connection: everything waiting once it caught up, then each change made, as made. */
  checkSent() {
    if (!this.link) return;
    expect(this.link.sent.map((m) => m.id), `${at}: what ${this.name} sent`).toEqual(this.link.expected);
    for (const m of this.link.sent) expect(m, `${at}: ${this.name} sent ${m.id}`).toEqual(this.made.get(m.id));
  }
}

/** What one run made, for the next changes to pick from. */
interface World {
  name: string;
  devices: Device[];
  alice: Device[];
  bob: Device[];
  /** The folder alice shares with bob. */
  shared: string;
  tasks: string[];
  folders: string[];
  deps: [string, string][];
  /** The change that made each task. */
  created: Map<string, MutationId>;
  /** Changes made by each user's devices, to undo. */
  undoable: Map<string, MutationId[]>;
}

const day = (offset: number) => new Date(NOW + offset * 86_400_000).toISOString().slice(0, 10);
const hour = (h: number) => `${String(h).padStart(2, "0")}:00`;

function due(): Due {
  const offset = int(16) - 5;
  const time = chance(0.3) ? int(24) : undefined;
  const d: Due = { date: day(offset), ...(time !== undefined && { time: hour(time) }) };
  // The start of its span (docs/design/dates.md#时段): earlier, at a time just when it has one.
  if (chance(0.3)) {
    if (time === undefined) d.from = { date: day(offset - 1 - int(3)) };
    else {
      const start = int(24);
      d.from = { date: day(offset - (start < time ? int(3) : 1 + int(2))), time: hour(start) };
    }
  }
  if (chance(0.3)) d.repeat = { every: 1 + int(2), unit: pick(["day", "week", "month"] as const), from: pick(["due", "done"] as const) };
  return d;
}

/** A change of the kinds the rules' random cases make, mostly on what device `d` has, and otherwise on what any
 * device of the run made: gone, or out of its reach, or not there yet. */
function op(w: World, d: Device): Op {
  const has = d.store.getView().all;
  const task = () => (chance(0.8) && has.tasks.length ? pick(has.tasks).id : pick(w.tasks));
  const some = () => (chance(0.8) && has.folders.length ? pick(has.folders).id : pick(w.folders));
  const folder = () => (chance(0.8) ? some() : null);
  const kind = w.tasks.length
    ? weighted({ "task.create": 4, "task.update": 8, "task.drop": 1, "task.delete": 1, "dep.add": 3, "dep.remove": 1, "folder.create": 1, "folder.update": 2, "folder.delete": 1, undo: 2 })
    : "task.create";
  switch (kind) {
    case "task.create": {
      const f = chance(0.6) ? folder() : null;
      return { op: kind, id: uuidv7(), title: `t${w.tasks.length}`, ...(f && { folder_id: f }), ...(chance(0.3) && { due: due() }), ...(chance(0.2) && { start: day(int(7) - 3) }) };
    }
    case "task.update": {
      const o: Extract<Op, { op: "task.update" }> = { op: kind, id: task() };
      for (let n = 1 + int(2); n > 0; n--) {
        switch (pick(["title", "done", "folder_id", "due", "start", "paused", "assign"] as const)) {
          case "title":
            o.title = `u${int(100)}`;
            break;
          case "done":
            o.done = chance(0.7);
            // On a day the device gives, as the app does: a repeating task needs it.
            if (o.done && chance(0.8)) o.today = day(int(5) - 2);
            break;
          case "folder_id":
            o.folder_id = folder();
            break;
          case "due":
            o.due = chance(0.8) ? due() : null;
            break;
          case "start":
            o.start = chance(0.8) ? day(int(10) - 3) : null;
            break;
          case "paused":
            o.paused = chance(0.6);
            break;
          case "assign":
            o.assign = [pick([w.alice[0].user.id, w.bob[0].user.id])];
        }
      }
      return o;
    }
    case "task.drop":
    case "task.delete":
      return { op: kind, id: task() };
    case "dep.add":
    case "dep.remove": {
      const [before, after] = kind === "dep.remove" && w.deps.length && chance(0.7) ? pick(w.deps) : [task(), task()];
      return { op: kind, before, after };
    }
    case "folder.create": {
      const parent = folder();
      return { op: kind, id: uuidv7(), name: `f${w.folders.length}`, ...(parent && { parent_id: parent }) };
    }
    case "folder.update":
      return chance(0.6) ? { op: kind, id: some(), parent_id: folder() } : { op: kind, id: some(), name: `n${int(5)}` };
    case "folder.delete":
      return { op: kind, id: some() };
    case "undo": {
      const mine = w.undoable.get(d.user.id)!;
      return mine.length ? { op: kind, mutation: pick(mine) } : { op: "task.update", id: task(), done: true };
    }
  }
}

/** Makes a change on device `d`, unless it is turned down there already. */
function change(w: World, d: Device): boolean {
  const o = op(w, d);
  let id: MutationId;
  try {
    ({ id } = d.store.commit([o]));
  } catch (e) {
    if (e instanceof Rejected) return false;
    throw e;
  }
  d.made.set(id, structuredClone(d.store.queued.at(-1)!));
  const making = o.op === "task.update" && w.created.get(o.id);
  if (making && d.unsettled.includes(making)) seen.add("changed before its making was confirmed");
  d.unsettled.push(id);
  if (d.link?.synced) d.link.expected.push(id);
  w.undoable.get(d.user.id)!.push(id);
  if (o.op === "task.create") {
    w.tasks.push(o.id);
    w.created.set(o.id, id);
  }
  if (o.op === "folder.create") w.folders.push(o.id);
  if (o.op === "dep.add") w.deps.push([o.before, o.after]);
  return true;
}

/** Alice changes how she shares her folder with bob, as the app does, straight with the server. */
async function share(w: World): Promise<boolean> {
  const [a] = w.alice;
  const bob = w.bob[0].user;
  const { folders, shares } = await call<SeqSnapshot>("GET", "/snapshot", a.token);
  // Gone, deleted.
  if (!folders.some((f) => f.id === w.shared)) return false;
  const now = shares.find((s) => s.folder_id === w.shared);
  const ops: Op[] = !now?.members.includes(bob.id)
    ? [{ op: "share.add", folder_id: w.shared, username: bob.username }]
    : chance(0.5)
      ? [{ op: "share.remove", folder_id: w.shared, user_id: bob.id }]
      : [{ op: "share.role", folder_id: w.shared, user_id: bob.id, role: now.viewers.includes(bob.id) ? "edit" : "view" }];
  const res = await fetch(`${api}/mutations`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${a.token}` },
    body: JSON.stringify({ id: uuidv7(), ops }),
  });
  // Turned down, as the rules may: the app says so.
  if (res.status >= 500) throw new Error(`${at}: /mutations: ${res.status} ${await res.text()}`);
  await pushed();
  if (!res.ok) return false;
  if (ops[0].op === "share.remove" && w.bob.some((d) => !d.link?.synced)) seen.add("removed from the share while offline");
  return true;
}

/** One step, by a device or the network next to it; whether it did anything. */
async function step(w: World, n: number): Promise<boolean> {
  const kind = weighted({ change: 30, release: 20, deliver: 25, drop: 4, reconnect: 3, timer: 6, reopen: 2, share: 2 });
  const waiting = kind === "release" ? w.devices.filter((x) => x.link?.up.length) : w.devices.filter((x) => x.link?.down.length);
  const d = pick((kind === "release" || kind === "deliver") && waiting.length ? waiting : w.devices);
  at = `run ${w.name}, step ${n}, ${kind} on ${d.name}`;
  let did = true;
  switch (kind) {
    case "change":
      // Again, if turned down here, a few times.
      did = change(w, d) || change(w, d) || change(w, d);
      break;
    case "release":
      if (d.link?.up.length) await d.link.release();
      else did = false;
      break;
    case "deliver":
      if (d.link?.down.length) d.link.deliver();
      else did = false;
      break;
    case "drop": {
      // Sometimes as a change is taken and its answer is on the way.
      const answered = w.devices.filter((x) => x.link?.down.some((m) => m.type === "ack"));
      const link = answered.length && chance(0.5) ? pick(answered).link : d.link;
      if (link) link.cut();
      else did = false;
      break;
    }
    case "reconnect":
      d.socket.reconnect();
      break;
    case "timer":
      if (vi.getTimerCount()) vi.advanceTimersToNextTimer();
      else did = false;
      break;
    case "reopen":
      d.socket.stop();
      d.open();
      break;
    case "share":
      did = await share(w);
  }
  await settle();
  if (did) seen.add(kind);
  d.check();
  for (const x of w.devices) x.checkSent();
  return did;
}

/** All back online, and everything let through and handed over until nothing is left on the way or waiting. */
async function drain(w: World) {
  at = at.replace(/step .*/, "draining");
  for (let round = 0; round < 100; round++) {
    let moved = false;
    for (const d of w.devices) {
      if (!d.link && d.status === "offline") {
        d.socket.reconnect();
        await settle();
        moved = true;
      }
      while (d.link?.up.length) {
        await d.link.release();
        moved = true;
      }
      while (d.link?.down.length) {
        d.link.deliver();
        await settle();
        moved = true;
      }
      d.check();
      d.checkSent();
    }
    if (!moved && w.devices.every((d) => d.link?.synced && !d.unsettled.length)) return;
  }
  throw new Error(`${at}: still not all through`);
}

/** What the devices and the server must agree on, each in an order of its own. */
function kept(b: Base) {
  const by = <T,>(list: T[], key: (x: T) => string) => list.toSorted((x, y) => key(x).localeCompare(key(y)));
  return {
    folders: by(b.folders, (f) => f.id),
    tasks: by(b.tasks, (t) => t.id),
    dependencies: by(b.dependencies, (d) => `${d.before} ${d.after}`),
    completions: by(b.completions, completionKey),
    shares: by(b.shares, (s) => s.folder_id),
  };
}

async function checkAll(w: World, db: DatabaseSync) {
  for (const d of w.devices) {
    const want = await call<SeqSnapshot>("GET", "/snapshot", d.token);
    expect(kept(d.store.getView().all), `${at}: ${d.name} and the server`).toEqual(kept(want));
  }
  // Read straight: /changes would have bob download everything again, his shares changed.
  const stored = db.prepare("SELECT 1 FROM mutations WHERE id = ?");
  for (const d of w.devices) {
    for (const id of d.made.keys()) {
      const taken = stored.get(id) !== undefined;
      const told = d.rejected.has(id);
      expect(taken !== told, `${at}: ${d.name}'s change ${id}: taken ${taken}, turned down ${told}`).toBe(true);
    }
  }
  // Of alice's, bob sees only what she shares with him.
  const alice = await call<SeqSnapshot>("GET", "/snapshot", w.alice[0].token);
  const parent = new Map(alice.folders.map((f) => [f.id, f.parent_id]));
  const member = alice.shares.some((s) => s.folder_id === w.shared && s.members.includes(w.bob[0].user.id));
  const inside = (f: string | null): boolean => f !== null && (f === w.shared || inside(parent.get(f) ?? null));
  const hers = new Set([...alice.folders.map((f) => f.id), ...alice.tasks.map((t) => t.id)]);
  for (const d of w.bob) {
    const { folders, tasks } = d.store.getView().all;
    const shown = [...folders.map((f) => [f.id, f.id] as const), ...tasks.map((t) => [t.id, t.folder_id] as const)];
    const unshared = shown.filter(([id, where]) => hers.has(id) && !(member && inside(where))).map(([id]) => id);
    expect(unshared, `${at}: what ${d.name} sees of alice's, not shared with bob`).toEqual([]);
  }
}

/** Two users, alice and bob, two devices each, new for each run. */
async function accounts(run: string) {
  const sessions: Session[] = [];
  for (const who of ["a", "b"]) {
    const username = `${who}${run}`;
    const { code } = await call<{ code: string }>("POST", "/invites", admin);
    sessions.push(await call<Session>("POST", "/auth/register", undefined, { invite: code, username, password: PASSWORD, display_name: username, device: `${username}-1` }));
    sessions.push(await call<Session>("POST", "/auth/login", undefined, { username, password: PASSWORD, device: `${username}-2` }));
  }
  return sessions;
}

async function run(r: number, db: DatabaseSync) {
  seed(BATCH, r);
  vi.setSystemTime(NOW);
  devices.clear();
  const name = `${BATCH}_${r}`;
  const sessions = await accounts(name);
  const shared = uuidv7();
  const ops: Op[] = [
    { op: "folder.create", id: shared, name: "shared" },
    { op: "share.add", folder_id: shared, username: sessions[2].user.username },
  ];
  await call("POST", "/mutations", sessions[0].secret, { id: uuidv7(), ops });
  const all: Device[] = [];
  for (const [i, s] of sessions.entries()) {
    all.push(new Device(`${s.user.username}-${(i % 2) + 1}`, s.user, s.secret, await call<SeqSnapshot>("GET", "/snapshot", s.secret)));
  }
  const w: World = {
    name,
    devices: all,
    alice: all.slice(0, 2),
    bob: all.slice(2),
    shared,
    tasks: [],
    folders: [shared],
    deps: [],
    created: new Map(),
    undoable: new Map(sessions.map((s) => [s.user.id, []])),
  };
  await settle();
  for (let n = 0; n < STEPS; n++) await step(w, n);
  await drain(w);
  await checkAll(w, db);
  for (const d of all) d.socket.stop();
  await settle();
  vi.clearAllTimers();
}

describe.skipIf(!SERVER)("sync", () => {
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "nt-sync-"));
    execFileSync(SERVER!, ["--data", dir, "create-admin", "admin"], { input: `${PASSWORD}\n${PASSWORD}\n`, stdio: ["pipe", "ignore", "inherit"] });
    const port = await new Promise<number>((resolve) => {
      const s = createServer().listen(0, "127.0.0.1", () => {
        const { port } = s.address() as AddressInfo;
        s.close(() => resolve(port));
      });
    });
    api = `http://127.0.0.1:${port}/api/v1`;
    // At the level that says it is listening, whatever the caller's.
    const env = { ...process.env, RUST_LOG: "info" };
    server = spawn(SERVER!, ["--data", dir, "serve", "--listen", `127.0.0.1:${port}`], { env, stdio: ["ignore", "pipe", "inherit"] });
    await new Promise<void>((resolve, reject) => {
      // Read on to the end, so that its log never holds it up.
      server!.stdout!.on("data", (b: Buffer) => b.includes("listening") && resolve());
      server!.on("exit", (code) => {
        reject(new Error(`the server stopped: ${code}`));
        broken = `the server stopped: ${code}`;
      });
    });
    admin = (await call<Session>("POST", "/auth/login", undefined, { username: "admin", password: PASSWORD, device: "admin" })).secret;
  });
  afterAll(() => {
    server?.removeAllListeners("exit");
    server?.kill();
    rmSync(dir, { recursive: true, force: true });
  });

  test("devices and the server agree, whatever happens on the way", { timeout: 600_000 }, async () => {
    const db = new DatabaseSync(join(dir, "nexttodo.db"), { readOnly: true });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    try {
      for (let r = 0; r < RUNS; r++) await run(r, db);
    } finally {
      vi.useRealTimers();
      db.close();
    }
    if (SEED === undefined) {
      const wanted = ["change", "release", "deliver", "drop", "reconnect", "timer", "reopen", "share", "changed before its making was confirmed", "sent again after its acknowledgement was lost", "acknowledged, already in a copy downloaded", "removed from the share while offline"];
      expect(wanted.filter((s) => !seen.has(s)), "not in the fixed batch").toEqual([]);
    }
  });
});
