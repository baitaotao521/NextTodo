// The tasks an agent or AI organizing added in one change, opened from its snackbar (docs/ui/dialogs.md):
// those still there, as search results show them, in the order they were added. Which they are is kept on
// this device by the change: the main window opened from the menu bar panel or a widget finds them, and so
// does the page loaded again.

import type { MutationId } from "../api/types/MutationId";
import { keptAdded } from "../added";
import { useView } from "../session";
import { tr } from "../i18n";
import { useTaskActions } from "./actions";
import { useSelection } from "./nav";
import { TaskRow } from "./rows";

export function AddedBody({ change, now }: { change: MutationId; now: Date }) {
  const { board } = useView();
  const { selected } = useSelection();
  const actions = useTaskActions();
  const added = keptAdded(board.me, change);
  // Opened on another device, or long after.
  if (!added) return <p className="empty">{tr("找不到这些事项。")}</p>;
  const tasks = added.flatMap((id) => board.task(id) ?? []);
  if (!tasks.length) return <p className="empty">{tr("这些事项已删除。")}</p>;
  return (
    <div className="group tasks">
      {tasks.map((t) => (
        <TaskRow key={t.id} task={t} board={board} now={now} path selected={selected === t.id} actions={actions} />
      ))}
    </div>
  );
}
