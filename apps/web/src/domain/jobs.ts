// AI organizing's jobs as data: what a job holds, and the task its text makes as it is (docs/ai.md#整理请求).

import type { AiJob } from "../api/types/AiJob";
import type { AiJobId } from "../api/types/AiJobId";
import type { Op } from "../api/types/Op";
import type { Task } from "../api/types/Task";
import type { TaskId } from "../api/types/TaskId";
import { split } from "../attach";
import { tr } from "../i18n";
import { dueWithDefaults, jobReminders } from "../remind-settings";
import { newTaskKeys } from "./apply";
import { type Board, cmp } from "./board";
import { fromRemindLabel, localTime, remindLabel, startRemindLabel } from "./dates";
import { WORKDAYS, repeatLabel } from "./repeat";
import { cutTitle } from "./text";

export const firstLine = (j: AiJob) => j.text.trim().split("\n")[0];

/** A job's files, in the order they were added. */
export const filesOf = (j: AiJob, board: Board) => board.snapshot.attachments.filter((a) => a.job_id === j.id).sort((a, b) => cmp(a.id, b.id));

/** The title a job's text makes as it is: its first line, or with none its first file's name, without
 * the extension. Empty when there is neither. */
export function asIs(j: AiJob, board: Board): string {
  const first = filesOf(j, board)[0];
  const line = firstLine(j) || (first ? split(first.name)[0] : "");
  return cutTitle(line);
}

export function originalTaskOps(j: AiJob, board: Board, id: TaskId) {
  const text = j.text.trim();
  const title = asIs(j, board);
  const ops: Op[] = [
    {
      op: "task.create",
      id,
      title,
      ...(text && text !== title && { description: text }),
      sort_key: newTaskKeys(board, j.folder_id, 1)[0],
      ...(j.folder_id && { folder_id: j.folder_id }),
      ...(j.day && { due: dueWithDefaults(board, j.day, j.time) }),
    },
    ...filesOf(j, board).map((a): Op => ({ op: "attachment.update", id: a.id, task_id: id })),
    { op: "ai_job.delete", id: j.id },
  ];
  return { title, ops };
}

/** Whether task `t` can go back to AI add as a job (docs/ai.md#重新添加): open, and with nothing the job's text
 * can't carry, which would be lost: links, records of its times done, people it is assigned to, a pause. */
export const readdable = (board: Board, t: Task) =>
  t.done_at === null &&
  !t.paused &&
  !t.due_after &&
  !t.due?.repeat?.moved_from &&
  t.assignees.length === 0 &&
  board.before(t).length === 0 &&
  board.after(t).length === 0 &&
  board.completionsOf(t) === undefined;

/** The text task `t` goes back to AI add with: its title, its description, and when it can be done from and is
 * due, its span with it, its reminders, how it repeats and its tags, in a line, for the model to read as it reads the rest. */
export function readdText(t: Task): string {
  const at = (date: string, time?: string) => (time ? `${date} ${time}` : date);
  const { due } = t;
  const r = due?.repeat;
  // Dates written out, as the model is told to write them, not as the app says them (“明天”).
  const reminders = [
    ...(due?.reminders ?? []).map(remindLabel),
    ...(due?.from?.reminders ?? []).map(fromRemindLabel),
    ...(t.start_reminders ?? []).map(startRemindLabel),
    ...(t.remind_at ?? []).map((a) => at(a.date, a.time)),
  ];
  // A span as the model is told to write it in the due date (crates/server/src/tools/args.rs).
  const f = due?.from;
  const span = due && f && (f.date === due.date ? `${at(f.date, f.time)}-${due.time}` : `${at(f.date, f.time)} - ${at(due.date, due.time)}`);
  // What the app calls “每个工作日”, Monday to Friday, which the model would take for working days, holidays off.
  const every = due && r && (r.unit === "week" && !r.legal && r.every === 1 && r.days?.join() === WORKDAYS.join() ? tr("每周一到周五") : repeatLabel(r, due.date));
  const repeat = every && (r?.until ? tr("{{repeat}}，到{{until}}", { repeat: every, until: r.until }) : every);
  const facts = [
    t.start && tr("可做时间：{{when}}", { when: at(t.start, t.start_time) }),
    due && tr("截止：{{when}}", { when: span || at(due.date, due.time) }),
    reminders.length > 0 && tr("提醒：{{list}}", { list: reminders.join(tr("、")) }),
    repeat && tr("重复：{{how}}", { how: r?.from === "done" ? tr("{{repeat}}，下一次从完成那天算", { repeat }) : repeat }),
    t.tags?.length && tr("标签：{{tags}}", { tags: t.tags.map((tag) => `#${tag}`).join(" ") }),
  ].filter(Boolean);
  // Marked, for the model to keep them as they are (crates/server/src/ai/organize.rs).
  return [t.title, t.description, facts.length > 0 && tr("原来设好的：{{list}}", { list: facts.join(tr("；")) })].filter(Boolean).join("\n\n");
}

/** Task `t` back to AI add as job `id` with `text`, in its folder, its files the job's, and gone itself. */
export function readdOps(board: Board, t: Task, id: AiJobId, text: string, now: Date): Op[] {
  const reminders = jobReminders(board);
  return [
    { op: "ai_job.create", id, text, local_time: localTime(now), ...(t.folder_id && { folder_id: t.folder_id }), ...(reminders && { reminders }) },
    ...board.attachments(t.id).map((a): Op => ({ op: "attachment.update", id: a.id, job_id: id })),
    { op: "task.delete", id: t.id },
  ];
}
