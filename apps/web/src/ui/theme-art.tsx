// The pictures a plugin's theme puts where a list has nothing in it and above the pages' titles
// (docs/design/plugins/theme.md), as plugins/theme.ts read them: what they show is in the words beside
// them, so they say nothing.

import { type Ref, useSyncExternalStore } from "react";
import { useDark } from "../theme";

/** Where a picture goes, and when: light or dark. */
export type ArtAt = `${"empty" | "header"}.${"light" | "dark"}`;

let art: ReadonlyMap<ArtAt, string> = new Map();
const heard = new Set<() => void>();
const listen = (f: () => void) => (heard.add(f), () => void heard.delete(f));

export function setThemeArt(given: ReadonlyMap<ArtAt, string>) {
  art = given;
  for (const f of heard) f();
}

function Art({ at, ref }: { at: "empty" | "header"; ref?: Ref<HTMLImageElement> }) {
  const dark = useDark();
  const url = useSyncExternalStore(listen, () => art.get(`${at}.${dark ? "dark" : "light"}`));
  return url ? <img ref={ref} className={`${at}-art`} src={url} alt="" draggable={false} /> : null;
}

/** Over what a list says when it has nothing in it. */
export const EmptyArt = () => <Art at="empty" />;

/** Above a page's large title, scrolling away with it: the phone's, as the wide layout's pages have none. */
export const HeaderArt = ({ ref }: { ref?: Ref<HTMLImageElement> }) => <Art at="header" ref={ref} />;
