import { describe, expect, test } from "vitest";
import cases from "../../../../fixtures/board.json";
import type { Attachment } from "../api/types/Attachment";
import type { Snapshot } from "../api/types/Snapshot";
import type { SortBy } from "../api/types/SortBy";
import type { Task } from "../api/types/Task";
import { Board, keptEnded } from "./board";
import { agenda, endedBetween } from "./calendar";
import { day, isoDate, isoTime } from "./dates";
import { deviceDigests, deviceReminders, digests, reminders } from "./reminders";

interface Case {
  name: string;
  today?: string;
  time?: string;
  folders: { id: string; parent?: string; name: string; key: string; sort?: SortBy }[];
  tasks: { id: string; folder?: string; key: string; created?: number; done_at?: number; dropped?: boolean; paused?: boolean; start?: string; start_time?: string; due?: Task["due"]; completions?: Task["completions"]; assignees?: string[]; start_reminders?: Task["start_reminders"]; remind_at?: Task["remind_at"] }[];
  deps: [string, string][];
  /** People by username; the user is `me`. */
  shares?: { folder: string; owner: string; members: string[]; viewers?: string[] }[];
  /** The shared folders the user keeps others' tasks off their calendar in. */
  calendar_only_mine?: string[];
  /** The folders the user keeps out of “接下来”. */
  hidden_from_next?: string[];
  /** How the root lists its tasks. */
  root_sort?: SortBy;
  /** The times repeating tasks were done, the task by name. */
  completions?: { task: string; due: string; done: string; again?: number }[];
  handles?: { task: string; at: string; until?: string }[];
  expect: {
    status?: Record<string, string>;
    unlocks?: Record<string, string[]>;
    open_after?: Record<string, string[]>;
    order?: Record<string, string[]>;
    next?: string[];
    paths?: Record<string, string>;
    /** The tasks in a folder and its subfolders, by name. */
    within?: Record<string, string[]>;
    /** What “接下来” lists picked from a folder, `/` being the root, by name. */
    in_next?: Record<string, string[]>;
    steps?: Record<string, [number, number] | null>;
    /** Each task due by another after it, by name: all of them. */
    due_by?: Record<string, string>;
    /** `2026-11-12` or `2026-11-12 20:00`. */
    next_start?: string;
    /** From today unless `from` says; by day, a time a repeating task is due later marked `+`; what has
     * ended `done`, by the day it was due, a time a repeating task was done marked `✓`. */
    agenda?: { from?: string; days: number; overdue: string[]; due: Record<string, string[]>; done?: Record<string, string[]> };
    /** Each reminder, `[task, "2026-11-12 20:00", body]`, by when it comes. */
    reminders?: [string, string, string][];
    /** What a daily digest of today lists. */
    digest?: string[];
    /** Each reminder as the device takes it, by when it comes: `[task, "2026-11-12 20:00", completable,
     * "2026-11-12 #3" of the time of a repeating task, prerequisites waited for]`, as of today at `time`. */
    device?: [string, string, boolean, string | null, number][];
    snoozed?: [string, string, string][];
    /** The daily digests at 21:00 the device takes: when, and what each lists. */
    digests?: [string, string[]][];
  };
}

/** The short names in a fixture as entity ids, the same ones the Rust test makes, given in the same
 * order. */
function ids() {
  const names: string[] = [];
  return (name: string) => {
    let i = names.indexOf(name);
    if (i < 0) i = names.push(name) - 1;
    return `00000000-0000-7000-8000-${String(i + 1).padStart(12, "0")}`;
  };
}

function snapshot(c: Case, id: (name: string) => string): Snapshot {
  const people = (usernames: string[] = []) => usernames.map(id).sort();
  const folders = c.folders.map((f) => ({
    id: id(f.id),
    parent_id: f.parent ? id(f.parent) : null,
    name: f.name,
    sort_key: f.key,
    color: null,
    icon: null,
    description: "",
    created_at: 0,
    updated_at: 0,
    ...(f.sort && { sort_by: f.sort }),
  }));
  const tasks = c.tasks.map((t, i) => ({
    id: id(t.id),
    number: i + 1,
    folder_id: t.folder ? id(t.folder) : null,
    title: t.id,
    description: "",
    done_at: t.done_at ?? null,
    dropped: t.dropped ?? false,
    paused: t.paused,
    start: t.start ?? null,
    start_time: t.start_time,
    due: t.due ?? null,
    completions: t.completions,
    start_reminders: t.start_reminders,
    remind_at: t.remind_at,
    sort_key: t.key,
    assignees: people(t.assignees),
    created_at: t.created ?? 0,
    updated_at: 0,
    created_by: id("me"),
    updated_by: id("me"),
    created_via: null,
    updated_via: null,
  }));
  const dependencies = c.deps.map(([b, a]) => ({ before: id(b), after: id(a), created_at: 0 }));
  const shares = (c.shares ?? []).map((sh) => ({ folder_id: id(sh.folder), owner: id(sh.owner), members: people(sh.members), viewers: people(sh.viewers ?? []) }));
  const usernames = [...new Set(["me", ...(c.shares ?? []).flatMap((sh) => [sh.owner, ...sh.members])])].sort();
  const completions = (c.completions ?? []).map((r) => ({ task_id: id(r.task), due: r.due, done: r.done, again: r.again ?? 0 }));
  const moment = (s: string) => new Date(s.replace(" ", "T")).getTime();
  const handles = (c.handles ?? []).map((h) => ({ task: id(h.task), at: moment(h.at), ...(h.until && { until: moment(h.until) }) }));
  return { folders, tasks, dependencies, completions, attachments: [], ai_jobs: [], shares, people: usernames.map((u) => ({ id: id(u), username: u, display_name: u })), prefs: { calendar_only_mine: (c.calendar_only_mine ?? []).map(id), hidden_from_next: (c.hidden_from_next ?? []).map(id), ...(c.root_sort && { root_sort_by: c.root_sort }) }, devices: [], plugins: [], plugin_data: [], plugin_badges: [], reminder_handles: handles };
}

describe.each(cases as unknown as Case[])("$name", (c) => {
  const id = ids();
  const board = new Board(snapshot(c, id), { today: c.today ?? "2026-11-12", time: c.time }, id("me"));
  const task = (n: string) => board.task(id(n))!;
  const folder = (n: string) => (n === "/" ? null : id(n));
  const titles = (list: Task[]) => list.map((t) => t.title);

  test("status", () => {
    for (const [n, want] of Object.entries(c.expect.status ?? {})) {
      const t = task(n);
      const s = board.status(t);
      const on = board.waitingOn(t);
      const waiting = [on > 0 && `waiting ${on}`, board.notStarted(t) && "not started"].filter(Boolean).join(", ");
      expect(s === "waiting" ? waiting : s, n).toBe(want);
    }
  });
  test("unlocks", () => {
    for (const [n, want] of Object.entries(c.expect.unlocks ?? {})) expect(titles(board.unlocks(task(n))), n).toEqual(want);
  });
  test("open after", () => {
    for (const [n, want] of Object.entries(c.expect.open_after ?? {})) expect(titles(board.openAfter(task(n))), n).toEqual(want);
  });
  test("order", () => {
    for (const [f, want] of Object.entries(c.expect.order ?? {})) expect(titles(board.tasksIn(folder(f))), f).toEqual(want);
  });
  test("next", () => {
    expect(titles(board.next())).toEqual(c.expect.next ?? []);
    const start = board.nextStart();
    expect(start && [start.date, start.time].filter(Boolean).join(" "), "next start").toEqual(c.expect.next_start ?? null);
  });
  test.runIf(c.expect.due_by)("due by", () => {
    expect(Object.fromEntries([...board.dueBy()].map(([id, s]) => [board.task(id)!.title, s.title]))).toEqual(c.expect.due_by);
  });
  test("steps", () => {
    for (const [n, want] of Object.entries(c.expect.steps ?? {})) expect(board.step(task(n)) ?? null, n).toEqual(want);
  });
  test("paths", () => {
    for (const [f, want] of Object.entries(c.expect.paths ?? {})) {
      expect(board.folderPath(folder(f))).toBe(want);
      expect(board.findFolder(want)).toBe(folder(f));
    }
  });
  test("reminders", () => {
    const got = reminders(board, "brief").map((r) => [r.task.title, `${isoDate(r.at)} ${isoTime(r.at)}`, r.body]);
    got.sort(([ta, a], [tb, b]) => (a === b ? (ta < tb ? -1 : 1) : a < b ? -1 : 1));
    expect(got).toEqual(c.expect.reminders ?? []);
  });
  test.runIf(c.expect.digest)("digest", () => {
    const today = digests(board, "21:00").find((d) => isoDate(d.at) === board.now.today);
    expect(today?.tasks.map((t) => t.title) ?? []).toEqual(c.expect.digest);
  });
  const minute = (ms: number) => `${isoDate(new Date(ms))} ${isoTime(new Date(ms))}`;
  test.runIf(c.expect.device)("device reminders", () => {
    const now = new Date(`${board.now.today}T${board.now.time}`).getTime();
    const device = deviceReminders(board, "brief", now);
    const got = device.map((r) => [
      board.task(r.task)!.title,
      minute(r.at),
      r.completable,
      r.occurrence ? `${r.occurrence.due} #${r.occurrence.completions}` : null,
      r.waiting,
    ]);
    expect(got).toEqual(c.expect.device);
    const snoozed = device.flatMap((r) => (r.until === undefined ? [] : [[board.task(r.task)!.title, minute(r.at), minute(r.until)]]));
    expect(snoozed).toEqual(c.expect.snoozed ?? []);
  });
  test.runIf(c.expect.digests)("device digests", () => {
    const got = deviceDigests(board, "21:00", false).list.map((d) => [minute(d.at), d.tasks.map((t) => t.title)]);
    expect(got).toEqual(c.expect.digests);
  });
  test("within", () => {
    for (const [f, want] of Object.entries(c.expect.within ?? {})) expect(titles(board.within(folder(f))).sort(), f).toEqual(want);
  });
  test("in next", () => {
    for (const [f, want] of Object.entries(c.expect.in_next ?? {})) expect(titles(board.next().filter((t) => board.inNext(t, folder(f)))), f).toEqual(want);
  });
  test.runIf(c.expect.agenda)("agenda", () => {
    const want = c.expect.agenda!;
    const from = want.from ?? board.now.today;
    const got = agenda(board, from, want.days);
    // One not the user's to do marked `*`.
    const name = (t: Task) => t.title + (board.mine(t) ? "" : "*");
    expect(got.overdue.map(name), "overdue").toEqual(want.overdue);
    expect(got.days.map(([date, list]) => [date, list.map((d) => name(d.task) + (d.later ? "+" : ""))])).toEqual(Object.entries(want.due));
    const d = day(from);
    const to = isoDate(new Date(d.getFullYear(), d.getMonth(), d.getDate() + want.days - 1));
    const done = [...endedBetween(board, from, to)].sort(([a], [b]) => (a < b ? -1 : 1));
    expect(done.map(([date, list]) => [date, list.map((d) => name(d.task) + (d.record ? "✓" : ""))])).toEqual(Object.entries(want.done ?? {}));
  });
});

test("a repeating prerequisite done today holds what follows up again as its next time begins", () => {
  const repeat = { every: 1, unit: "day" as const, from: "due" as const };
  const c: Case = {
    name: "",
    folders: [],
    tasks: [
      { id: "words", key: "a0", due: { date: "2026-11-13", repeat }, completions: { count: 1, last: "2026-11-12" } },
      { id: "read", key: "a1" },
    ],
    deps: [["words", "read"]],
    expect: {},
  };
  const id = ids();
  const board = new Board(snapshot(c, id), { today: "2026-11-12", time: "21:00" }, id("me"));
  const read = board.task(id("read"))!;
  // As a reminder of it tomorrow morning comes.
  expect([board.waitingOn(read), board.waitingOn(read, { today: "2026-11-13", time: "09:00" })]).toEqual([0, 1]);
});

test("ended tasks stay in their folder's list while their chain goes on, and fold away with its last", () => {
  const c = (sent?: number): Case => ({
    name: "",
    folders: [],
    tasks: [
      { id: "plan", key: "a0", done_at: 3 },
      { id: "draft", key: "a1", done_at: 2 },
      { id: "send", key: "a2", ...(sent && { done_at: sent }) },
      { id: "alone", key: "a3", done_at: 1 },
    ],
    deps: [
      ["plan", "draft"],
      ["draft", "send"],
    ],
    expect: {},
  });
  const id = ids();
  const kept = (board: Board, keep: number, chains: boolean, lingering: string[] = [], leaving: string[] = []) => {
    const ended = board.snapshot.tasks.filter((t) => t.done_at !== null).sort((a, b) => b.done_at! - a.done_at!);
    const { shown, folding } = keptEnded(board, keep, chains, new Set(lingering.map(id)), new Set(leaving.map(id)))(ended);
    const names = (s: Set<string>) => ended.filter((t) => s.has(t.id)).map((t) => t.title);
    return [names(shown), names(folding)];
  };
  const going = new Board(snapshot(c(), id), { today: "2026-11-12" }, id("me"));
  expect(kept(going, 0, true)).toEqual([["plan", "draft"], []]);
  expect(kept(going, 0, false)).toEqual([[], []]);
  expect(kept(going, 1, false)).toEqual([["plan"], []]);
  // Its last just done, the chain stays with it, and folds away as it does.
  const done = new Board(snapshot(c(4), id), { today: "2026-11-12" }, id("me"));
  expect(kept(done, 0, true, ["send"])).toEqual([["send", "plan", "draft"], []]);
  expect(kept(done, 0, true, ["send"], ["send"])).toEqual([["send", "plan", "draft"], ["send", "plan", "draft"]]);
  expect(kept(done, 0, true)).toEqual([[], []]);
  // Those kept as the most recent stay.
  expect(kept(done, 2, true, ["send"], ["send"])).toEqual([["send", "plan", "draft"], ["draft"]]);
});

test("sorted by due, a finished task kept in its place goes by the deadlines of those it holds there", () => {
  const id = ids();
  const tasks = [
    { id: "a", key: "a0", done_at: 1 },
    { id: "b", key: "a1", due: { date: "2026-11-13" } },
    { id: "c", key: "a2", due: { date: "2026-11-14" } },
  ];
  const board = new Board(snapshot({ name: "", folders: [], tasks, deps: [["a", "b"]], expect: {} }, id), { today: "2026-11-12" }, id("me"));
  expect(board.order(board.snapshot.tasks, (t) => t.done_at === null, "due").map((t) => t.title)).toEqual(["a", "b", "c"]);
  // Not through one finished elsewhere, which holds nothing here any more.
  const apart = [
    { id: "a", key: "a0", done_at: 1 },
    { id: "x", key: "a0", folder: "f", done_at: 2 },
    { id: "b", key: "a1", due: { date: "2026-11-13" } },
    { id: "c", key: "a2", due: { date: "2026-11-22" } },
  ];
  const deps: [string, string][] = [["a", "x"], ["x", "b"], ["a", "c"]];
  const other = new Board(snapshot({ name: "", folders: [{ id: "f", name: "f", key: "a0" }], tasks: apart, deps, expect: {} }, id), { today: "2026-11-12" }, id("me"));
  const root = other.snapshot.tasks.filter((t) => t.folder_id === null);
  expect(other.order(root, (t) => t.done_at === null, "due").map((t) => t.title)).toEqual(["b", "a", "c"]);
  // However long the chain kept.
  const n = 5000;
  const chain = Array.from({ length: n }, (_, i) => ({ id: `t${i}`, key: "a0", ...(i < n - 1 && { done_at: 1 }) }));
  const linked = Array.from({ length: n - 1 }, (_, i): [string, string] => [`t${i}`, `t${i + 1}`]);
  const long = new Board(snapshot({ name: "", folders: [], tasks: chain, deps: linked, expect: {} }, ids()), { today: "2026-11-12" }, id("me"));
  expect(long.order(long.snapshot.tasks, (t) => t.done_at === null, "due")).toHaveLength(n);
});

test("a folder's attachments are its tasks' and those in its folders, ended too, the latest first", () => {
  const c: Case = {
    name: "",
    folders: [
      { id: "work", name: "工作", key: "a0" },
      { id: "site", parent: "work", name: "网站", key: "a0" },
    ],
    tasks: [
      { id: "draw", folder: "work", key: "a0", done_at: 5 },
      { id: "ship", folder: "site", key: "a0", done_at: 6, dropped: true },
      { id: "shop", key: "a0" },
    ],
    deps: [],
    expect: {},
  };
  const id = ids();
  const snap = snapshot(c, id);
  const attached = (name: string, task: string, created_at: number): Attachment => ({ id: id(name), task_id: id(task), job_id: null, name, type: "text/plain", size: 1, created_at, file: id(name) });
  snap.attachments = [attached("草图", "draw", 1), attached("清单", "shop", 2), attached("合同", "ship", 3), attached("终稿", "draw", 3)];
  const board = new Board(snap, { today: "2026-11-12" }, id("me"));
  const names = (f: string | null) => board.attachmentsIn(f && id(f)).map((l) => `${l.attachment.name} ${l.task.title}`);
  // The same time: the later made first, as their ids say.
  expect(names("work")).toEqual(["终稿 draw", "合同 ship", "草图 draw"]);
  expect(names("site")).toEqual(["合同 ship"]);
  expect(names(null)).toEqual(["终稿 draw", "合同 ship", "清单 shop", "草图 draw"]);
});
