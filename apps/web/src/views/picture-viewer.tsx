// Pictures full screen, one at a time: attachments' (views/attachments.tsx) and plugins' screenshots.

import { ChevronLeft, ChevronRight, Image as ImageIcon, LoaderCircle } from "lucide-react";
import { Dialog } from "radix-ui";
import { type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { useBack } from "../ui/back";
import { RootContext, Tip } from "../ui/feedback";
import { useMedia } from "../ui/hooks";
import { Icon, X } from "../ui/icons";
import { useLeave } from "../ui/leave";
import type { MenuItem } from "../ui/menu";
import { useDragRegion } from "../widget";
import { tr } from "../i18n";

/** The picture shown: `key` tells it from the others; `url` once it is had, `failed` when it can't be, as its
 * `<img>` says by calling `unreadable`. */
export interface Shown {
  key: string;
  name: string;
  url?: string;
  failed?: boolean;
  unreadable?(): void;
}

/** How far the viewer zooms in, at most, from fitting the screen. */
const MAX_ZOOM = 8;

type Zoom = { scale: number; x: number; y: number };
const FIT: Zoom = { scale: 1, x: 0, y: 0 };

/** `z` zoomed to `scale` about the point (`fx`, `fy`) of the stage, from its centre: that point stays
 * where it is. */
function zoomAt(z: Zoom, scale: number, fx: number, fy: number): Zoom {
  const s = Math.min(MAX_ZOOM, Math.max(1, scale));
  if (s === 1) return FIT;
  return { scale: s, x: fx - ((fx - z.x) * s) / z.scale, y: fy - ((fy - z.y) * s) / z.scale };
}

/** The picture shown, the `at`-th of `count`, full screen: zoomed about the pointer by the wheel (a trackpad's
 * scroll and pinch too), by pinching and by + − 0, and dragged about then; a double tap or click goes between
 * fitting the window and the picture's own size. Not zoomed, a swipe, the arrow keys or the ‹ › go to the next
 * or the one before. A tap off the picture closes it. `bar`, the buttons on the bar along the top; `copy`, what
 * ⌘C does; `footer`, a bar along the bottom. */
export function PictureViewer({
  count,
  at,
  onGo,
  shown,
  bar,
  copy,
  footer,
  onClose,
}: {
  count: number;
  at: number;
  onGo(at: number): void;
  shown: Shown;
  bar: MenuItem[];
  copy?: () => void;
  footer?: ReactNode;
  onClose(): void;
}) {
  const root = useContext(RootContext);
  const wide = !useMedia("(pointer: coarse)");
  const [zoom, setZoom] = useState(FIT);
  const page = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const { key, name, url, failed, unreadable } = shown;
  const drag = useDragRegion();
  useLeave([page]);
  useBack("dialog", onClose);
  const go = (by: number) => {
    const next = at + by;
    if (next < 0 || next >= count) return;
    onGo(next);
    setZoom(FIT);
  };
  /** Zooms by `f` about the middle. */
  const zoomBy = (f: number) => setZoom((z) => zoomAt(z, z.scale * f, 0, 0));

  const latest = useRef({ zoom, go, close: onClose });
  useEffect(() => {
    latest.current = { zoom, go, close: onClose };
  });

  useEffect(() => {
    const el = stage.current!;
    const centre = (x: number, y: number) => {
      const r = el.getBoundingClientRect();
      return [x - r.left - r.width / 2, y - r.top - r.height / 2] as const;
    };
    /** The picture's own size, as a scale of fitting the screen; twice that for one smaller. */
    const own = () => {
      const i = img.current;
      return i?.naturalWidth ? Math.max(2, i.naturalWidth / i.getBoundingClientRect().width) * latest.current.zoom.scale : 2;
    };
    /** Where the picture is drawn now; nowhere while it loads, or when it can't be shown. */
    const drawn = () => img.current?.getBoundingClientRect();
    const pointers = new Map<number, { x: number; y: number }>();
    let pinch: { distance: number; zoom: Zoom } | null = null;
    let press: { x: number; y: number; at: number; moved: boolean } | null = null;
    let lastTap: { x: number; y: number; at: number } | null = null;
    const distance = () => {
      const [p, q] = [...pointers.values()];
      return Math.hypot(p.x - q.x, p.y - q.y);
    };
    const down = (e: PointerEvent) => {
      // A finger, a pen or a mouse's main button; the others leave the picture be.
      if (e.button !== 0) return;
      el.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2) {
        pinch = { distance: distance(), zoom: latest.current.zoom };
        press = null;
      } else press = { x: e.clientX, y: e.clientY, at: e.timeStamp, moved: false };
    };
    const move = (e: PointerEvent) => {
      const last = pointers.get(e.pointerId);
      if (!last) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pointers.size === 2) {
        const [p, q] = [...pointers.values()];
        const [fx, fy] = centre((p.x + q.x) / 2, (p.y + q.y) / 2);
        setZoom(zoomAt(pinch.zoom, (pinch.zoom.scale * distance()) / pinch.distance, fx, fy));
        return;
      }
      if (!press) return;
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) press.moved = true;
      // Zoomed in, it follows; not zoomed, the swipe is told when it ends.
      if (latest.current.zoom.scale > 1) setZoom((z) => ({ ...z, x: z.x + e.clientX - last.x, y: z.y + e.clientY - last.y }));
    };
    const up = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      const p = press;
      press = null;
      if (!p || pointers.size) return;
      const dx = e.clientX - p.x;
      if (p.moved) {
        if (latest.current.zoom.scale === 1 && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(e.clientY - p.y)) latest.current.go(dx < 0 ? 1 : -1);
        return;
      }
      // A tap: off the picture it closes; on it, a second one soon after, near the first, zooms.
      const on = drawn();
      if (!on || e.clientX < on.left || e.clientX > on.right || e.clientY < on.top || e.clientY > on.bottom) return latest.current.close();
      if (lastTap && e.timeStamp - lastTap.at < 300 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30) {
        lastTap = null;
        const [fx, fy] = centre(e.clientX, e.clientY);
        setZoom((z) => (z.scale > 1 ? FIT : zoomAt(z, own(), fx, fy)));
      } else lastTap = { x: e.clientX, y: e.clientY, at: e.timeStamp };
    };
    // Taken by the system, as by a swipe from the screen's edge: not a tap, a swipe or a pinch.
    const cancel = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      pinch = null;
      press = null;
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const on = drawn();
      // Nothing to zoom yet.
      if (!on) return;
      // About the pointer, or the picture's nearest edge to it: about a point off the picture, zooming
      // in would move it out of the window.
      const within = (v: number, from: number, to: number) => Math.min(to, Math.max(from, v));
      const [fx, fy] = centre(within(e.clientX, on.left, on.right), within(e.clientY, on.top, on.bottom));
      // In pixels: Firefox gives a mouse wheel's in lines.
      const dy = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 40 : e.deltaY;
      // A trackpad's pinch comes as the wheel with Ctrl, in steps smaller than a wheel's.
      setZoom((z) => zoomAt(z, z.scale * Math.exp(-dy / (e.ctrlKey ? 100 : 300)), fx, fy));
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", cancel);
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", cancel);
      el.removeEventListener("wheel", wheel);
    };
  }, []);

  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal container={root}>
        <Dialog.Content
          ref={page}
          className="viewer enter"
          aria-describedby={undefined}
          onKeyDown={(e) => {
            if (e.metaKey || e.ctrlKey) {
              if (e.key === "c" && copy) {
                e.preventDefault();
                copy();
              }
              return;
            }
            if (e.key === "ArrowLeft") go(-1);
            if (e.key === "ArrowRight") go(1);
            if (e.key === "+" || e.key === "=") zoomBy(1.25);
            if (e.key === "-") zoomBy(0.8);
            if (e.key === "0") setZoom(FIT);
          }}
          // The snackbar over it tells of what was done here, such as copying the picture; tapping it
          // leaves the viewer open.
          onInteractOutside={(e) => (e.target as Element).closest(".snackbar") && e.preventDefault()}
        >
          <div className="viewer-bar" data-tauri-drag-region={drag}>
            <Tip label={tr("关闭")}>
              <Dialog.Close className="icon-btn">
                <Icon of={X} />
              </Dialog.Close>
            </Tip>
            <Dialog.Title className="viewer-title">
              <span>{name}</span>
              {count > 1 && (
                <span className="tabular-nums">
                  {at + 1}/{count}
                </span>
              )}
            </Dialog.Title>
            {bar.map((item) => (
              <Tip key={item.label} label={item.label}>
                <button className="icon-btn" onClick={item.onSelect}>
                  <Icon of={item.icon} />
                </button>
              </Tip>
            ))}
          </div>
          <div ref={stage} className="viewer-stage">
            {url ? (
              <img
                ref={img}
                key={key}
                src={url}
                alt={name}
                draggable={false}
                onError={unreadable}
                style={{ transform: `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.scale})` }}
              />
            ) : (
              <span className={`viewer-empty${failed ? "" : " spin"}`}>
                <Icon of={failed ? ImageIcon : LoaderCircle} size={32} />
              </span>
            )}
          </div>
          {footer}
          {wide && count > 1 && (
            <>
              <button className="viewer-step prev" disabled={at === 0} onClick={() => go(-1)} aria-label={tr("上一张")}>
                <Icon of={ChevronLeft} size={28} />
              </button>
              <button className="viewer-step next" disabled={at === count - 1} onClick={() => go(1)} aria-label={tr("下一张")}>
                <Icon of={ChevronRight} size={28} />
              </button>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

