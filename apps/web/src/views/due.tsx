// The dialog of a task's dates and reminders: its due date, how it repeats, its start, each with a month to
// pick the day in and a row for the time; and those parts that other panels use too.

import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, ChevronsUpDown } from "lucide-react";
import { Popover } from "radix-ui";
import { type ReactNode, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Region } from "../api/types/Region";
import type { Remind } from "../api/types/Remind";
import type { RemindAt } from "../api/types/RemindAt";
import type { Repeat } from "../api/types/Repeat";
import type { Task } from "../api/types/Task";
import type { RepeatFrom } from "../api/types/RepeatFrom";
import type { RepeatUnit } from "../api/types/RepeatUnit";
import { day, follow, formatDue, inOrder, isoDate, minutesOf, monthDay, monthGrid, monthName, monthTitle, nextFive, nthWeekdayCircle, nthWeekdayLong, parseTime, startInOrder, startLabel, timeAt, upperFirst, weekdays, yearTitle } from "../domain/dates";
import { dueAfterOn, type TaskFields } from "../domain/apply";
import type { Timing } from "../domain/reminders";
import { dayName, lunarDate, lunarText } from "../domain/lunar";
import { WORKDAYS, daysBefore, firstPicked, legalLabel, nextDue, plus, repeatLabel, usual } from "../domain/repeat";
import { dueDefaults, fromDefaults, startDefaults } from "../remind-settings";
import { useBuiltIn, useView, useWeekStart } from "../session";
import { useBack } from "../ui/back";
import { Seg, Select, Stepper, Switch } from "../ui/controls";
import { Fold } from "../ui/fold";
import { Modal, RootContext, SafeAreaContext, Tip, useFeedback } from "../ui/feedback";
import { useNow } from "../ui/hooks";
import { useReveal } from "../ui/reveal";
import { Icon } from "../ui/icons";
import { composing } from "../ui/keys";
import { useSwipeTurn } from "../ui/swipe";
import { DayNote, daySpoken, useDayShown, useMarkedRegion } from "./daynote";
import { Reminders } from "./remind";
import { tr } from "../i18n";

/** The units of a repeat every `n` of them. */
const units = (n: number): [RepeatUnit, string][] => [
  ["day", tr("天", { count: n })],
  ["week", tr("周", { count: n })],
  ["month", tr("个月", { count: n })],
];

/** Whether two repeats go by the same rule, wherever this time was moved. */
const sameRule = (a: Repeat, b: Repeat) =>
  a.every === b.every &&
  a.unit === b.unit &&
  a.from === b.from &&
  a.days?.join() === b.days?.join() &&
  !a.lunar === !b.lunar &&
  !a.legal === !b.legal &&
  a.region === b.region &&
  a.until === b.until;

/** Whether what the dialog makes is what the task has, whatever order its fields were written in. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
  return Object.keys(x).length === Object.keys(y).length && Object.keys(x).every((k) => same(x[k], y[k]));
}

/** As the dialog writes a due: with no reminders, no list of them. */
function listless<T extends { reminders?: Remind[] }>(d: T | null | undefined) {
  if (!d?.reminders || d.reminders.length) return d;
  const { reminders: _, ...rest } = d;
  return rest;
}

const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];
const monthOf = (d: Date) => ({ year: d.getFullYear(), month: d.getMonth() });
/** How many days each arrow key moves a calendar's day by. */
export const ARROWS = new Map([
  ["ArrowLeft", -1],
  ["ArrowRight", 1],
  ["ArrowUp", -7],
  ["ArrowDown", 7],
]);

/** The longest a start is counted back from the due date. */
const MAX_AHEAD = 365;
/** Whether a start on `start` is counted back from a due date on `due`: not after it, nor further back than that goes. */
const countsBack = (start: string, due: string) => daysBefore(start, due) >= 0 && daysBefore(start, due) <= MAX_AHEAD;

/** The sides of the dialog of dates and reminders: the due date, the start of the span, and when it can be done from. */
export type DatesTab = "due" | "from" | "start";

/** A task's reminders of each kind, as the dialog has them. */
type Reminding = { due: Remind[]; from: Remind[]; start: Remind[]; at: RemindAt[] };

/** Where a start set anew is, as days before the due date and the time: an hour before a due `time`, the day
 * before a due date without one. */
function freshFrom(time: string): [number, string] {
  if (!time) return [1, ""];
  const m = minutesOf(time) - 60;
  return m < 0 ? [1, timeAt(m + 1440)] : [0, timeAt(m)];
}

/** The dialog setting a task's due date and how it repeats, the start of its span, when it can be done from
 * and its reminders together, open on `tab` (docs/ui/dialogs.md). `task` is the task as it is, or as it is being `adding`, from an add box:
 * opened on a calendar's day and time, the due starts there. With `prereqs` the due date may count from
 * when they are done (docs/design/dates.md#前置完成后的截止); a task `endedAs` “已完成” or “已放弃”
 * doesn't repeat. The start of the span is so many days before the due date, moving with it
 * (docs/design/dates.md#时段); when it can be done from is picked, or counted back from the due date, as a
 * repeating task's opens (docs/design/dates.md#可做时间). A side not set is set by picking a day; set, or timed, or cleared, the
 * reminders by it follow it (docs/design/dates.md#提醒). `onSave` is given what changed; adding, the due
 * always, for the draft to keep what the dialog showed. */
export function DatesEditor(props: {
  task: Timing & Pick<Task, "unlocked_on">;
  tab: DatesTab;
  prereqs: boolean;
  endedAs: string | null;
  adding?: { day?: string; time?: string };
  onSave(fields: TaskFields): void;
  onClose(): void;
}) {
  const now = useNow();
  const { board } = useView();
  const { choose } = useFeedback();
  // As it opened: what changes elsewhere meanwhile, to the task, its prerequisites or its being done, is
  // left as it is.
  const [{ task: t, tab: opened, prereqs, endedAs, adding }] = useState(props);
  const { onSave, onClose } = props;
  const [tab, setTab] = useState(opened);
  const timing = t.due_after ?? t.due;
  const given = { due: dueDefaults(board), from: fromDefaults(board), start: startDefaults(board) };

  const [dueOn, setDueOn] = useState(timing !== null || opened === "due");
  const [date, setDate] = useState(() => {
    const today = isoDate(new Date());
    return t.due?.date ?? adding?.day ?? (t.start && t.start > today ? t.start : today);
  });
  const [after, setAfter] = useState(t.due_after !== undefined);
  const [afterDays, setAfterDays] = useState(t.due_after?.days ?? 7);
  // The calendar's time for one being added only while it has no due: one set without a time keeps none.
  const [time, setTime] = useState(timing ? (timing.time ?? "") : (adding?.time ?? ""));
  const was = t.due?.repeat;
  // One of the units, every one of them; a year, every 12 months; or every so many of a unit.
  const [kind, setKind] = useState<RepeatUnit | "year" | "custom" | "off">(
    !was ? "off" : was.every === 1 ? was.unit : was.every === 12 && was.unit === "month" && (!was.days || was.lunar) ? "year" : "custom",
  );
  const [every, setEvery] = useState(was?.every ?? 2);
  const [unit, setUnit] = useState<RepeatUnit>(was?.unit ?? "day");
  const [from, setFrom] = useState<RepeatFrom>(was?.from ?? "due");
  // A weekly repeat's days of the week, or a monthly one's of the month; null for a plain one, on the
  // due date's day whichever it is moved to. One by the lunar calendar has them always, by default the
  // due date's lunar day.
  const [days, setDays] = useState(was?.days ?? null);
  const [lunar, setLunar] = useState(was?.lunar ?? false);
  // Every statutory working day: weekly, Monday to Friday, by the days off of a region, the one the task
  // has, or once it is picked, the one the settings have (docs/design/repeat.md#其他地区).
  const [legal, setLegal] = useState<Region | null>(was?.legal ? (was.region ?? "CN") : null);
  // The last day it falls on, or none: on and on.
  const [until, setUntil] = useState(was?.until ?? null);
  const on = kind === "custom" ? unit : kind;
  const monthly = on === "month" || on === "year";
  // What a rule picked adds under the repeat, brought into sight.
  // From the repeat's row, just above its settings.
  const [settings, reveal] = useReveal<HTMLDivElement>((fold) => fold.previousElementSibling);
  const lunarDay = lunarDate(date);
  const dayOf = (d: string) => (lunar ? (lunarDate(d)?.day ?? 1) : on === "week" ? ((day(d).getDay() + 6) % 7) + 1 : day(d).getDate());
  const picked = lunar ? (days ?? [dayOf(date)]) : (on === "week" || on === "month") && days ? days : undefined;
  const repeat: Repeat | null =
    kind === "off"
      ? null
      : {
          ...(kind === "custom" ? { every, unit } : kind === "year" ? { every: 12, unit: "month" } : { every: 1, unit: kind }),
          from,
          ...(picked && { days: picked }),
          ...(lunar && { lunar }),
          ...(legal && { legal: true, ...(legal !== "CN" && { region: legal }) }),
          ...(until && { until }),
        };
  // The day the repeat goes by: the one this time was moved from, while the date and the rule are as they were.
  const ruled = t.due && was && repeat && date === t.due.date && sameRule(repeat, was) ? usual(t.due) : date;
  const shownDays = days ?? [dayOf(ruled)];
  const pick = (picked: number[], weekly: boolean) => {
    setDays(picked);
    setDate(firstPicked(date, weekly, picked) ?? date);
  };
  // Days picked are a menu item of their own, named by them as 每个工作日 is: picking any other item is
  // then a change, all the menu reports, and starts over without them.
  const workdays = repeat?.every === 1 && repeat.unit === "week" && repeat.days?.join() === WORKDAYS.join();
  const named = repeat?.days && !workdays ? repeatLabel(repeat, ruled) : null;
  const menu = legal ? "legal" : workdays ? "workdays" : named ? "days" : kind;
  // Offered where the days off are marked, or kept as the task has it (docs/design/repeat.md#节日和放假).
  const marked = useMarkedRegion();
  const legalRegion = legal ?? marked;
  // Likewise by the lunar calendar (docs/design/plugins.md#内置插件).
  const lunarOffered = useBuiltIn("lunar") || !!was?.lunar;

  const [startOn, setStartOn] = useState(t.start !== null || opened === "start");
  // Picked on the calendar, or counting back from the due date, as a repeating task's opens unless it is
  // further back than that counts. Either way the start is a day: the due date moved, it stays.
  const [back, setBack] = useState(!!t.due?.repeat && !t.due_after && (t.start !== null || opened === "start"));
  const [startDate, setStartDate] = useState(() => {
    const today = isoDate(new Date());
    return t.start ?? (t.due && !t.due_after && (back || t.due.date < today) ? t.due.date : today);
  });
  const [startTime, setStartTime] = useState(t.start_time ?? "");
  // The due date set here, on a day: the start of the span is before it, when it can be done from is not
  // after it, and may count back from it.
  const bound = dueOn && !after ? date : null;
  const backFrom = back && bound !== null && countsBack(startDate, bound) ? bound : null;

  const [fromOn, setFromOn] = useState(!!t.due?.from || (opened === "from" && !!t.due && !t.due_after));
  // Days before the due date, the due date moved, the start moves with it.
  const [fromDays, setFromDays] = useState(() => (t.due?.from ? daysBefore(t.due.from.date, t.due.date) : freshFrom(time)[0]));
  const [fromTime, setFromTime] = useState(() => t.due?.from?.time ?? (fromOn ? freshFrom(time)[1] : ""));
  const fromDate = plus(date, -fromDays);

  const [reminding, setReminding] = useState((): Reminding => {
    const at = t.remind_at ?? [];
    const had = t.due?.from?.reminders ?? [];
    // The side opened on, not set, is set as it opens, with the reminders by it.
    const due = timing ? (timing.reminders ?? []) : opened === "due" ? inOrder(follow([], null, !!time, given.due, (t.start_reminders?.length ?? 0) + at.length), time || undefined) : [];
    const start = t.start || opened !== "start" ? (t.start_reminders ?? []) : startInOrder(follow([], null, false, given.start, due.length + had.length + at.length));
    const from = t.due?.from || !fromOn ? had : inOrder(follow([], null, !!fromTime, given.from, due.length + start.length + at.length), fromTime || undefined);
    return { due, from, start, at };
  });
  /** Sets the start of the span on or off, at time `to` or none, the reminders by it following. */
  const fromAt = (set: boolean, to: string) => {
    setReminding((r) => ({ ...r, from: inOrder(follow(r.from, fromOn ? !!fromTime : null, set ? !!to : null, given.from, r.due.length + r.start.length + r.at.length), to || undefined) }));
    setFromOn(set);
    setFromTime(to);
  };
  /** Likewise the due date, the start of the span following as docs/design/dates.md#时段 says: a time only
   * changed, it stays; one given, it starts at the same; taken away, one on the day goes, one before loses its own. */
  const dueAt = (set: boolean, to: string) => {
    setReminding((r) => ({ ...r, due: inOrder(follow(r.due, dueOn ? !!time : null, set ? !!to : null, given.due, r.from.length + r.start.length + r.at.length), to || undefined) }));
    setDueOn(set);
    setTime(to);
    if (fromOn && !!to !== !!time) fromAt(!!to || fromDays > 0, to);
  };
  /** Likewise when it can be done from. */
  const startAt = (set: boolean, to: string) => {
    setReminding((r) => ({ ...r, start: startInOrder(follow(r.start, startOn ? !!startTime : null, set ? !!to : null, given.start, r.due.length + r.from.length + r.at.length)) }));
    setStartOn(set);
    setStartTime(to);
  };
  const span = fromOn && bound !== null ? { date: fromDate, ...(fromTime && { time: fromTime }), reminders: reminding.from } : null;
  const timed = { ...(time && { time }), reminders: reminding.due };
  // Counting from the prerequisites' being done, the day it falls on once they are.
  const settled = after && t.unlocked_on ? dueAfterOn(t.unlocked_on, startOn ? startDate : null, afterDays) : null;
  const draft: Timing = {
    due: !dueOn ? null : !after ? { date, ...timed, ...(span && { from: span }) } : settled ? { date: settled, ...timed } : null,
    ...(dueOn && after && { due_after: { days: afterDays, ...timed } }),
    start: startOn ? startDate : null,
    ...(startOn && startTime && { start_time: startTime }),
    start_reminders: reminding.start,
    remind_at: reminding.at,
  };
  const reminders = (
    <Reminders
      task={draft}
      now={now}
      update={(f) =>
        setReminding((r) => ({
          due: f.due !== undefined ? (f.due?.reminders ?? []) : f.due_after !== undefined ? (f.due_after?.reminders ?? []) : r.due,
          from: f.due !== undefined ? (f.due?.from?.reminders ?? []) : r.from,
          start: f.start_reminders ?? r.start,
          at: f.remind_at ?? r.at,
        }))
      }
    />
  );

  // Said once saving is tried, until it is put right.
  const [tried, setTried] = useState(false);
  /** What keeps the dates from being saved with the due date, the start of the span and when it can be done
   * from, set or not, and the side to say it on. */
  const problem = (due: boolean, from: boolean, start: boolean): [DatesTab, string] | null => {
    if (due && !after && repeat?.until && repeat.until < date) return ["due", tr("重复到不能早于截止")];
    if (due && !after && lunar && !lunarDay) return ["due", tr("按农历重复的截止日期应在 1900 年 1 月 31 日到 2101 年 1 月 28 日之间")];
    if (due && from && fromDays === 0 && fromTime >= time) return tab === "due" ? ["due", tr("截止不能早于开始")] : ["from", tr("开始要早于截止")];
    // When it can be done from after the due date: on a later day, or the same at a later time.
    const sameDay = after ? afterDays === 0 : date === startDate;
    if (due && start && ((bound !== null && startDate > bound) || (sameDay && time && startTime && startTime > time))) {
      return tab === "due" ? ["due", tr("截止不能早于可做时间")] : ["start", tr("可做时间不能晚于截止")];
    }
    return null;
  };
  const wrong = problem(dueOn, span !== null, startOn);
  // The repeat as it is to be saved: the same as before, moved to another day this time only, should
  // that be asked for (docs/design/repeat.md#重复); null when not answered.
  const moving = async (r: Repeat): Promise<Repeat | null> => {
    const due = t.due;
    if (adding || !due || !was || r.from !== "due" || !sameRule(r, was)) return r;
    if (date === due.date) return was.moved_from ? { ...r, moved_from: was.moved_from } : r;
    const from = usual(due);
    const once = from === date ? r : { ...r, moved_from: from };
    const today = isoDate(new Date());
    const [onceNext, allNext] = [nextDue(once, date, today), nextDue(r, date, today)];
    if (onceNext === allNext) return r;
    const then = (next: string | null) => (next ? tr("下一次在{{v1}}", { v1: formatDue({ date: next }, now) }) : tr("这是最后一次"));
    const chosen = await choose({
      title: tr("仅修改本次？"),
      body: tr("仅修改本次，{{v1}}；修改本次及以后，{{v2}}。", { v1: then(onceNext), v2: then(allNext) }),
      options: [tr("仅修改本次"), tr("修改本次及以后")],
    });
    return chosen === null ? null : chosen === 0 ? once : r;
  };
  /** Saves what is set, but for the side `clear`, cleared: the due date with the start of its span. */
  const save = async (clear?: DatesTab) => {
    const [due, start] = [dueOn && clear !== "due", startOn && clear !== "start"];
    const from = due && span !== null && clear !== "from";
    const p = problem(due, from, start);
    if (p) return (setTried(true), setTab(p[0]));
    const fields: TaskFields = {};
    if (!due) {
      if (timing) fields.due = null;
    } else {
      const reminders = inOrder(reminding.due, time || undefined);
      const timing = { ...(time && { time }), ...(reminders.length && { reminders }) };
      if (after) {
        const v = { days: afterDays, ...timing };
        if (adding || !same(v, listless(t.due_after))) fields.due_after = v;
      } else {
        const saved = repeat ? await moving(repeat) : undefined;
        if (saved === null) return;
        const byFrom = inOrder(reminding.from, fromTime || undefined);
        const withFrom = from && { from: { date: fromDate, ...(fromTime && { time: fromTime }), ...(byFrom.length && { reminders: byFrom }) } };
        const v = { date, ...timing, ...(saved && { repeat: saved }), ...withFrom };
        if (adding || t.due_after || !same(v, listless(t.due))) fields.due = v;
      }
    }
    if (!start) {
      if (t.start) fields.start = null;
    } else {
      if (startDate !== t.start) fields.start = startDate;
      if (startTime !== (t.start_time ?? "")) fields.start_time = startTime || null;
      const reminders = startInOrder(reminding.start);
      if (!same(reminders, t.start_reminders ?? [])) fields.start_reminders = reminders;
    }
    if (!same(reminding.at, t.remind_at ?? [])) fields.remind_at = reminding.at;
    if (Object.keys(fields).length) onSave(fields);
    onClose();
  };

  const duePane = (
    <>
      {(prereqs || t.due_after) && (
        <>
          <div className="due-mode">
            <Seg<"date" | "after">
              label={tr("截止方式")}
              items={[
                ["date", tr("按日期")],
                ["after", tr("前置完成后")],
              ]}
              value={after ? "after" : "date"}
              disabled={dueOn && (repeat || span) ? ["after"] : undefined}
              onChange={(m) => {
                setAfter(m === "after");
                if (m === "after") setBack(false);
                if (!dueOn) dueAt(true, time);
              }}
            />
          </div>
          {dueOn && repeat && <p className="group-note">{tr("重复的事项按日期算截止")}</p>}
        </>
      )}
      {after ? (
        <>
          <div className="group settings">
            <Controls name={tr("几天内")}>
              <Stepper label={tr("几天内")} min={0} max={365} value={afterDays} onChange={setAfterDays} />
            </Controls>
          </div>
          <p className="group-note">
            {tr("从前置全部完成之日起算，0 表示当天")}
            {settled && (
              <>
                <br />
                {tr("已定下：{{v1}}", { v1: formatDue({ date: settled }, now) })}
              </>
            )}
          </p>
        </>
      ) : (
        <Calendar
          value={dueOn ? date : ""}
          min={startOn ? startDate : undefined}
          onChange={(d) => {
            setDate(d);
            if (!dueOn) dueAt(true, time);
          }}
        />
      )}
      <div className="group settings">
        {dueOn && <TimeRow value={time} extra={timing?.time} min={startOn && (after ? afterDays === 0 : date === startDate) ? startTime || undefined : undefined} onChange={(to) => dueAt(true, to)} optional />}
        {reminders}
        {dueOn && !after && (
          <Select<typeof menu>
            label={tr("重复")}
            look="row"
            items={[
              ["off", endedAs ? tr("{{endedAs}}的事项不能重复", { endedAs }) : tr("不重复")],
              ["day", tr("每天")],
              ["workdays", tr("每个工作日")],
              ...(legalRegion ? [["legal", legalLabel(legalRegion)] satisfies [typeof menu, string]] : []),
              ["week", tr("每周")],
              ...(named ? [["days", named] satisfies [typeof menu, string]] : []),
              ["month", tr("每月")],
              ["year", tr("每年")],
              ["custom", tr("自定义")],
            ]}
            value={menu}
            disabled={endedAs !== null}
            onChange={(k) => {
              // For the type: "days" is listed only while it is the value, which isn't picked anew.
              if (k === "days") return;
              setKind(k === "workdays" || k === "legal" ? "week" : k);
              if (k === "workdays") pick(WORKDAYS, true);
              else setDays(k === "legal" ? WORKDAYS : null);
              setLunar(false);
              setLegal(k === "legal" ? (legalRegion ?? null) : null);
              reveal();
            }}
          />
        )}
        {dueOn && !after && (
          <Fold ref={settings} open={repeat !== null}>
            {kind === "custom" && (
              // “每 2 周”: “间隔 2 周” could be read as every third.
              <Controls name={tr("频率")}>
                <span className="controls-lead">
                  {tr("每")}
                  <Stepper label={tr("频率")} min={1} value={every} max={365} onChange={setEvery} />
                </span>
                <Select<RepeatUnit>
                  label={tr("频率的单位")}
                  look="text"
                  items={units(every)}
                  value={unit}
                  onChange={(u) => {
                    setUnit(u);
                    setDays(null);
                    setLunar(false);
                    reveal();
                  }}
                />
              </Controls>
            )}
            {on === "week" && !legal && (
              <Controls name={tr("周几")}>
                <Days label={tr("周几")} texts={WEEKDAYS.map(nthWeekdayCircle)} name={(_, i) => nthWeekdayLong(i)} value={shownDays} onChange={(d) => pick(d, true)} />
              </Controls>
            )}
            {monthly && lunarOffered && (
              <Switch
                label={tr("按农历")}
                sub={lunarDay ? tr("截止日期是农历{{v1}}", { v1: lunarText(lunarDay) }) : tr("截止日期超出农历的范围")}
                on={lunar}
                onChange={(to) => {
                  setLunar(to);
                  setDays(null);
                  reveal();
                }}
              />
            )}
            {lunar ? (
              <Controls name={tr("几号")}>
                <Days label={tr("几号")} lunar texts={LUNAR_DAYS} name={(t) => t} value={shownDays} onChange={setDays} />
              </Controls>
            ) : (
              on === "month" && (
                <Controls name={tr("几号")}>
                  <Days label={tr("几号")} texts={[...MONTHDAYS, tr("最后一天")]} name={(t, i) => (i < 30 ? tr("{{t}} 号", { t }) : t)} value={shownDays} onChange={(d) => pick(d, false)} />
                </Controls>
              )
            )}
            {repeat && (
              <Controls name={tr("下一次从")}>
                <Seg<RepeatFrom>
                  label={tr("下一次从")}
                  small
                  items={[
                    ["due", tr("截止日期算")],
                    ["done", tr("完成那天算")],
                  ]}
                  value={from}
                  onChange={setFrom}
                />
              </Controls>
            )}
            {repeat && <UntilRow value={until} min={date} onChange={setUntil} />}
          </Fold>
        )}
      </div>
    </>
  );
  const fromPane = (
    <>
      <p className="group-note">{tr("从开始到截止是它的时段，日历照这段画")}</p>
      {bound === null ? (
        <div className="cal-off">
          <div inert>
            <Calendar value="" onChange={() => {}} />
          </div>
          {dueOn ? (
            <p>{tr("前置完成后截止的不能设开始")}</p>
          ) : (
            <button className="tonal-btn" onClick={() => setTab("due")}>
              {tr("先设截止")}
            </button>
          )}
        </div>
      ) : (
        // Before the due date, on its day only at a time before it.
        <Calendar
          value={fromOn ? fromDate : ""}
          max={time ? date : plus(date, -1)}
          onChange={(d) => {
            setFromDays(daysBefore(d, date));
            if (!fromOn) fromAt(true, freshFrom(time)[1]);
          }}
        />
      )}
      <div className="group settings">
        {span && time && <TimeRow value={fromTime} extra={t.due?.from?.time} max={fromDays === 0 ? time : undefined} onChange={(to) => fromAt(true, to)} />}
        {reminders}
      </div>
    </>
  );
  // When it can be done from, on the day of the due date, is not after its time.
  const latest = dueOn && (after ? afterDays === 0 : startDate === date) ? time || undefined : undefined;
  const startPane = (
    <>
      <p className="group-note">{tr("可做时间之前不在“接下来”中显示")}</p>
      {bound !== null && (
        <div className="due-mode">
          <Seg<"date" | "before">
            label={tr("可做方式")}
            items={[
              ["date", tr("按日期")],
              ["before", tr("截止前")],
            ]}
            value={backFrom !== null ? "before" : "date"}
            // The same day, the other way; one not set yet, the due date.
            onChange={(m) => {
              if (m === "before") setStartDate(startOn ? plus(bound, -Math.min(Math.max(daysBefore(startDate, bound), 0), MAX_AHEAD)) : bound);
              setBack(m === "before");
              if (!startOn) startAt(true, startTime);
            }}
          />
        </div>
      )}
      {backFrom === null ? (
        // A day picked is the start, whatever becomes of the due date meanwhile.
        <Calendar
          value={startOn ? startDate : ""}
          max={bound ?? undefined}
          onChange={(d) => {
            setStartDate(d);
            setBack(false);
            if (!startOn) startAt(true, startTime);
          }}
        />
      ) : (
        <>
          <div className="group settings">
            <Controls name={tr("提前几天")}>
              <Stepper label={tr("提前几天")} min={0} max={MAX_AHEAD} value={daysBefore(startDate, backFrom)} onChange={(n) => setStartDate(plus(backFrom, -n))} />
            </Controls>
          </div>
          <p className="group-note">{startDate === backFrom ? tr("截止当天起可做") : upperFirst(startLabel(startDate, undefined, now))}</p>
        </>
      )}
      <div className="group settings">
        {startOn && <TimeRow value={startTime} extra={t.start_time} max={latest} onChange={(to) => startAt(true, to)} optional />}
        {reminders}
      </div>
    </>
  );
  return (
    <Modal
      title={tr("日期和提醒")}
      onClose={onClose}
      footer={
        <>
          {tried && wrong && (
            <p className="form-error" role="alert">
              {wrong[1]}
            </p>
          )}
          {(tab === "due" ? timing : tab === "from" ? t.due?.from : t.start) && (
            <button className="text-btn danger-text" onClick={() => void save(tab)}>
              {tab === "due" ? tr("清除截止时间") : tab === "from" ? tr("清除开始") : tr("清除可做时间")}
            </button>
          )}
          <button className="filled-btn" onClick={() => void save()}>
            {adding ? tr("确定") : tr("保存")}
          </button>
        </>
      }
    >
      <div className="due-mode">
        <Seg<DatesTab>
          label={tr("日期")}
          items={[
            ["due", tr("截止")],
            ["from", tr("开始")],
            ["start", tr("可做", { context: "tab" })],
          ]}
          value={tab}
          onChange={setTab}
        />
      </div>
      {tab === "due" ? duePane : tab === "from" ? fromPane : startPane}
    </Modal>
  );
}

/** A month of days, Monday first, to pick `value` from, if any, between `min` and `max`; the days
 * around it in the six weeks shown are there to pick too. With no day picked, the month of `min`, or
 * this month, is shown. `onPicked` is told of a day clicked, not of one moved to with the arrow keys.
 * The month and year above open the year's months instead, to go far quickly (docs/ui/dialogs.md). */
export function Calendar({
  value,
  min,
  max,
  onChange,
  onPicked,
}: {
  value: string;
  min?: string;
  max?: string;
  onChange(date: string): void;
  onPicked?(date: string): void;
}) {
  const today = isoDate(useNow());
  const noted = useDayShown();
  const [shown, setShown] = useState(() => monthOf(day(value || (min && min > today ? min : today))));
  // Changed from outside, as the repeat's days move it, the day picked is shown too.
  const [was, setWas] = useState(value);
  if (value !== was) {
    setWas(value);
    if (value) setShown(monthOf(day(value)));
  }
  const [months, setMonths] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const out = (iso: string) => (min !== undefined && iso < min) || (max !== undefined && iso > max);
  const start = useWeekStart();
  const weeks = monthGrid(shown.year, shown.month, start);
  // Tab comes to the day picked, or with none there to the first of the month that can be.
  const tabStop =
    weeks.some((d) => isoDate(d) === value) && !out(value) ? value : isoDate(weeks.find((d) => d.getMonth() === shown.month && !out(isoDate(d))) ?? new Date(shown.year, shown.month, 1));
  const pick = (d: Date) => {
    onChange(isoDate(d));
    setShown(monthOf(d));
  };
  const { el: grid, step, handlers } = useSwipeTurn((by) => setShown(monthOf(new Date(shown.year + (months ? by : 0), shown.month + (months ? 0 : by)))));
  const move = (e: React.KeyboardEvent, from: Date) => {
    const by = ARROWS.get(e.key);
    if (by === undefined) return;
    e.preventDefault();
    const to = new Date(from.getFullYear(), from.getMonth(), from.getDate() + by);
    if (out(isoDate(to))) return;
    // Shown at once, in its month, to take the focus.
    flushSync(() => pick(to));
    grid.current!.querySelector<HTMLElement>(`[data-date="${isoDate(to)}"]`)!.focus();
  };
  const toDays = (month: number) => {
    flushSync(() => {
      setShown({ year: shown.year, month });
      setMonths(false);
    });
    grid.current!.querySelector<HTMLElement>('[tabindex="0"]')!.focus();
  };
  useBack("dialog", months ? () => setMonths(false) : null);
  useEffect(() => {
    if (!months) return;
    // Back to the days, before the dialog, which hears it on the document, closes; not when in what
    // is over it, a time picker or another month.
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !root.current!.contains(e.target as Node)) return;
      e.preventDefault();
      e.stopPropagation();
      setMonths(false);
    };
    addEventListener("keydown", key, true);
    return () => removeEventListener("keydown", key, true);
  }, [months]);
  const month = (m: number) => `${shown.year}-${pad(m + 1)}`;
  return (
    <div className="group cal" ref={root}>
      <div className="cal-head">
        <button type="button" className="cal-title" aria-expanded={months} onClick={() => setMonths(!months)}>
          <span aria-live="polite">{months ? yearTitle(shown.year) : monthTitle(shown.year, shown.month)}</span>
          <Icon of={months ? ChevronUp : ChevronDown} size={16} />
        </button>
        <Tip label={months ? tr("上一年") : tr("上个月")}>
          <button className="icon-btn sm" onClick={() => step(-1, -grid.current!.offsetWidth / 4)}>
            <Icon of={ChevronLeft} size={18} />
          </button>
        </Tip>
        <Tip label={months ? tr("下一年") : tr("下个月")}>
          <button className="icon-btn sm" onClick={() => step(1, grid.current!.offsetWidth / 4)}>
            <Icon of={ChevronRight} size={18} />
          </button>
        </Tip>
      </div>
      {months ? (
        <div className="cal-months cal-swipe" ref={grid} {...handlers}>
          {Array.from({ length: 12 }, (_, m) => (
            <button
              key={m}
              aria-pressed={value.slice(0, 7) === month(m)}
              aria-current={today.slice(0, 7) === month(m) ? "date" : undefined}
              disabled={(min !== undefined && isoDate(new Date(shown.year, m + 1, 0)) < min) || (max !== undefined && `${month(m)}-01` > max)}
              onClick={() => toDays(m)}
            >
              <span>{monthName(m)}</span>
            </button>
          ))}
        </div>
      ) : (
        <>
          <div className="cal-week" aria-hidden>
            {[...weekdays(start)].map((w) => (
              <span key={w}>{w}</span>
            ))}
          </div>
          <div className="cal-days cal-swipe" ref={grid} {...handlers}>
            {weeks.map((d) => {
              const iso = isoDate(d);
              return (
                <button
                  key={iso}
                  data-date={iso}
                  className={d.getMonth() === shown.month ? undefined : "out"}
                  tabIndex={iso === tabStop ? 0 : -1}
                  aria-pressed={iso === value}
                  aria-current={iso === today ? "date" : undefined}
                  disabled={out(iso)}
                  aria-label={`${monthDay(d)}${daySpoken(iso, noted)}`}
                  onClick={() => (pick(d), onPicked?.(iso))}
                  onKeyDown={(e) => move(e, d)}
                >
                  <span>
                    <time dateTime={iso}>{d.getDate()}</time>
                    <DayNote date={iso} shown={noted} />
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

const pad = (n: number) => String(n).padStart(2, "0");
const HOURS = Array.from({ length: 24 }, (_, h) => h);
const FIVES = Array.from({ length: 12 }, (_, i) => i * 5);

/** The time of day, `HH:MM`, in a row: picked in a `TimeMenu`. `optional`, it can be none, "": opened then, it starts at
 * the next five minutes, not before `min` nor after `max`, to take as it is or change. */
export function TimeRow({
  label = tr("时间"),
  value,
  extra,
  optional = false,
  min,
  max,
  onChange,
}: {
  label?: string;
  value: string;
  extra?: string;
  optional?: boolean;
  min?: string;
  max?: string;
  onChange(time: string): void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <TimeMenu
      value={value}
      extra={extra}
      optional={optional}
      open={open}
      onOpenChange={(o) => {
        // In the same render as opening, so that the menu finds the hour picked to focus.
        if (o && !value) {
          const next = nextFive(new Date());
          onChange(min && next < min ? min : max && next > max ? max : next);
        }
        setOpen(o);
      }}
      onChange={onChange}
    >
      <Popover.Trigger className="row pick">
        <div className="row-inner">
          {label}
          <span className="row-value">{value || tr("不设时间")}</span>
          <Icon of={ChevronsUpDown} size={16} />
        </div>
      </Popover.Trigger>
    </TimeMenu>
  );
}

/** The menu picking the time of day, `HH:MM`, hung from what `children` puts in its place, a `Popover.Trigger` or
 * `Popover.Anchor`: typed, or the hour, then the minute, every 5, from two wheels, `value` changing as they turn. The
 * minutes of `extra`, the time it was, and of `value` are there to pick too; `optional`, "" for none. */
export function TimeMenu({
  value,
  extra,
  optional,
  open,
  onOpenChange,
  onChange,
  onCloseAutoFocus,
  children,
}: {
  value: string;
  extra?: string;
  optional: boolean;
  open: boolean;
  onOpenChange(open: boolean): void;
  onChange(time: string): void;
  onCloseAutoFocus?(e: Event): void;
  children: ReactNode;
}) {
  const root = useContext(RootContext);
  const safe = useContext(SafeAreaContext);
  useBack("dialog", open ? () => onOpenChange(false) : null);
  const cols = useRef<HTMLDivElement>(null);
  // Opened, it has a time.
  const hour = value ? Number(value.slice(0, 2)) : 0;
  const minute = value ? Number(value.slice(3)) : 0;
  const minutes = [...new Set([...FIVES, ...[extra, value].filter((t) => t).map((t) => Number(t!.slice(3)))])].sort((a, b) => a - b);
  // Picked from the columns, what was typed is no longer the time: the field starts afresh.
  const [picks, setPicks] = useState(0);
  const pick = (time: string) => (onChange(time), setPicks((n) => n + 1));
  // The hour picked takes the focus, for the arrow keys.
  const show = (e: Event) => {
    e.preventDefault();
    cols.current!.querySelector<HTMLElement>(".on")!.focus({ preventScroll: true });
  };
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange} modal>
      {children}
      <Popover.Portal container={root}>
        <Popover.Content className="menu time-menu" align="end" sideOffset={4} collisionBoundary={safe} onOpenAutoFocus={show} onCloseAutoFocus={onCloseAutoFocus}>
          <TimeInput key={picks} onChange={onChange} onDone={() => onOpenChange(false)} />
          <div ref={cols} className="time-cols">
            <Wheel label={tr("时")} items={HOURS.map(pad)} at={hour} onPick={(i) => pick(`${pad(i)}:${pad(minute)}`)} />
            <Wheel
              label={tr("分")}
              items={minutes.map(pad)}
              at={minutes.indexOf(minute)}
              onPick={(i) => pick(`${pad(hour)}:${pad(minutes[i])}`)}
              onTap={(i) => (pick(`${pad(hour)}:${pad(minutes[i])}`), onOpenChange(false))}
            />
          </div>
          {optional && (
            <button className="menu-item" onClick={() => (onChange(""), onOpenChange(false))}>
              {tr("不设时间")}
            </button>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** The height of a wheel's row, CSS's `.time-cols button`. */
const ROW = 40;

/** A wheel of `items` with `at` in its middle, as a phone's time picker: the one scrolled to the middle is
 * picked, as is one tapped, unless `onTap` says otherwise; the arrow keys move it by one. */
function Wheel({ label, items, at, onPick, onTap = onPick }: { label: string; items: string[]; at: number; onPick(i: number): void; onTap?(i: number): void }) {
  const col = useRef<HTMLDivElement>(null);
  const settle = useRef<number>(undefined);
  const opened = useRef(true);
  // What it comes to rest on is picked as things are by then: the other wheel may have picked meanwhile.
  const latest = useRef({ at, onPick });
  useLayoutEffect(() => {
    latest.current = { at, onPick };
  });
  // At what is picked: at once as it opens, or as it is typed; turning to it after a tap. Again as the list
  // changes under it, a minute typed coming in before it.
  const picked = items[at];
  useLayoutEffect(() => {
    const el = col.current!;
    const still = opened.current || matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (Math.round(el.scrollTop / ROW) !== at) el.scrollTo({ top: at * ROW, behavior: still ? "auto" : "smooth" });
    opened.current = false;
  }, [at, picked]);
  useEffect(() => () => clearTimeout(settle.current), []);
  return (
    <div
      ref={col}
      role="group"
      aria-label={label}
      // Picked once it comes to rest, snapped to a row: what is in the middle as it scrolls is passed by.
      onScroll={() => {
        clearTimeout(settle.current);
        settle.current = window.setTimeout(() => {
          const el = col.current!;
          const i = Math.min(el.children.length - 1, Math.max(0, Math.round(el.scrollTop / ROW)));
          // At once, for the other wheel's, coming to rest in the same frame, to pick with this one's.
          if (i !== latest.current.at) flushSync(() => latest.current.onPick(i));
        }, 120);
      }}
      onKeyDown={(e) => {
        const to = e.key === "ArrowUp" ? at - 1 : e.key === "ArrowDown" ? at + 1 : -1;
        if (to < 0 || to >= items.length) return;
        e.preventDefault();
        onPick(to);
        (e.currentTarget.children[to] as HTMLElement).focus({ preventScroll: true });
      }}
    >
      {items.map((item, i) => (
        <button key={item} className={i === at ? "on" : undefined} aria-pressed={i === at} tabIndex={i === at ? 0 : -1} onClick={() => onTap(i)}>
          {item}
        </button>
      ))}
    </div>
  );
}

/** The last day a repeat falls on, not before `min`, the due date; or none, on and on. */
function UntilRow({ value, min, onChange }: { value: string | null; min: string; onChange(until: string | null): void }) {
  const root = useContext(RootContext);
  const safe = useContext(SafeAreaContext);
  const now = useNow();
  const [open, setOpen] = useState(false);
  useBack("dialog", open ? () => setOpen(false) : null);
  const content = useRef<HTMLDivElement>(null);
  // Opened, the day picked, or the first of the month shown that can be, takes the focus for the
  // arrow keys.
  const show = (e: Event) => {
    e.preventDefault();
    content.current!.querySelector<HTMLElement>('.cal-days [tabindex="0"]')!.focus({ preventScroll: true });
  };
  return (
    <Popover.Root open={open} onOpenChange={setOpen} modal>
      <Popover.Trigger className="row pick">
        <div className="row-inner">
          {tr("重复到")}
          <span className="row-value">{value ? upperFirst(formatDue({ date: value }, now)) : tr("永不结束")}</span>
          <Icon of={ChevronsUpDown} size={16} />
        </div>
      </Popover.Trigger>
      <Popover.Portal container={root}>
        <Popover.Content ref={content} className="menu until-menu" align="end" sideOffset={4} collisionBoundary={safe} collisionPadding={8} onOpenAutoFocus={show}>
          <Calendar value={value ?? ""} min={min} onChange={onChange} onPicked={() => setOpen(false)} />
          <button className="menu-item" onClick={() => (onChange(null), setOpen(false))}>
            {tr("永不结束")}
          </button>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** A time typed, taken as it is typed, since the number pads of some phones have no Enter; Enter is
 * done with it. */
function TimeInput({ onChange, onDone }: { onChange(time: string): void; onDone(): void }) {
  const [text, setText] = useState("");
  const [bad, setBad] = useState(false);
  const type = (typed: string) => {
    setText(typed);
    setBad(false);
    const time = parseTime(typed);
    if (time) onChange(time);
  };
  const enter = (e: React.KeyboardEvent) => {
    if (e.key !== "Enter" || composing(e)) return;
    e.preventDefault();
    if (parseTime(text)) onDone();
    else setBad(true);
  };
  return (
    <input
      className="time-input"
      value={text}
      onChange={(e) => type(e.target.value)}
      onKeyDown={enter}
      placeholder={tr("输入，如 9:07")}
      aria-label={tr("输入时间")}
      aria-invalid={bad}
      // Digits on a phone, and a dot to part the hour from the minutes: few number pads have a colon.
      inputMode="decimal"
      autoComplete="off"
    />
  );
}

/** The 1st to the 30th; the 31st is the last day of every month. */
const MONTHDAYS = Array.from({ length: 30 }, (_, i) => String(i + 1));
const LUNAR_DAYS = Array.from({ length: 30 }, (_, i) => dayName(i + 1));

/** A row named on the left with controls for its value on the right, or under the name, to the right,
 * where the two don't fit side by side: a narrow screen, or large text. */
export function Controls({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="row">
      <div className="row-inner controls">
        {name}
        <span className="row-value">{children}</span>
      </div>
    </div>
  );
}

/** The days a repeat falls on, seven a line: Monday 1 to Sunday 7, the 1st to the 30th and the last, or 初一 to 三十
 * of a `lunar` month. `texts` are on the buttons, `name` says them in full. The last one picked stays. */
function Days(p: { label: string; lunar?: boolean; texts: string[]; name(text: string, i: number): string; value: number[]; onChange(days: number[]): void }) {
  return (
    <span className={p.lunar ? "days lunar" : "days"} role="group" aria-label={p.label}>
      {p.texts.map((text, i) => {
        const on = p.value.includes(i + 1);
        return (
          <button
            key={text}
            aria-pressed={on}
            aria-label={p.name(text, i)}
            disabled={on && p.value.length === 1}
            onClick={() => p.onChange(on ? p.value.filter((d) => d !== i + 1) : [...p.value, i + 1].sort((a, b) => a - b))}
          >
            <span>{text}</span>
          </button>
        );
      })}
    </span>
  );
}
