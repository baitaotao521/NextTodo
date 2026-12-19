// The phone's detail panel: half open (the list behind stays usable) or fully open, dragged from
// anywhere. In the content a drag starts once the content is scrolled to the top, or upward from
// half open; a quick flick down goes from full to half, and from half to closed.

import { type ReactNode, createContext, useCallback, useEffect, useRef, useState } from "react";
import { useBack } from "./back";
import { useKeyboardUp } from "./keyboard";
import { useLeave } from "./leave";

/** Opens the panel fully, where there is one: half open, its lower part is off screen, and what is
 * written there would go out of sight. */
export const OpenFully = createContext(() => {});

/** How many full sheets cover each element: inert while any does, though the one that covered it first
 * closes before the others. */
const covers = new Map<HTMLElement, number>();
function cover(els: HTMLElement[], by: 1 | -1) {
  for (const el of els) {
    const n = (covers.get(el) ?? 0) + by;
    if (n) covers.set(el, n);
    else covers.delete(el);
    el.inert = n > 0;
  }
}

/** `full`, opened only fully, where half of the window is too little: the desktop panel's. There nothing
 * under it is to be used meanwhile: it takes the focus, given back as it closes, and what it covers, the
 * page and the sheets before it, takes no keys or clicks. What is over it still does: a dialog already
 * open, as the snackbar's 查看 leaves it with what is written in it, and the snackbar. */
export function Sheet({ label, full: opensFull = false, onClose, children }: { label: string; full?: boolean; onClose(): void; children: ReactNode }) {
  const [full, setFull] = useState(opensFull);
  const scrim = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const state = useRef({ full, onClose });
  useBack("panel", onClose);
  useLeave([scrim, sheet]);
  useEffect(() => {
    state.current = { full, onClose };
  });
  useEffect(() => {
    if (!opensFull) return;
    const layer = (el: Element) => Number(getComputedStyle(el).zIndex) || 0;
    const own = layer(sheet.current!);
    const covered: HTMLElement[] = [];
    // Not what is leaving, inert already.
    for (let el = scrim.current!.previousElementSibling; el; el = el.previousElementSibling) {
      if (el instanceof HTMLElement && (!el.inert || covers.has(el)) && layer(el) <= own) covered.push(el);
    }
    cover(covered, 1);
    const was = document.activeElement;
    // Still below, sliding in: scrolled to, what is under it would be scrolled away until it is in.
    sheet.current!.focus({ preventScroll: true });
    return () => {
      cover(covered, -1);
      if (was instanceof HTMLElement) was.focus();
    };
  }, [opensFull]);

  useEffect(() => {
    const el = sheet.current!;
    let drag: { startY: number; startTop: number; fullTop: number; top: number | null; v: number; lastY: number; lastT: number } | null = null;
    let touch: { y: number; mode: "drag" | "scroll" | null } | null = null;

    const start = (y: number) => {
      drag = { startY: y, startTop: el.getBoundingClientRect().top, fullTop: innerHeight - el.offsetHeight, top: null, v: 0, lastY: y, lastT: performance.now() };
      el.classList.add("dragging");
    };
    const move = (y: number) => {
      if (!drag) return;
      const now = performance.now();
      drag.v = (y - drag.lastY) / Math.max(1, now - drag.lastT);
      drag.lastY = y;
      drag.lastT = now;
      drag.top = Math.max(drag.fullTop, drag.startTop + y - drag.startY);
      el.style.transform = `translateY(${drag.top - drag.fullTop}px)`;
    };
    const end = () => {
      if (!drag) return;
      const { top, v } = drag;
      drag = null;
      el.classList.remove("dragging");
      if (top === null) return;
      const { full, onClose } = state.current;
      // Closed, it goes on down from where it was let go. Opened only fully, it stops nowhere between.
      if (opensFull ? v > 0.6 || (v >= -0.6 && top > innerHeight / 2) : v > 0.6 ? !full : v >= -0.6 && top > innerHeight * 0.72) return onClose();
      el.style.transform = "";
      const toFull = opensFull || v < -0.6 || (v <= 0.6 && top < innerHeight * 0.3);
      // Half open, what is written would go out of sight: writing stops, and opens it fully again.
      const focused = document.activeElement;
      if (!toFull && focused instanceof HTMLElement && el.contains(focused)) focused.blur();
      setFull(toFull);
    };

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Element;
      if (e.pointerType === "touch" || !target.closest("[data-drag]") || target.closest("button, input, textarea")) return;
      start(e.clientY);
    };
    const onPointerMove = (e: PointerEvent) => e.pointerType !== "touch" && move(e.clientY);
    const onPointerUp = (e: PointerEvent) => e.pointerType !== "touch" && end();
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1 || (e.target as Element).closest("textarea, input")) return;
      touch = { y: e.touches[0].clientY, mode: null };
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!touch) return;
      const y = e.touches[0].clientY;
      const dy = y - touch.y;
      if (!touch.mode) {
        if (Math.abs(dy) < 3) return;
        const content = scroller.current!;
        const pull = !content.contains(e.target as Node) || (dy > 0 && content.scrollTop <= 0) || (dy < 0 && !state.current.full);
        touch.mode = pull ? "drag" : "scroll";
        if (pull) start(touch.y);
      }
      if (touch.mode === "drag") {
        e.preventDefault();
        move(y);
      }
    };
    const onTouchEnd = () => {
      if (touch?.mode === "drag") end();
      touch = null;
    };

    el.addEventListener("pointerdown", onPointerDown);
    addEventListener("pointermove", onPointerMove);
    addEventListener("pointerup", onPointerUp);
    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd);
    return () => {
      el.removeEventListener("pointerdown", onPointerDown);
      removeEventListener("pointermove", onPointerMove);
      removeEventListener("pointerup", onPointerUp);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
    };
  }, [opensFull]);

  // Typed in a plugin's frame, whose fields tell no focus here, it opens fully as for the description: as the
  // keyboard comes up there, or as the focus moves there with the keyboard up, which the page hears of as the focus
  // leaves where it was, or, from another frame, as the frame says it moved (plugins/client.ts).
  const keyboard = useKeyboardUp();
  useEffect(() => {
    if (!keyboard) return;
    const el = sheet.current!;
    const check = () => {
      const a = document.activeElement;
      if (a instanceof HTMLIFrameElement && el.contains(a)) setFull(true);
    };
    check();
    const settled = () => setTimeout(check);
    const heard = (e: MessageEvent<{ nt?: unknown } | null>) => e.data?.nt === "active" && settled();
    el.addEventListener("focusout", settled);
    addEventListener("blur", settled);
    addEventListener("message", heard);
    return () => {
      el.removeEventListener("focusout", settled);
      removeEventListener("blur", settled);
      removeEventListener("message", heard);
    };
  }, [keyboard]);

  const mode = full ? "full" : "half";
  const openFully = useCallback(() => setFull(true), []);
  return (
    <>
      <div ref={scrim} className={`scrim ${mode} enter`} onClick={onClose} />
      <div ref={sheet} className={`sheet ${mode} enter`} role="dialog" aria-label={label} aria-modal={opensFull || undefined} tabIndex={-1}>
        <div className="sheet-grab" data-drag>
          <span className="handle" />
        </div>
        <div ref={scroller} className="sheet-scroll">
          <OpenFully value={openFully}>{children}</OpenFully>
        </div>
      </div>
    </>
  );
}
