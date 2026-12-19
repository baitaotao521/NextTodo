// A folder's description under its title on its page (docs/ui.md#文件夹的描述): its first line, unfolded
// to the whole of it, and edited in place as a task's.

import { ChevronDown, ChevronUp } from "lucide-react";
import { type KeyboardEvent, type MouseEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Folder } from "../api/types/Folder";
import { firstWords } from "../domain/reminders";
import { useCommit, useSession, useView } from "../session";
import { startsEdit, useEditTwice } from "../ui/edit-tap";
import { Icon } from "../ui/icons";
import { DescriptionEdit, DescriptionView, type Now } from "./detail-text";
import { described, useDescribeRequest } from "./nav";
import { tr } from "../i18n";

/** Where the first line with something on it ends: an edit started on the line shown folded starts there. */
function firstLineEnd(text: string) {
  const end = text.indexOf("\n", text.search(/\S/));
  return end < 0 ? text.length : end;
}

export function FolderDescription({ folder }: { folder: Folder }) {
  const { board } = useView();
  const { store } = useSession();
  const commit = useCommit();
  const text = folder.description;
  const [open, setOpen] = useState(false);
  const [twice] = useEditTwice();
  /** The edit last started: where the cursor goes, and how many, for each to start anew. */
  const [editing, setEditing] = useState<{ at: number; n: number } | null>(null);
  const edit = (at: number) => {
    setOpen(true);
    setEditing({ at, n: (editing?.n ?? 0) + 1 });
  };
  // Asked from a menu, each time: unfolded and edited at the end.
  const request = useDescribeRequest(folder.id);
  const [asked, setAsked] = useState<typeof request>(null);
  if (request !== asked) {
    setAsked(request);
    if (request) edit(text.length);
  }
  useEffect(() => {
    if (request) described();
  }, [request]);
  // Folded, whether the line is cut short, as the page is narrowed say.
  const line = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const el = line.current;
    if (!el) return;
    const measure = () => setCut(el.scrollWidth > el.clientWidth);
    measure();
    const sized = new ResizeObserver(measure);
    sized.observe(el);
    return () => sized.disconnect();
  }, [open, text]);

  const editable = board.editable(folder.id);
  if (!open) {
    if (!text.trim()) return null;
    const shown = firstWords(text) ?? text.trim().split("\n")[0];
    const start = () => edit(firstLineEnd(text));
    return (
      <div className="folder-desc">
        <div className="desc-line">
          <span
            ref={line}
            className="desc-text"
            {...(editable && {
              role: "button",
              tabIndex: 0,
              onMouseDown: (e: MouseEvent) => twice && e.detail > 1 && e.preventDefault(),
              onClick: (e: MouseEvent) => startsEdit(e, twice) && start(),
              // Not also into the box it opens.
              onKeyDown: (e: KeyboardEvent) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                start();
              },
            })}
          >
            {shown}
          </span>
          {(cut || shown !== text.trim()) && (
            <button type="button" className="desc-fold" onClick={() => setOpen(true)}>
              {tr("展开")}
              <Icon of={ChevronDown} size={16} />
            </button>
          )}
        </div>
      </div>
    );
  }
  const fold = (
    <button
      type="button"
      className="desc-fold"
      onClick={() => {
        setOpen(false);
        setEditing(null);
      }}
    >
      {tr("收起")}
      <Icon of={ChevronUp} size={16} />
    </button>
  );
  if (!editable) return <DescriptionView className="folder-desc" text={text} after={fold} />;
  const now = (): Now => {
    const f = store.getView().board.folder(folder.id);
    return f && { value: f.description, by: null };
  };
  return (
    <DescriptionEdit
      key={editing?.n}
      className="folder-desc"
      text={text}
      now={now}
      onSave={(description) => commit([{ op: "folder.update", id: folder.id, description }])}
      start={editing?.at}
      after={fold}
    />
  );
}
