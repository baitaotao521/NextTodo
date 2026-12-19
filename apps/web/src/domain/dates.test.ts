import { expect, onTestFinished, test, vi } from "vitest";
import type { Remind } from "../api/types/Remind";
import type { Task } from "../api/types/Task";
import durations from "../../../../fixtures/duration.json";
import following from "../../../../fixtures/follow-reminders.json";
import { deadline, dueIn, duration, follow, dueKind, dueLabel, formatDue, formatSpan, inOrder, nextFive, parseTime, remindAt, remindAtLabel, remindLabel, remindersLabel, spanIn, startAsFrom, timesInOrder, took, weeksOf, monthGrid, weekdays, monthDay, monthTitle, localTime } from "./dates";

// Monday 2 November 2026, 10:30
const now = new Date(2026, 10, 2, 10, 30);

test("due dates read relative to today", () => {
  expect(formatDue({ date: "2026-11-02", time: "18:00" }, now)).toBe("今天 18:00");
  expect(formatDue({ date: "2026-11-01" }, now)).toBe("昨天");
  expect(formatDue({ date: "2026-11-03" }, now)).toBe("明天");
  expect(formatDue({ date: "2026-11-06" }, now)).toBe("周五");
  expect(formatDue({ date: "2026-11-09", time: "09:00" }, now)).toBe("11月9日 09:00");
  expect(formatDue({ date: "2027-03-15" }, now)).toBe("2027年3月15日");
});

test("a week's days are named as short as still tells them apart", () => {
  expect(weekdays("sunday").join("")).toBe("日一二三四五六");
});

test("dates are the day it is here, also after the time zone has changed", () => {
  vi.stubEnv("TZ", "Pacific/Kiritimati");
  onTestFinished(() => void vi.unstubAllEnvs());
  const d = new Date(2027, 0, 1, 1, 30);
  expect(monthDay(d)).toBe("1月1日");
  expect(monthTitle(2027, 0)).toBe("2027年1月");
  expect(localTime(d)).toBe("2027-01-01 01:30 星期五");
});

test("with 倒数日 on, due dates past tomorrow or before yesterday read as the days left", () => {
  expect(dueLabel({ date: "2026-11-02", time: "18:00" }, now, true)).toBe("今天 18:00");
  expect(dueLabel({ date: "2026-11-01" }, now, true)).toBe("昨天");
  expect(dueLabel({ date: "2026-11-22", time: "09:00" }, now, true)).toBe("剩余 20 天");
  expect(dueLabel({ date: "2026-10-30" }, now, true)).toBe("逾期 3 天");
  expect(dueLabel({ date: "2026-11-22" }, now, false)).toBe("11月22日");
});

test("a date alone is due at the end of that day", () => {
  expect(deadline({ date: "2026-11-02" })).toEqual(new Date(2026, 10, 3));
  expect(dueKind({ date: "2026-11-02" }, now)).toBe("today");
  expect(dueKind({ date: "2026-11-02", time: "09:00" }, now)).toBe("overdue");
  expect(dueKind({ date: "2026-11-09" }, now)).toBe("week");
  expect(dueKind({ date: "2026-11-10" }, now)).toBe("later");
});

test("how long until it is due, or since", () => {
  // By the hour within a day of a due time, by the minute within an hour.
  expect(dueIn({ date: "2026-11-02", time: "18:00" }, now)).toBe("剩余 7 小时");
  expect(dueIn({ date: "2026-11-03", time: "09:00" }, now)).toBe("剩余 22 小时");
  expect(dueIn({ date: "2026-11-02", time: "10:50" }, now)).toBe("剩余 20 分钟");
  expect(dueIn({ date: "2026-11-02", time: "10:30" }, now)).toBe("逾期不足 1 分钟");
  expect(dueIn({ date: "2026-11-02", time: "10:31" }, new Date(2026, 10, 2, 10, 30, 20))).toBe("剩余不足 1 分钟");
  expect(dueIn({ date: "2026-11-01", time: "20:00" }, now)).toBe("逾期 14 小时");
  // Otherwise by the date.
  expect(dueIn({ date: "2026-11-03", time: "11:00" }, now)).toBe("剩余 1 天");
  expect(dueIn({ date: "2026-11-03" }, now)).toBe("剩余 1 天");
  expect(dueIn({ date: "2026-10-31", time: "18:00" }, now)).toBe("逾期 2 天");
  expect(dueIn({ date: "2026-11-01" }, now)).toBe("逾期 1 天");
  // A date alone due today: `今天` says it.
  expect(dueIn({ date: "2026-11-02" }, now)).toBeNull();
});

test("a due time on a day of 25 hours is still by the hour", () => {
  vi.stubEnv("TZ", "America/New_York");
  onTestFinished(() => void vi.unstubAllEnvs());
  // 1 November 2026: the clocks go back an hour at 2:00.
  expect(dueIn({ date: "2026-11-01", time: "23:30" }, new Date(2026, 10, 1, 0, 0))).toBe("剩余 24 小时");
});

test("reminders", () => {
  const said = (reminders: Remind[]) => remindersLabel(reminders.map(remindLabel));
  expect(said([])).toBe("不提醒");
  expect(said([2880, 120].map((before) => ({ before })))).toBe("提前 2 天、提前 2 小时");
  // Not a whole number of a larger unit, as an agent may set it.
  expect(said([{ before: 90 }, { before: 1500 }])).toBe("提前 90 分钟、提前 25 小时");
  // More than two, the first and how many, kept to a row.
  expect(said([3, 1, 0].map((days) => ({ days, time: "09:00" })))).toBe("提前 3 天 09:00 等 3 个");
  // As the server keeps them: the first to come first, each once, none before a time there isn't.
  const all = [{ before: 0 }, { days: 0, time: "08:00" }, { before: 1440 }, { days: 1, time: "20:00" }, { before: 0 }];
  expect(inOrder(all, "09:00")).toEqual([{ before: 1440 }, { days: 1, time: "20:00" }, { days: 0, time: "08:00" }, { before: 0 }]);
  expect(inOrder(all, undefined)).toEqual([{ days: 1, time: "20:00" }, { days: 0, time: "08:00" }]);
  // By the day, on the date or before it at the time; before the time, by the minute.
  const due = { date: "2026-11-08", time: "09:00" };
  expect(remindAt(due, { days: 1, time: "20:00" })).toEqual(new Date(2026, 10, 7, 20, 0));
  expect(remindAt(due, { before: 90 })).toEqual(new Date(2026, 10, 8, 7, 30));
  expect(remindAt({ date: "2026-12-01" }, { days: 2, time: "09:30" })).toEqual(new Date(2026, 10, 29, 9, 30));
  // At times of their own: the first first, each once; another year's says its year.
  const at = [{ date: "2027-01-03", time: "08:00" }, { date: "2026-12-15", time: "10:00" }, { date: "2027-01-03", time: "08:00" }];
  expect(timesInOrder(at)).toEqual([at[1], at[0]]);
  expect(timesInOrder(at).map((r) => remindAtLabel(r, new Date(2026, 10, 2)))).toEqual(["12月15日 10:00", "2027年1月3日 08:00"]);
});

test("the next five minutes", () => {
  const at = (h: number, m: number, s: number) => nextFive(new Date(2026, 10, 2, h, m, s));
  expect([at(3, 42, 20), at(3, 45, 0), at(3, 45, 30), at(3, 49, 59), at(23, 54, 0), at(23, 55, 0), at(23, 59, 59)]).toEqual([
    "03:45", "03:50", "03:50", "03:50", "23:55", "23:55", "23:55",
  ]);
});

test("times typed", () => {
  expect(["9:07", "09:07", "907", "0907", "9：07", "9.07", " 21:30 ", "9", "0", "23:59"].map(parseTime)).toEqual([
    "09:07", "09:07", "09:07", "09:07", "09:07", "09:07", "21:30", "09:00", "00:00", "23:59",
  ]);
  expect(["", "24:00", "9:60", "9:7", "12345", "9点", "a"].map(parseTime)).toEqual([null, null, null, null, null, null, null]);
});

test("a month's calendar has as many weeks as its days reach into", () => {
  // February 2027 starts on a Monday; December 2026 on a Tuesday; November 2026 on a Sunday; August 2027
  // on a Sunday, with 31 days.
  expect([weeksOf(2027, 1, "monday"), weeksOf(2026, 11, "monday"), weeksOf(2026, 10, "monday"), weeksOf(2027, 7, "monday")]).toEqual([4, 5, 6, 6]);
  // March 2027 starts on a Monday, with 31 days.
  expect(weeksOf(2027, 2, "monday")).toBe(5);
  // Weeks from Sunday: February 2027 reaches back into the Sunday before; the Sundays November 2026 and
  // August 2027 start on are their weeks' first days.
  expect([weeksOf(2027, 1, "sunday"), weeksOf(2026, 10, "sunday"), weeksOf(2027, 7, "sunday")]).toEqual([5, 5, 5]);
  expect(monthGrid(2026, 11, "sunday")[0].getDate()).toBe(29);
});

test("durations read in their two largest units, none under a minute, as fixtures/duration.json has them", () => {
  for (const { ms, text } of durations) expect(duration(ms), String(ms)).toBe(text);
});

test("a task done says how long it took from being created, unless given up or repeated", () => {
  const me = "019a4b2c-0000-7000-8000-0000000000ee";
  const done = (ms: number, extra: Partial<Task> = {}): Task => ({
    id: "019a4b2c-0000-7000-8000-000000000001", number: 1, folder_id: null, title: "写周报", description: "", start: null, due: null, sort_key: "a",
    created_at: now.getTime(), done_at: now.getTime() + ms, dropped: false, updated_at: 0, assignees: [],
    created_by: me, updated_by: me, created_via: null, updated_via: null,
    ...extra,
  });
  const hour = 3_600_000;
  expect(took(done(2 * 24 * hour + 4 * hour))).toBe("2 天 4 小时");
  expect(took(done(hour, { dropped: true }))).toBeNull();
  expect(took(done(hour, { completions: { count: 3, last: "2026-11-02" } }))).toBeNull();
  expect(took(done(hour, { done_at: null }))).toBeNull();
});

test("reminders follow their due date or start as it is given, timed, untimed or removed, as fixtures/follow-reminders.json has it", () => {
  const usual = { timed: [{ before: 15 }], dated: [{ days: 0, time: "09:00" }] };
  for (const c of following as { why: string; was: boolean | null; now: boolean | null; reminders: Remind[]; defaults?: { timed: Remind[]; dated: Remind[] }; others?: number; expect: Remind[] }[]) {
    const d = c.defaults ?? usual;
    expect(follow(c.reminders, c.was, c.now, (timed) => (timed ? d.timed : d.dated), c.others ?? 0), c.why).toEqual(c.expect);
  }
});

test("a span is written from its start to its due date, the end short where it shares the start's day or month", () => {
  expect(formatSpan({ date: "2026-11-02", time: "15:00", from: { date: "2026-11-02", time: "14:00" } }, now)).toBe("今天 14:00–15:00");
  expect(formatSpan({ date: "2026-12-22", time: "02:00", from: { date: "2026-12-21", time: "22:00" } }, now)).toBe("12月21日 22:00–22日 02:00");
  expect(formatSpan({ date: "2026-12-15", from: { date: "2026-12-01" } }, now)).toBe("12月1日–15日");
  expect(formatSpan({ date: "2026-12-02", from: { date: "2026-11-30" } }, now)).toBe("11月30日–12月2日");
  expect(formatSpan({ date: "2026-11-05", time: "02:00", from: { date: "2026-11-04", time: "22:00" } }, now)).toBe("周三 22:00–周四 02:00");
});

test("a span says how long until it starts, then that it is under way", () => {
  const span = (from: string, fromTime: string | undefined, date: string, time: string | undefined) => ({ date, ...(time && { time }), from: { date: from, ...(fromTime && { time: fromTime }) } });
  expect(spanIn(span("2026-11-05", "14:00", "2026-11-05", "15:00"), now, true)).toBe("3 天后开始");
  expect(spanIn(span("2026-11-02", "11:10", "2026-11-02", "12:00"), now, true)).toBe("40 分钟后开始");
  expect(spanIn(span("2026-11-02", "10:31", "2026-11-02", "12:00"), new Date(2026, 10, 2, 10, 30, 20), true)).toBe("不足 1 分钟后开始");
  expect(spanIn(span("2026-11-04", undefined, "2026-11-06", undefined), now, true)).toBe("2 天后开始");
  expect(spanIn(span("2026-11-02", "10:00", "2026-11-02", "11:10"), now, true)).toBe("进行中 · 剩余 40 分钟");
  // One waiting says what it waits for instead.
  expect(spanIn(span("2026-11-02", "10:00", "2026-11-02", "11:10"), now, false)).toBe("剩余 40 分钟");
  expect(spanIn(span("2026-11-01", undefined, "2026-11-02", undefined), now, true)).toBe("进行中");
  expect(spanIn(span("2026-11-02", "09:00", "2026-11-02", "10:00"), now, true)).toBeNull();
  expect(spanIn({ date: "2026-11-05" }, now, true)).toBeNull();
});

test("when a task can be done from becomes the start of its span only where that fits", () => {
  const me = "019a4b2c-0000-7000-8000-0000000000ee";
  const task = (extra: Partial<Task>): Task => ({
    id: "019a4b2c-0000-7000-8000-000000000001", number: 1, folder_id: null, title: "开会", description: "", start: null, due: null, sort_key: "a",
    created_at: 0, done_at: null, dropped: false, updated_at: 0, assignees: [], created_by: me, updated_by: me, created_via: null, updated_via: null,
    ...extra,
  });
  const timed = { date: "2026-11-05", time: "15:00" };
  const reminders = [{ before: 10 }, { days: 1, time: "20:00" }];
  expect(startAsFrom(task({ start: "2026-11-05", start_time: "14:00", start_reminders: reminders, due: timed }))?.from).toEqual({ date: "2026-11-05", time: "14:00", reminders });
  // At the due time, as one without a time is: on the day that is no start.
  expect(startAsFrom(task({ start: "2026-11-04", due: timed }))).toEqual({ ...timed, from: { date: "2026-11-04", time: "15:00" } });
  expect(startAsFrom(task({ start: "2026-11-05", due: timed }))).toBeNull();
  expect(startAsFrom(task({ start: "2026-11-05", start_time: "15:00", due: timed }))).toBeNull();
  // Due on a date alone, it loses its time, and the reminders so long before it.
  expect(startAsFrom(task({ start: "2026-11-03", start_time: "09:00", start_reminders: reminders, due: { date: "2026-11-05" } }))?.from).toEqual({ date: "2026-11-03", reminders: [{ days: 1, time: "20:00" }] });
  expect(startAsFrom(task({ start: "2026-11-05", due: { date: "2026-11-05" } }))).toBeNull();
  expect(startAsFrom(task({ start: "2026-11-04", due: { ...timed, from: { date: "2026-11-05", time: "14:00" } } }))).toBeNull();
  expect(startAsFrom(task({ start: "2026-11-04", due: timed, due_after: { days: 3 } }))).toBeNull();
});
