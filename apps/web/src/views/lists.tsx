// The bodies of the main pages: what is next, what is done, a folder (the root too), search results.

import { ChevronRight, ChevronsDownUp, FolderPlus, Folders } from "lucide-react";
import { Fragment, type ReactNode, lazy, Suspense, useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import type { Folder } from "../api/types/Folder";
import type { FolderId } from "../api/types/FolderId";
import type { AiJob } from "../api/types/AiJob";
import type { Task } from "../api/types/Task";
import type { TaskId } from "../api/types/TaskId";
import { type Board, keptEnded, makes } from "../domain/board";
import { finds, names, searching } from "../domain/tags";
import { dueKind, formatDay, upperFirst } from "../domain/dates";
import { usePrefs, useView } from "../session";
import { widgetLabel } from "../desktop";
import { useKeptOn } from "../kept";
import { madeWithin, narrows, readyIn, setFilter, useFilter, useWithin } from "../next-filter";
import { Fold, FoldTitle } from "../ui/fold";
import { Box, Select, Seg } from "../ui/controls";
import { type PluginPageOf, usePluginViews } from "../plugins/here";
import { Tip } from "../ui/feedback";
import { Icon, List, Workflow } from "../ui/icons";
import { useWide } from "../ui/hooks";
import { useTaskActions } from "./actions";
import { useOpenAttachment } from "./attachments";
import { rankBy, useBadgeSorts } from "./badge-sort";
import { BatchButton, useChoice, useListed } from "./batch";
import { Chain, goesOn, useChains } from "./chain";
import { type DueGroup, type FolderGroup, setGroupClosed, useClosedGroups } from "./closed-groups";
import { moved, useIntoDrag, useRowDrag } from "./drag";
import { useNewFolder, usePlaceFolder } from "./FolderMenu";
import { useMarking, useMarks } from "./marks";
import { type FolderView, folderUrl, pluginViewKey, useFolderView, useSelection, useShowing } from "./nav";
import { said } from "./plugin-switches";
import { JobRows } from "./jobs";
import { foldAway, setFolderOpen, useOpenFolders } from "./open-folders";
import { FolderRow, RailList, TaskRow } from "./rows";
import { StartTip } from "./start-tip";
import { tr } from "../i18n";
import { PluginPanels } from "./PluginPanels";
import { EmptyArt } from "../ui/theme-art";

const GROUPS: [DueGroup, string, string][] = [
  ["overdue", tr("已逾期"), "overdue"],
  ["today", tr("今天"), "today"],
  ["week", tr("7 天内"), ""],
  ["later", tr("以后"), ""],
  ["none", tr("无截止时间"), ""],
];

const BY_FOLDER = "nexttodo.nextByFolder";

/** Whether “接下来” is grouped by folder rather than by when due, as picked on this device; not in a
 * desktop widget, which has no such choice. */
function useByFolder(): [boolean, (on: boolean) => void] {
  const [on, keep] = useKeptOn(BY_FOLDER);
  return [on && widgetLabel === null, keep];
}

/** The button in “接下来”'s title row grouping it by folder, pressed while it does. */
export function ByFolderButton() {
  const [on, set] = useByFolder();
  return (
    <Tip label={tr("按文件夹分组")}>
      <button type="button" className="icon-btn" aria-pressed={on} onClick={() => set(!on)}>
        <Icon of={Folders} />
      </button>
    </Tip>
  );
}

/** “接下来”'s 批量操作, when there is something to choose. */
export function NextBatchButton() {
  const { board } = useView();
  const filter = useFilter(board, "next");
  return readyIn(board, filter).length > 0 && <BatchButton />;
}

/** `tasks`, in their order, by folder: in the order of the folder tree, those others share with the user
 * last; those of plugins' folders out of the folder tree too. */
function inFolders(board: Board, tasks: Task[]): [FolderGroup, string, string, Task[]][] {
  const of = new Map<FolderId | null, Task[]>();
  for (const t of tasks) of.set(t.folder_id, [...(of.get(t.folder_id) ?? []), t]);
  return board.everyFolder().filter((f) => of.has(f)).map((f) => [`folder:${f ?? "root"}`, board.place(f), "", of.get(f)!]);
}

/** Tasks that can be done now, grouped by when they are due, or by folder. */
export function NextBody({ now }: { now: Date }) {
  const { board } = useView();
  const { linger, leaving } = useMarks();
  const { selected } = useSelection();
  const actions = useTaskActions();
  const filter = useFilter(board, "next");
  // In a desktop widget, by when they are due too.
  const within = useWithin(board.me);
  const ready = readyIn(board, filter).filter(madeWithin(board, within, now));
  // Not while tasks are being chosen, which those done are not among.
  const choice = useChoice();
  const lingering = choice.on ? [] : [...linger.keys()].map((id) => board.task(id)).filter((t): t is Task => !!t && t.done_at !== null);
  // The deadline of a task after it that it is to make (docs/design/dates.md#后续的截止); one lingering, as
  // it was listed by.
  const by = (t: Task) => (t.done_at === null ? board.dueBy().get(t.id) : linger.get(t.id));
  const [byFolder] = useByFolder();
  const closed = useClosedGroups(board.me);
  const chains = useChains(board);
  const listed = board.byDue([...ready, ...lingering], (t) => by(t) ?? t);
  const kind = (t: Task): DueGroup => {
    const s = by(t);
    const due = s ? makes(s) : t.due;
    return due ? dueKind(due, now) : "none";
  };
  const groups = byFolder
    ? inFolders(board, listed)
    : GROUPS.map(([g, label, cls]): [DueGroup, string, string, Task[]] => [g, label, cls, listed.filter((t) => kind(t) === g)]).filter(([, , , tasks]) => tasks.length > 0);
  // Chosen all, or a group at once (docs/ui/batch.md), as unfolded.
  useListed(groups.flatMap(([g, , , tasks]) => (closed.has(g) ? [] : tasks)));
  // Every job not done yet, wherever it was submitted; a chat's own are confirmed in the chat.
  const jobs = board.snapshot.ai_jobs.filter((j) => !j.chat);
  const none = within === undefined ? undefined : within === 7 ? tr("7 天内暂无要截止的可做事项") : tr("今天暂无要截止的可做事项");
  return (
    <>
      {within === undefined && <PluginPanels at="next" />}
      <StartTip ready={ready} now={now} />
      {jobs.length > 0 && (
        <section>
          <h2 className="group-title">{tr("AI 整理")}</h2>
          <div className="group">
            <JobRows jobs={jobs} board={board} path />
          </div>
        </section>
      )}
      {!groups.length && !jobs.length && !narrows(filter) && (
        <p className="empty">
          <EmptyArt />
          {none ?? tr("暂无可做的事项。可在文件夹中添加，或让 agent 拆分计划。")}
        </p>
      )}
      {!groups.length && narrows(filter) && (
        <div className="empty">
          <EmptyArt />
          <p>{none ?? (filter.tags.length || filter.badges ? tr("暂无符合筛选的可做事项") : tr("这些文件夹中暂无可做的事项"))}</p>
          <button className="text-btn" onClick={() => setFilter(board.me, "next", { folders: [null], tags: [], badges: undefined })}>
            {tr("查看全部")}
          </button>
        </div>
      )}
      {groups.map(([g, label, cls, tasks]) => {
        const open = !closed.has(g);
        return (
          <section key={g}>
            {choice.on ? (
              <GroupChoice label={label} className={cls} tasks={tasks} open={open} onOpen={() => setGroupClosed(board.me, g, false)} />
            ) : (
              <FoldTitle label={label} className={cls} open={open} count={tr("{{count}} 项", { count: tasks.length })} onToggle={() => setGroupClosed(board.me, g, open)} />
            )}
            <Fold open={open}>
              <IntoGroup tasks={tasks}>
                {tasks.map((t) => {
                  const follows = t.done_at === null && board.after(t).some((a) => a.done_at === null && goesOn(board)(a));
                  const unfolded = follows && chains.open.has(t.id);
                  return (
                    <Fragment key={t.id}>
                      <TaskRow
                        task={t}
                        board={board}
                        now={now}
                        path
                        underFolder={byFolder}
                        step
                        // Not in a desktop widget, which keeps to its view; nor one done a moment ago, lingering.
                        batchable={widgetLabel === null && t.done_at === null}
                        dueBy={by(t)}
                        leaving={leaving.has(t.id) && t.done_at !== null}
                        selected={selected === t.id}
                        chain={follows ? { open: unfolded, toggle: () => chains.toggle(t) } : undefined}
                        actions={actions}
                      />
                      <Fold open={unfolded}>
                        <Chain task={t} board={board} now={now} selected={selected} actions={actions} off={choice.on} />
                      </Fold>
                    </Fragment>
                  );
                })}
              </IntoGroup>
            </Fold>
          </section>
        );
      })}
    </>
  );
}

/** A group's title while tasks are being chosen: choosing all of its `tasks`, unfolded first, or letting
 * them go. */
function GroupChoice({ label, className, tasks, open, onOpen }: { label: string; className: string; tasks: Task[]; open: boolean; onOpen(): void }) {
  const choice = useChoice();
  const ids = tasks.map((t) => t.id);
  const chosen = ids.filter((id) => choice.has(id)).length;
  const choose = () => {
    if (!open) onOpen();
    choice.group(ids);
  };
  return (
    <h2 className={`group-title ${className}`}>
      <button className="fold-title" aria-pressed={chosen === ids.length} onClick={choose}>
        {label}
        <Box checked={chosen === ids.length ? true : chosen > 0 && "mixed"} />
      </button>
    </h2>
  );
}

/** What a folder holds to list: its pending tasks in dependency order and its sort, or a plugin's here,
 * with those ended kept in place among them, those of them folding away now, and the rest ended. */
function useHeld() {
  const { board } = useView();
  const { linger, leaving } = useMarks();
  const prefs = usePrefs();
  const kept = keptEnded(board, prefs.keep_done ?? 0, prefs.keep_chains === true, new Set(linger.keys()), leaving);
  const sortedBy = useBadgeSorts();
  return (folder: FolderId | null) => {
    const finished = board.ended(folder);
    const { shown, folding } = kept(finished);
    const plugin = sortedBy(folder);
    const open = board.order(
      board.contents(folder).filter((t) => t.done_at === null || shown.has(t.id)),
      (t) => t.done_at === null,
      board.sortBy(folder),
      plugin && rankBy(board, plugin),
    );
    return { open, folding, done: finished.filter((t) => !shown.has(t.id)) };
  };
}

type Holding = { folders: Folder[]; open: Task[]; folding: Set<TaskId>; jobs: AiJob[] };
type Unfolding = ReturnType<typeof useUnfolding>;

/** Which folders are unfolded in place here, and what a folder unfolds to: its folders, its AI jobs and
 * its pending tasks, or nothing when it holds none of them (docs/ui.md#布局). */
function useUnfolding(held: ReturnType<typeof useHeld>) {
  const { board } = useView();
  const opened = useOpenFolders(board.me);
  const holds = (f: FolderId): Holding | null => {
    const { open, folding } = held(f);
    const folders = board.subfolders(f);
    const jobs = board.snapshot.ai_jobs.filter((j) => j.folder_id === f && !j.chat);
    return folders.length + open.length + jobs.length > 0 ? { folders, open, folding, jobs } : null;
  };
  /** The tasks unfolded under `folders` that can be chosen, in order: not those of folders shared with
   * the user only to view. */
  const choosableUnder = (folders: Folder[]): Task[] =>
    folders.flatMap((f) => {
      const u = opened.has(f.id) ? holds(f.id) : null;
      return u ? [...choosableUnder(u.folders), ...(board.editable(f.id) ? u.open : [])] : [];
    });
  return { opened, holds, choosableUnder };
}

/** A folder's subfolders and tasks. The root always lists its folders, with a row to make one. */
export function FolderBody({ folder, now }: { folder: FolderId | null; now: Date }) {
  const { board } = useView();
  const marking = useMarking();
  const [showing, revealed] = useShowing(folder);
  const { selected } = useSelection();
  const actions = useTaskActions();
  const [doneOpen, setDoneOpen] = useState(false);
  const subs = board.subfolders(folder);
  const held = useHeld();
  const { open, folding, done } = held(folder);
  const unfolding = useUnfolding(held);
  const { opened, holds, choosableUnder } = unfolding;
  // A task to show here: in the middle, flashing, out of the folded completed ones if it is one of them.
  if (showing && !doneOpen && done.some((t) => t.id === showing.id)) setDoneOpen(true);
  const show = showing?.id;
  useEffect(() => {
    if (!show) return;
    document.querySelector(`[data-task="${show}"]`)?.scrollIntoView({ block: "center" });
    marking.flash([show]);
    revealed();
  }, [show, marking, revealed]);
  const jobs = board.snapshot.ai_jobs.filter((j) => j.folder_id === folder && !j.chat);
  // On a computer, the folders others share are in the sidebar.
  const wide = useWide();
  const theirs = folder === null && !wide ? board.sharedWithMe() : [];
  useListed([...choosableUnder(subs), ...choosableUnder(theirs), ...open, ...(doneOpen ? done : [])]);
  const listed = [...subs, ...theirs];
  const unfolded = listed.some((f) => opened.has(f.id) && holds(f.id));
  const inside = (folders: Folder[]): FolderId[] => folders.flatMap((f) => [f.id, ...inside(board.subfolders(f.id))]);
  return (
    <>
      {(subs.length > 0 || folder === null) && (
        <>
          <h2 className="group-title">
            <span>{tr("文件夹")}</span>
            {unfolded && (
              <Tip label={tr("全部收起")}>
                <button className="icon-btn fold-all" onClick={() => foldAway(board.me, inside(listed))}>
                  <Icon of={ChevronsDownUp} size={16} />
                </button>
              </Tip>
            )}
          </h2>
          <FolderList folder={folder} folders={subs} depth={0} now={now} unfolding={unfolding} />
        </>
      )}
      {theirs.length > 0 && (
        <>
          <h2 className="group-title">{tr("共享给我")}</h2>
          <div className="group folder-list">
            {theirs.map((f) => (
              <FolderItem key={f.id} folder={f} depth={0} now={now} unfolding={unfolding} />
            ))}
          </div>
        </>
      )}
      {open.length + done.length + jobs.length > 0 ? (
        <>
          <h2 className="group-title">
            <span>{tr("事项")}</span>
            <span>{tr("{{count}} 项可做", { count: open.filter((t) => board.status(t) === "ready").length })}</span>
          </h2>
          <div className="group tasks">
            {jobs.length > 0 && <JobRows jobs={jobs} board={board} />}
            {open.length > 0 && <RailList tasks={open} folding={folding} board={board} now={now} selected={selected} actions={actions} />}
            {done.length > 0 && (
              <button className={`row done-toggle${doneOpen ? " open" : ""}`} onClick={() => setDoneOpen(!doneOpen)}>
                <div className="row-inner">
                  {tr("已完成 {{count}} 项", { count: done.length })}
                  <span className="chev">
                    <Icon of={ChevronRight} size={18} />
                  </span>
                </div>
              </button>
            )}
            <Fold open={doneOpen} instant={showing !== null}>
              {done.map((t) => (
                <TaskRow key={t.id} task={t} board={board} now={now} batchable selected={selected === t.id} actions={actions} />
              ))}
            </Fold>
          </div>
        </>
      ) : (
        subs.length === 0 && (
          <p className="empty">
            <EmptyArt />
            {board.editable(folder) ? tr("暂无事项。可在下方输入，或让 agent 拆分计划。") : tr("暂无事项")}
          </p>
        )
      )}
    </>
  );
}

/** The folders in `folder`, `depth` levels in, which can be dragged into another order or into one
 * another unless it is shared with the user only to view; in the root, also a row to make one. */
function FolderList({ folder, folders, depth, now, unfolding }: { folder: FolderId | null; folders: Folder[]; depth: number; now: Date; unfolding: Unfolding }) {
  const { board } = useView();
  const newFolder = useNewFolder();
  const place = usePlaceFolder();
  const list = useRef<HTMLDivElement>(null);
  useRowDrag(list, ".folder-row", {
    places: (from) => folders.map((_, at) => ({ at, rows: () => moved(folders.length, from, at) })),
    drop: (from, to) => place(folders[from].id, folder, folders.filter((_, i) => i !== from)[to]?.id ?? null),
    canInto: (from, into) => into !== folder && board.canMove(folders[from].id, into),
    into: (from, into) => place(folders[from].id, into, null),
    off: !board.editable(folder),
  });
  return (
    <div className={`${depth === 0 ? "group " : ""}reorderable folder-list`} ref={list}>
      {folders.map((f) => (
        <FolderItem key={f.id} folder={f} depth={depth} now={now} unfolding={unfolding} />
      ))}
      {folder === null && (
        <button className="row add-row" onClick={() => newFolder(null)}>
          <div className="row-inner">
            <span className="folder-glyph">
              <Icon of={FolderPlus} size={22} />
            </span>
            {tr("新建文件夹")}
          </div>
        </button>
      )}
    </div>
  );
}

/** Folder `folder`'s row, and under it what it holds, unfolded in place while it is (docs/ui.md#布局). */
function FolderItem({ folder, depth, now, unfolding }: { folder: Folder; depth: number; now: Date; unfolding: Unfolding }) {
  const { board } = useView();
  const [, navigate] = useLocation();
  const holding = unfolding.holds(folder.id);
  const open = holding !== null && unfolding.opened.has(folder.id);
  return (
    <>
      <FolderRow
        folder={folder}
        board={board}
        depth={depth}
        unfold={holding && { open, toggle: () => setFolderOpen(board.me, folder.id, !open) }}
        onOpen={() => navigate(folderUrl(folder.id))}
      />
      {holding && (
        <Fold open={open}>
          <Unfolded folder={folder.id} holding={holding} depth={depth + 1} now={now} unfolding={unfolding} />
        </Fold>
      )}
    </>
  );
}

/** What folder `folder` holds, `depth` levels in: its folders, then its AI jobs and its pending tasks,
 * which stand where a folder's glyph does at that depth. */
function Unfolded({ folder, holding, depth, now, unfolding }: { folder: FolderId; holding: Holding; depth: number; now: Date; unfolding: Unfolding }) {
  const { board } = useView();
  const { selected } = useSelection();
  const actions = useTaskActions();
  const indent = 12 + 16 * depth;
  return (
    <div className="unfolded" style={{ "--indent": `${indent}px` }}>
      {holding.folders.length > 0 && <FolderList folder={folder} folders={holding.folders} depth={depth} now={now} unfolding={unfolding} />}
      {holding.jobs.length > 0 && <JobRows jobs={holding.jobs} board={board} />}
      {holding.open.length > 0 && <RailList tasks={holding.open} folding={holding.folding} board={board} now={now} selected={selected} actions={actions} unfolded={{ folder, indent }} />}
    </div>
  );
}

/** How folder `folder` shows here: as chosen, but as a list for a plugin's view not here now or not for it. */
export function useShownView(folder: FolderId | null): "list" | "graph" | PluginPageOf {
  const [view] = useFolderView();
  const views = usePluginViews(folder);
  if (view === "list" || view === "graph") return view;
  return views.find((v) => pluginViewKey(v.plugin.id, v.page.id) === view) ?? "list";
}

/** The switch between the views of `folder`: on a phone a select, once plugins add views to the two. */
export function FolderViewSeg({ folder }: { folder: FolderId | null }) {
  const [, setView] = useFolderView();
  const shown = useShownView(folder);
  const views = usePluginViews(folder);
  const wide = useWide();
  const value = typeof shown === "string" ? shown : pluginViewKey(shown.plugin.id, shown.page.id);
  const plugins = views.map((v): [FolderView, string] => [pluginViewKey(v.plugin.id, v.page.id), said(v.page.title)]);
  if (!wide && plugins.length) return <Select label={tr("视图")} items={[["list", tr("列表")], ["graph", tr("关系图")], ...plugins]} value={value} onChange={setView} />;
  return <Seg label={tr("视图")} items={[["list", tr("列表"), List], ["graph", tr("关系图"), Workflow], ...plugins]} value={value} onChange={setView} />;
}

// The graph pulls in React Flow and ELK, so it loads when first shown.
const Graph = lazy(() => import("./Graph"));

export function FolderGraph(props: { folder: FolderId | null; across: boolean; now: Date }) {
  return (
    <Suspense fallback={<div className="graph-area" />}>
      <Graph key={props.folder ?? "root"} {...props} />
    </Suspense>
  );
}

/** The user's completed tasks from every folder, the latest first, by the day they were completed. */
/** `tasks`, a group of rows the app orders, which drag into a folder of the sidebar where there is one. */
function IntoGroup({ tasks, children }: { tasks: Task[]; children: ReactNode }) {
  const { board } = useView();
  const actions = useTaskActions();
  const choice = useChoice();
  const sidebar = useWide();
  const list = useRef<HTMLDivElement>(null);
  useIntoDrag(list, ".row.task", {
    off: !sidebar || choice.on,
    // Not out of a plugin's folder out of the folder tree, which keeps what is in it.
    canInto: (from, folder) => folder !== tasks[from].folder_id && board.editable(tasks[from].folder_id) && board.shows(tasks[from].folder_id, "tree") && board.editable(folder),
    into: (from, folder) => actions.move(tasks[from], folder),
  });
  return (
    <div className="group tasks" ref={list}>
      {children}
    </div>
  );
}

export function DoneBody({ now }: { now: Date }) {
  const { board } = useView();
  const { selected } = useSelection();
  const actions = useTaskActions();
  const days = new Map<string, Task[]>();
  const done = board.snapshot.tasks.filter((t) => t.done_at !== null && board.mine(t) && board.shows(t.folder_id, "tree")).sort((a, b) => b.done_at! - a.done_at!);
  useListed(done);
  for (const t of done) {
    const day = upperFirst(formatDay(t.done_at!, now));
    days.set(day, [...(days.get(day) ?? []), t]);
  }
  if (!days.size)
    return (
      <p className="empty">
        <EmptyArt />
        {tr("暂无已完成的事项。")}
      </p>
    );
  return [...days].map(([day, tasks]) => (
    <section key={day}>
      <h2 className="group-title">{day}</h2>
      <IntoGroup tasks={tasks}>
        {tasks.map((t) => (
          <TaskRow key={t.id} task={t} board={board} now={now} path batchable selected={selected === t.id} actions={actions} />
        ))}
      </IntoGroup>
    </section>
  ));
}

export function SearchResults({ query, now }: { query: string; now: Date }) {
  const { board } = useView();
  const { selected } = useSelection();
  const actions = useTaskActions();
  const attachment = useOpenAttachment();
  const q = searching(query);
  const hits = board
    .sort(board.snapshot.tasks.filter((t) => board.shows(t.folder_id, "tree") && finds(q, t, board.attachments(t.id))))
    .sort((a, b) => Number(a.done_at !== null) - Number(b.done_at !== null));
  if (!hits.length)
    return (
      <p className="empty">
        <EmptyArt />
        {tr("未找到符合“{{v1}}”的事项。", { v1: query.trim() })}
      </p>
    );
  return (
    <>
      <h2 className="group-title">{tr("{{count}} 个结果", { count: hits.length })}</h2>
      <IntoGroup tasks={hits}>
        {hits.map((t) => (
          <TaskRow
            key={t.id}
            task={t}
            board={board}
            now={now}
            path
            selected={selected === t.id}
            found={{ list: board.attachments(t.id).filter((a) => names(q, a)), open: (a) => attachment.open(a, t.id) }}
            actions={actions}
          />
        ))}
      </IntoGroup>
      {attachment.viewer}
    </>
  );
}
