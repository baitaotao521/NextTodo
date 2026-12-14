import { expect, test } from "vitest";
import type { Task } from "../api/types/Task";
import { Board } from "../domain/board";
import { pastUntil, rescheduled } from "./reschedule";

const ME = "019a4b2c-0000-7000-8000-0000000000ee";
const ID = "019a4b2c-0000-7000-8000-000000000001";

const task = (extra: Partial<Task>): Task => ({
  id: ID,
  number: 1,
  folder_id: null,
  title: "交报告",
  description: "",
  done_at: null,
  dropped: false,
  start: null,
  due: null,
  sort_key: "a1",
  created_at: 0,
  updated_at: 0,
  assignees: [],
  created_by: ME,
  updated_by: ME,
  created_via: null,
  updated_via: null,
  ...extra,
});

/** The change moving `t` to `date` makes, on a board whose new due dates get a reminder the day before. */
function moved(t: Task, date: string) {
  const prefs = { reminders: { timed: [{ before: 30 }], dated: [{ days: 1, time: "20:00" }] } };
  const board = new Board({ folders: [], tasks: [t], dependencies: [], completions: [], attachments: [], ai_jobs: [], shares: [], people: [], prefs, plugins: [], plugin_data: [], plugin_badges: [], reminder_handles: [] }, { today: "2026-12-13" }, ME);
  return rescheduled(board, t, date);
}

test("moving keeps the time and the reminders, and takes the start along", () => {
  const t = task({ start: "2026-12-08", start_time: "09:00", due: { date: "2026-12-10", time: "18:00", reminders: [{ before: 60 }] } });
  expect(moved(t, "2026-12-14")).toEqual({ op: "task.update", id: ID, due: { date: "2026-12-14", time: "18:00", reminders: [{ before: 60 }] }, start: "2026-12-12", start_time: "09:00" });
});

test("a repeating task moves this time only", () => {
  const t = task({ due: { date: "2026-12-10", repeat: { every: 1, unit: "week", from: "due" } } });
  expect(moved(t, "2026-12-14")).toMatchObject({ due: { date: "2026-12-14", repeat: { moved_from: "2026-12-10" } } });
});

test("one with no due date gets the day and the reminders a new due date gets", () => {
  expect(moved(task({}), "2026-12-14")).toEqual({ op: "task.update", id: ID, due: { date: "2026-12-14", reminders: [{ days: 1, time: "20:00" }] } });
});

test("one due some days after its prerequisites is due on the day, at its time", () => {
  const t = task({ due_after: { days: 3, time: "10:00", reminders: [{ before: 15 }] } });
  expect(moved(t, "2026-12-14")).toEqual({ op: "task.update", id: ID, due: { date: "2026-12-14", time: "10:00", reminders: [{ before: 15 }] } });
});

test("one due some days after its prerequisites is due on the day worked out from now on", () => {
  const t = task({ due: { date: "2026-12-14", time: "10:00" }, due_after: { days: 1, time: "10:00" } });
  expect(moved(t, "2026-12-14")).toEqual({ op: "task.update", id: ID, due: { date: "2026-12-14", time: "10:00" } });
});

test("a start after the new due date of one with no date of its own comes back to it", () => {
  expect(moved(task({ start: "2026-12-20" }), "2026-12-14")).toMatchObject({ start: "2026-12-14" });
  expect(moved(task({ start: "2026-12-01" }), "2026-12-14")).not.toHaveProperty("start");
  // Due by 09:00 that day, it starts by then too.
  const t = task({ start: "2026-12-14", start_time: "18:00", due_after: { days: 1, time: "09:00" } });
  expect(moved(t, "2026-12-14")).toMatchObject({ start: "2026-12-14", start_time: "09:00" });
  expect(moved({ ...t, start_time: "08:00" }, "2026-12-14")).not.toHaveProperty("start");
});

test("nothing changes for one due that day already", () => {
  expect(moved(task({ due: { date: "2026-12-14" } }), "2026-12-14")).toBeNull();
});

test("a repeat ending before the day stops it", () => {
  const t = task({ due: { date: "2026-12-10", repeat: { every: 1, unit: "day", from: "due", until: "2026-12-12" } } });
  expect(pastUntil(t, "2026-12-14")).toBe(true);
  expect(pastUntil(t, "2026-12-12")).toBe(false);
});
