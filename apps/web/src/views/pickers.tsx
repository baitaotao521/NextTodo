// Panels for choosing: a folder or several, a task to link.

import { Check, ChevronRight } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import type { FolderId } from "../api/types/FolderId";
import type { Task } from "../api/types/Task";
import { type Board, matches } from "../domain/board";
import { isoDate } from "../domain/dates";
import { checkTitle } from "../domain/text";
import { useView } from "../session";
import { Box } from "../ui/controls";
import { Modal } from "../ui/feedback";
import { Back, Icon, Plus, Search } from "../ui/icons";
import { tint } from "../ui/tint";
import { Crumbs } from "./crumbs";
import { Calendar } from "./due";
import { FolderGlyph, useTaskColor } from "./folder-look";
import { FolderName } from "./share";
import { tr } from "../i18n";

/** Picks a folder or the root, checking `current`: to add to, the one picked so far; to move to, where
 * what is moved is now, which cannot be picked, nor can where `exclude`, a folder moved, may not go; for
 * a note for AI organizing, any; for a plugin, any but the root. The folders others share with the user
 * follow, apart. */
export function FolderPicker({
  mode,
  current,
  exclude,
  only,
  onPick,
  onClose,
}: {
  mode: "add" | "move" | "note" | "plugin";
  current?: FolderId | null;
  exclude?: FolderId;
  /** For a plugin limited to some folders, those it reads. */
  only?: (f: FolderId) => boolean;
  onPick(f: FolderId | null): void;
  onClose(): void;
}) {
  const { board } = useView();
  const row = (f: FolderId | null) => {
    const disabled = (mode === "move" && f === current) || (exclude !== undefined && !board.canMove(exclude, f));
    return (
      <button key={f ?? "root"} className="row" disabled={disabled} onClick={() => (onPick(f), onClose())}>
        <div className="row-inner" style={{ paddingLeft: 16 + Math.max(0, board.depth(f) - 1) * 22 }}>
          <FolderGlyph board={board} id={f} size={22} />
          <span className="folder-main">
            <span>
              <FolderName board={board} id={f} />
            </span>
          </span>
          {current === f && (
            <span className="text-primary">
              <Icon of={Check} />
            </span>
          )}
        </div>
      </button>
    );
  };
  // Those it can be put in: not where the user can only view (docs/ui/sharing.md); for a plugin, any but
  // the root.
  const tree = board.folderTree().filter((f) => (mode === "plugin" ? f !== null && (!only || only(f)) : board.editable(f)));
  const theirs = tree.filter((f) => board.ownerOf(f) !== board.me);
  return (
    <Modal title={{ add: tr("添加到"), move: tr("移动到"), note: tr("选择文件夹"), plugin: tr("选择文件夹") }[mode]} onClose={onClose}>
      <div className="group picker">{tree.filter((f) => board.ownerOf(f) === board.me).map(row)}</div>
      {theirs.length > 0 && (
        <>
          <h2 className="group-title">{tr("共享给我")}</h2>
          <div className="group picker">{theirs.map(row)}</div>
        </>
      )}
    </Modal>
  );
}

/** The user's own folders, the root first, and those others share with them, each in the folder list's
 * order. */
export function folderGroups(board: Board): { mine: (FolderId | null)[]; theirs: FolderId[] } {
  const tree = board.folderTree();
  return { mine: tree.filter((f) => board.ownerOf(f) === board.me), theirs: tree.filter((f): f is FolderId => f !== null && board.ownerOf(f) !== board.me) };
}

/** Ticks folders in a panel of its own, as `FolderCheckRows`; those others share with the user follow,
 * apart. */
export function FolderChecks({
  title,
  chosen,
  onChange,
  onClose,
}: {
  title: string;
  chosen: (FolderId | null)[];
  onChange(to: (FolderId | null)[]): void;
  onClose(): void;
}) {
  const { board } = useView();
  const { mine, theirs } = folderGroups(board);
  return (
    <Modal title={title} onClose={onClose}>
      <FolderCheckRows folders={mine} chosen={chosen} onChange={onChange} />
      {theirs.length > 0 && (
        <>
          <h2 className="group-title">{tr("共享给我")}</h2>
          <FolderCheckRows folders={theirs} chosen={chosen} onChange={onChange} />
        </>
      )}
    </Modal>
  );
}

/** Ticks `folders`, each with the folders inside it; the root is all of them. A folder inside one ticked
 * is ticked with it, and can't be on its own. */
export function FolderCheckRows({
  folders,
  chosen,
  onChange,
}: {
  folders: (FolderId | null)[];
  chosen: (FolderId | null)[];
  onChange(to: (FolderId | null)[]): void;
}) {
  const { board } = useView();
  const row = (f: FolderId | null) => {
    const on = chosen.includes(f);
    const within = chosen.some((c) => c !== f && board.inSubtree(f, c));
    // Ticked, a folder takes the place of those inside it.
    const toggle = () => onChange(on ? chosen.filter((c) => c !== f) : [...chosen.filter((c) => !board.inSubtree(c, f)), f]);
    return (
      <button key={f ?? "root"} className="row" role="checkbox" aria-checked={on || within} disabled={within} onClick={toggle}>
        <div className="row-inner" style={{ paddingLeft: 16 + Math.max(0, board.depth(f) - 1) * 22 }}>
          <FolderGlyph board={board} id={f} size={22} />
          <span className="folder-main">
            <span>
              <FolderName board={board} id={f} />
            </span>
          </span>
          <Box checked={on || within} />
        </div>
      </button>
    );
  };
  return <div className="group picker">{folders.map(row)}</div>;
}

/** Picks a task to come before (`pred`) or after (`succ`) `task`, of those it can be linked to, in the
 * same place (docs/design.md#依赖), finished ones too, to tie a task to how it came about: folder by
 * folder, finished ones last, as the folders page has them, starting in the
 * task's own and up to the shared folder it is in, if any; or by searching them all. Tasks that would
 * close a loop are shown but cannot be picked. One not there yet is created from the search, in the
 * folder the panel is at. */
export function TaskPicker({
  link,
  only,
  onPick,
  onClose,
}: {
  /** The task to link to, which way, and how to make one not there yet; without, for a plugin, any task. */
  link?: { task: Task; dir: "pred" | "succ"; onCreate(title: string, folder: FolderId | null): void };
  /** For a plugin limited to some folders, the tasks it reads. */
  only?: (t: Task) => boolean;
  onPick(t: Task): void;
  onClose(): void;
}) {
  const { board } = useView();
  const [query, setQuery] = useState("");
  // `move`: the last step, into a subfolder or up, whose way the folder's page slides in.
  const [nav, setNav] = useState<{ folder: FolderId | null; move?: "forth" | "back" }>({ folder: link?.task.folder_id ?? null });
  const top = link ? (board.sharedRoot(link.task.folder_id) ?? null) : null;
  // Deleted meanwhile, on another device say, out of the task's shared folder, the task moved, or out of the
  // folder tree, as a plugin's the task is in may be: from the top.
  const at = board.inTree(nav.folder) && (!link || (board.sharedRoot(nav.folder) ?? null) === top) ? nav.folder : top;
  const go = (folder: FolderId | null, move: "forth" | "back") => setNav({ folder, move });
  const field = useRef<HTMLLabelElement>(null);
  const color = useTaskColor();
  const searching = query.trim() !== "";
  // Another folder, or back at the root as this one went, and the results or the folder again, from
  // the top: of the modal's body, which scrolls, and nothing around it, the panel still sliding in.
  useLayoutEffect(() => {
    field.current!.parentElement!.scrollTo(0, 0);
  }, [at, searching]);
  const linked = new Set(link ? [link.task.id, ...(link.dir === "pred" ? board.before(link.task) : board.after(link.task)).map((t) => t.id)] : []);
  const choice = (t: Task) => board.shows(t.folder_id, "tree") && (!link || (!linked.has(t.id) && board.together(t, link.task))) && (!only || only(t));
  const choices = board.snapshot.tasks.filter(choice);
  const row = (t: Task, path: boolean) => {
    const loop = link && (link.dir === "pred" ? board.chain(link.task.id, t.id) : board.chain(t.id, link.task.id));
    const note = loop ? tr("添加后将形成循环") : path && board.place(t.folder_id);
    const status = board.status(t);
    return (
      <button key={t.id} className={`row dep ${status}`} disabled={!!loop} onClick={() => (onPick(t), onClose())}>
        <div className="row-inner">
          <span {...tint(`dot ${status}`, color(t))} />
          <span className="dep-main">
            <span className="dep-title">{t.title}</span>
            {note && <span className="dep-path">{note}</span>}
          </span>
        </div>
      </button>
    );
  };

  const q = query.trim().toLowerCase();
  let list;
  if (q) {
    // Finished ones last, as in the search's results.
    const found = board
      .sort(choices.filter((t) => matches(t, q)))
      .sort((a, b) => Number(a.done_at !== null) - Number(b.done_at !== null))
      .slice(0, 100);
    const title = link ? checkTitle(query) : null;
    list = (
      <>
        {(title?.ok || found.length > 0) && (
          <div className="group picker">
            {link && title?.ok && (
              <button className="row dep add-row" onClick={() => (link.onCreate(title.value, at), onClose())}>
                <div className="row-inner">
                  <Icon of={Plus} />
                  <span className="dep-main">
                    <span className="dep-title">{tr("新建“{{value}}”", { value: title.value })}</span>
                    <span className="dep-path">{tr("放在{{v1}}", { v1: board.place(at) })}</span>
                  </span>
                </div>
              </button>
            )}
            {found.map((t) => row(t, true))}
          </div>
        )}
        {!found.length && <p className="empty">{tr("未找到包含“{{v1}}”的事项。", { v1: query.trim() })}</p>}
      </>
    );
  } else {
    // Only the folders with something to pick, at any depth.
    // At the root, the folders others share with the user too.
    const subs = [...board.subfolders(at), ...(at === null ? board.sharedWithMe() : [])]
      .map((f) => ({ f, n: choices.filter((t) => board.inSubtree(t.folder_id, f.id)).length }))
      .filter(({ n }) => n > 0);
    const here = board.tasksIn(at).filter(choice);
    list = (
      // Gone back to the root by itself, it doesn't slide in: that answers no step of the user's.
      <div key={at ?? "root"} className={at === nav.folder && nav.move ? `page-${nav.move}` : undefined}>
        <h2 className="group-title">
          <span>
            <Crumbs board={board} folder={at} from={top} here go={(to) => go(to, "back")} />
          </span>
        </h2>
        <div className="group picker">
          {at !== null && at !== top && (
            <button className="row" onClick={() => go(board.parent(at), "back")}>
              <div className="row-inner">
                <span className="chev">
                  <Icon of={Back} size={18} />
                </span>
                <span className="folder-main">{tr("上一级")}</span>
              </div>
            </button>
          )}
          {subs.map(({ f, n }) => (
            <button key={f.id} className="row" onClick={() => go(f.id, "forth")}>
              <div className="row-inner">
                <FolderGlyph board={board} id={f.id} size={22} />
                <span className="folder-main">
                  <span>{f.name}</span>
                  <span className="folder-sub">{tr("{{count}} 项可选", { count: n })}</span>
                </span>
                <span className="chev">
                  <Icon of={ChevronRight} size={18} />
                </span>
              </div>
            </button>
          ))}
          {here.map((t) => row(t, false))}
        </div>
        {subs.length + here.length === 0 && (
          <p className="empty">
            {link
              ? tr("{{v1}}可在上方输入标题新建。", { v1: at === top ? tr("暂无可选的事项。") : tr("此处暂无可选的事项。") })
              : at === top
                ? tr("暂无可选的事项。")
                : tr("此处暂无可选的事项。")}
          </p>
        )}
      </div>
    );
  }
  return (
    <Modal title={link ? (link.dir === "pred" ? tr("添加前置") : tr("添加后续")) : tr("选择事项")} onClose={onClose}>
      <label className="search" ref={field}>
        <Icon of={Search} size={18} />
        {/* Back from the results, the folder's page shows again without sliding in. */}
        <input value={query} onChange={(e) => (setQuery(e.target.value), setNav({ folder: at }))} placeholder={link ? tr("搜索或新建") : tr("搜索")} autoComplete="off" />
      </label>
      {list}
    </Modal>
  );
}

/** Picks a day on a month's calendar, from `value`, or today. */
export function DatePicker({ title = tr("选择日期"), value, onPick, onClose }: { title?: string; value?: string; onPick(date: string): void; onClose(): void }) {
  const [date, setDate] = useState(() => value ?? isoDate(new Date()));
  return (
    <Modal title={title} onClose={onClose}>
      <Calendar value={date} onChange={setDate} onPicked={onPick} />
    </Modal>
  );
}
