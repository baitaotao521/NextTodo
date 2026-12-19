// How a click on what is edited in place, a task's title and description and a folder's description, starts
// editing it (docs/ui/settings.md): at once, or with 双击 set on this device, the second of two, for a tap
// meant for a checklist's box not to.

import type { MouseEvent } from "react";
import { useKeptOn } from "../kept";

export const useEditTwice = () => useKeptOn("nexttodo.editTwice");

/** The click before, for the next to tell whether it is the second of two: a phone may not count them. */
let last = { at: -Infinity, x: 0, y: 0 };

/** Whether click `e` starts editing: any does, with `twice` the second of two in one place; one from the
 * keyboard always. */
export function startsEdit(e: MouseEvent, twice: boolean) {
  if (!twice || !e.detail) return true;
  const second = e.detail > 1 || (e.timeStamp - last.at < 500 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 24);
  last = second ? { at: -Infinity, x: 0, y: 0 } : { at: e.timeStamp, x: e.clientX, y: e.clientY };
  return second;
}
