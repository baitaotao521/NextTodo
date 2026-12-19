// Attachments (docs/ui/attachments.md): a task's in its details, pictures as thumbnails and other files as
// rows, which open, save, are renamed and deleted there; the picture viewer; and the files staged in an
// add box to go with what is added there.

import { Camera, CircleAlert, CloudOff, Copy, Download, ExternalLink, FileText, File as FileIcon, FolderOpen, Image as ImageIcon, Images, LoaderCircle, type LucideIcon, Pencil, Quote } from "lucide-react";
import { App } from "../capacitor";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { writeAttachment } from "../mobile";
import { NextTodo } from "../native";
import { accountKey } from "../accounts";
import { ApiError, app, phoneApp } from "../api/http";
import type { Attachment } from "../api/types/Attachment";
import type { AttachmentId } from "../api/types/AttachmentId";
import type { Mutation } from "../api/types/Mutation";
import type { TaskId } from "../api/types/TaskId";
import { PICTURES, type Planned, addOps, bytesOf, isPicture, pathLink, plan, split } from "../attach";
import * as desktop from "../desktop";
import { checkFileName } from "../domain/text";
import { useCommit, useConnection, useSession, useUndo, useView } from "../session";
import type { Staged } from "../sync/drafts";
import { dropFiles } from "../sync/files";
import { download } from "../ui/files";
import { Tip, forUser, useFeedback } from "../ui/feedback";
import { useMedia } from "../ui/hooks";
import { Folder as FolderIcon, Icon, Plus, Trash2, X } from "../ui/icons";
import { ContextMenu, MenuButton, type MenuItem } from "../ui/menu";
import { tr } from "../i18n";
import { PictureViewer } from "./picture-viewer";

/** What a browser opens in a tab of its own rather than downloading: what runs no script there
 * (docs/web.md#附件). Text is opened as plain text. */
const TABBED = new Set([...PICTURES, "application/pdf"]);

/** `320 KB`, `1.2 MB`: as the server's tools say it (`crates/server/src/tools/text.rs`). */
export function sizeLabel(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.ceil(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1).replace(/\.0$/, "")} MB`;
}

const fileIcon = (type: string): LucideIcon => (type.startsWith("image/") ? ImageIcon : type.startsWith("text/") || type === "application/pdf" ? FileText : FileIcon);

/** The files the outbox has yet to send, waiting to be uploaded: added, or saved back. */
export const waitingIn = (queued: Mutation[]) => new Set(queued.flatMap((m) => m.ops.flatMap((op) => (op.op === "attachment.add" ? [op.id] : op.op === "attachment.save" ? [op.file] : []))));

/** An object URL of the file, kept here or downloaded, while it is shown; `failed` when it could not
 * be had, tried again once the server can be reached, or when the picture is one the browser cannot
 * show, as its `<img>` says by calling `unreadable`. */
function useFileUrl(file: string, type: string) {
  const { files } = useSession();
  const online = useConnection() === "online";
  const [shown, setShown] = useState<{ file?: string; url?: string; failed?: "unreached" | "unreadable" }>({});
  // Of the file shown before, as the viewer goes to another, while this one comes: not this one's.
  const now = shown.file === file ? shown : {};
  const again = now.failed === "unreached" && online;
  useEffect(() => {
    let live = true;
    let url: string | undefined;
    files.blob({ file, type }).then(
      (b) => {
        if (!live) return;
        url = URL.createObjectURL(b);
        setShown({ file, url });
      },
      (e) => {
        if (!(e instanceof ApiError)) throw e;
        if (live) setShown({ file, failed: "unreached" });
      },
    );
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [files, file, type, again]);
  return { url: now.url, failed: !!now.failed, unreadable: () => setShown({ file, failed: "unreadable" }) };
}

/** Saves `file`, what `as` says it is: in the apps where the user picks, in a browser as a download; not once
 * `signal` is aborted while the file is written. What to say of where it went; nothing when the user cancelled, or
 * when the browser has it. */
export async function saveFile(as: Pick<Attachment, "id" | "name" | "type">, file: Blob, signal?: AbortSignal): Promise<string | undefined> {
  if (phoneApp) {
    await writeAttachment(as, file);
    if (signal?.aborted) throw signal.reason;
    const { saved } = await NextTodo.saveAttachment({ id: as.id, name: as.name, type: as.type });
    return saved && tr("已保存“{{saved}}”", { saved });
  }
  if (app === "desktop") {
    const to = await desktop.saveAttachment(as, file);
    return to ? tr("已保存到 {{to}}", { to }) : undefined;
  }
  download(as.name, file);
}

/** Opening and saving attachments' files: in the app by its native part, in a browser in a tab or as
 * a download (docs/web.md#附件). */
function useFileActions() {
  const { files, user } = useSession();
  const { snack } = useFeedback();
  const failed = (what: string) => (e: unknown) => snack(forUser(what, e));
  return {
    open(a: Attachment) {
      if (phoneApp) {
        return void files
          .blob(a)
          .then((b) => writeAttachment(a, b))
          .then(() => NextTodo.openAttachment({ id: a.id, name: a.name, type: a.type }))
          .catch(failed(tr("打开附件")));
      }
      if (app === "desktop") {
        const account = accountKey(user.id);
        return void files
          .blob(a)
          .then((b) => desktop.openAttachment(a, b, account))
          .then(
            (left) =>
              left &&
              snack({
                text: tr("“{{name}}”的改动未保存，已打开电脑上的副本", { name: a.name }),
                action: tr("显示文件"),
                onAction: () => void desktop.savingBack.reveal(account, a.id).catch(failed(tr("在文件管理器中显示"))),
                news: true,
              }),
          )
          .catch(failed(tr("打开附件")));
      }
      const text = a.type.startsWith("text/");
      // The tab opens now, while the click still allows it; the file comes after.
      const tab = text || TABBED.has(a.type) ? window.open("", "_blank") : null;
      files.blob(a).then(
        (b) => {
          if (!tab) return download(a.name, b);
          tab.opener = null;
          const url = URL.createObjectURL(text ? new Blob([b], { type: "text/plain; charset=utf-8" }) : b);
          tab.location.href = url;
          setTimeout(() => URL.revokeObjectURL(url), 60_000);
        },
        (e) => {
          tab?.close();
          failed(tr("打开附件"))(e);
        },
      );
    },
    save(a: Attachment) {
      files
        .blob(a)
        .then((b) => saveFile(a, b))
        .then((said) => said && snack(said), failed(app ? tr("保存附件") : tr("下载附件")));
    },
    copy(a: Attachment) {
      // Written now, while the click or key still allows it, with the picture to come.
      void navigator.clipboard.write([new ClipboardItem({ "image/png": files.blob(a).then(png) })]).then(() => snack(tr("已拷贝图片")), failed(tr("拷贝图片")));
    },
  };
}

/** Whether pictures can be copied: not in the phone apps, nor where the page is not served securely
 * (a server on plain HTTP), as there is no clipboard to write to then. */
const copyable = !phoneApp && "ClipboardItem" in window;

/** A picture as PNG, the one kind of picture every clipboard takes. */
async function png(b: Blob): Promise<Blob> {
  if (b.type === "image/png") return b;
  const picture = await createImageBitmap(b);
  const canvas = new OffscreenCanvas(picture.width, picture.height);
  canvas.getContext("2d")!.drawImage(picture, 0, 0);
  return canvas.convertToBlob();
}

/** What can be done to an attachment, from its menu and the viewer's bar: only opening and saving it
 * unless its task can be changed (`editable`); referring to it in the description, with `refer`, where
 * it is that description being edited. */
export function useAttachmentActions(editable: (a: Attachment) => boolean, refer?: (a: Attachment) => void) {
  const commit = useCommit();
  const undo = useUndo();
  const { prompt, snack } = useFeedback();
  const file = useFileActions();
  const rename = async (a: Attachment) => {
    const name = await prompt({ title: tr("重命名附件"), label: tr("名称"), value: a.name, select: split(a.name)[0].length, ok: tr("保存"), check: checkFileName });
    if (name !== null && name !== a.name) commit([{ op: "attachment.update", id: a.id, name }]);
  };
  /** `afterRemove`: what follows deleting it, once deleted. */
  const remove = (a: Attachment, afterRemove?: () => void) => {
    const r = commit([{ op: "attachment.delete", id: a.id }]);
    if (!r) return;
    snack({ text: tr("已删除“{{name}}”", { name: a.name }), action: tr("撤销"), onAction: () => undo(r.id) });
    afterRemove?.();
  };
  const menu = (a: Attachment, afterRemove?: () => void): MenuItem[] => {
    const picture = isPicture(a.type);
    const editing = editable(a);
    return [
      ...(editing && refer ? [{ icon: Quote, label: tr("在描述中引用"), onSelect: () => refer(a) }] : []),
      ...(editing ? [{ icon: Pencil, label: tr("重命名"), onSelect: () => void rename(a) }] : []),
      ...(picture && copyable ? [{ icon: Copy, label: tr("拷贝图片"), onSelect: () => file.copy(a) }] : []),
      // Any other file opens so as it is clicked.
      ...(picture && app === "desktop" ? [{ icon: ExternalLink, label: tr("用默认应用打开"), onSelect: () => file.open(a) }] : []),
      { icon: Download, label: app ? tr("保存到…") : tr("下载"), onSelect: () => file.save(a) },
      ...(editing ? [{ icon: Trash2, label: tr("删除"), danger: true, onSelect: () => remove(a, afterRemove) }] : []),
    ];
  };
  return { open: file.open, copy: file.copy, refer, remove, menu, editable };
}

export type AttachmentActions = ReturnType<typeof useAttachmentActions>;

/** Keeps planned files on the device, to be uploaded once added: those kept, to act on at once; none
 * once the session has ended. Tells the user of each that could not be, such as a photo still too
 * large made smaller. */
export function useKeepFiles() {
  const { files } = useSession();
  const { snack } = useFeedback();
  return async (planned: Planned[]): Promise<Staged[]> => {
    const kept: Staged[] = [];
    for (const p of planned) {
      try {
        const blob = await bytesOf(p);
        await files.keep(p.id, blob);
        kept.push({ id: p.id, name: p.name, type: p.type, size: blob.size });
      } catch (e) {
        snack(forUser(tr("添加“{{name}}”", { name: p.name }), e));
      }
    }
    // Ended meanwhile: what was kept goes with the rest of the user's data.
    return files.stopped ? [] : kept;
  };
}

/** Files being added to a task: those planned, at once, to refer to; and once they are kept on the
 * device, the ids of those added. */
export interface Adding {
  planned: Planned[];
  added: Promise<string[]>;
}

/** Adds `files` to task `task`, each in a change of its own, so that one the server turns down leaves
 * the others. */
export function useAddFiles() {
  const { user, store } = useSession();
  const commit = useCommit();
  const keepFiles = useKeepFiles();
  const { snack } = useFeedback();
  const add = async (task: TaskId, planned: Planned[]) => {
    const kept = await keepFiles(planned);
    const added = kept.filter((f) => commit(addOps([f], { task_id: task })));
    void dropFiles(
      user.id,
      kept.filter((f) => !added.includes(f)).map((f) => f.id),
    );
    return added.map((f) => f.id);
  };
  return (task: TaskId, files: File[]): Adding => {
    const planned = plan(files, store.getView().board.attachments(task).map((a) => a.name), snack);
    return { planned, added: add(task, planned) };
  };
}

/** Whether a chooser this page opened is up: hidden under it, the page has not been left. */
let choosing = false;
export const choosingFiles = () => choosing;

/** Opens the chooser of `input`, as choosing until the page shows again, or the input hears what was
 * chosen or that none was. A chooser over half the screen, Android's for photos, leaves the page shown,
 * and WebViews before Chromium 113 tell nothing of it cancelled: the files' and photos' choosers are done
 * with once the window is back in front too. Not the camera: asking for it first brings the window back
 * before it opens; it covers the whole screen. */
function choose(input: HTMLInputElement, open = () => input.click()) {
  choosing = true;
  const resumed = input.capture ? null : App.addListener("resume", () => done());
  const done = () => {
    choosing = false;
    document.removeEventListener("visibilitychange", shown);
    input.removeEventListener("change", done);
    input.removeEventListener("cancel", done);
    void resumed?.then((l) => l.remove());
  };
  const shown = () => document.visibilityState === "visible" && done();
  document.addEventListener("visibilitychange", shown);
  input.addEventListener("change", done);
  input.addEventListener("cancel", done);
  try {
    open();
  } catch (e) {
    done();
    throw e;
  }
}

/** For a plugin (docs/design/plugins/runtime.md#这台设备): asks for files as an `<input type=file>` with `accept` and `multiple`
 * does; none once the user cancelled, which WebViews before Chromium 113 don't tell, never answering. */
export function pickFiles(accept: string, multiple: boolean): Promise<File[]> {
  const input = Object.assign(document.createElement("input"), { type: "file", accept, multiple, hidden: true });
  document.body.append(input);
  return new Promise<File[]>((resolve) => {
    input.addEventListener("change", () => resolve([...(input.files ?? [])]));
    input.addEventListener("cancel", () => resolve([]));
    // Not `click`, which WebKit ignores once the tap's own handler is over: this throws without the tap.
    choose(input, () => input.showPicker());
  }).finally(() => input.remove());
}

/** Choosing files to add, with the button `children` makes: on a touch screen from the camera, the
 * photos or the files, else from the files. Calls `onAdd` with those chosen. */
export function ChooseFiles({ className, label, onAdd, children }: { className: string; label?: string; onAdd(files: File[]): void; children: ReactNode }) {
  const touch = useMedia("(pointer: coarse)");
  const files = useRef<HTMLInputElement>(null);
  const photos = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const chosen = (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = [...(e.target.files ?? [])];
    // Choosing the same file again is a change too.
    e.target.value = "";
    onAdd(list);
  };
  const button = (
    <button type="button" className={className} onClick={() => choose(files.current!)}>
      {children}
    </button>
  );
  return (
    <>
      {touch ? (
        <MenuButton
          className={className}
          label={label}
          align="start"
          items={[
            { icon: Camera, label: tr("拍照"), onSelect: () => choose(camera.current!) },
            { icon: Images, label: tr("相册"), onSelect: () => choose(photos.current!) },
            { icon: FolderOpen, label: tr("文件"), onSelect: () => choose(files.current!) },
          ]}
        >
          {children}
        </MenuButton>
      ) : label ? (
        <Tip label={label}>{button}</Tip>
      ) : (
        button
      )}
      <input ref={files} type="file" multiple hidden onChange={chosen} />
      <input ref={photos} type="file" accept="image/*" multiple hidden onChange={chosen} />
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={chosen} />
    </>
  );
}

/** Picking files for a chat message, from the same chooser as anywhere else: on a touch screen a
 * menu of camera, photos and files, else the file picker opens directly. `children` is what the
 * button shows. */
export function PickFiles({ onAdd, children, className }: { onAdd(files: File[]): void; children: ReactNode; className?: string }) {
  return (
    <ChooseFiles className={className ?? ""} onAdd={onAdd}>
      {children}
    </ChooseFiles>
  );
}

/** Links to `folders`, dropped in, for `link` to put in a description, as {@link LinkPaths} makes them;
 * where the app can't tell their paths, says folders are no attachments (docs/ui/attachments.md). */
export function useLinkDropped() {
  const { snack } = useFeedback();
  return (folders: File[], link: (links: string) => void) => {
    if (!folders.length) return;
    void (app === "desktop" ? desktop.droppedPaths(folders) : Promise.resolve([])).then(
      (paths) => (paths.length ? link(paths.map(pathLink).join("\n")) : snack(tr("文件夹不能作为附件"))),
      (e: unknown) => snack(forUser(tr("链接电脑上的文件"), e)),
    );
  };
}

/** In the desktop app, linking files or folders on this computer from a description, with the button
 * `children` makes: `onLink` gets the links, a line each (docs/ui/attachments.md). Nothing elsewhere,
 * where they would not open. */
function LinkPaths({ className, onLink, children }: { className: string; onLink(links: string): void; children: ReactNode }) {
  const { snack } = useFeedback();
  if (app !== "desktop") return null;
  const pick = (folders: boolean) => () =>
    void desktop.pickPaths(folders).then(
      (paths) => paths.length > 0 && onLink(paths.map(pathLink).join("\n")),
      (e: unknown) => snack(forUser(tr("选择文件"), e)),
    );
  return (
    <MenuButton
      className={className}
      align="start"
      items={[
        { icon: FileIcon, label: tr("文件"), onSelect: pick(false) },
        { icon: FolderIcon, label: tr("文件夹", { context: "pick" }), onSelect: pick(true) },
      ]}
    >
      {children}
    </MenuButton>
  );
}

/** The rows at the end of a task's attachments, in its details and on the new task page: adding files,
 * and in the desktop app linking to paths on this computer from the description. */
export function AddFiles({ onAdd, onLink }: { onAdd(files: File[]): void; onLink(links: string): void }) {
  return (
    <>
      <ChooseFiles className="row add-row" onAdd={onAdd}>
        <div className="row-inner">
          <Icon of={Plus} />
          {tr("添加附件")}
        </div>
      </ChooseFiles>
      <LinkPaths className="row add-row" onLink={onLink}>
        <div className="row-inner">
          <Icon of={Plus} />
          {tr("链接电脑上的文件")}
        </div>
      </LinkPaths>
    </>
  );
}

/** The state of a file not uploaded yet, over its thumbnail: uploading, or offline. */
function Waiting() {
  const offline = useConnection() === "offline";
  return <span className={`att-state${offline ? "" : " spin"}`}>{<Icon of={offline ? CloudOff : LoaderCircle} size={14} />}</span>;
}

/** Whether `el` has come near the screen, as it is scrolled to; once it has, it stays so. */
function useNear(el: RefObject<HTMLElement | null>) {
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (near) return;
    const seen = new IntersectionObserver(([e]) => e.isIntersecting && setNear(true), { rootMargin: "300px" });
    seen.observe(el.current!);
    return () => seen.disconnect();
  }, [el, near]);
  return near;
}

function Picture({ a }: { a: Attachment }) {
  const { url, failed, unreadable } = useFileUrl(a.file, a.type);
  return url ? (
    <img src={url} alt="" draggable={false} onError={unreadable} />
  ) : (
    <span className={`att-empty${failed ? "" : " spin"}`}>
      <Icon of={failed ? ImageIcon : LoaderCircle} />
    </span>
  );
}

/** A picture's thumbnail, the picture got, downloaded maybe, once it is near the screen; `menu`, its own,
 * or the attachment's. With a mouse over it, where it can be referred to, the actions most used on it in
 * its corner. */
export function Thumb({ a, waiting, actions, menu, onOpen }: { a: Attachment; waiting: boolean; actions: AttachmentActions; menu?: MenuItem[]; onOpen(): void }) {
  const box = useRef<HTMLDivElement>(null);
  const near = useNear(box);
  return (
    <ContextMenu items={menu ?? actions.menu(a)}>
      <div ref={box} className="att-thumb">
        <button type="button" className="att-open" onClick={onOpen} aria-label={a.name}>
          {near ? <Picture a={a} /> : <span className="att-empty" />}
          {waiting && <Waiting />}
        </button>
        {actions.refer && actions.editable(a) && (
          <span className="att-quick">
            <Tip label={tr("在描述中引用")}>
              <button type="button" onClick={() => actions.refer!(a)}>
                <Icon of={Quote} size={16} />
              </button>
            </Tip>
            <Tip label={tr("删除")}>
              <button type="button" onClick={() => actions.remove(a)}>
                <Icon of={Trash2} size={16} />
              </button>
            </Tip>
          </span>
        )}
      </div>
    </ContextMenu>
  );
}

/** A file's row; `sub`, a line under its name. */
export function FileRow({ a, waiting, menu, sub, onOpen }: { a: Attachment; waiting: boolean; menu: MenuItem[]; sub?: ReactNode; onOpen(): void }) {
  // The whole row opens it; this button is how keyboards and screen readers get there.
  const name = (
    <button type="button" className="att-name">
      {a.name}
    </button>
  );
  return (
    <ContextMenu items={menu}>
      <div className="row att-file" onClick={onOpen}>
        <div className="row-inner">
          <Icon of={fileIcon(a.type)} />
          {sub ? (
            <span className="att-lines">
              {name}
              <span className="att-sub">{sub}</span>
            </span>
          ) : (
            name
          )}
          <span className="att-size">{waiting ? tr("等待上传") : sizeLabel(a.size)}</span>
          <MenuButton label={tr("附件操作")} items={menu} className="icon-btn sm" />
        </div>
      </div>
    </ContextMenu>
  );
}

/** Task `task`'s attachments: the section in its details, below the description, and opening one, as
 * from a reference to it. `refer` puts a reference to one in the description, `onLink` links to paths
 * there; `onAdd` adds files. Not `editing` where the task can only be viewed (docs/ui/sharing.md): the
 * section is there only with some. */
export function useAttachments(task: TaskId, refer: (a: Attachment) => void, onLink: (links: string) => void, onAdd: (files: File[]) => void, editing: boolean) {
  const { board } = useView();
  const { store } = useSession();
  const actions = useAttachmentActions(() => editing, refer);
  const [viewing, setViewing] = useState<number | null>(null);
  const list = board.attachments(task);
  const pictures = list.filter((a) => isPicture(a.type));
  // All deleted meanwhile, as on another device, it closes.
  if (viewing !== null && !pictures.length) setViewing(null);
  const waiting = waitingIn(store.queued);
  const open = (a: Attachment) => (isPicture(a.type) ? setViewing(pictures.findIndex((p) => p.id === a.id)) : actions.open(a));
  const section = (
    <>
      {(editing || list.length > 0) && (
        <>
          <div className="d-sec">
            <h3>{tr("附件")}</h3>
          </div>
          <div className="group attachments">
            {pictures.length > 0 && (
              <div className="att-grid">
                {pictures.map((a) => (
                  <Thumb key={a.id} a={a} waiting={waiting.has(a.file)} actions={actions} onOpen={() => open(a)} />
                ))}
              </div>
            )}
            {list
              .filter((a) => !isPicture(a.type))
              .map((a) => (
                <FileRow key={a.id} a={a} waiting={waiting.has(a.file)} menu={actions.menu(a)} onOpen={() => open(a)} />
              ))}
            {editing && <AddFiles onAdd={onAdd} onLink={onLink} />}
          </div>
        </>
      )}
      {viewing !== null && <Viewer key={viewing} pictures={pictures} start={viewing} actions={actions} onClose={() => setViewing(null)} />}
    </>
  );
  return { section, open };
}

/** Opening an attachment from elsewhere than its task's details, as from a search: a picture in the
 * viewer among its task's, as there, any other file as there too; and the viewer, to put on the page. */
export function useOpenAttachment() {
  const { board } = useView();
  const [viewing, setViewing] = useState<{ id: AttachmentId; task: TaskId } | null>(null);
  const task = viewing && board.task(viewing.task);
  const actions = useAttachmentActions(() => !!task && board.editable(task.folder_id));
  const pictures = task ? board.attachments(task.id).filter((p) => isPicture(p.type)) : [];
  // Gone meanwhile, as on another device.
  if (viewing && !pictures.length) setViewing(null);
  const at = viewing ? pictures.findIndex((p) => p.id === viewing.id) : -1;
  return {
    open: (a: Attachment, task: TaskId) => (isPicture(a.type) ? setViewing({ id: a.id, task }) : actions.open(a)),
    viewer: viewing && pictures.length > 0 && <Viewer key={viewing.id} pictures={pictures} start={Math.max(at, 0)} actions={actions} onClose={() => setViewing(null)} />,
  };
}

/** Attachments' pictures full screen, from the `start`-th, as `PictureViewer` shows them: one deleted
 * meanwhile, as on another device, gives its place to the next. `footer`, a bar along the bottom for the picture
 * shown, the `at`-th. */
export function Viewer({
  pictures,
  start,
  actions,
  footer,
  onClose,
}: {
  pictures: Attachment[];
  start: number;
  actions: AttachmentActions;
  footer?: (at: number) => ReactNode;
  onClose(): void;
}) {
  const [index, setIndex] = useState(start);
  const at = Math.min(index, pictures.length - 1);
  const a = pictures[at];
  const { url, failed, unreadable } = useFileUrl(a.file, a.type);
  return (
    <PictureViewer
      count={pictures.length}
      at={at}
      onGo={setIndex}
      shown={{ key: a.id, name: a.name, url, failed, unreadable }}
      bar={actions.menu(a, onClose)}
      copy={copyable ? () => actions.copy(a) : undefined}
      footer={footer?.(at)}
      onClose={onClose}
    />
  );
}

/** A file staged in an add box: a picture's thumbnail or the file's name, with × to take it out; one
 * the server turned down is marked, and says why when tapped. */
function StagedFile({ f, unseen, toVision, onRemove }: { f: Staged; unseen?: string; toVision?: () => void; onRemove(): void }) {
  const picture = isPicture(f.type);
  const { snack } = useFeedback();
  const tapped = () => {
    if (f.error) snack(tr("“{{name}}”上传失败：{{error}}", { name: f.name, error: f.error }));
    else if (unseen) {
      const text = tr("AI 无法查看“{{name}}”：{{unseen}}，仅发送名称和类型", { name: f.name, unseen });
      snack(toVision ? { text, action: tr("设置"), onAction: toVision } : text);
    }
  };
  return (
    <div className={`staged${picture ? " picture" : ""}${f.error ? " refused" : ""}`} title={f.name}>
      <button type="button" className="staged-main" onClick={tapped}>
        {picture ? (
          <StagedPicture f={f} />
        ) : (
          <>
            <Icon of={fileIcon(f.type)} size={16} />
            <span>{f.name}</span>
          </>
        )}
        {unseen && <span className="staged-unseen">{tr("AI 无法查看")}</span>}
      </button>
      {f.error && (
        <span className="staged-error">
          <Icon of={CircleAlert} size={14} />
        </span>
      )}
      <Tip label={tr("移除")}>
        <button type="button" className="staged-remove" onMouseDown={(e) => e.preventDefault()} onClick={onRemove}>
          <Icon of={X} size={12} width={2.4} />
        </button>
      </Tip>
    </div>
  );
}

function StagedPicture({ f }: { f: Staged }) {
  const { url, unreadable } = useFileUrl(f.id, f.type);
  return url ? <img src={url} alt={f.name} draggable={false} onError={unreadable} /> : <Icon of={ImageIcon} size={16} />;
}

/** The files staged in an add box, above where its text is typed; scrolling sideways when they do not
 * fit. Those AI organizing does not show the model, `unseen`, say so; with `toVision`, which opens where
 * the model is set to see pictures, when that is why. */
export function StagedFiles(props: { files: Staged[]; unseen?: Map<string, string>; toVision?: () => void; onRemove(f: Staged): void }) {
  const { files, unseen, toVision, onRemove } = props;
  if (!files.length) return null;
  return (
    <div className="staged-list">
      {files.map((f) => (
        <StagedFile key={f.id} f={f} unseen={unseen?.get(f.id)} toVision={toVision} onRemove={() => onRemove(f)} />
      ))}
    </div>
  );
}
