// Lucide icons drawn the way the design asks (24 grid, 1.8 stroke), plus the few Lucide lacks. Those a plugin's
// theme can draw its own of (docs/design/plugins/theme.md) are taken from here, as eslint.config.js has it.

import * as lucide from "lucide-react";
import { Calendar, type LucideIcon, type LucideProps, createLucideIcon } from "lucide-react";
import { forwardRef, useSyncExternalStore } from "react";
import type { IconName } from "../api/types/IconName";
import { language } from "../i18n";

export function Icon({ of: I, size = 20, width = 1.8 }: { of: LucideIcon; size?: number; width?: number }) {
  return <I size={size} strokeWidth={width} aria-hidden />;
}

/** The icons of the plugin's theme in use, by name: the addresses of their SVGs. */
let themeIcons: ReadonlyMap<IconName, string> = new Map();
const heard = new Set<() => void>();
const listen = (f: () => void) => (heard.add(f), () => void heard.delete(f));

export function setThemeIcons(icons: ReadonlyMap<IconName, string>) {
  themeIcons = icons;
  for (const f of heard) f();
}

/** `Own`, or the theme's icon of `name` in its place: its shape in the text's colour, as a plugin's icon, in the
 * line it was drawn in. */
function themed(name: IconName, Own: LucideIcon): LucideIcon {
  const I = forwardRef<SVGSVGElement, LucideProps>((props, ref) => {
    const url = useSyncExternalStore(listen, () => themeIcons.get(name));
    if (!url) return <Own ref={ref} {...props} />;
    const { size = 24, className, style } = props;
    return <svg ref={ref} width={size} height={size} className={className ? `theme-icon ${className}` : "theme-icon"} style={{ ...style, "--icon": `url(${url})` }} aria-hidden={props["aria-hidden"]} />;
  });
  I.displayName = `Theme(${name})`;
  return I;
}

export const CircleCheck = themed("next", lucide.CircleCheck);
export const CalendarDays = themed("calendar", lucide.CalendarDays);
export const Folder = themed("folder", lucide.Folder);
/** The 已完成 page's; the log's stays Lucide's History. */
export const Done = themed("done", lucide.History);
export const Puzzle = themed("plugins", lucide.Puzzle);
export const Search = themed("search", lucide.Search);
export const Settings = themed("settings", lucide.Settings);
export const Plus = themed("add", lucide.Plus);
export const Ellipsis = themed("more", lucide.Ellipsis);
export const ListFilter = themed("filter", lucide.ListFilter);
export const List = themed("list", lucide.List);
export const Workflow = themed("graph", lucide.Workflow);
/** Back to the page above; a step to the month before stays Lucide's ChevronLeft, as its step on. */
export const Back = themed("back", lucide.ChevronLeft);
export const X = themed("close", lucide.X);
export const Trash2 = themed("delete", lucide.Trash2);
export const Undo2 = themed("undo", lucide.Undo2);
export const Bell = themed("reminder", lucide.Bell);
export const Repeat = themed("repeat", lucide.Repeat);
export const Clock = themed("due", lucide.Clock);
/** When it can be done from, its icon still named for when it was called the start (docs/design/plugins.md). */
export const Hourglass = themed("start", lucide.Hourglass);
/** The start of a span. */
export const CirclePlay = themed("from", lucide.CirclePlay);
export const Tag = themed("tag", lucide.Tag);
export const Paperclip = themed("attachment", lucide.Paperclip);
export const Users = themed("people", lucide.Users);

// Lucide's own, as other meanings of the same shapes.
/** The mark of a task given up. */
export const Dropped = lucide.X;
/** A stepper's “more”, beside its minus. */
export const Increment = lucide.Plus;
/** The editor's bulleted list. */
export const BulletList = lucide.List;

/** 今天: a calendar with 今 written in it; in English, the day of the month, as a calendar's page shows. */
export const Today: LucideIcon = forwardRef((props, ref) => (
  <Calendar ref={ref} {...props}>
    <text x="12" y="19.2" textAnchor="middle" fontSize={language === "zh" ? 11 : 10} fontWeight={600} fill="currentColor" stroke="none">
      {language === "zh" ? "今" : new Date().getDate()}
    </text>
  </Calendar>
));

/** Waits for others. */
export const Inbound = createLucideIcon("inbound", [
  ["path", { d: "M19 5v6a4 4 0 0 1-4 4H5", key: "line" }],
  ["path", { d: "M8.5 11.5L5 15l3.5 3.5", key: "head" }],
]);

/** Others wait for it. */
export const Outbound = createLucideIcon("outbound", [
  ["path", { d: "M5 5v6a4 4 0 0 0 4 4h10", key: "line" }],
  ["path", { d: "M15.5 11.5L19 15l-3.5 3.5", key: "head" }],
]);
