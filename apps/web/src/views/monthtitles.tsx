// The calendar's month with titles (docs/ui/calendar.md): six weeks of days edge to edge, each with what is on
// it as the time grid's labels, instead of dots and the tint of what was done.

import { useLayoutEffect, useRef, useState } from "react";
import { useView } from "../session";
import { cmp } from "../domain/board";
import { day, monthDay } from "../domain/dates";
import { type Block, crossing, fit, laneSpans, spansBetween, weekBlocks } from "../domain/timegrid";
import { useCalendarShows } from "../next-filter";
import { useMarked } from "./tags";
import { useWide } from "../ui/hooks";
import { blockTint } from "../ui/tint";
import { DayNote, daySpoken, useDayShown } from "./daynote";
import { useTaskActions } from "./actions";
import { useTaskColor } from "./folder-look";
import { DayBlock, SpanBar, keyOf } from "./timegrid";
import { textScale } from "../text-scale";
import { tr } from "../i18n";

/** A title's line: `.tg-label`'s, as the system's font size makes it, and the gap above it. */
const titleLine = () => 18 * textScale() + 2;

/** The day of the month under a point: a bar drawn across days is in the first of them. */
export const dayUnder = (x: number, y: number) =>
  document.elementsFromPoint(x, y).find((e): e is HTMLElement => e instanceof HTMLElement && e.classList.contains("cal-titled"))?.dataset.day;

const ended = (b: Block) => b.look === "done" || b.look === "dropped";

/** `days`, whole weeks, `month` the one of them shown; `picked` outlined, which a tap on a day changes and
 * the arrow keys move from it (`onMove`). On a phone a day is all one tap, its titles too small to aim
 * at; on a computer a title opens its task. With `fill`, on a computer, the weeks share the height there
 * is, each day with as many titles as fit; how many more opens the day's list (`onMore`), the desktop
 * widgets' in the main window. */
export function MonthTitles({
  days,
  month,
  today,
  picked,
  now,
  fill,
  onPick,
  onMove,
  onMore,
}: {
  days: string[];
  month: number;
  today: string;
  picked: string;
  now: Date;
  fill: boolean;
  onPick(date: string): void;
  onMove(e: React.KeyboardEvent, date: string): void;
  onMore(date: string): void;
}) {
  const { board } = useView();
  const precise = useWide() || fill;
  const actions = useTaskActions();
  const noted = useDayShown();
  const color = useTaskColor();
  const shows = useCalendarShows(board);
  const blocks = weekBlocks(board, days, now, shows);
  const marked = useMarked(days[0], days[days.length - 1]);
  const grid = useRef<HTMLDivElement>(null);
  // As many lines as there is room for under a day's number, one at least: the days are as high as each
  // other. The first is another one in another month, the grid the same. With more or fewer weeks, the
  // days are measured again with one line: more might make them higher than the room they share.
  const weeks = days.length / 7;
  const [fits, setFits] = useState({ weeks, lines: 1 });
  useLayoutEffect(() => {
    if (!fill) return;
    const g = grid.current!;
    const watch = new ResizeObserver(() => {
      const day = g.firstElementChild!;
      const under = day.getBoundingClientRect().bottom - day.querySelector(".cal-titled-day")!.getBoundingClientRect().bottom;
      setFits({ weeks, lines: Math.max(1, Math.floor(under / titleLine())) });
    });
    watch.observe(g);
    return () => watch.disconnect();
  }, [fill, weeks]);
  const room = fill ? (fits.weeks === weeks ? fits.lines : 1) : precise ? 4 : 3;
  // Drawn across the days they start and are due on, a line left in each day for its own or how many more: none
  // where a day has room for that line only, which would say “+1” on each day instead.
  const barred = room > 1;
  const spans = barred ? spansBetween(board, days[0], days[days.length - 1], now, shows, true) : [];
  const { lanes, over } = laneSpans(spans, days, room - 1);
  return (
    <div ref={grid} className="cal-titles">
      {days.map((d, i) => {
        const due = blocks.get(d)!;
        // Those still to do first, ended ones after; those with a time first, as the agenda has them.
        // Of a span across days, the bar alone; a time it was done is on the day that time was due.
        const list = due
          .filter((b) => !(barred && !b.record && b.task.due && crossing(b.task.due)))
          .sort((a, b) => Number(ended(a)) - Number(ended(b)) || cmp(a.time ?? "24:00", b.time ?? "24:00"));
        const bars = lanes.get(d)!;
        const hidden = over.get(d) ?? 0;
        const left = room - bars.length;
        const { shown, merged } = hidden ? { shown: list.slice(0, left - 1), merged: list.slice(left - 1) } : fit(list, left);
        const more = merged.length + hidden;
        const classes = [Number(d.slice(5, 7)) - 1 === month ? "" : "out", d === today ? "today" : "", d === picked ? "picked" : ""].filter(Boolean);
        return (
          <div
            key={d}
            className={["cal-titled", ...classes].join(" ")}
            data-day={d}
            onClick={(e) => {
              // A title's menu and the picker it opens send their clicks here too, by React's tree.
              if (!e.currentTarget.contains(e.target as Node)) return;
              // On a bar, the day under it, which the bar may go on over from this one.
              const on = (e.target as Element).closest(".tg-span") ? (dayUnder(e.clientX, e.clientY) ?? d) : d;
              onPick(on);
              // For the arrow keys, as a tap on a day of the month without titles.
              grid.current!.querySelector<HTMLElement>(`[data-day="${on}"] .cal-titled-day`)!.focus();
            }}
          >
            <button
              type="button"
              data-date={d}
              className="cal-titled-day"
              tabIndex={d === picked ? 0 : -1}
              aria-pressed={d === picked}
              aria-current={d === today ? "date" : undefined}
              aria-label={tr("{{date}}{{notes}}，{{count}} 项", { date: monthDay(day(d)), notes: daySpoken(d, noted, marked.get(d)), count: due.length })}
              onKeyDown={(e) => onMove(e, d)}
            >
              <span className="cal-num">{Number(d.slice(8))}</span>
              <DayNote date={d} shown={noted} mark={marked.get(d)} />
            </button>
            {bars.map((p, lane) =>
              p ? (
                <SpanBar key={`${keyOf(p.span.block)} ${p.span.to}`} piece={p} now={now} actions={actions} precise={precise} tabIndex={days.slice(i, i + p.days).includes(picked) ? 0 : -1} />
              ) : (
                <span key={`lane ${lane}`} className="tg-lane" aria-hidden />
              ),
            )}
            {shown.map((b) =>
              precise ? (
                // Tab goes through the picked day's alone, the arrow keys to the others.
                <DayBlock key={keyOf(b)} block={b} now={now} actions={actions} label tabIndex={d === picked ? 0 : -1} />
              ) : (
                <span key={keyOf(b)} data-task={b.later || b.record ? undefined : b.task.id} {...blockTint(`tg-label ${b.look}${b.theirs ? " theirs" : ""}`, color(b.task))}>
                  {b.task.title}
                </span>
              ),
            )}
            {more > 0 &&
              (precise ? (
                <button type="button" className="tg-label more" tabIndex={d === picked ? 0 : -1} onClick={(e) => (e.stopPropagation(), onMore(d))}>
                  +{more}
                </button>
              ) : (
                <span className="tg-label more">+{more}</span>
              ))}
          </div>
        );
      })}
    </div>
  );
}
