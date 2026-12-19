// The recap view of “已完成” (docs/ui/recap.md): what was done over some days, and what of them is overdue.

import { ChevronLeft, ChevronRight, Copy, ScrollText } from "lucide-react";
import { useState } from "react";
import type { Task } from "../api/types/Task";
import { type Board, nowOf } from "../domain/board";
import { dateOf, day, daysOf, isoDate, monthTitle, weekdayName, yearTitle } from "../domain/dates";
import { type Period, type Recap, periodOf, recap } from "../domain/recap";
import { tr } from "../i18n";
import { useKept } from "../kept";
import { passes, useFilter } from "../next-filter";
import { useBuiltIn, useView, useWeekStart } from "../session";
import { copyText } from "../ui/clipboard";
import { Seg } from "../ui/controls";
import { Tip, useFeedback } from "../ui/feedback";
import { Icon, List } from "../ui/icons";
import { useTaskActions } from "./actions";
import { FilterButton } from "./filter";
import { DatePicker } from "./pickers";
import { Occurrence } from "./rows";

type DoneView = "list" | "recap";

/** Whether “已完成” lists what was done or recaps it, as picked on this device: a list with the plugin off. */
export function useDoneView(): [DoneView, (v: DoneView) => void] {
  const [kept, keep] = useKept("nexttodo.doneView");
  return [useBuiltIn("recap") && kept === "recap" ? "recap" : "list", keep];
}

export function DoneViewSeg() {
  const [view, setView] = useDoneView();
  if (!useBuiltIn("recap")) return null;
  return <Seg label={tr("视图")} items={[["list", tr("列表"), List], ["recap", tr("回顾"), ScrollText]]} value={view} onChange={setView} />;
}

type Kind = Period | "custom";

/** What the arrows say, going a period back or on. */
const TURNS: Record<Period, [string, string]> = {
  day: [tr("前一天"), tr("后一天")],
  week: [tr("上一周"), tr("下一周")],
  month: [tr("上个月"), tr("下个月")],
  quarter: [tr("上一季度"), tr("下一季度")],
  year: [tr("上一年"), tr("下一年")],
};

const KINDS: [Kind, string][] = [
  ["day", tr("日")],
  ["week", tr("周")],
  ["month", tr("月")],
  ["quarter", tr("季")],
  ["year", tr("年")],
  ["custom", tr("自定义")],
];

/** How the days from `from` to `to` are called, as a period of `kind`: a name, or the two ends of the days. */
function titleOf(kind: Kind, { from, to }: { from: string; to: string }, now: Date): string | [string, string] {
  const d = day(from);
  switch (kind) {
    case "day":
      return tr("{{date}} {{weekday}}", { date: dateOf(d, now), weekday: weekdayName(d) });
    case "month":
      return monthTitle(d.getFullYear(), d.getMonth());
    case "quarter":
      return tr("{{year}}年第{{n}}季度", { year: d.getFullYear(), n: Math.floor(d.getMonth() / 3) + 1 });
    case "year":
      return yearTitle(d.getFullYear());
    case "week":
      return daysOf(d, day(to), now);
    default:
      return [dateOf(d, now), dateOf(day(to), now)];
  }
}

/** The recap as text to paste into a report: done by folder, how many times for those done more than once;
 * then what is overdue. */
function recapText(board: Board, title: string, r: Recap, now: Date): string {
  const lines = [tr("回顾：{{period}}", { period: title })];
  if (r.done.length) {
    lines.push("", tr("完成 {{count}} 项", { count: r.done.length }));
    let folder: string | null | undefined;
    for (const d of r.done) {
      if (d.task.folder_id !== folder) lines.push(board.place((folder = d.task.folder_id)));
      lines.push(d.count > 1 ? tr("- {{title}}（{{count}} 次）", { title: d.task.title, count: d.count }) : `- ${d.task.title}`);
    }
  }
  if (r.overdue.length) {
    lines.push("", tr("已逾期 {{count}} 项", { count: r.overdue.length }));
    for (const t of r.overdue) lines.push(tr("- {{title}}（截止 {{date}}）", { title: t.title, date: dateOf(day(t.due!.date), now) }));
  }
  return lines.join("\n");
}

export function RecapBody({ now }: { now: Date }) {
  const { board } = useView();
  const weekStart = useWeekStart();
  const actions = useTaskActions();
  const { snack } = useFeedback();
  const [kept, keepKind] = useKept("nexttodo.recapPeriod");
  const kind = (KINDS.find(([k]) => k === kept)?.[0] ?? "week") as Kind;
  const [n, setN] = useState(0);
  // The page's minute, which the board may not have caught up with yet.
  const at = nowOf(now);
  const today = at.today;
  const [custom, setCustom] = useState(() => ({ from: isoDate(new Date(now.getFullYear(), now.getMonth(), 1)), to: today }));
  const [picking, setPicking] = useState<"from" | "to" | null>(null);
  const filter = useFilter(board, "recap");
  const span = kind === "custom" ? custom : periodOf(kind, today, weekStart, n);
  const got = recap(board, span.from, span.to, (ms) => isoDate(new Date(ms)), (t) => passes(board, filter, t), at);
  const title = titleOf(kind, span, now);
  const named = typeof title === "string" ? title : title.join(" – ");
  const pick = (which: "from" | "to", d: string) => {
    setPicking(null);
    // Two days the wrong way round are taken the right way.
    setCustom((c) => {
      const to = { ...c, [which]: d };
      return to.from <= to.to ? to : { from: to.to, to: to.from };
    });
  };
  const copy = () => copyText(recapText(board, named, got, now)).then(() => snack(tr("已复制")), () => snack(tr("复制失败")));
  const row = (t: Task, meta: string, done: boolean) => <Occurrence key={t.id} task={t} done={done} path={!done} meta={meta} onOpen={() => actions.open(t)} />;
  const groups: Task[][] = [];
  for (const d of got.done) {
    const last = groups[groups.length - 1];
    if (last && last[0].folder_id === d.task.folder_id) last.push(d.task);
    else groups.push([d.task]);
  }
  const doneOf = new Map(got.done.map((d) => [d.task, d]));
  return (
    <div className="recap">
      <Seg
        label={tr("时间段")}
        items={KINDS}
        value={kind}
        onChange={(k) => {
          keepKind(k);
          setN(0);
        }}
      />
      <div className="cal-bar">
        {kind === "custom" ? (
          <span className="recap-days">
            <button type="button" className="text-btn" onClick={() => setPicking("from")}>
              {dateOf(day(custom.from), now)}
            </button>
            {" – "}
            <button type="button" className="text-btn" onClick={() => setPicking("to")}>
              {dateOf(day(custom.to), now)}
            </button>
          </span>
        ) : (
          <span aria-live="polite" aria-atomic="true" className="recap-title">
            {typeof title === "string" ? title : [<span key="from">{title[0]}</span>, "\u00a0– ", <span key="to">{title[1]}</span>]}
          </span>
        )}
        <div className="cal-tools">
          {kind !== "custom" && (
            <button type="button" className="text-btn go-today" disabled={n === 0} onClick={() => setN(0)}>
              {tr("今天")}
            </button>
          )}
          <FilterButton page="recap" bare small />
          <Tip label={tr("复制为文字")}>
            <button type="button" className="icon-btn sm" onClick={() => void copy()}>
              <Icon of={Copy} size={18} />
            </button>
          </Tip>
          {kind !== "custom" && (
            <>
              <Tip label={TURNS[kind][0]}>
                <button type="button" className="icon-btn sm turn" onClick={() => setN(n - 1)}>
                  <Icon of={ChevronLeft} size={18} />
                </button>
              </Tip>
              <Tip label={TURNS[kind][1]}>
                <button type="button" className="icon-btn sm turn" onClick={() => setN(n + 1)}>
                  <Icon of={ChevronRight} size={18} />
                </button>
              </Tip>
            </>
          )}
        </div>
      </div>
      {!got.done.length && !got.overdue.length ? (
        <p className="empty">{tr("这段时间没有完成的事项。")}</p>
      ) : (
        <p className="recap-sum">{tr("完成 {{count}} 项", { count: got.done.length })}</p>
      )}
      {groups.map((tasks) => (
        <section key={tasks[0].folder_id ?? "root"}>
          <h2 className="group-title">
            <span>{board.place(tasks[0].folder_id)}</span>
            <span>{tr("{{count}} 项", { count: tasks.length })}</span>
          </h2>
          <div className="group">
            {tasks.map((t) => {
              const d = doneOf.get(t)!;
              return row(t, d.count > 1 ? tr("{{count}} 次", { count: d.count }) : kind === "day" ? "" : dateOf(day(d.last), now), true);
            })}
          </div>
        </section>
      ))}
      {got.overdue.length > 0 && (
        <>
          <h2 className="group-title overdue">
            <span>{tr("已逾期")}</span>
            <span>{tr("{{count}} 项", { count: got.overdue.length })}</span>
          </h2>
          <div className="group">{got.overdue.map((t) => row(t, tr("截止 {{date}}", { date: dateOf(day(t.due!.date), now) }), false))}</div>
        </>
      )}
      {picking && <DatePicker title={picking === "from" ? tr("开始日期") : tr("结束日期")} value={custom[picking]} onClose={() => setPicking(null)} onPick={(d) => pick(picking, d)} />}
    </div>
  );
}
