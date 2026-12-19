// What unfolds into place and folds away: the completed tasks at the bottom of a folder, the folders
// in the tree (docs/ui.md#交互细节).

import { ChevronDown } from "lucide-react";
import { type HTMLAttributes, type ReactNode, type Ref, useState } from "react";
import { Icon } from "./icons";

type State = "open" | "opening" | "closing" | "closed";

/** `children` while `open`: unfolding as it opens, folding away before they go. Open when it comes,
 * with the page say, or opened `instant`, to scroll into it at once, they are just there. */
export function Fold({ open, instant = false, children, ref }: { open: boolean; instant?: boolean; children: ReactNode; ref?: Ref<HTMLDivElement> }) {
  const [state, setState] = useState<State>(open ? "open" : "closed");
  if (open && instant && state !== "open") setState("open");
  else if (open !== (state === "open" || state === "opening")) setState(open ? "opening" : "closing");
  if (state === "closed") return null;
  return (
    <div ref={ref} className={`fold ${state}`} onAnimationEnd={(e) => e.target === e.currentTarget && setState(open ? "open" : "closed")}>
      <div>{children}</div>
    </div>
  );
}

/** A group's title that folds it away and back, as “接下来”'s groups: after it `count`, how many it holds,
 * folded or not, or `folded`, what it holds, only when folded (what is ticked in a filter's group, seen
 * when open); a `menu` before the arrow. An `h2`, or `as` a heading a level down. */
export function FoldTitle({
  as: Heading = "h2",
  label,
  open,
  count,
  folded,
  className = "",
  menu,
  onToggle,
  ...rest
}: { as?: "h2" | "h3"; label: string; open: boolean; count?: string; folded?: string; className?: string; menu?: ReactNode; onToggle(): void } & HTMLAttributes<HTMLHeadingElement>) {
  const after = count ?? (open ? undefined : folded);
  return (
    <Heading className={`group-title ${className}`} {...rest}>
      <button className="fold-title" aria-expanded={open} onClick={onToggle}>
        {label}
        {after && <span className="fold-count">{after}</span>}
        <span className="chev">
          <Icon of={ChevronDown} size={16} />
        </span>
      </button>
      {menu}
    </Heading>
  );
}
