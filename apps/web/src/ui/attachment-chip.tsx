// An attachment as a chip: in a description that refers to it, and in a search's results (docs/ui/attachments.md).

import { File as FileIcon, Image as ImageIcon } from "lucide-react";
import type { Attachment } from "../api/types/Attachment";
import { isPicture } from "../attach";
import { Icon } from "./icons";

/** At most 16 characters of a name, shortened. */
const short = (name: string) => ([...name].length > 16 ? `${[...name].slice(0, 16).join("")}…` : name);

/** Its icon and name, which opens it; written `from` `to` in a description's source (`positions`). */
export function AttachmentChip({ a, from, to, onOpen }: { a: Attachment; from?: number; to?: number; onOpen(a: Attachment): void }) {
  return (
    <button type="button" className="ref-chip" title={a.name} data-from={from} data-to={to} onClick={() => onOpen(a)}>
      <Icon of={isPicture(a.type) ? ImageIcon : FileIcon} size={14} />
      <span>{short(a.name)}</span>
    </button>
  );
}
