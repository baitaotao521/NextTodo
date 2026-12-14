// The tip that a start time keeps a repeating task out of “接下来” until near its due date
// (docs/design/dates.md#开始时间): over “接下来” while a repeating task there without one, done for today,
// waits for its next time. Gone for good on this device, for each user, once a button on it is pressed
// or a start is set here.

import { useState, useSyncExternalStore } from "react";
import type { Task } from "../api/types/Task";
import type { TaskId } from "../api/types/TaskId";
import { isoDate } from "../domain/dates";
import { doneToday } from "../domain/repeat";
import { keep, onKept } from "../kept";
import { useCommit, useView } from "../session";
import { DatesEditor } from "./due";
import { tr } from "../i18n";

const PREFIX = "nexttodo.startTipSeen:";

export const startTipSeen = (user: string) => keep(PREFIX + user, "");

/** The tip about the first of the `ready` tasks it fits, and the dialog of dates it opens on the start. */
export function StartTip({ ready, now }: { ready: Task[]; now: Date }) {
  const { board } = useView();
  const commit = useCommit();
  const seen = useSyncExternalStore(onKept, () => localStorage.getItem(PREFIX + board.me) !== null);
  const [editing, setEditing] = useState<TaskId | null>(null);
  const today = isoDate(now);
  const t = seen ? undefined : ready.find((x) => x.due?.repeat && !x.start && doneToday(x, today));
  const task = editing === null ? undefined : board.task(editing);
  return (
    <>
      {t && (
        <div className="tip-card">
          <p>{tr("“{{title}}”完成后将保留在此处，等待下一次。如不想提前看到，可设为截止前几天再显示。", { title: t.title })}</p>
          <div className="tip-actions">
            <button className="text-btn" onClick={() => startTipSeen(board.me)}>
              {tr("知道了")}
            </button>
            <button className="text-btn" onClick={() => (startTipSeen(board.me), setEditing(t.id))}>
              {tr("设开始时间")}
            </button>
          </div>
        </div>
      )}
      {task && (
        <DatesEditor
          task={task}
          tab="start"
          prereqs={board.before(task).length > 0}
          endedAs={null}
          onSave={(f) => commit([{ op: "task.update", id: task.id, ...f }])}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}
