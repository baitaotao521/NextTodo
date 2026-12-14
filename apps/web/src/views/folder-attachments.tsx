// A folder's attachments, of its tasks and those in the folders in it, done and given up too: where to find
// a file again (docs/ui/attachments.md#附件页). By month, the pictures as thumbnails, other files as rows.

import { ArrowUpRight, ChevronRight, PanelRightOpen } from "lucide-react";
import { useState } from "react";
import type { Attachment } from "../api/types/Attachment";
import type { FolderId } from "../api/types/FolderId";
import type { Task } from "../api/types/Task";
import { isPicture } from "../attach";
import { monthTitle } from "../domain/dates";
import { useSession, useView } from "../session";
import { Seg } from "../ui/controls";
import { Icon } from "../ui/icons";
import type { MenuItem } from "../ui/menu";
import { tr } from "../i18n";
import { useTaskActions } from "./actions";
import { FileRow, Thumb, Viewer, useAttachmentActions, waitingIn } from "./attachments";
import { useSelection } from "./nav";

/** Which the page lists. */
export type AttachmentKind = "all" | "pictures" | "files";

type Listed = { attachment: Attachment; task: Task };

/** What an attachment is of: its task's title, and whether it is done or was given up. */
const taskLine = (t: Task) => t.title + (t.done_at === null ? "" : t.dropped ? tr(" · 已放弃") : tr(" · 已完成"));

/** `listed`, the latest first, in groups by the month each was added. */
function byMonth(listed: Listed[]) {
  const months: { key: string; title: string; items: Listed[] }[] = [];
  for (const l of listed) {
    const d = new Date(l.attachment.created_at);
    const key = `${d.getFullYear()}-${d.getMonth()}`;
    const last = months.at(-1);
    if (last?.key === key) last.items.push(l);
    else months.push({ key, title: monthTitle(d.getFullYear(), d.getMonth()), items: [l] });
  }
  return months;
}

/** Which kind to list: under the title on a phone, beside it on a computer, as a folder's list or graph is. */
export function KindSeg({ kind, onChange }: { kind: AttachmentKind; onChange(k: AttachmentKind): void }) {
  return (
    <Seg<AttachmentKind>
      label={tr("附件的类型")}
      items={[
        ["all", tr("全部")],
        ["pictures", tr("图片", { context: "kind" })],
        ["files", tr("文件", { context: "kind" })],
      ]}
      value={kind}
      onChange={onChange}
    />
  );
}

/** The list of those of `kind`. */
export function AttachmentsBody({ folder, kind }: { folder: FolderId | null; kind: AttachmentKind }) {
  const { board } = useView();
  const { store } = useSession();
  const { select } = useSelection();
  const { reveal } = useTaskActions();
  const [viewing, setViewing] = useState<number | null>(null);
  const listed = board.attachmentsIn(folder).filter(({ attachment: a }) => kind === "all" || (kind === "pictures") === isPicture(a.type));
  const editable = new Set(listed.filter((l) => board.editable(l.task.folder_id)).map((l) => l.attachment.id));
  const actions = useAttachmentActions((a) => editable.has(a.id));
  const pictures = listed.filter((l) => isPicture(l.attachment.type));
  // All deleted meanwhile, as on another device, it closes.
  if (viewing !== null && !pictures.length) setViewing(null);
  const waiting = waitingIn(store.queued);
  const menu = ({ attachment, task }: Listed): MenuItem[] => [
    { icon: PanelRightOpen, label: tr("打开所在事项"), onSelect: () => select(task.id) },
    { icon: ArrowUpRight, label: tr("在文件夹中显示"), onSelect: () => reveal(task) },
    ...actions.menu(attachment),
  ];
  return (
    <>
      {listed.length === 0 && <p className="empty">{tr("暂无附件")}</p>}
      {byMonth(listed).map((m) => {
        const shown = m.items.filter((l) => isPicture(l.attachment.type));
        return (
          <section key={m.key}>
            <h2 className="group-title">
              <span>{m.title}</span>
              <span>{tr("{{count}} 个", { count: m.items.length, context: "attachments" })}</span>
            </h2>
            <div className="group attachments">
              {shown.length > 0 && (
                <div className="att-grid">
                  {shown.map((l) => (
                    <Thumb key={l.attachment.id} a={l.attachment} waiting={waiting.has(l.attachment.file)} actions={actions} menu={menu(l)} onOpen={() => setViewing(pictures.indexOf(l))} />
                  ))}
                </div>
              )}
              {m.items
                .filter((l) => !isPicture(l.attachment.type))
                .map((l) => (
                  <FileRow
                    key={l.attachment.id}
                    a={l.attachment}
                    waiting={waiting.has(l.attachment.file)}
                    menu={menu(l)}
                    sub={taskLine(l.task)}
                    onOpen={() => actions.open(l.attachment)}
                  />
                ))}
            </div>
          </section>
        );
      })}
      {viewing !== null && pictures.length > 0 && (
        <Viewer
          key={viewing}
          pictures={pictures.map((l) => l.attachment)}
          start={viewing}
          actions={actions}
          footer={(at) => (
            <button
              type="button"
              className="viewer-foot"
              onClick={() => {
                setViewing(null);
                select(pictures[at].task.id);
              }}
            >
              <span>{taskLine(pictures[at].task)}</span>
              <Icon of={ChevronRight} />
            </button>
          )}
          onClose={() => setViewing(null)}
        />
      )}
    </>
  );
}
