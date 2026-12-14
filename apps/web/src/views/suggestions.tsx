// A tidying's suggestions, each change to be taken or left, and those taken applied as one change
// that can be undone: in a panel of its own, or under the chat reply that asked for it. See
// docs/ai.md#整理文件夹 and docs/ai.md#对话.

import { CircleAlert, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { AiJob } from "../api/types/AiJob";
import type { AiJobId } from "../api/types/AiJobId";
import type { Board } from "../domain/board";
import { type Group, type LookChange, type Part, groups, ops } from "../domain/tidy";
import { useCommit, useConnection, useSession, useUndo, useView } from "../session";
import { Box } from "../ui/controls";
import { Modal, useFeedback } from "../ui/feedback";
import { LookValue } from "./folder-look";
import { tr } from "../i18n";

/** Takes the suggestions of tidyings asked to be applied as they come (docs/ai.md#整理文件夹), as
 * "应用" would with what it ticks: online and in front, so that the user sees it and another device
 * of theirs seldom takes them too, and each result once here. Any changed since are left to be looked
 * at; so is a result undone or tidied again by the time the change gets to the server. */
export function Tidied() {
  const { store } = useSession();
  const ready = useView().board.snapshot.ai_jobs.filter((j) => j.apply && j.state === "ready");
  const online = useConnection() === "online";
  const shown = useSyncExternalStore(onVisibility, () => document.visibilityState === "visible");
  const commit = useCommit();
  const undo = useUndo();
  const { snack } = useFeedback();
  // The result tried, by when it came.
  const tried = useRef(new Map<AiJobId, number>());
  useEffect(() => {
    if (!online || !shown) return;
    for (const { id, updated_at } of ready) {
      if (tried.current.get(id) === updated_at) continue;
      tried.current.set(id, updated_at);
      // As it is after those taken before it.
      const board = store.getView().board;
      const j = board.snapshot.ai_jobs.find((j) => j.id === id && j.updated_at === updated_at);
      if (!j) continue;
      const parts = groups(j, board, (_, p) => p.now === undefined).flatMap((g) => g.parts);
      if (parts.some((p) => p.now !== undefined)) continue;
      const taking = ops(parts, j, board).map((o) => (o.op === "ai_job.delete" ? { ...o, if_updated_at: updated_at } : o));
      const r = commit(taking);
      if (r) snack({ text: parts.length ? tr("AI 整理已应用 {{count}} 处修改", { count: parts.length }) : tr("AI 整理完成，无需修改"), action: tr("撤销"), onAction: () => undo(r.id), news: true });
    }
  });
  return null;
}

const onVisibility = (l: () => void) => {
  document.addEventListener("visibilitychange", l);
  return () => document.removeEventListener("visibilitychange", l);
};

/** What the user picked of a tidying's suggestions, and what taking them does: applied as one change
 * that can be undone. */
function useSuggestionChecks(job: AiJob, board: Board) {
  const commit = useCommit();
  const undo = useUndo();
  const { snack } = useFeedback();
  // What the user picked, by part and by what is there now: taken unless told otherwise, but for what
  // changed since, the user's newer word; changed again, it is asked about again.
  const [picked, setPicked] = useState(() => new Map<string, boolean>());
  const choice = (g: Group, p: Part) => `${g.key} ${p.key}\n${p.current ?? ""}`;
  const isTaken = (g: Group, p: Part) => picked.get(choice(g, p)) ?? p.now === undefined;
  const shown = groups(job, board, isTaken);
  const taken = shown.flatMap((g) => g.parts.filter((p) => isTaken(g, p)));
  const toggle = (g: Group, p: Part) => setPicked((m) => new Map(m).set(choice(g, p), !isTaken(g, p)));
  const apply = () => {
    const r = commit(ops(taken, job, board));
    if (!r) return;
    snack({ text: tr("已应用 {{count}} 处修改", { count: taken.length }), action: tr("撤销"), onAction: () => undo(r.id) });
  };
  const discard = () => {
    const r = commit([{ op: "ai_job.delete", id: job.id }]);
    if (r) snack({ text: tr("已放弃整理建议"), action: tr("撤销"), onAction: () => undo(r.id) });
  };
  return { shown, taken, isTaken, toggle, apply, discard };
}

/** The checks of a tidying's suggestions, in the panel or under the chat reply. */
function Checks({ shown, isTaken, toggle }: { shown: Group[]; isTaken(g: Group, p: Part): boolean; toggle(g: Group, p: Part): void }) {
  return (
    <>
      <p className="empty">
        {shown.length ? tr("勾选要采纳的修改，一并应用；应用后可撤销。") : tr("暂无可采纳的修改：AI 认为无需修改，或建议已不再适用。")}
      </p>
      {shown.map((g) => (
        <section key={g.key} className="suggestion">
          <h2 className="group-title">
            {g.heading}
            {g.place && <span className="suggestion-place">{g.place}</span>}
          </h2>
          <p className="suggestion-reason">{g.reason}</p>
          <div className="group">
            {g.parts.map((p) => (
              <button key={p.key} className="row suggestion-part" role="checkbox" aria-checked={isTaken(g, p)} onClick={() => toggle(g, p)}>
                <div className="row-inner">
                  <Box checked={isTaken(g, p)} />
                  <span className="suggestion-text">
                    <b>{p.label}</b>
                    {typeof p.text === "string" ? p.text : <Look {...p.text} />}
                    {p.now !== undefined && <span className="suggestion-now">{p.now}</span>}
                  </span>
                </div>
              </button>
            ))}
          </div>
        </section>
      ))}
    </>
  );
}

/** A tidying's suggestions in a panel of their own, from the job's row. */
export function Suggestions({ job: j, board, onRetry, onClose }: { job: AiJob; board: Board; onRetry(): void; onClose(): void }) {
  const { shown, taken, isTaken, toggle, apply, discard } = useSuggestionChecks(j, board);
  return (
    <Modal
      title={tr("整理建议")}
      onClose={onClose}
      footer={
        <>
          <button className="text-btn danger-text" onClick={discard}>
            {tr("放弃")}
          </button>
          <button className="tonal-btn" onClick={() => (onRetry(), onClose())}>
            {tr("重新整理")}
          </button>
          <button className="filled-btn" disabled={!taken.length} onClick={apply}>
            {tr("应用 {{count}} 处", { count: taken.length })}
          </button>
        </>
      }
    >
      <Checks shown={shown} isTaken={isTaken} toggle={toggle} />
    </Modal>
  );
}

/** The suggestions a chat reply asked for, to be confirmed there; or how they stand. */
export function Proposal({ id, board }: { id: AiJobId; board: Board }) {
  const commit = useCommit();
  const job = board.snapshot.ai_jobs.find((j) => j.id === id);
  if (!job) return <p className="chat-proposal-gone">{tr("修改已应用或已放弃。")}</p>;
  if (job.state === "failed") {
    return (
      <section className="chat-proposal">
        <p className="chat-error">
          <CircleAlert size={15} /> {tr("整理失败：{{error}}", { error: job.error })}
        </p>
        <div className="actions">
          <button className="tonal-btn" onClick={() => commit([{ op: "ai_job.retry", id }])}>
            {tr("重试")}
          </button>
        </div>
      </section>
    );
  }
  if (job.state !== "ready") {
    return (
      <p className="chat-hint">
        <span className="spin">
          <LoaderCircle size={15} />
        </span>{" "}
        {tr("正在整理建议…")}
      </p>
    );
  }
  return <ReadyProposal job={job} board={board} />;
}

/** The checks of a ready job's suggestions, under the chat reply: applied or left there. */
function ReadyProposal({ job, board }: { job: AiJob; board: Board }) {
  const { shown, taken, isTaken, toggle, apply, discard } = useSuggestionChecks(job, board);
  return (
    <section className="chat-proposal">
      <h4>{tr("待确认的修改")}</h4>
      <Checks shown={shown} isTaken={isTaken} toggle={toggle} />
      <div className="actions">
        <button className="text-btn danger-text" onClick={discard}>
          {tr("放弃")}
        </button>
        <button className="filled-btn" disabled={!taken.length} onClick={apply}>
          {tr("应用 {{count}} 处", { count: taken.length })}
        </button>
      </div>
    </section>
  );
}

/** `蓝色 → 绿色`, each drawn, `默认` for the default. */
function Look({ field, was, to }: LookChange) {
  const value = (code: string | null) => (code === null ? tr("默认") : <LookValue field={field} code={code} />);
  return (
    <>
      {value(was)} → {value(to)}
    </>
  );
}
