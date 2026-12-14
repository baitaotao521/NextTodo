// A task's title and description edited in its detail, a folder's description on its page, and what to
// keep when changed elsewhere meanwhile.

import { type ReactNode, Suspense, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Attachment } from "../api/types/Attachment";
import type { MutationId } from "../api/types/MutationId";
import type { Task } from "../api/types/Task";
import type { TaskId } from "../api/types/TaskId";
import type { Board } from "../domain/board";
import { dropped, filesPasted, reference } from "../attach";
import { checkDescription, checkTitle } from "../domain/text";
import { useSession, useUndo } from "../session";
import { forUser, useFeedback } from "../ui/feedback";
import { app } from "../api/http";
import { reveal } from "../desktop";
import { composing } from "../ui/keys";
import { Description } from "../ui/lazy-markdown";
import { caretAt, sourceAt } from "../ui/md-caret";
import { ListButtons } from "../ui/md-lists";
import { OpenFully } from "../ui/Sheet";
import type { Adding } from "./attachments";
import { tr } from "../i18n";

/** Who the server's changes for AI jobs are by, as kept (`ACTOR` in crates/server/src/ai/mod.rs). */
export const AI_ACTOR = "AI 整理";

/** Who the daily check for plugins' updates makes its changes as (`UPDATE_ACTOR` in
 * crates/server/src/plugins.rs). */
export const UPDATE_ACTOR = "自动更新";

/** What a change was made through, as said: a token's name, or AI organizing's or the plugins' daily check's
 * in the interface's language. */
export const actorName = (via: string) => (via === AI_ACTOR ? tr("AI 整理") : via === UPDATE_ACTOR ? tr("自动更新") : via);

/** Who made a change: the user's own token, or someone else, by name or by their token, `Bob 的
 * Claude Code`; nobody named for the user themselves. */
export function source(board: Board, user: string, via: string | null): string | null {
  if (user === board.me) return via && actorName(via);
  return via ? tr("{{v1}} 的 {{via}}", { v1: board.name(user), via: actorName(via) }) : board.name(user);
}

/** Saves a text field; what `useCommit` gives back. */
type Save = (value: string) => { id: MutationId } | null;

/** An edit in progress and the text it started from. */
type Draft = { text: string; base: string };

/** What an edit left in its field, and whether that is the edit. */
type Kept = { value: string; mine: boolean };

/** A field as it is now, and who changed it last as `source` says, if known; none when what it is of is
 * gone. */
export type Now = { value: string; by: string | null } | undefined;

/** Saves `mine`, edited from `base`, into a field `now` reads. When the field has changed elsewhere
 * meanwhile, asks whether to keep that or overwrite it. Overwriting can be undone, while giving up the
 * edit cannot, so closing the dialog overwrites; it overwrites whatever is there by the answer, which
 * undoing brings back. Gives what the field holds afterwards; nothing when what it is of is gone. */
function useKeepEdit(what: string) {
  const { confirm, snack } = useFeedback();
  const undo = useUndo();
  return async (now: () => Now, base: string, mine: string, save: Save): Promise<Kept | null> => {
    let t = now();
    if (!t) return null;
    // Nothing edited: what is there stays, whoever wrote it.
    if (mine === base) return { value: t.value, mine: false };
    if (t.value !== base && t.value !== mine) {
      const theirs = await confirm({
        title: tr("{{what}}在编辑期间已{{v1}}修改", { what, v1: t.by ? tr("被“{{by}}”", { by: t.by }) : tr("在别处") }),
        body: tr("对方当前的版本如下。保留对方的版本，本次修改将丢弃。"),
        detail: t.value,
        ok: tr("保留对方的"),
        cancel: tr("用我的覆盖"),
        danger: true,
      });
      t = now();
      if (!t) return null;
      if (theirs) return { value: t.value, mine: false };
      if (t.value !== mine) {
        const r = save(mine);
        if (r) snack({ text: tr("已用本次修改覆盖{{what}}", { what }), action: tr("撤销"), onAction: () => undo(r.id) });
      }
      return { value: mine, mine: true };
    }
    if (t.value !== mine) save(mine);
    return { value: mine, mine: true };
  };
}

/** A task's `field` as it is now, by whoever changed the task last. */
function useTaskField(field: "title" | "description") {
  const { store } = useSession();
  return (id: TaskId) => (): Now => {
    const board = store.getView().board;
    const t = board.task(id);
    return t && { value: t[field], by: source(board, t.updated_by, t.updated_via) };
  };
}

/** The title, edited in place. */
export function Title({ task, onSave }: { task: Task; onSave: Save }) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const { snack } = useFeedback();
  const keep = useKeepEdit(tr("标题"));
  const title = useTaskField("title");
  // Where the cursor starts in the box: where the title was clicked.
  const caret = useRef(0);
  const placeCaret = useCallback((box: HTMLTextAreaElement | null) => box?.setSelectionRange(caret.current, caret.current), []);
  // Kept as soon as it is rendered: the details can close right after a blur, in the same go.
  const pending = useRef({ draft, task, onSave });
  useLayoutEffect(() => {
    pending.current = { draft, task, onSave };
  });
  /** Saves the edit, taking it out, so that leaving right after a blur does not save it again. */
  const finish = () => {
    const { draft: d, task: t, onSave: done } = pending.current;
    if (!d) return;
    pending.current.draft = null;
    const c = checkTitle(d.text);
    if (!c.ok) snack(c.error);
    else void keep(title(t.id), d.base, c.value, done);
  };
  // Closing the details by a swipe or the back button takes the box away without it losing focus.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- saves once, when leaving
  useEffect(() => finish, []);
  if (draft === null) {
    return (
      <h2 className="d-title">
        <button
          type="button"
          onClick={(e) => {
            // From the keyboard (no `detail`), at the end.
            const at = e.detail ? caretAt(e.clientX, e.clientY) : null;
            caret.current = at && at[0] === e.currentTarget.firstChild ? at[1] : task.title.length;
            setDraft({ text: task.title, base: task.title });
          }}
        >
          {task.title}
        </button>
      </h2>
    );
  }
  return (
    <textarea
      ref={placeCaret}
      className="title-edit"
      autoFocus
      rows={1}
      value={draft.text}
      aria-label={tr("标题")}
      onChange={(e) => setDraft({ ...draft, text: e.target.value.replace(/\n/g, "") })}
      onBlur={() => {
        finish();
        setDraft(null);
      }}
      onKeyDown={(e) => {
        if (composing(e)) return;
        if (e.key === "Enter") e.currentTarget.blur();
        // Taken here: not also what closes the details, as Esc does in the desktop panel.
        if (e.key === "Escape") {
          e.preventDefault();
          pending.current.draft = null;
          setDraft(null);
        }
      }}
    />
  );
}

/** A path on a computer written in a description: shown in the file manager by the desktop app, which
 * alone can (docs/desktop.md). */
function useShowPath() {
  const { snack } = useFeedback();
  return (written: string) =>
    app === "desktop" ? void reveal(written).catch((e: unknown) => snack(forUser(tr("在文件管理器中显示"), e))) : snack(tr("这是电脑上的路径，请在桌面 App 中打开"));
}

/** A description where what it is of can only be viewed: no editing, its checklist doesn't tick; with
 * `after` after it. A task's refers to its attachments. */
export function DescriptionView({
  text,
  attachments,
  onAttachment,
  className = "group",
  after,
}: {
  text: string;
  attachments?: Attachment[];
  onAttachment?(a: Attachment): void;
  className?: string;
  after?: ReactNode;
}) {
  const showPath = useShowPath();
  if (!text.trim()) return null;
  return (
    <div className={className}>
      <div className="md">
        <Suspense>
          <Description source={text} attachments={attachments} onAttachment={onAttachment} onPath={showPath} />
        </Suspense>
      </div>
      {after}
    </div>
  );
}

/** What a task's description has besides a folder's: its attachments, referred to in it and added by
 * pasting or dropping files in it, and while it is edited, `onEditing` given what puts text where the
 * cursor is, saying whether it could: not when that makes the description too long. */
type Files = {
  attachments: Attachment[];
  onFiles(files: File[]): Adding;
  onAttachment(a: Attachment): void;
  onEditing(insert: ((text: string) => boolean) | null): void;
};

/** The task's description in its details: with none, a line that starts writing one. */
export function DescriptionSection({ task, onSave, ...files }: { task: Task; onSave: Save } & Files) {
  const description = useTaskField("description");
  return <DescriptionEdit text={task.description} now={description(task.id)} onSave={onSave} files={files} className="group" add />;
}

/** A description, a task's or a folder's: shown as Markdown with tickable checklists, and edited as text
 * where it is clicked. An edit is saved when leaving the editor, also by switching to another task or
 * folder. Edited as it comes when it comes with `start`, the cursor there. */
export function DescriptionEdit({
  text,
  now,
  onSave,
  files,
  start,
  className,
  add = false,
  after,
}: {
  text: string;
  now(): Now;
  onSave: Save;
  files?: Files;
  start?: number;
  className: string;
  /** With none written, a line that starts writing one. */
  add?: boolean;
  /** After it when there is one, while not edited. */
  after?: ReactNode;
}) {
  const [draft, setDraft] = useState<Draft | null>(start === undefined ? null : { text, base: text });
  const showPath = useShowPath();
  // How many times another's description was taken instead of the draft: undo starts again from it.
  const [taken, setTaken] = useState(0);
  // Untouched, it follows the description as written elsewhere meanwhile.
  if (draft && draft.text === draft.base && text !== draft.base) {
    setDraft({ text, base: text });
    setTaken(taken + 1);
  }
  const area = useRef<HTMLTextAreaElement>(null);
  /** Where the cursor goes as the box opens, until it has. */
  const caret = useRef<number | null>(start ?? null);
  /** How tall the box's group was last, kept while the box is measured (below). */
  const held = useRef(0);
  const edit = (at: number) => {
    caret.current = at;
    held.current = group.current!.offsetHeight;
    setDraft({ text, base: text });
  };
  // As tall as what is written, as the preview: the text stays where it was clicked. The group keeps
  // its height while the box is measured, or the page, cut short, would scroll.
  useLayoutEffect(() => {
    const box = area.current;
    if (!box) return;
    const around = group.current!;
    around.style.minHeight = `${held.current}px`;
    box.style.height = "auto";
    box.style.height = `${box.scrollHeight}px`;
    around.style.minHeight = "";
    held.current = around.offsetHeight;
    if (caret.current === null) return;
    box.focus({ preventScroll: true });
    box.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  });
  const openFully = useContext(OpenFully);
  const { snack } = useFeedback();
  const keep = useKeepEdit(tr("描述"));
  const pending = useRef({ draft, now, onSave });
  useEffect(() => {
    pending.current = { draft, now, onSave };
  });
  /** The save waiting for an answer, if any: leaving meanwhile does not save, or ask, a second time. */
  const saving = useRef<Promise<Kept | null>>(undefined);
  /** Saves the draft; gives what the description holds afterwards, or nothing when it was not saved. */
  const save = (d: Draft | null, read: () => Now, done: Save) => {
    if (d === null || saving.current) return saving.current;
    const c = checkDescription(d.text);
    if (!c.ok) return void snack(c.error);
    saving.current = keep(read, d.base, c.value, done).finally(() => (saving.current = undefined));
    return saving.current;
  };
  useEffect(
    () => () => {
      const { draft, now, onSave } = pending.current;
      void save(draft, now, onSave);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- saves once, when leaving
    [],
  );
  /** Puts `links`, Markdown links, in place of what is from `from` to `to` in the editor, the cursor
   * after them: apart from a “!” or “\\” before, which would make them a picture or not links at all.
   * Whether it could: not when the description would be too long. */
  const insert = (links: string, [from, to]: [number, number]) => {
    // As the box has it, which the positions are of: its line breaks are "\n" whatever the draft's.
    const was = area.current!.value;
    const text = /[!\\]$/.test(was.slice(0, from)) ? ` ${links}` : links;
    const next = was.slice(0, from) + text + was.slice(to);
    const c = checkDescription(next);
    if (!c.ok) return (snack(c.error), false);
    // In the editor at once, for the cursor to be after it before a key typed next goes in.
    flushSync(() => setDraft((d) => d && { ...d, text: next }));
    area.current!.setSelectionRange(from + text.length, from + text.length);
    return true;
  };
  useEffect(() => {
    if (draft === null || !files) return;
    files.onEditing((links) => insert(links, [area.current!.selectionStart, area.current!.selectionEnd]));
    return () => files.onEditing(null);
  });
  /** Adds `list` and refers to them in place of what is selected; takes back the references to those
   * that could not be added, while still editing and as put. */
  const addHere = ({ onFiles }: Files, list: File[], at: [number, number]) => {
    const { planned, added } = onFiles(list);
    if (!planned.length) return;
    insert(planned.map(reference).join(" "), at);
    void added.then((ids) => {
      const failed = planned.filter((p) => !ids.includes(p.id));
      if (failed.length) setDraft((d) => d && { ...d, text: failed.reduce((text, p) => text.replace(reference(p), ""), d.text) });
    });
  };
  /** Saves `d` and shows it as written, but for one too long to save. */
  const leave = (d: Draft) => {
    void save(d, now, onSave);
    if (checkDescription(d.text).ok) setDraft(null);
  };
  // Clicks in the group are not elsewhere.
  const group = useRef<HTMLDivElement>(null);
  /** Where the click being made was pressed: one pressed in the box, as a selection made in it that
   * ends outside, is not elsewhere either. */
  const pressed = useRef<EventTarget | null>(null);
  /** A click on `to`, while editing: elsewhere, it saves the box and shows it as written. Not elsewhere
   * either, where it was pressed or where it ended: the attachments, and what opens over the details
   * (their menus, viewer and dialogs, a list to choose from), which can refer to one here; the phone's
   * sheet the details are in does not. A menu opens as it is pressed, and the click ends on the page. */
  const clicked = useRef<(to: Element) => void>(() => {});
  useLayoutEffect(() => {
    const keeps = (e: EventTarget | null) => {
      if (!(e instanceof Element)) return false;
      const over = e.closest("[role=dialog], [role=alertdialog], [role=menu], [role=listbox]");
      return !!e.closest(".attachments") || (!!over && !over.contains(area.current));
    };
    clicked.current = (to) => {
      const from = pressed.current;
      pressed.current = null;
      if (draft === null || from === area.current || group.current?.contains(to)) return;
      if (!keeps(from) && !keeps(to)) leave(draft);
    };
  });
  // Clicks, not presses: a finger scrolling the page leaves the box open.
  const editing = draft !== null;
  useEffect(() => {
    if (!editing) return;
    const press = (e: PointerEvent) => void (pressed.current = e.target);
    const click = (e: MouseEvent) => void (e.target instanceof Element && clicked.current(e.target));
    document.addEventListener("pointerdown", press, true);
    document.addEventListener("click", click, true);
    return () => {
      document.removeEventListener("pointerdown", press, true);
      document.removeEventListener("click", click, true);
    };
  }, [editing]);
  /** Saves on leaving the box while still editing: what is saved, or kept instead, is the base from then on. */
  const blur = async () => {
    const kept = await save(draft, now, onSave);
    if (!kept) return;
    if (kept.mine) setDraft((d) => d && { ...d, base: kept.value });
    else {
      if (kept.value !== area.current?.value) setTaken((n) => n + 1);
      setDraft((d) => d && { text: kept.value, base: kept.value });
    }
  };
  return (
    <div ref={group} className={draft === null ? className : `${className} writing`}>
      {draft === null ? (
        !text.trim() ? (
          add && (
            <button type="button" className="md-add" onClick={() => edit(text.length)}>
              {tr("添加描述")}
            </button>
          )
        ) : (
          <>
            <div
              className="md"
              // From the keyboard, Enter writes at the end.
              tabIndex={0}
              role="group"
              aria-label={tr("描述")}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.target !== e.currentTarget) return;
                e.preventDefault();
                edit(text.length);
              }}
              onClick={(e) => {
                // Links and references open, and text being selected stays so.
                if ((e.target instanceof Element && e.target.closest("a, button")) || !getSelection()?.isCollapsed) return;
                // Between the blocks, at the end.
                const at = e.target === e.currentTarget ? null : caretAt(e.clientX, e.clientY);
                const inText = at && at[0].nodeType === Node.TEXT_NODE && e.currentTarget.contains(at[0]);
                edit(inText ? sourceAt(text, e.currentTarget, ...at) : text.length);
              }}
            >
              <Suspense>
                <Description source={text} attachments={files?.attachments} onChange={onSave} onAttachment={files?.onAttachment} onPath={showPath} />
              </Suspense>
            </div>
            {after}
          </>
        )
      ) : (
        <textarea
          ref={area}
          className="md-edit"
          value={draft.text}
          placeholder={tr("添加描述，支持 Markdown")}
          aria-label={tr("描述")}
          onChange={(e) => setDraft({ ...draft, text: e.target.value })}
          onFocus={openFully}
          onBlur={() => void blur()}
          // Files are added to a task's only: a folder's refers to none.
          onPaste={
            files &&
            ((e) => {
              const list = filesPasted(e.clipboardData);
              if (!list.length) return;
              e.preventDefault();
              addHere(files, list, [e.currentTarget.selectionStart, e.currentTarget.selectionEnd]);
            })
          }
          onDrop={
            files &&
            ((e) => {
              // Folders go on to the details, which link them where it is written then.
              const list = dropped(e.dataTransfer).files;
              if (!list.length) return;
              e.preventDefault();
              addHere(files, list, [e.currentTarget.selectionStart, e.currentTarget.selectionStart]);
            })
          }
        />
      )}
      {draft !== null && <ListButtons key={taken} area={area} onDone={() => leave(draft)} />}
    </div>
  );
}
