// The calendar page (docs/ui/calendar.md): a month, a week or a year, what is due and done on each day,
// and the day picked listed under it.

import { ChevronLeft, ChevronRight, LetterText } from "lucide-react";
import { type ReactNode, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { useLocation, useSearchParams } from "wouter";
import { completionKey } from "../domain/apply";
import { type DoneOn, type DueOn, agenda, doneByDay, dueBetween, endedBetween, heat, lateness, overdue } from "../domain/calendar";
import { day, dueKind, formatToday, intoWeek, isoDate, monthDay, monthGrid, monthName, monthTitle, weekdayName, weekdays, weeksOf, yearTitle } from "../domain/dates";
import type { Task } from "../api/types/Task";
import { openMain } from "../desktop";
import { useKept } from "../kept";
import { useCalendarShows } from "../next-filter";
import { FilterButton } from "./filter";
import { useMarked } from "./tags";
import { useTimeGridOn } from "../prefs";
import { useView, useWeekStart } from "../session";
import { Seg, Select } from "../ui/controls";
import { Fold, FoldTitle } from "../ui/fold";
import { RootContext, Tip } from "../ui/feedback";
import { useWide } from "../ui/hooks";
import { Icon, Today } from "../ui/icons";
import { Sheet } from "../ui/Sheet";
import { useSwipeTurn } from "../ui/swipe";
import { tint } from "../ui/tint";
import { useTaskActions } from "./actions";
import { movable, useCalendarDrag } from "./calendar-drag";
import { useTaskColor } from "./folder-look";
import { DayNote, DayNotes, daySpoken, useDayShown } from "./daynote";
import { useMarks } from "./marks";
import { setGroupClosed, useClosedGroups } from "./closed-groups";
import { MonthTitles } from "./monthtitles";
import { ARROWS } from "./due";
import { opensHere, useSelection } from "./nav";
import { Occurrence, TaskRow } from "./rows";
import { TimeGrid } from "./timegrid";
import { tr } from "../i18n";

const VIEWS = ["month", "week", "year", "time"] as const;
export type CalendarView = (typeof VIEWS)[number];

const VIEW_KEY = "nexttodo.calendarView";
const TITLES_KEY = "nexttodo.monthTitles";

/** Whether the month shows the titles of what is on each day, rather than dots, as picked on this device;
 * until then on a computer. */
export function useMonthTitles(): [boolean, (on: boolean) => void] {
  const [on, keep] = useKept(TITLES_KEY);
  const wide = useWide();
  return [on === null ? wide : on === "on", (v) => keep(v ? "on" : "off")];
}

/** Which of a month, a week, a year or the time grid the calendar shows, remembered on this device
 * under `key`, the panel's apart; the week once the time grid is turned off. */
export function useCalendarView(key = VIEW_KEY): [CalendarView, (v: CalendarView) => void] {
  const [view, keep] = useKept(key);
  const grid = useTimeGridOn();
  return [view === "time" && !grid ? "week" : ((view as CalendarView | null) ?? "month"), keep];
}

function useViews(): [CalendarView, string][] {
  const grid = useTimeGridOn();
  return [["month", tr("月")], ["week", tr("周", { context: "view" })], ["year", tr("年")], ...(grid ? [["time", tr("时间轴")] satisfies [CalendarView, string]] : [])];
}

/** On a computer, the views side by side. */
export function CalendarViewSeg() {
  const [view, setView] = useCalendarView();
  return <Seg<CalendarView> label={tr("日历的视图")} items={useViews()} value={view} onChange={setView} />;
}

/** The day picked in the calendar and, in the time grid, the half hour on it picked to add to: gone once
 * the calendar shows another `view`. Today until another day is picked, also past midnight: a widget
 * stays open for days. */
export function useCalendarPick(now: Date, view: CalendarView) {
  const today = isoDate(now);
  const [chosen, setChosen] = useState<string | null>(null);
  const [slot, setSlot] = useState<{ date: string; time: string } | null>(null);
  const [writing, setWriting] = useState(0);
  if (view !== "time" && slot) setSlot(null);
  const picked = chosen ?? today;
  return {
    picked,
    // Another day picked, the half hour goes.
    at: slot?.date === picked ? slot.time : null,
    pick(date: string, time?: string) {
      setChosen(date === today ? null : date);
      setSlot(time === undefined ? null : { date, time });
    },
    /** How many times the half hour's frame was tapped: each time, the field to add takes the focus. A
     * half hour picked doesn't, which on a phone would bring up the keyboard over the grid. */
    writing,
    write: () => setWriting((n) => n + 1),
  };
}

export type CalendarPick = ReturnType<typeof useCalendarPick>;

/** Day `date` moved `by` months, weeks or years, as the view turns: the same day of the month, or the
 * last one where there is none. */
function turned(date: string, view: CalendarView, by: number): string {
  const d = day(date);
  if (view === "week" || view === "time") return isoDate(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7 * by));
  const [y, m] = view === "year" ? [d.getFullYear() + by, d.getMonth()] : [d.getFullYear(), d.getMonth() + by];
  const last = new Date(y, m + 1, 0).getDate();
  return isoDate(new Date(y, m, Math.min(d.getDate(), last)));
}

/** Keeps the phone's title row's height on its parent as `--hero`, where what sticks under it sits: it grows
 * with the system's font size and with the buttons going on a line of their own. Measured as it renders
 * too, before the time grid, new with another view, scrolls to the hour under it. */
function heroHeight(el: HTMLDivElement) {
  const keep = () => el.parentElement!.style.setProperty("--hero", `${el.getBoundingClientRect().height}px`);
  keep();
  const watch = new ResizeObserver(keep);
  watch.observe(el, { box: "border-box" });
  return () => watch.disconnect();
}

/** The calendar in `view`, which the year turns into the month of a day picked in it. Its month and the
 * buttons beside it are the page's title row: on a phone, the `hero` it draws first, with the views in a
 * menu; on a computer, in the page's `head` once there, the month written with titles filling the height. */
export function CalendarBody({
  now,
  view,
  onView,
  pick: { picked, at, pick, write },
  compact = false,
  head,
  hero = false,
}: {
  now: Date;
  view: CalendarView;
  onView(v: CalendarView): void;
  pick: CalendarPick;
  compact?: boolean;
  head?: HTMLElement | null;
  hero?: boolean;
}) {
  const { board } = useView();
  // A view and a day in it, as the “时间轴” widget and the panel link to them (`?view=time&on=2026-11-26`):
  // taken once, the link then put away.
  const [params] = useSearchParams();
  const [location, navigate] = useLocation();
  const asked = params.get("view");
  const linked = VIEWS.find((v) => v === asked);
  const on = params.get("on");
  // In the time grid, a half hour of it.
  const slot = params.get("at");
  const timeGrid = useTimeGridOn();
  const views = useViews();
  const noted = useDayShown();
  const color = useTaskColor();
  const [titled, setTitled] = useMonthTitles();
  // The panel's and the desktop widgets' month is written with titles, filling the window, as Android's
  // month widget, with no list under it: a title opens its task, and a day is picked to add to.
  const titles = view === "month" && (titled || compact);
  useEffect(() => {
    if (asked === null) return;
    if (linked) {
      // With the time grid turned off, the week it would show.
      onView(linked === "time" && !timeGrid ? "week" : linked);
      // A day there is, from a link typed in too.
      if (on && /^\d{4}-\d{2}-\d{2}$/.test(on) && isoDate(day(on)) === on) pick(on, slot && /^([01]\d|2[0-3]):[0-5]\d$/.test(slot) ? slot : undefined);
    }
    // `add` stays for the add box, which takes it once it shows.
    navigate(params.has("add") ? `${location}?add` : location, { replace: true });
  });
  const { selected, close } = useSelection();
  const wide = useWide();
  const setPicked = (date: string, time?: string) => {
    // On a phone the details cover the calendar: left open on another day, they'd be on the wrong one.
    if (!wide && selected && date !== picked) close();
    pick(date, time);
  };
  const today = isoDate(now);
  const shown = day(picked);
  const start = useWeekStart();
  const days =
    view === "week" || view === "time"
      ? Array.from({ length: 7 }, (_, i) => new Date(shown.getFullYear(), shown.getMonth(), shown.getDate() - intoWeek(shown, start) + i))
      : view === "month"
        ? monthGrid(shown.getFullYear(), shown.getMonth(), start, weeksOf(shown.getFullYear(), shown.getMonth(), start))
        : [];
  const isoDays = days.map(isoDate);
  const shows = useCalendarShows(board);
  // The year shows only what was done; the time grid finds what it shows itself.
  const due = view === "year" || view === "time" ? new Map<string, DueOn[]>() : dueBetween(board, isoDays[0], isoDays[isoDays.length - 1], shows);
  const done = view === "time" ? new Map<string, DoneOn[]>() : doneByDay(board, shows.task);
  const marked = useMarked(isoDays[0] ?? today, isoDays[isoDays.length - 1] ?? today);
  const turn = (by: number) => setPicked(turned(picked, view, by));
  // Where today is, and picked; the year shows no day picked.
  const current = view === "year" ? picked.slice(0, 4) === today.slice(0, 4) : picked === today;
  // The arrow keys move the day picked, which takes the focus, to another month, week or year too.
  const { el: grid, step, handlers } = useSwipeTurn(turn);
  // A task dragged to another day (docs/ui/drag.md).
  const page = useRef<HTMLDivElement>(null);
  const { reschedule, resize } = useTaskActions();
  useCalendarDrag(page, {
    can(id) {
      const t = board.task(id);
      return t && movable(board, t) ? t : undefined;
    },
    turn: (by) => step(by, (by * grid.current!.offsetWidth) / 4),
    drop: reschedule,
    resize,
  });
  const focus = (date: string) => grid.current!.querySelector<HTMLElement>(`[data-date="${date}"]`)!.focus();
  const move = (e: React.KeyboardEvent, from: Date) => {
    const by = ARROWS.get(e.key);
    if (by === undefined) return;
    e.preventDefault();
    const to = isoDate(new Date(from.getFullYear(), from.getMonth(), from.getDate() + by));
    flushSync(() => setPicked(to));
    focus(to);
  };
  // The day's list under the month, drawn first: how far it scrolls depends on how long it is. The
  // panel's month, filling it, has the list over it.
  const [over, setOver] = useState<string | null>(null);
  const root = useContext(RootContext);
  const showDay = (date: string) => {
    if (!opensHere()) return void openMain(`/calendar?view=month&on=${date}`);
    flushSync(() => setPicked(date));
    if (compact) setOver(date);
    else page.current!.querySelector(".cal-day")!.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  // Another view, in the same scroll as the one before, which may have been far down (the time grid
  // opens at an hour), starts with its month and arrows in sight: by where they start, as they may
  // stay on top.
  const top = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (view !== "time") top.current!.scrollIntoView({ block: "nearest" });
  }, [view]);
  const headed = hero || head !== undefined;
  const tall = headed && wide;
  const stretch = titles && tall;
  // Swiped with the days above it; under a month filling the window, out of the height it fills.
  const dayList = (date: string) => (
    <DayList date={date} now={now} overdue={date === today ? overdue(board, today, shows.task) : []} due={due.get(date) ?? []} ended={endedBetween(board, date, date, shows).get(date) ?? []} done={shows.ended ? (done.get(date) ?? []) : []} />
  );
  const list = ((view === "month" && !compact) || view === "week") && dayList(picked);
  const classes = ["cal-page", view === "time" ? "time" : titles && "titles", titles && compact && "fill", stretch && "stretch", headed && "headed"].filter(Boolean).join(" ");
  // The month is the page's title where the page has no other.
  const Month = headed ? "h1" : "span";
  const bar = (
    <div className="cal-bar">
      <Month aria-live="polite">{view === "year" ? yearTitle(shown.getFullYear()) : monthTitle(shown.getFullYear(), shown.getMonth())}</Month>
      <div className="cal-tools">
        {/* On a phone, where the title row is short of room, and text grows with the system's font size. */}
        {!hero ? (
          <button type="button" className="text-btn go-today" disabled={current} onClick={() => setPicked(today)}>
            {tr("今天")}
          </button>
        ) : (
          <Tip label={tr("今天")}>
            <button type="button" className="icon-btn sm go-today" disabled={current} onClick={() => setPicked(today)}>
              <Icon of={Today} size={18} />
            </button>
          </Tip>
        )}
        {headed && <FilterButton page="calendar" bare={!wide} small />}
        {view === "month" && !compact && (
          <Tip label={tr("显示标题")}>
            <button type="button" className="icon-btn sm" aria-pressed={titled} onClick={() => setTitled(!titled)}>
              <Icon of={LetterText} size={18} />
            </button>
          </Tip>
        )}
        <Tip label={view === "year" ? tr("上一年") : view === "month" ? tr("上个月") : tr("上一周")}>
          <button type="button" className="icon-btn sm turn" onClick={() => step(-1, -grid.current!.offsetWidth / 4)}>
            <Icon of={ChevronLeft} size={18} />
          </button>
        </Tip>
        <Tip label={view === "year" ? tr("下一年") : view === "month" ? tr("下个月") : tr("下一周")}>
          <button type="button" className="icon-btn sm turn" onClick={() => step(1, grid.current!.offsetWidth / 4)}>
            <Icon of={ChevronRight} size={18} />
          </button>
        </Tip>
        {hero && <Select look="text" label={tr("日历的视图")} items={views} value={view} onChange={onView} />}
      </div>
    </div>
  );
  return (
    <>
      {hero && (
        <div ref={(el: HTMLDivElement) => heroHeight(el)} className="hero cal-hero">
          {bar}
        </div>
      )}
      <div ref={page} className={classes}>
        <div ref={top} className="cal-top" />
        {!headed ? bar : head && createPortal(bar, head)}
        <div ref={grid} className="cal-swipe" {...handlers}>
          {view === "year" ? (
            <Year
              year={shown.getFullYear()}
              today={today}
              picked={picked}
              done={done}
              onMove={move}
              onPick={(d) => {
                flushSync(() => {
                  setPicked(d);
                  onView("month");
                });
                focus(d);
              }}
            />
          ) : view === "time" ? (
            <TimeGrid days={isoDays} today={today} picked={picked} at={at} now={now} onPick={setPicked} onWrite={write} />
          ) : titles ? (
            <>
              <div className="cal-week" aria-hidden>
                {[...weekdays(start)].map((w) => (
                  <span key={w}>{w}</span>
                ))}
              </div>
              <MonthTitles days={isoDays} month={shown.getMonth()} today={today} picked={picked} now={now} fill={compact || tall} onPick={setPicked} onMove={(e, d) => move(e, day(d))} onMore={showDay} />
            </>
          ) : (
            <>
              <div className="cal-week" aria-hidden>
                {[...weekdays(start)].map((w) => (
                  <span key={w}>{w}</span>
                ))}
              </div>
              <div className="cal-grid">
                {days.map((d, i) => {
                  const iso = isoDays[i];
                  const dots = due.get(iso) ?? [];
                  const n = done.get(iso)?.length ?? 0;
                  // The other months' days, in their faint colour, aren't tinted: on a tint it would be hard to read.
                  const out = view === "month" && d.getMonth() !== shown.getMonth();
                  return (
                    <button
                      key={iso}
                      type="button"
                      data-date={iso}
                      data-day={iso}
                      className={out ? "out" : undefined}
                      tabIndex={iso === picked ? 0 : -1}
                      aria-pressed={iso === picked}
                      aria-current={iso === today ? "date" : undefined}
                      aria-label={tr("{{date}}{{notes}}，{{count}} 项截止{{done}}", { date: monthDay(d), notes: daySpoken(iso, noted, marked.get(iso)), count: dots.length, done: n ? tr("，完成 {{count}} 项", { count: n }) : "" })}
                      onClick={() => setPicked(iso)}
                      onKeyDown={(e) => move(e, d)}
                    >
                      <span className={n && !out ? `heat-${heat(n)}` : undefined}>
                        <span className="cal-num">{d.getDate()}</span>
                        <DayNote date={iso} shown={noted} mark={marked.get(iso)} />
                        <span className="cal-dots">
                          {dots.slice(0, 3).map((o, j) =>
                            !o.later && dueKind(o.task.due!, now) === "overdue" ? (
                              <i key={j} className={board.mine(o.task) ? "overdue" : "overdue theirs"} />
                            ) : (
                              <i key={j} {...tint(board.mine(o.task) ? "" : "theirs", color(o.task))} />
                            ),
                          )}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
          {!stretch && list}
        </div>
        {stretch && list}
      </div>
      {/* Out of the panel's scroll, as its details are. */}
      {over !== null &&
        root &&
        createPortal(
          <Sheet label={formatToday(day(over))} full onClose={() => setOver(null)}>
            {dayList(over)}
          </Sheet>,
          root,
        )}
    </>
  );
}

export function AgendaBody({ now }: { now: Date }) {
  const { board } = useView();
  const shows = useCalendarShows(board);
  const actions = useTaskActions();
  const { linger, leaving } = useMarks();
  const { overdue: late, days } = agenda(board, board.now.today, 7, shows);
  const today = day(board.now.today);
  const dateIn = (n: number) => isoDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() + n));
  const tomorrow = dateIn(1);
  const last = dateIn(6);
  const groups = new Map(days);
  for (const id of linger.keys()) {
    const task = board.task(id);
    if (!task?.due || task.done_at === null || !shows.task(task)) continue;
    const { date } = task.due;
    if (date < board.now.today) late.push(task);
    else if (date <= last) groups.set(date, [...(groups.get(date) ?? []), { task, later: false, due: date }]);
  }
  const shown = [...groups].filter(([, due]) => due.length > 0).sort(([a], [b]) => a.localeCompare(b));
  if (!late.length && !shown.length) return <p className="empty">{tr("这 7 天内无截止的事项")}</p>;
  const row = (task: Task) => <TaskRow key={task.id} task={task} board={board} now={now} path theirs={!board.mine(task)} dueTimeOnly leaving={task.done_at !== null && leaving.has(task.id)} selected={false} actions={actions} />;
  return (
    <>
      {late.length > 0 && (
        <section>
          <Overdue count={late.length}>{board.byDue(late).map(row)}</Overdue>
        </section>
      )}
      {shown.map(([date, due]) => {
        const d = day(date);
        const heading = date === board.now.today ? tr("今天") : date === tomorrow ? tr("明天") : tr("{{weekday}} {{date}}", { weekday: weekdayName(d), date: monthDay(d) });
        const order = new Map(board.sort(due.map(({ task }) => task)).map((task, i) => [task.id, i]));
        const time = (o: DueOn) => o.task.due?.time ?? "24:00";
        due.sort((a, b) => time(a).localeCompare(time(b)) || order.get(a.task.id)! - order.get(b.task.id)!);
        return (
          <section key={date}>
            <h2 className="group-title day">{heading}</h2>
            <div className="group tasks">
              {due.map(({ task, later }) =>
                later ? <Occurrence path key={`later ${task.id}`} task={task} meta={tr("之后的一次")} time={task.due?.time} onOpen={() => actions.open(task)} /> : row(task),
              )}
            </div>
          </section>
        );
      })}
    </>
  );
}

/** A year of days, tinted by what was done on them; a day picked opens its month. Tab comes to the
 * day picked, which the arrow keys move. */
function Year(p: {
  year: number;
  today: string;
  picked: string;
  done: Map<string, DoneOn[]>;
  onMove(e: React.KeyboardEvent, from: Date): void;
  onPick(day: string): void;
}) {
  const { year, today, picked, done, onMove, onPick } = p;
  const start = useWeekStart();
  return (
    <div className="cal-year">
      {Array.from({ length: 12 }, (_, m) => {
        const first = new Date(year, m, 1);
        const length = new Date(year, m + 1, 0).getDate();
        return (
          <section key={m} className="cal-mini">
            <h3>{monthName(m)}</h3>
            <div style={{ "--skip": intoWeek(first, start) }}>
              {Array.from({ length }, (_, i) => {
                const iso = isoDate(new Date(year, m, i + 1));
                const n = done.get(iso)?.length ?? 0;
                return (
                  <button
                    key={iso}
                    type="button"
                    data-date={iso}
                    className={n ? `heat-${heat(n)}` : undefined}
                    tabIndex={iso === picked ? 0 : -1}
                    aria-current={iso === today ? "date" : undefined}
                    aria-label={`${monthDay(new Date(year, m, i + 1))}${n ? tr("，完成 {{count}} 项", { count: n }) : ""}`}
                    title={`${monthDay(new Date(year, m, i + 1))}${n ? tr(" · 完成 {{count}} 项", { count: n }) : ""}`}
                    onClick={() => onPick(iso)}
                    onKeyDown={(e) => onMove(e, new Date(year, m, i + 1))}
                  />
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}

/** The `count` overdue ones before the rest, folded away and back as “接下来”'s groups are: in the day's list
 * and the agenda alike, as on this device. */
function Overdue({ count, as, children }: { count: number; as?: "h3"; children: ReactNode }) {
  const { board } = useView();
  const open = !useClosedGroups(board.me).has("calendar-overdue");
  return (
    <>
      <FoldTitle as={as} label={tr("已逾期")} className="overdue" open={open} count={tr("{{count}} 项", { count })} onToggle={() => setGroupClosed(board.me, "calendar-overdue", open)} />
      <Fold open={open}>
        <div className="group tasks">{children}</div>
      </Fold>
    </>
  );
}

/** What is due and done on `date`, and for today, what is `overdue`; given up, what was `dropped`
 * though due then. */
function DayList({ date, now, overdue, due, ended, done }: { date: string; now: Date; overdue: Task[]; due: DueOn[]; ended: DoneOn[]; done: DoneOn[] }) {
  const { board } = useView();
  const { selected } = useSelection();
  const actions = useTaskActions();
  const shown = useDayShown();
  // What was done that day and due then is with what is due, as in the grid (docs/design.md#日历).
  const key = ({ task, record }: DoneOn) => (record ? `record ${completionKey(record)}` : task.id);
  const listed = new Set(ended.map(key));
  const doneThen = done.filter((d) => !listed.has(key(d)));
  const row = (d: DoneOn) =>
    d.record ? (
      <Occurrence path key={key(d)} done task={d.task} meta={tr("完成一次 · {{v1}}", { v1: lateness(d.record) })} onOpen={() => actions.open(d.task)} />
    ) : (
      <TaskRow key={key(d)} task={d.task} board={board} now={now} path theirs={!board.mine(d.task)} selected={selected === d.task.id} actions={actions} />
    );
  return (
    <section className="cal-day">
      <h2 className="cal-date">
        {formatToday(day(date))}
        <DayNotes date={date} shown={shown} />
      </h2>
      {!overdue.length && !due.length && !ended.length && !doneThen.length && <p className="empty">{tr("这天无事项")}</p>}
      {overdue.length > 0 && (
        <Overdue count={overdue.length} as="h3">
          {overdue.map((task) => (
            <TaskRow key={task.id} task={task} board={board} now={now} path theirs={!board.mine(task)} selected={selected === task.id} actions={actions} />
          ))}
        </Overdue>
      )}
      {due.length + ended.length > 0 && (
        <>
          <h3 className="group-title">{tr("日程")}</h3>
          <div className="group tasks" data-on={date}>
            {due.map(({ task, later }) =>
              later ? (
                <Occurrence path key={`later ${task.id}`} task={task} meta={tr("之后的一次")} onOpen={() => actions.open(task)} />
              ) : (
                <TaskRow key={task.id} task={task} board={board} now={now} path theirs={!board.mine(task)} selected={selected === task.id} actions={actions} />
              ),
            )}
            {ended.map(row)}
          </div>
        </>
      )}
      {doneThen.length > 0 && (
        <>
          <h3 className="group-title">{tr("完成")}</h3>
          <div className="group tasks">
            {doneThen.map(row)}
          </div>
        </>
      )}
    </section>
  );
}
