// Plugins' badges on a task (docs/ui/plugins.md#小标签): after its own tags, those of the plugins running here.

import type { PluginBadge } from "../api/types/PluginBadge";
import type { TaskId } from "../api/types/TaskId";
import { useRunning } from "../plugins/here";
import { useView } from "../session";

export function useBadges(t: TaskId): PluginBadge[] {
  const { board } = useView();
  const running = useRunning();
  return board.badges(t).filter((b) => running.some((p) => p.id === b.plugin));
}

/** Task `t`'s badges as the details show them, after its tags. */
export function BadgeChips({ task }: { task: TaskId }) {
  return useBadges(task).map((b) => (
    <span key={b.plugin} className={`tag-chip badge-${b.color}`}>
      <span>{b.text}</span>
    </span>
  ));
}
