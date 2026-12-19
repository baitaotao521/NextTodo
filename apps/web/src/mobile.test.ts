import { expect, test } from "vitest";
import type { Snapshot } from "./api/types/Snapshot";
import type { Task } from "./api/types/Task";
import { Board } from "./domain/board";
import { widgetAgenda } from "./mobile";
import { madeWithin, readyIn } from "./next-filter";

const ME = "019a4b2c-0000-7000-8000-0000000000ee";
const id = (n: number) => `019a4b2c-0000-7000-8000-${String(n).padStart(12, "0")}`;
const task = (n: number, title: string, extra: Partial<Task>): Task => ({
  id: id(n), number: n, folder_id: null, title, description: "", done_at: null, dropped: false, start: null, due: null, sort_key: `a${n}`,
  created_at: 0, updated_at: 0, assignees: [], created_by: ME, updated_by: ME, created_via: null, updated_via: null, ...extra,
});

test("the agenda widget lists what is due and what has ended in the folders picked, from last month's six weeks to the end of the month after next's, with the later times of repeating ones, and only days with some", () => {
  const folder = (n: number, name: string) => ({ id: id(n), parent_id: null, name, sort_key: `a${n}`, color: null, icon: null, description: "", created_at: 0, updated_at: 0 });
  const snapshot: Snapshot = {
    folders: [folder(10, "工作"), folder(11, "生活")],
    tasks: [
      task(1, "开例会", { folder_id: id(10), due: { date: "2026-11-19", time: "10:00", repeat: { every: 1, unit: "week", from: "due" } } }),
      task(2, "交报告", { folder_id: id(10), due: { date: "2026-11-19" } }),
      task(3, "买菜", { folder_id: id(11), due: { date: "2026-11-21" } }),
      task(4, "写周报", { folder_id: id(10), due: { date: "2026-11-13" }, done_at: 1 }),
      task(5, "旧报告", { folder_id: id(10), due: { date: "2026-09-27" } }),
    ],
    dependencies: [], completions: [], attachments: [], ai_jobs: [], shares: [], people: [], prefs: {}, devices: [], plugins: [], plugin_data: [], plugin_badges: [], plugin_marks: [], reminder_handles: [],
  };
  const { overdue, days } = widgetAgenda(new Board(snapshot, { today: "2026-11-20" }, ME), { folders: [id(10)], tags: [] }, []);
  // October's six weeks begin on Monday 28 September.
  expect(overdue.map((t) => t.title)).toEqual(["旧报告"]);
  expect(days[0]).toMatchObject({ date: "2026-11-13", tasks: [], done: [{ title: "写周报", status: "done" }] });
  expect(days[1].tasks.map((t) => [t.title, t.folder, "later" in t])).toEqual([["开例会", "/工作", false], ["交报告", "/工作", false]]);
  // January's six weeks end on Sunday 7 February.
  expect(days.slice(2).map((d) => d.date)).toEqual(["2026-11-26", "2026-12-03", "2026-12-10", "2026-12-17", "2026-12-24", "2026-12-31", "2027-01-07", "2027-01-14", "2027-01-21", "2027-01-28", "2027-02-04"]);
  expect(days.slice(2).every((d) => d.tasks.every((t) => "later" in t))).toBe(true);
});

test("the agenda widget gives a later time of a repeating task its own due date, start and span on each day the span covers, as the agenda tool does", () => {
  const snapshot: Snapshot = {
    folders: [],
    tasks: [task(1, "出差", { start: "2026-11-20", due: { date: "2026-11-25", repeat: { every: 1, unit: "week", from: "due" }, from: { date: "2026-11-23" } } })],
    dependencies: [], completions: [], attachments: [], ai_jobs: [], shares: [], people: [], prefs: {}, devices: [], plugins: [], plugin_data: [], plugin_badges: [], plugin_marks: [], reminder_handles: [],
  };
  const { days } = widgetAgenda(new Board(snapshot, { today: "2026-11-20" }, ME), { folders: [null], tags: [] }, []);
  const later = ["2026-12-02", "2026-11-27", { date: "2026-11-30" }];
  expect(days.slice(0, 6).map((d) => [d.date, d.tasks[0].later_due, d.tasks[0].later_start, d.tasks[0].later_from])).toEqual([
    ["2026-11-23", undefined, undefined, undefined],
    ["2026-11-24", undefined, undefined, undefined],
    ["2026-11-25", undefined, undefined, undefined],
    ["2026-11-30", ...later],
    ["2026-12-01", ...later],
    ["2026-12-02", ...later],
  ]);
});

test("the agenda widget says which tasks can be done now, and which time of a repeating one, to tick them off", () => {
  const snapshot: Snapshot = {
    folders: [],
    tasks: [
      task(1, "背单词", { due: { date: "2026-11-19", repeat: { every: 1, unit: "day", from: "due" } }, completions: { count: 2, last: "2026-11-18" } }),
      task(2, "写总结", { due: { date: "2026-11-19" } }),
      task(3, "收集数据", {}),
    ],
    dependencies: [{ before: id(3), after: id(2), created_at: 0 }],
    completions: [], attachments: [], ai_jobs: [], shares: [], people: [], prefs: {}, devices: [], plugins: [], plugin_data: [], plugin_badges: [], plugin_marks: [], reminder_handles: [],
  };
  const { days } = widgetAgenda(new Board(snapshot, { today: "2026-11-20" }, ME), { folders: [null], tags: [] }, []);
  const due = days.find((d) => d.date === "2026-11-19")!.tasks;
  expect(due.map((t) => [t.title, t.status, t.completions?.count])).toEqual([["背单词", "ready", 2], ["写总结", "waiting", undefined]]);
});

test("the agenda widget has the badges after titles and the marks of the plugins it is given, the first given first, as the agenda tool does", () => {
  const [a, b] = ["file/a", "file/b"];
  const snapshot: Snapshot = {
    folders: [],
    tasks: [task(1, "写", { due: { date: "2026-11-21" } })],
    dependencies: [], completions: [], attachments: [], ai_jobs: [], shares: [], people: [], prefs: {}, devices: [], plugins: [], plugin_data: [],
    plugin_badges: [
      { plugin: a, task: id(1), text: "A", color: "primary", place: "title" },
      { plugin: b, task: id(1), text: "B", color: "neutral", place: "title" },
      { plugin: "file/c", task: id(1), text: "C", color: "neutral", place: "title" },
    ],
    plugin_marks: [
      { plugin: a, day: "2026-11-21", text: "a", color: "warn" },
      { plugin: b, day: "2026-11-21", text: "b", color: "warn" },
      { plugin: b, day: "2026-11-22", text: "b2", color: "warn" },
      { plugin: b, day: "2027-03-01", text: "out", color: "warn" },
    ],
    reminder_handles: [],
  };
  const { days, plugin_marks } = widgetAgenda(new Board(snapshot, { today: "2026-11-20" }, ME), { folders: [null], tags: [] }, [b, a].map((id) => ({ id, on: "all" })));
  expect(days[0].tasks[0].badges).toEqual([{ plugin: b, text: "B", color: "neutral" }, { plugin: a, text: "A", color: "primary" }]);
  expect(plugin_marks).toEqual([{ date: "2026-11-21", plugin: b, text: "b", color: "warn" }, { date: "2026-11-22", plugin: b, text: "b2", color: "warn" }]);
});

test("a “接下来” widget lists what is to be made within the days picked, overdue too, by the deadline of a task after it, as the next tool does", () => {
  const snapshot: Snapshot = {
    folders: [],
    tasks: [
      task(1, "交报告", { due: { date: "2026-11-10" } }),
      task(2, "买菜", { due: { date: "2026-11-12", time: "18:00" } }),
      task(3, "订机票", { due: { date: "2026-11-19" } }),
      task(4, "体检", { due: { date: "2026-11-20" } }),
      task(5, "读书", {}),
      task(6, "写初稿", {}),
      task(7, "定稿", { due: { date: "2026-11-13" } }),
    ],
    dependencies: [{ before: id(6), after: id(7), created_at: 0 }],
    completions: [], attachments: [], ai_jobs: [], shares: [], people: [], prefs: {}, devices: [], plugins: [], plugin_data: [], plugin_badges: [], plugin_marks: [], reminder_handles: [],
  };
  const board = new Board(snapshot, { today: "2026-11-12", time: "09:00" }, ME);
  const titles = (within?: 0 | 7) =>
    readyIn(board, { folders: [null], tags: [] }).filter(madeWithin(board, within, new Date("2026-11-12T09:00"))).map((t) => t.title);
  expect(titles(0)).toEqual(["交报告", "买菜"]);
  expect(titles(7)).toEqual(["交报告", "买菜", "写初稿", "订机票"]);
  expect(titles()).toEqual(["交报告", "买菜", "写初稿", "订机票", "体检", "读书"]);
});
