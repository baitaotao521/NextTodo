// The number on the app's icon (docs/ui.md#应用图标上的数字): what it counts on this device, and where the page
// sets it, the desktop app's main window and an installed web app. The phone apps' native part keeps it
// with the reminders (mobile.ts), to change on time with the app not running.

import { getCurrentWindow } from "@tauri-apps/api/window";
import { app, desktopOs } from "./api/http";
import { type Counted, type Counts, countAt, countedFrom } from "./domain/badge";
import type { Board } from "./domain/board";
import { nextFilter, onFilters, readyIn } from "./next-filter";
import { onPaused } from "./plugins/safety";
import { badgeCounts, onRemindSettings } from "./remind-settings";
import type { Store } from "./sync/store";

/** The tasks the icon counts from `now` on, and when (`countedFrom`), by this device's filter of “接下来”. */
export function badgeFrom(board: Board, counts: Counts, now: number): Counted[] {
  const filter = nextFilter(board);
  return countedFrom(board, counts, (b) => readyIn(b, filter), now);
}

/** The number on a taskbar button's corner, which Windows takes as a picture: white on red, as numbers on
 * icons are elsewhere. */
async function overlay(n: number): Promise<Uint8Array> {
  const size = 32;
  const canvas = new OffscreenCanvas(size, size);
  const c = canvas.getContext("2d")!;
  c.fillStyle = "#d32f2f";
  c.beginPath();
  c.arc(size / 2, size / 2, size / 2, 0, 2 * Math.PI);
  c.fill();
  const text = n > 99 ? "99+" : String(n);
  c.fillStyle = "#fff";
  c.font = `bold ${text.length > 2 ? 13 : text.length > 1 ? 17 : 20}px "Segoe UI", sans-serif`;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillText(text, size / 2, size / 2 + 1);
  return new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
}

/** Shows `n` on the icon, none for 0. */
function show(n: number): Promise<void> {
  if (app !== "desktop") return n ? navigator.setAppBadge(n) : navigator.clearAppBadge();
  const main = getCurrentWindow();
  if (desktopOs === "Windows") return n ? overlay(n).then((icon) => main.setOverlayIcon(icon)) : main.setOverlayIcon(undefined);
  return main.setBadgeCount(n || undefined);
}

// One after another, page-wide, as Windows' picture takes a while: a number shown after one taken away
// would stay.
let queue = Promise.resolve();

/** Shows `n` on the icon once those before are, none for 0. */
export function showBadge(n: number): Promise<void> {
  const next = () => show(n);
  // After the one before, failed or not: that failure is told to whoever showed it.
  queue = queue.then(next, next);
  return queue;
}

/** The longest a timer waits, short of what `setTimeout` takes. */
const DAY_MS = 864e5;

/** Calls `f` as the number counted `from` then next changes of itself, the time passing, at once should that
 * be past already; or in a day. Returns the timer. */
export function atNextChange(counted: Counted[], from: number, f: () => void) {
  const next = Math.min(...counted.flatMap((c) => [c.at, c.until ?? 0]).filter((t) => t > from));
  return next < Infinity ? setTimeout(f, Math.min(next - Date.now(), DAY_MS)) : undefined;
}

/** Keeps the number on the icon as the tasks, the time, the filter of “接下来” and the setting have it;
 * returns how to stop, taking it away. */
export function watchBadge(store: Store, failed: (e: unknown) => void): () => void {
  // None yet: the first is shown, 0 too, taking away one left from before.
  let shown: number | undefined;
  const put = (n: number) => void showBadge(n).catch(failed);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const update = () => {
    clearTimeout(timer);
    const counts = badgeCounts();
    const now = Date.now();
    const counted = counts ? badgeFrom(store.getView().board, counts, now) : [];
    const n = countAt(counted, now);
    // A deadline passing changes nothing in the view: look again as the number next changes.
    timer = atNextChange(counted, now, update);
    if (n === shown) return;
    shown = n;
    put(n);
  };
  const unsubscribe = store.subscribe(update);
  const unpicked = onFilters(update);
  const unset = onRemindSettings(update);
  // Badges filter by plugins only while loading them isn't paused.
  const unpaused = onPaused(update);
  update();
  return () => {
    unsubscribe();
    unpicked();
    unset();
    unpaused();
    clearTimeout(timer);
    if (shown) put(0);
  };
}
