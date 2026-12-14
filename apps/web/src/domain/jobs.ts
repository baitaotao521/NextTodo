// AI organizing's jobs as data: what a job holds, and the task its text makes as it is (docs/ai.md#整理请求).

import type { AiJob } from "../api/types/AiJob";
import type { Op } from "../api/types/Op";
import type { TaskId } from "../api/types/TaskId";
import { split } from "../attach";
import { dueWithDefaults } from "../remind-settings";
import { newTaskKeys } from "./apply";
import { type Board, cmp } from "./board";

export const firstLine = (j: AiJob) => j.text.trim().split("\n")[0];

/** A job's files, in the order they were added. */
export const filesOf = (j: AiJob, board: Board) => board.snapshot.attachments.filter((a) => a.job_id === j.id).sort((a, b) => cmp(a.id, b.id));

/** The title a job's text makes as it is: its first line, or with none its first file's name, without
 * the extension. Empty when there is neither. */
export function asIs(j: AiJob, board: Board): string {
  const first = filesOf(j, board)[0];
  const line = firstLine(j) || (first ? split(first.name)[0] : "");
  return [...line.replace(/\t/g, " ").trim()].slice(0, 200).join("");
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
