// When to remind of tasks (docs/design/dates.md#提醒): each reminder of a task, at the time it says, by its
// due date, the start of its span, when it can be done from, or at a time of its own. The phone apps hand these to the device; the desktop app
// shows them while it runs. The server says the same of them as the device takes them
// (crates/core/src/reminders.rs), for the Android app to fetch before it shows one.

import type { DeviceDigests } from "../api/types/DeviceDigests";
import type { DeviceReminder } from "../api/types/DeviceReminder";
import type { DigestTask } from "../api/types/DigestTask";
import type { Due } from "../api/types/Due";
import type { Occurrence } from "../api/types/Occurrence";
import type { Task } from "../api/types/Task";
import type { TaskId } from "../api/types/TaskId";
import type { Telling } from "../api/types/Telling";
import { type Board, nowOf } from "./board";
import {
  day,
  formatDue,
  formatMoment,
  fromRemindLabel,
  isoDate,
  isoTime,
  remindAt,
  remindAtLabel,
  remindAtTime,
  remindLabel,
  startRemindLabel,
  upperFirst,
} from "./dates";
import { occurrence } from "./repeat";
import { tr } from "../i18n";

export interface Reminder {
  at: Date;
  /** The time reminded of, should the task repeat: done from one reminder, the others of that time
   * go too, and a time done already is not done again (docs/api.md#改动). */
  occurrence?: Occurrence;
  /** Whether it can be done from the notification: not when a repeating task is also reminded then at
   * a time of its own, which is of none of its times. Such a reminder has no `occurrence` either, so
   * that doing or skipping a time doesn't take it away (docs/design/dates.md#提醒). */
  completable: boolean;
  title: string;
  body: string;
  /** The first line of the task's description with words on it, when reminders show it. */
  note?: string;
  task: Task;
}

/** What a reminder says when its content is hidden. */
export const HIDDEN = tr("有事项提醒");

/** The longest the line of a description a reminder shows may be, in characters. */
const NOTE_MAX = 100;

/** `s`, a part of a line outside code, without the marks of links, bold, struck and emphasized text;
 * underscores within a word, `__init__`, are no marks. */
const unmarked = (s: string) =>
  s
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|~~)(?=\S)(.+?)(?<=\S)\1/g, "$2")
    .replace(/(?<![\p{L}\p{N}_])__(?=\S)(.+?)(?<=\S)__(?![\p{L}\p{N}_])/gu, "$1")
    .replace(/\*(\S(?:[^*]*\S)?)\*/g, "$1");

/** The first line of `description` with words on it, as a reminder shows it, at most `NOTE_MAX`
 * characters. None when there is none. */
export function noteOf(description: string): string | undefined {
  const line = firstWords(description);
  if (line === undefined) return undefined;
  const chars = [...line];
  return chars.length > NOTE_MAX ? `${chars.slice(0, NOTE_MAX).join("")}…` : line;
}

/** The first line of `description` with words on it, without the Markdown marks of the line, links and
 * emphasis, code as it is written: what a reminder shows of it, and a folder's folded
 * (docs/ui.md#文件夹的描述). None when there is none. */
export function firstWords(description: string): string | undefined {
  let fenced = false;
  for (const raw of description.split("\n")) {
    // A fence's own line, with the code's language, says nothing.
    if (/^\s*(```|~~~)/.test(raw)) {
      fenced = !fenced;
      continue;
    }
    // Code in the line kept aside as it is, and put back once the marks around it are gone; what
    // leaves it there is not the line's.
    const code: string[] = [];
    const line = fenced
      ? raw.trim()
      : unmarked(
          raw
            .replace(/[\uE000\uE001]/g, "")
            .replace(/^\s*(?:>\s*)*(?:#{1,6}\s+|(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)?/, "")
            .replace(/(`+)(.+?)\1/g, (_, _ticks, c: string) => `\uE000${code.push(c) - 1}\uE001`),
        )
          .replace(/\uE000(\d+)\uE001/g, (_, i: string) => code[Number(i)])
          .trim();
    if (/[\p{L}\p{N}]/u.test(line)) return line;
  }
  return undefined;
}

/** Whether `t` is reminded of: the user's (docs/design/sharing.md), or in a plugin's view-only folder, and not
 * in a plugin's folder that leaves it out of reminders (docs/design/plugins/folders.md). */
const reminded = (board: Board, t: Task) => (board.mine(t) || !!board.viewed(t.folder_id)) && board.shows(t.folder_id, "reminders");

/** The reminders of an unfinished task reminded of, one at each moment,
 * saying as much as `telling` says. */
function remindersOf(board: Board, t: Task, telling: Telling): Reminder[] {
  if (t.done_at !== null || t.paused || !reminded(board, t)) return [];
  const due = t.due;
  const from = fromOf(t);
  const start = startOf(t);
  const until = (d: Due, by: "due" | "from" | "start") => (at: Date) => {
    const when = formatDue(d, at);
    if (by === "from") return d.time ? tr("{{when}} 开始", { when }) : tr("{{when}}开始", { when });
    if (by === "start") return d.time ? tr("{{when}} 起可做", { when }) : tr("{{when}}起可做", { when });
    return d.time ? tr("{{when}} 截止", { when }) : tr("{{when}}截止", { when });
  };
  // What a moment says is what the first of its reminders, by the due date, the start of the span, when
  // it can be done from or at a time of its own, goes by; `own`, whether one is at a time of its own.
  const moments = new Map<number, { says: (at: Date) => string; own: boolean }>();
  const add = (at: Date, says: (at: Date) => string, own: boolean) => {
    const m = moments.get(at.getTime());
    if (m) m.own ||= own;
    else moments.set(at.getTime(), { says, own });
  };
  if (due) for (const r of due.reminders ?? []) add(remindAt(due, r), until(due, "due"), false);
  if (from) for (const r of due?.from?.reminders ?? []) add(remindAt(from, r), until(from, "from"), false);
  if (start) for (const r of t.start_reminders ?? []) add(remindAt(start, r), until(start, "start"), false);
  for (const r of t.remind_at ?? []) add(remindAtTime(r), due ? until(due, "due") : () => "", true);
  const where = t.folder_id ? board.place(t.folder_id) : "";
  const done = due?.repeat && board.completionsOf(t);
  const times = done ? tr("已完成 {{count}} 次", { count: done.count }) : "";
  const note = telling === "described" ? noteOf(t.description) : undefined;
  const viewed = board.viewed(t.folder_id);
  return [...moments].map(([ms, { says: when, own }]) => {
    const at = new Date(ms);
    const says =
      telling === "hidden" ? { title: HIDDEN, body: "" } : { title: t.title, body: [upperFirst(when(at)), where, times].filter(Boolean).join(" · "), ...(note && { note }) };
    const completable = !viewed && !(own && due?.repeat);
    return { at, occurrence: completable ? occurrence(t) : undefined, completable, task: t, ...says };
  });
}

/** What says `t`'s reminder put off, elsewhere too, comes again (docs/design/dates.md#提醒): `已推迟到 15:30`, with
 * the date when not today; none once that has come, or another of its reminders has since. */
export function snoozed(board: Board, t: Task, now: Date): string | undefined {
  const list = remindersOf(board, t, "brief");
  const last = lastCome(list, now.getTime());
  for (const r of list) {
    const until = putOff(board, r, last);
    if (until === undefined || until <= now.getTime()) continue;
    const d = new Date(until);
    return tr("已推迟到 {{v1}}", { v1: isoDate(d) === isoDate(now) ? isoTime(d) : formatMoment(until, now) });
  }
}

/** The latest of each task's reminders come by `now`. */
function lastCome(list: Reminder[], now: number): Map<TaskId, number> {
  const last = new Map<TaskId, number>();
  for (const r of list) {
    const at = r.at.getTime();
    if (at <= now && at > (last.get(r.task.id) ?? -Infinity)) last.set(r.task.id, at);
  }
  return last;
}

/** When `r` was put off to, elsewhere too; not once the next of its task's has come, `last` saying the latest of
 * each task's come (docs/design/dates.md#提醒). */
const putOff = (board: Board, r: Reminder, last: Map<TaskId, number>) =>
  (last.get(r.task.id) ?? -Infinity) > r.at.getTime() ? undefined : board.handle(r.task.id, r.at.getTime())?.until;

/** What a task's reminders go by, and those reminders: a task, or one being written. */
export type Timing = Pick<Task, "due" | "due_after" | "start" | "start_time" | "start_reminders" | "remind_at">;

/** When `t` can be done from, as a due date is: the date, and the time if it has one. */
const startOf = (t: Timing): Due | null => (t.start ? { date: t.start, ...(t.start_time && { time: t.start_time }) } : null);

/** Where `t`'s span starts, as a due date is. */
const fromOf = (t: Timing): Due | null => (t.due?.from ? { date: t.due.from.date, ...(t.due.from.time && { time: t.due.from.time }) } : null);

/** What each of `t`'s reminders says, `now`, in the order they come; those by a due date still to come
 * after its prerequisites last (docs/ui/dialogs.md). */
export function reminderLabels(t: Timing, now: Date): string[] {
  const { due } = t;
  const [from, start] = [fromOf(t), startOf(t)];
  const dated: [number, string][] = [
    ...(due ? (due.reminders ?? []).map((r): [number, string] => [remindAt(due, r).getTime(), remindLabel(r)]) : []),
    ...(from ? (due?.from?.reminders ?? []).map((r): [number, string] => [remindAt(from, r).getTime(), fromRemindLabel(r)]) : []),
    ...(start ? (t.start_reminders ?? []).map((r): [number, string] => [remindAt(start, r).getTime(), startRemindLabel(r)]) : []),
    ...(t.remind_at ?? []).map((r): [number, string] => [remindAtTime(r).getTime(), remindAtLabel(r, now)]),
  ];
  const undated = due ? [] : (t.due_after?.reminders ?? []).map(remindLabel);
  return [...dated.sort(([a], [b]) => a - b).map(([, label]) => label), ...undated];
}

/** Every reminder there is, those past too, earliest first. */
export function reminders(board: Board, telling: Telling): Reminder[] {
  return board.snapshot.tasks.flatMap((t) => remindersOf(board, t, telling)).sort((a, b) => a.at.getTime() - b.at.getTime());
}

/** A daily digest (docs/design/dates.md#提醒): of a day, the tasks left to do by its end, each with its
 * time, as reminders have it, for the device to take out one done there. */
export interface DailyDigest {
  at: Date;
  tasks: DigestTask[];
}

/** How many days from today the digests are reckoned for: the app may not run in between. */
const DIGEST_DAYS = 7;

/** The digests at `time` of each day from yesterday, whose an alarm held back may not have shown yet,
 * to `DIGEST_DAYS` from today: of the open tasks reminded of due by that day, earliest first; none on a
 * day with none. */
export function digests(board: Board, time: string): DailyDigest[] {
  const open = board
    .byDue(board.snapshot.tasks.filter((t) => t.done_at === null && !t.paused && reminded(board, t)))
    .flatMap((t) => (t.due ? [{ task: t.id, occurrence: occurrence(t), title: t.title, date: t.due.date }] : []));
  const today = day(board.now.today);
  const [h, m] = time.split(":").map(Number);
  return Array.from({ length: DIGEST_DAYS + 1 }, (_, i) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + i - 1, h, m)).flatMap((at) => {
    const left = open.filter((t) => t.date <= isoDate(at));
    return left.length ? [{ at, tasks: left.map(({ task, occurrence, title }) => ({ task, occurrence, title })) }] : [];
  });
}

/** What a digest of the tasks titled `titles` says: how many, and unless `hide`, which. The phone apps say it
 * alike of what is left once some are done there. */
/** What the device reminds of (docs/android/reminders.md): every reminder, past ones too, with its
 * time should the task repeat, whether the task waits for prerequisites as the reminder comes (a repeating one may
 * hold it up again by then), and for its start, which the device reads by its own clock. Those the user saw
 * are left out, and those put off say until when (docs/design/dates.md#提醒). Unless `takenOver`, so are those
 * the next of their task's come has taken over: HarmonyOS's calendar would remind of them again. */
export function deviceReminders(board: Board, says: Telling, { now = Date.now(), takenOver = true }: { now?: number; takenOver?: boolean } = {}): DeviceReminder[] {
  const list = reminders(board, says);
  const last = lastCome(list, now);
  return list.flatMap((r) => {
    const handle = board.handle(r.task.id, r.at.getTime());
    if ((handle && handle.until === undefined) || (!takenOver && (last.get(r.task.id) ?? -Infinity) > r.at.getTime())) return [];
    return [
      {
        task: r.task.id,
        at: r.at.getTime(),
        occurrence: r.occurrence,
        completable: r.completable,
        title: r.title,
        body: r.body,
        note: r.note,
        // By the clock, not the board's moment, which may lag behind it.
        waiting: board.waitingOn(r.task, nowOf(new Date(Math.max(r.at.getTime(), now)))),
        start: r.task.start,
        start_time: r.task.start_time,
        until: putOff(board, r, last),
      },
    ];
  });
}

/** The daily digests at `time` the device shows (docs/android/reminders.md), none for none, and whether
 * they hide what they are of: the device says them, as `digestText` does, of what is left by then. */
export const deviceDigests = (board: Board, time: string | null, hide: boolean): DeviceDigests => ({
  hide,
  list: time ? digests(board, time).map((d) => ({ at: d.at.getTime(), tasks: d.tasks })) : [],
});

export const digestText = (titles: string[], hide: boolean) => ({ title: tr("今天仍有 {{count}} 项未完成", { count: titles.length }), body: hide ? "" : titles.join(tr("、")) });
