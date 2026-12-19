import { afterEach, expect, test } from "vitest";
import type { Enabled } from "./api/types/Enabled";
import type { Snapshot } from "./api/types/Snapshot";
import type { Task } from "./api/types/Task";
import { Board } from "./domain/board";
import { chosenFilter, nextFilter, readyIn, setFilter, widgetFilter } from "./next-filter";

const ME = "019a4b2c-0000-7000-8000-0000000000ee";
const id = (n: number) => `019a4b2c-0000-7000-8000-${String(n).padStart(12, "0")}`;
const task = (n: number, title: string): Task => ({
  id: id(n), number: n, folder_id: null, title, description: "", done_at: null, dropped: false, start: null, due: null, sort_key: `a${n}`,
  created_at: 0, updated_at: 0, assignees: [], created_by: ME, updated_by: ME, created_via: null, updated_via: null,
});

const board = (on: Enabled) => {
  const manifest = { name: { en: "Quadrants" }, description: { en: "Important and urgent" }, author: { name: "A" }, version: "1.0.0", api: "1.2", categories: ["tool" as const], icon: "icon.svg", screens: ["phone" as const], badges: { filter: true } };
  const snapshot: Snapshot = {
    folders: [],
    tasks: [task(1, "交报告"), task(2, "买菜"), task(3, "读书")],
    dependencies: [], completions: [], attachments: [], ai_jobs: [], shares: [], people: [], prefs: {}, devices: [],
    plugins: [{ id: "file/quadrants", on, package: { manifest, file: id(90), size: 10, installed_at: 0, updated_at: 0, generation: id(90) } }],
    plugin_data: [],
    plugin_badges: [
      { plugin: "file/quadrants", task: id(1), text: "重要且紧急", color: "error", rank: 1 },
      { plugin: "file/quadrants", task: id(2), text: "不重要", color: "neutral", rank: 4 },
    ],
    plugin_marks: [], reminder_handles: [],
  };
  return new Board(snapshot, { today: "2026-11-12", time: "09:00" }, ME);
};

afterEach(() => localStorage.clear());

test("“接下来” lists the tasks with the badges picked of a plugin here, and goes by none of one off here, which stay picked", () => {
  setFilter(ME, "next", { badges: { "file/quadrants": ["重要且紧急"] } }, null);
  const titles = (b: Board) => readyIn(b, nextFilter(b)).map((t) => t.title);
  expect(titles(board("all"))).toEqual(["交报告"]);
  expect(titles(board("none"))).toEqual(["交报告", "买菜", "读书"]);
  expect(titles(board("all"))).toEqual(["交报告"]);
});

test("a widget's filter goes by no badges, whatever it is handed", () => {
  const b = board("all");
  const handed = JSON.stringify({ folders: [null], tags: [], badges: { "file/quadrants": ["重要且紧急"] }, within: 7 });
  expect(widgetFilter(b, handed)).toEqual({ folders: [null], tags: [], within: 7 });
  expect(readyIn(b, widgetFilter(b, handed))).toHaveLength(3);
  expect(chosenFilter({ folders: [null], tags: [], ...{ badges: { "file/quadrants": ["重要且紧急"] } } })).toBeUndefined();
});
