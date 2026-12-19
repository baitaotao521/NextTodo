// What can be done to a folder: make one inside it, tidy it with AI, share, rename, move, delete. From
// the buttons on its page, or by right-clicking it on a computer.

import { ArrowDownUp, Copy, EyeOff, FileText, FolderInput, FolderPlus, GripVertical, ListChecks, type LucideIcon, NotebookPen, Palette, Pencil, WandSparkles } from "lucide-react";
import { Switch as Toggle } from "radix-ui";
import { type ReactElement, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { v7 as uuidv7 } from "uuid";
import { useLocation } from "wouter";
import type { AiJob } from "../api/types/AiJob";
import type { Folder } from "../api/types/Folder";
import type { FolderId } from "../api/types/FolderId";
import type { Op } from "../api/types/Op";
import type { SortBy } from "../api/types/SortBy";
import { aiReady } from "../ai";
import { MAX_OPS, lastKey } from "../domain/apply";
import { copyFolder, copyName, copyPlace } from "../domain/copy";
import { useKeptOn } from "../kept";
import { localTime } from "../domain/dates";
import { rekey, sortOp } from "../domain/reorder";
import { checkFolderName, checkJobText } from "../domain/text";
import { TIDY_SHOWN, tidyOpen } from "../domain/tidy";
import { useBuiltIn, useCommit, useCommitCopy, usePrefs, useSession, useSetPrefs, useUndo, useView } from "../session";
import { Modal, Tip, useFeedback } from "../ui/feedback";
import { Hourglass, Clock, Ellipsis, Folder as FolderIcon, Icon, Paperclip, Plus, Puzzle, Trash2, Users } from "../ui/icons";
import { jobReminders } from "../remind-settings";
import { isSendKey, useEnterSends } from "../ui/keys";
import { ContextMenu, type MenuItem, MenuButton } from "../ui/menu";
import { useAiNote } from "./AiNotes";
import { setBadgeSort, useBadgeSorters, useBadgeSorts } from "./badge-sort";
import { useBatch } from "./batch";
import { FolderLookDialog } from "./folder-look";
import { attachmentsUrl, folderUrl, settingsUrl, useDescribe } from "./nav";
import { FolderPicker } from "./pickers";
import { SharePanel, lost, shareable, sharer } from "./share";
import { TidyPromptChips, TidyPromptList, withPrompt } from "./tidy-prompts";
import { tr } from "../i18n";
import { inPanel } from "../desktop";
import { usePluginMenu } from "./plugin-menus";
import { said } from "./plugin-switches";
import { PluginIcon } from "./PluginPages";
import { useOpenFolders } from "./open-folders";

/** Asks for a name and makes a folder inside `parent`. */
export function useNewFolder() {
  const { prompt, snack } = useFeedback();
  const commit = useCommit();
  const { store } = useSession();
  return async (parent: FolderId | null) => {
    const name = await prompt({ title: tr("新建文件夹"), label: tr("名称"), ok: tr("新建"), check: checkFolderName });
    if (name === null) return;
    const sort_key = lastKey(store.getView().board.subfolders(parent).map((f) => f.sort_key));
    if (commit([{ op: "folder.create", id: uuidv7(), name, sort_key, ...(parent && { parent_id: parent }) }])) snack(tr("已新建“{{name}}”", { name }));
  };
}

/** Asks for a name and copies `f` with all in it, beside it (docs/design.md#文件夹). */
function useCopyFolder() {
  const { prompt, snack } = useFeedback();
  const commitCopy = useCommitCopy();
  const undo = useUndo();
  const { store } = useSession();
  return async (f: Folder) => {
    const parent = copyPlace(store.getView().board, f.id);
    const taken = (n: string) => store.getView().board.subfolders(parent).some((s) => s.name === n);
    const name = await prompt({
      title: tr("复制“{{name}}”", { name: f.name }),
      label: tr("名称"),
      value: copyName(f.name, taken),
      hint: tr("连同子文件夹、事项、附件和先后关系一并复制，事项均恢复为待办"),
      ok: tr("复制"),
      check: checkFolderName,
    });
    // As it is now: it may have changed, or moved, while the name was asked for.
    const board = store.getView().board;
    if (name === null || !board.folder(f.id)) return;
    const place = copyPlace(board, f.id);
    // Right after it; or, shared with the user, last at their root.
    const id = uuidv7();
    const wanted: { id: string; sort_key: string }[] = [...board.subfolders(place)];
    const at = wanted.findIndex((s) => s.id === f.id);
    wanted.splice(at < 0 ? wanted.length : at + 1, 0, { id, sort_key: "" });
    const keys = rekey(wanted, id);
    const copied = copyFolder(board, f.id, place, { id, name, sort_key: keys.find((k) => k.id === id)!.sort_key });
    const ops: Op[] = [...keys.filter((k) => k.id !== id).map((k): Op => ({ op: "folder.update", ...k })), ...copied.ops];
    if (ops.length > MAX_OPS) return snack(tr("文件夹内容过多，一次最多复制 {{MAX_OPS}} 项（文件夹、事项、依赖和附件合计）", { MAX_OPS }));
    const r = await commitCopy(ops, copied.files, tr("复制文件夹"));
    if (r) snack({ text: tr("已复制为“{{name}}”", { name }), action: tr("撤销"), onAction: () => undo(r.id) });
  };
}

/** Puts `folder` in `parent`, before the folder `before` there, or last; moved into another folder, says
 * so, with the undo. */
export function usePlaceFolder() {
  const { store } = useSession();
  const commit = useCommit();
  const undo = useUndo();
  const { snack } = useFeedback();
  return (folder: FolderId, parent: FolderId | null, before: FolderId | null) => {
    const board = store.getView().board;
    const f = board.folder(folder)!;
    const there = board.subfolders(parent);
    const wanted = there.filter((s) => s.id !== folder);
    const at = before ? wanted.findIndex((s) => s.id === before) : wanted.length;
    if (there[at]?.id === folder) return;
    wanted.splice(at, 0, f);
    const keys = rekey(wanted, folder);
    const sort_key = keys.find((k) => k.id === folder)?.sort_key;
    const moved = parent !== f.parent_id;
    // Moved, it may keep the key it had: last in a folder, say, as it was last in another.
    const ops: Op[] = [
      ...keys.filter((k) => k.id !== folder).map((k): Op => ({ op: "folder.update", ...k })),
      { op: "folder.update", id: folder, ...(sort_key && { sort_key }), ...(moved && { parent_id: parent }) },
    ];
    const r = commit(ops);
    if (r && moved) snack({ text: tr("已移至“{{v1}}”{{v2}}", { v1: board.folderName(parent), v2: lost(r.effects) }), action: tr("撤销"), onAction: () => undo(r.id) });
  };
}

/** Asks what to do with the tasks directly in a folder, or the looks of it and the folders in it, and
 * hands that to AI, which suggests it (docs/ai.md#整理文件夹); `panel` is where it asks. Started `from`
 * what an organizing job left of its text, changing tasks there are (docs/ai.md#添加), it asks that,
 * and the job goes as the tidying is asked for. */
export function useTidy(): { start(folder: FolderId | null, from?: Pick<AiJob, "id" | "text" | "updated_at">): void; panel: ReactNode } {
  const { snack } = useFeedback();
  const commit = useCommit();
  const { user, store } = useSession();
  const [, navigate] = useLocation();
  const [asking, setAsking] = useState<{ folder: FolderId | null; text: string; from?: Pick<AiJob, "id" | "updated_at"> } | null>(null);
  const { board } = useView();
  // Not for a folder shared with the user only to view from now on.
  if (asking && !board.editable(asking.folder)) setAsking(null);
  const start = async (folder: FolderId | null, from?: Pick<AiJob, "id" | "text" | "updated_at">) => {
    const board = store.getView().board;
    const tasks = board.contents(folder).length > 0;
    // Nor a folder whose look it could change: the root has none, and only its owner restyles a shared one.
    if (!tasks && !board.subfolders(folder).length && (folder === null || sharer(board, folder))) return snack(tr("此处暂无事项"));
    if (!(await aiReady(user.id))) {
      snack(tr("请先选择 AI 整理使用的模型"));
      return navigate(settingsUrl("ai"));
    }
    setAsking({ folder, text: from?.text ?? "", from: from && { id: from.id, updated_at: from.updated_at } });
  };
  const submit = (text: string, apply: boolean) => {
    if (!asking) return;
    const { folder, from } = asking;
    const reminders = jobReminders(store.getView().board);
    const op = {
      op: "ai_job.create",
      id: uuidv7(),
      kind: "tidy",
      text,
      local_time: localTime(new Date()),
      ...(folder && { folder_id: folder }),
      ...(reminders && { reminders }),
      ...(apply && { apply }),
    } as const;
    // As it was when handed over: not one another device brought back meanwhile.
    if (commit([op, ...(from ? [{ op: "ai_job.delete", id: from.id, if_updated_at: from.updated_at } as const] : [])])) snack(apply ? tr("已提交整理，完成后直接应用") : tr("已提交整理，完成后在列表顶部确认建议"));
  };
  return { start: (folder, from) => void start(folder, from), panel: asking && <TidyRequest initial={asking.text} open={tidyOpen(board, asking.folder)} onSubmit={submit} onClose={() => setAsking(null)} /> };
}

/** Whether tidyings are asked to be applied as they come, as last picked on this device. */
function useTidyApply(): [boolean, (on: boolean) => void] {
  return useKeptOn("nexttodo.tidyApply");
}

/** The request for a tidying, in a box of many lines, sent by the keys set on the device; quick
 * instructions put in what they say, and their list, in its place, changes them. */
function TidyRequest({ initial, open, onSubmit, onClose }: { initial: string; open: number; onSubmit(text: string, apply: boolean): void; onClose(): void }) {
  const [text, setText] = useState(initial);
  const [editing, setEditing] = useState(false);
  const [apply, setApply] = useTidyApply();
  const [enterSends] = useEnterSends();
  const [error, setError] = useState("");
  const area = useRef<HTMLTextAreaElement>(null);
  // At the end of what is there, to add to it.
  useEffect(() => area.current!.setSelectionRange(initial.length, initial.length), [initial]);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const c = checkJobText(text);
    if (!c.ok) return setError(c.error);
    if (!c.value.trim()) return setError(tr("要求不能为空"));
    onSubmit(c.value, apply);
    onClose();
  };
  const form = useId();
  if (editing) return <TidyPromptList onBack={() => setEditing(false)} onClose={onClose} />;
  return (
    <Modal
      title={tr("AI 整理事项")}
      onClose={onClose}
      focus={area}
      footer={
        <>
          <button type="button" className="text-btn" onClick={onClose}>
            {tr("取消")}
          </button>
          <button className="filled-btn" form={form}>
            {tr("开始整理")}
          </button>
        </>
      }
    >
      <form id={form} onSubmit={submit}>
        {open > TIDY_SHOWN && (
          <p className="group-note">{tr("未完成的事项有 {{open}} 项，AI 仅读取前 {{max}} 项：先读取该文件夹的，再依次读取子文件夹的。", { open, max: TIDY_SHOWN })}</p>
        )}
        <label className={`field${error ? " error" : ""}`}>
          {tr("要求")}
          <textarea
            ref={area}
            className="job-text"
            rows={5}
            value={text}
            aria-invalid={error ? true : undefined}
            onChange={(e) => (setText(e.target.value), setError(""))}
            onKeyDown={(e) => {
              if (isSendKey(e, enterSends)) {
                e.preventDefault();
                e.currentTarget.form!.requestSubmit();
              }
            }}
          />
          {error ? (
            <span className="hint error-text" role="alert">
              {error}
            </span>
          ) : (
            <span className="hint">{tr("可新建、修改、完成、删除、移动事项，调整先后和顺序，设置文件夹的颜色和图标{{v1}}", { v1: apply ? "" : tr("，执行前逐条确认") })}</span>
          )}
        </label>
        <TidyPromptChips onPick={(p) => (setText(withPrompt(text, p)), setError(""))} onEdit={() => setEditing(true)} />
        <label className="field field-switch">
          <span>
            {tr("整理完直接应用")}
            <span className="hint">{tr("不逐条确认，应用后可撤销")}</span>
          </span>
          <Toggle.Root className="switch" checked={apply} onCheckedChange={setApply}>
            <Toggle.Thumb />
          </Toggle.Root>
        </label>
      </form>
    </Modal>
  );
}

interface FolderActions {
  /** Its menu (docs/ui.md#交互细节): the folder page's "…", with `batch`, choosing its tasks there in place of
   * tidying them, which the page has as a button of its own; or, without, its right-click menu. */
  menu(batch?: MenuItem): MenuItem[];
  /** Tidying its tasks with AI, unless the AI plugin is off here or the user can only view them. */
  tidy: MenuItem | null;
  /** Whether the user can change what it holds, not only view it. */
  editable: boolean;
  panel: ReactNode;
}

/** The actions on `folder`, and the panel that moving, tidying or sharing it opens: in the root, making a
 * folder in it, the two of AI and its attachments; in a folder of the user's own, the most used in a row
 * of icons and those used less under 更多…; in one someone shares with the user, not changing that folder
 * itself, which is its owner's to do; in one shared with the user only to view, the few left. None for a
 * folder deleted meanwhile, say on another device. */
function useFolderActions(folder: FolderId | null): FolderActions | null {
  const commit = useCommit();
  const undo = useUndo();
  const { prompt, confirm, snack } = useFeedback();
  const newFolder = useNewFolder();
  const copy = useCopyFolder();
  const place = usePlaceFolder();
  const tidy = useTidy();
  const note = useAiNote(folder);
  const [location, navigate] = useLocation();
  const [moving, setMoving] = useState(false);
  const [sharing, setSharing] = useState(false);
  const plugins = usePluginMenu(folder === null ? null : { folder });
  const [styling, setStyling] = useState(false);
  const describe = useDescribe();
  const { board } = useView();
  const { user } = useSession();
  const hidden = usePrefs().hidden_from_next ?? [];
  const setPrefs = useSetPrefs();
  // A page of the main window's, which the menu bar panel has no room for.
  const attaching = useBuiltIn("attachments") && !inPanel ? [{ icon: Paperclip, label: tr("附件"), onSelect: () => navigate(attachmentsUrl(folder)) }] : [];
  const aiOn = useBuiltIn("ai");
  const tidying = aiOn ? { icon: WandSparkles, label: tr("AI 整理事项"), onSelect: () => tidy.start(folder) } : null;
  const noting = aiOn ? [{ icon: NotebookPen, label: tr("AI 说明"), onSelect: note.start }] : [];
  /** Choosing tasks on the folder page, or tidying them in the right-click menu. */
  const either = (batch?: MenuItem) => (batch ? [batch] : tidying ? [tidying] : []);
  if (folder === null) {
    const panel = (
      <>
        {tidy.panel}
        {note.panel}
      </>
    );
    const create = { icon: FolderPlus, label: tr("新建文件夹"), onSelect: () => newFolder(null) };
    return { menu: (batch) => [create, ...(batch ? [] : either()), ...noting, ...(batch ? [batch] : []), ...attaching], tidy: tidying, editable: true, panel };
  }
  const f = board.folder(folder);
  if (!f) return null;

  const rename = async () => {
    const name = await prompt({ title: tr("重命名文件夹"), label: tr("名称"), value: f.name, ok: tr("保存"), check: checkFolderName });
    if (name !== null && name !== f.name) commit([{ op: "folder.update", id: f.id, name }]);
  };
  const remove = async () => {
    const inside = [...board.snapshot.tasks].filter((t) => t.folder_id && board.inSubtree(t.folder_id, f.id)).length;
    const body = inside ? tr("其中的子文件夹和 {{count}} 个事项将一并删除，可撤销。", { count: inside }) : tr("其中的子文件夹将一并删除，可撤销。");
    if (!(await confirm({ title: tr("删除“{{name}}”？", { name: f.name }), body, ok: tr("删除"), danger: true }))) return;
    const r = commit([{ op: "folder.delete", id: f.id }]);
    if (!r) return;
    // Out of a page that has gone with it.
    const shown = location.match(/^\/folders\/([^/]+)$/)?.[1];
    if (shown && board.inSubtree(shown, f.id)) navigate(folderUrl(f.parent_id), { replace: true });
    snack({ text: tr("已删除“{{name}}”", { name: f.name }), action: tr("撤销"), onAction: () => undo(r.id) });
  };

  const theirs = sharer(board, f.id);
  const copying = { icon: Copy, label: tr("复制…"), onSelect: () => void copy(f) };
  // Shown on the folder's page, which the menu bar panel and the desktop widgets have no room for.
  const describing = inPanel ? [] : [{ icon: FileText, label: f.description ? tr("编辑描述") : tr("添加描述"), onSelect: () => describe(f.id) }];
  // The user's own, in a folder shared with them or one they can only see too (docs/design.md#接下来).
  const away = hidden.includes(f.id);
  const hiding = {
    icon: EyeOff,
    label: tr("不在“接下来”中显示"),
    checked: away,
    onSelect: () => {
      const rest = hidden.filter((id) => id !== f.id);
      if (!setPrefs({ hidden_from_next: away ? (rest.length ? rest : null) : [...hidden, f.id] })) return;
      snack(away ? tr("“{{name}}”已在“接下来”中显示", { name: f.name }) : tr("“{{name}}”已不在“接下来”中显示", { name: f.name }));
    },
  };
  const sharingItem = shareable(board, f.id) && !user.local ? [{ icon: Users, label: tr("共享…"), onSelect: () => setSharing(true) }] : [];
  const viewing = !board.editable(f.id);
  if (viewing && (moving || styling)) {
    setMoving(false);
    setStyling(false);
  }
  const create = { icon: FolderPlus, label: tr("新建子文件夹"), onSelect: () => newFolder(f.id) };
  const more = (items: MenuItem[]): MenuItem => ({ icon: Ellipsis, label: tr("更多"), items });
  const menu = (batch?: MenuItem): MenuItem[] =>
    viewing
      ? [...sharingItem, ...attaching, ...(theirs ? [copying] : []), ...plugins.items]
      : theirs
        ? [create, ...either(batch), ...sharingItem, ...attaching, more([...describing, ...noting, copying, hiding, ...plugins.items])]
        : [
            { ...create, label: tr("新建"), row: true },
            { icon: Pencil, label: tr("重命名"), row: true, onSelect: rename },
            { icon: FolderInput, label: tr("移动"), row: true, onSelect: () => setMoving(true) },
            { icon: Trash2, label: tr("删除"), danger: true, row: true, onSelect: remove },
            ...either(batch),
            ...sharingItem,
            ...attaching,
            more([{ icon: Palette, label: tr("颜色和图标…"), onSelect: () => setStyling(true) }, ...describing, ...noting, copying, hiding, ...plugins.items]),
          ];
  return {
    menu,
    tidy: viewing ? null : tidying,
    editable: !viewing,
    panel: (
      <>
        {tidy.panel}
        {note.panel}
        {moving && <FolderPicker mode="move" current={f.parent_id} exclude={f.id} onPick={(parent) => place(f.id, parent, null)} onClose={() => setMoving(false)} />}
        {sharing && <SharePanel folder={f.id} onClose={() => setSharing(false)} />}
        {styling && <FolderLookDialog board={board} folder={f} onClose={() => setStyling(false)} />}
        {plugins.dialog}
      </>
    ),
  };
}

/** The buttons of the folder shown, or of the root: tidying it, often wanted, on its own, and "…" with
 * the rest of what its right-click menu has and choosing its tasks for
 * [batch operations](docs/ui/batch.md). */
export function FolderMenu({ folder }: { folder: FolderId | null }) {
  const actions = useFolderActions(folder);
  const { snack } = useFeedback();
  const { board } = useView();
  const batch = useBatch();
  const opened = useOpenFolders(board.me);
  if (!actions) return null;
  const { tidy, editable, panel } = actions;
  // Its tasks, and those of the folders unfolded in it that can be chosen, not only to view (docs/ui.md#布局).
  const any = (f: FolderId | null): boolean =>
    board.contents(f).length > 0 || [...board.subfolders(f), ...(f === null ? board.sharedWithMe() : [])].some((s) => opened.has(s.id) && board.editable(s.id) && any(s.id));
  const choose = () => (any(folder) ? batch.start() : snack(tr("此处暂无事项")));
  const items = actions.menu(editable ? { icon: ListChecks, label: tr("批量操作"), onSelect: choose } : undefined);
  return (
    <>
      <SortButton folder={folder} editable={editable} />
      {tidy && (
        <Tip label={tidy.label}>
          <button className="icon-btn" onClick={tidy.onSelect}>
            <Icon of={tidy.icon} />
          </button>
        </Tip>
      )}
      {items.length > 0 && <MenuButton label={tr("文件夹操作")} items={items} />}
      {panel}
    </>
  );
}

/** How the folder shown, or the root, lists its tasks (docs/design.md#排序), which those who can edit it
 * choose; or, for the user alone, here, by a plugin's badges (docs/design/plugins/runtime.md). Pressed while
 * not by hand. */
function SortButton({ folder, editable }: { folder: FolderId | null; editable: boolean }) {
  const { board } = useView();
  const commit = useCommit();
  const plugins = useBadgeSorters();
  const plugin = useBadgeSorts()(folder);
  const by = board.sortBy(folder) ?? null;
  const choices: [SortBy | null, LucideIcon, string][] = [
    [null, GripVertical, tr("自定义")],
    ["due", Clock, tr("截止")],
    ["start", Hourglass, tr("可做时间")],
    ["created", Plus, tr("创建时间")],
  ];
  const items: MenuItem[] = [
    ...(editable ? choices : []).map(([value, icon, label]): MenuItem => ({
      icon,
      label,
      checked: !plugin && value === by,
      onSelect() {
        setBadgeSort(board.me, folder, null);
        if (value !== by) commit([sortOp(folder, value)]);
      },
    })),
    ...plugins.map((p, i): MenuItem => ({
      icon: Puzzle,
      picture: <PluginIcon k={p.package!} path={p.package!.manifest.icon} />,
      label: said(p.package!.manifest.badges!.sort!),
      checked: p.id === plugin?.id,
      apart: editable && i === 0,
      onSelect: () => setBadgeSort(board.me, folder, p.id),
    })),
    ...(plugin ? [{ icon: FolderIcon, label: tr("按文件夹的排序方式"), apart: true, onSelect: () => setBadgeSort(board.me, folder, null) }] : []),
  ];
  if (!items.length) return null;
  return (
    <MenuButton label={tr("排序方式")} items={items} className={`icon-btn${by || plugin ? " on" : ""}`}>
      <Icon of={ArrowDownUp} />
    </MenuButton>
  );
}

/** Right-clicking `children`, a row standing for the folder (`null` for the root), opens its menu. */
export function FolderContextMenu({ folder, children }: { folder: FolderId | null; children: ReactElement }) {
  const actions = useFolderActions(folder);
  const items = actions?.menu() ?? [];
  return (
    <>
      <ContextMenu items={items}>{children}</ContextMenu>
      {actions?.panel}
    </>
  );
}
