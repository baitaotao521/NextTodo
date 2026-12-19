// What follows a task in “接下来”, unfolded under its row (docs/ui/next.md#接下来里的后续).

import { useState } from "react";
import { flushSync } from "react-dom";
import type { Task } from "../api/types/Task";
import type { TaskId } from "../api/types/TaskId";
import type { Board } from "../domain/board";
import { dueAfterLabel, dueLabel, startLabel, upperFirst } from "../domain/dates";
import { plainRail, type RailRow, railLayout } from "../domain/rail";
import { useKept } from "../kept";
import { useCountdown } from "../session";
import { useWideWindow } from "../ui/hooks";
import { tint } from "../ui/tint";
import { useTaskColor } from "./folder-look";
import { MAX_LANES, type RowActions, dueClass } from "./rows";
import { tr } from "../i18n";
import { textScale } from "../text-scale";

/** How many are listed before “还有 N 项”. */
const MOST = 8;

/** Whether a chain in “接下来” goes on through `a`: not a paused one, which waits for nothing, nor one in a plugin's
 * folder that leaves it out of “接下来” (docs/design/plugins/folders.md). */
export const goesOn = (board: Board) => (a: Task) => !a.paused && board.shows(a.folder_id, "next");
const ITEM = 40;

/** How many unfolded tasks are kept. Ended ones stay, so that undoing or reopening one brings it back
 * unfolded, until this many others were unfolded since. */
const KEPT = 50;

const parse = (saved: string | null): TaskId[] => (saved ? JSON.parse(saved) : []);

/** Which tasks have what follows them unfolded, kept on this device for each user. */
export function useChains(board: Board) {
  const key = `nexttodo.openChains:${board.me}`;
  const [kept, keep] = useKept(key);
  const toggle = (t: Task) => {
    // As kept now: another window may have changed it since this one drew.
    const was = parse(localStorage.getItem(key));
    const rest = was.filter((id) => id !== t.id);
    keep(JSON.stringify(rest.length < was.length ? rest : [...rest, t.id].slice(-KEPT)));
  };
  return { open: new Set(parse(kept)), toggle };
}

/** The open tasks after `task`, not past a paused one, the rail going on from its circle in the row above; `off` while tasks are
 * being chosen, which these are not among. */
export function Chain({ task: t, board, now, selected, actions, off }: { task: Task; board: Board; now: Date; selected: TaskId | null; actions: RowActions; off: boolean }) {
  const [all, setAll] = useState(false);
  const wide = useWideWindow();
  const color = useTaskColor();
  const countdown = useCountdown();
  const after = board.order([t, ...board.openAfter(t, goesOn(board))], () => false).slice(1);
  const shown = all ? after : after.slice(0, MOST);
  // The task's own row is above; its lines leave from the top, bending within the first item's height.
  const item = ITEM * textScale();
  const row = (i: number): RailRow =>
    i === 0 ? { top: 0, mid: 0, bottom: 12, clear: 0 } : { top: (i - 1) * item, mid: (i - 0.5) * item, bottom: i * item, clear: 8 };
  const layout = railLayout([t, ...shown], board, MAX_LANES[wide ? "wide" : "narrow"], row);
  const rail = layout ?? { ...plainRail, x: () => plainRail.x };
  const chained = new Set(after.map((a) => a.id));
  const unlocks = new Set(board.unlocks(t).map((a) => a.id));
  const note = (a: Task) => {
    if (unlocks.has(a.id)) return <span className="chain-note m-unlock">{tr("完成后可做")}</span>;
    const others = board.before(a).filter((p) => p.id !== t.id && !chained.has(p.id) && board.holdsUp(p));
    if (others.length) return <span className="chain-note">{tr("另需{{tasks}}", { tasks: others.length === 1 ? tr("“{{title}}”", { title: others[0].title }) : tr(" {{count}} 项", { count: others.length }) })}</span>;
    if (board.notStarted(a)) return <span className="chain-note">{upperFirst(startLabel(a.start!, a.start_time, now))}</span>;
    if (a.due) return <span className={`chain-note ${dueClass(a, now)}`}>{upperFirst(dueLabel(a.due, now, countdown(a)))}</span>;
    if (a.due_after) return <span className="chain-note">{dueAfterLabel(a.due_after)}</span>;
    return null;
  };
  return (
    <div className="chain" inert={off} style={{ "--gutter": `${rail.gutter}px` }}>
      <svg className="rail" width={rail.gutter} height={shown.length * item}>
        {layout ? (
          layout.paths.map((p) => <path key={p.key} d={p.d} className={p.live ? "live" : undefined} />)
        ) : (
          // Without the lines, still on from the row, ready as all in “接下来” are, to the first, which
          // always follows it directly.
          <path d={`M${plainRail.x} 0 V${item / 2}`} className="live" />
        )}
        {shown.map((a, i) => (
          <circle key={a.id} cx={rail.x(a)} cy={(i + 0.5) * item} r={6} {...tint(board.status(a), color(a))} />
        ))}
      </svg>
      {shown.map((a) => (
        <button key={a.id} type="button" className={`chain-item ${board.status(a)}${selected === a.id ? " selected" : ""}`} onClick={() => actions.open(a)}>
          <span className="chain-title">{a.title}</span>
          {note(a)}
        </button>
      ))}
      {shown.length < after.length && (
        <button
          type="button"
          className="chain-more"
          onClick={(e) => {
            const list = e.currentTarget.parentElement!;
            flushSync(() => setAll(true));
            // The button is gone: on to the first of those it brought.
            list.querySelectorAll<HTMLElement>(".chain-item")[MOST].focus();
          }}
        >
          {tr("另有 {{count}} 项", { count: after.length - shown.length })}
        </button>
      )}
    </div>
  );
}
