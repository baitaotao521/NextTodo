// On a phone, the tab bar's item for the plugins' pages, and the grid of them it opens to go to another, as a phone's
// home screen has (docs/ui/plugins.md#插件网格).

import { Dialog } from "radix-ui";
import { type RefObject, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import type { PluginPageOf } from "../plugins/here";
import { tr } from "../i18n";
import { useBack } from "../ui/back";
import { RootContext } from "../ui/feedback";
import { Icon, Puzzle } from "../ui/icons";
import { lensDragged } from "../ui/lens";
import { SLOP, edgeStep, hearDrags, moved } from "./drag";
import { pluginPageUrl, settingsUrl } from "./nav";
import { PluginIcon, keyOf, named, useArrange, usePluginPageAt, useShownPages } from "./PluginPages";
import { said } from "./plugin-switches";

/** The tab bar's item: page `of`, the one opened last here, which a tap opens, or with none “插件”. On a plugin's page
 * (`on`), or with none, a tap opens the grid, as a long press does anywhere: the finger slid on to a page, letting go
 * opens it. */
export function PluginsTab({ of, on }: { of: PluginPageOf | null; on: boolean }) {
  const [, navigate] = useLocation();
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  // Where across the screen the grid grows from: the item's middle.
  const [from, setFrom] = useState(0);
  const show = useCallback(() => {
    const box = button.current!.getBoundingClientRect();
    setFrom(box.left + box.width / 2);
    setOpen(true);
  }, []);
  useEffect(() => {
    let pointed: HTMLElement | null = null;
    const point = (tile: HTMLElement | null) => {
      if (pointed) delete pointed.dataset.pointed;
      pointed = tile;
      if (tile) tile.dataset.pointed = "";
    };
    return hearDrags(button.current!, ".tab", {
      // Held only, a mouse's drag being no long press; and not once the finger drags the glass controls' lens along
      // the bar (ui/lens.ts), to another page.
      can: (tab, held) => held && !lensDragged(tab.parentElement!),
      lift: show,
      move: (x, y) => point(document.elementFromPoint(x, y)?.closest<HTMLElement>(".plugin-tile") ?? null),
      end(drop) {
        const tile = pointed;
        point(null);
        if (drop) tile?.click();
      },
    }).stop;
  }, [show]);
  return (
    <>
      <button ref={button} className={`tab${on ? " on" : ""}`} onClick={() => (on || !of ? show() : navigate(pluginPageUrl(of.plugin.id, of.page.id)))}>
        <span className="tab-ic">{of ? <PluginIcon k={of.plugin.package!} path={of.page.icon} size={22} /> : <Icon of={Puzzle} size={22} />}</span>
        <span className="tab-label">{of ? said(of.page.title) : tr("插件")}</span>
      </button>
      <PluginGrid open={open} from={from} item={button} onClose={() => setOpen(false)} />
    </>
  );
}

/** The grid, growing from `from` across the screen; closed, the focus goes back to `item`, which opens it. */
function PluginGrid({ open, from, item, onClose }: { open: boolean; from: number; item: RefObject<HTMLButtonElement | null>; onClose(): void }) {
  const root = useContext(RootContext);
  const [, navigate] = useLocation();
  useBack("dialog", open ? onClose : null);
  const go = (to: string) => {
    navigate(to);
    onClose();
  };
  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal container={root}>
        <Dialog.Overlay className="grid-scrim" />
        <Dialog.Content
          className="menu plugin-grid"
          aria-describedby={undefined}
          style={{ transformOrigin: `calc(${from}px - var(--grid-x)) 100%` }}
          // Back to the item, which is no `Dialog.Trigger`; none when the tab bar went meanwhile, as the window widened.
          onCloseAutoFocus={(e) => (e.preventDefault(), item.current?.focus({ preventScroll: true }))}
        >
          <div className="plugin-grid-head">
            <Dialog.Title className="plugin-grid-title">{tr("插件")}</Dialog.Title>
            <button className="text-btn" onClick={() => go(settingsUrl("plugins"))}>
              {tr("管理")}
            </button>
          </div>
          <Tiles onOpen={(of, here) => (here ? onClose() : go(pluginPageUrl(of.plugin.id, of.page.id)))} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** The pages shown, a tile each in their order here: a tap opens one; a long press lifts it to put it elsewhere, the
 * others making way, let go out of the panel to put it back. */
function Tiles({ onOpen }: { onOpen(of: PluginPageOf, here: boolean): void }) {
  const [location] = useLocation();
  const pages = useShownPages();
  const at = usePluginPageAt(location);
  const arrange = useArrange();
  const list = useRef<HTMLDivElement>(null);
  const latest = useRef({ pages, arrange });
  useEffect(() => {
    latest.current = { pages, arrange };
  });
  useEffect(() => {
    const el = list.current!;
    const panel = el.parentElement!;
    let l: {
      tiles: HTMLElement[];
      keys: string[];
      /** Where each tile was in the list, which scrolls under them. */
      slots: { x: number; y: number }[];
      from: number;
      to: number;
      ghost: HTMLElement;
      startX: number;
      startY: number;
      /** Not yet moved from where it was lifted: it stays in its place, the list not scrolling at its edges, till then. */
      still: boolean;
      x: number;
      y: number;
      frame: number;
    } | null = null;
    // The tile nearest the finger makes way, or none out of the panel; the copy of the lifted one follows it.
    const layout = () => {
      const s = l!;
      const [box, edge] = [el.getBoundingClientRect(), panel.getBoundingClientRect()];
      const out = s.x < edge.left || s.x > edge.right || s.y < edge.top || s.y > edge.bottom;
      const [x, y] = [s.x - box.left + el.scrollLeft, s.y - box.top + el.scrollTop];
      const off = (i: number) => Math.hypot(s.slots[i].x - x, s.slots[i].y - y);
      s.to = out || s.still ? s.from : s.slots.reduce((best, _, i) => (off(i) < off(best) ? i : best), 0);
      s.ghost.style.transform = `translate(${s.x - s.startX}px, ${s.y - s.startY}px)`;
      moved(s.tiles.length, s.from, s.to).forEach((t, k) => {
        const [a, b] = [s.slots[k], s.slots[t]];
        s.tiles[t].style.transform = k === t ? "" : `translate(${a.x - b.x}px, ${a.y - b.y}px)`;
      });
    };
    const scroll = () => {
      const step = l!.still ? 0 : edgeStep(el, l!.x, l!.y);
      if (step) el.scrollTop += step;
      layout();
      l!.frame = requestAnimationFrame(scroll);
    };
    const drags = hearDrags(el, ".plugin-tile", {
      can: () => true,
      lift(tile, x, y) {
        const tiles = [...el.children] as HTMLElement[];
        const box = el.getBoundingClientRect();
        const boxes = tiles.map((t) => t.getBoundingClientRect());
        const from = tiles.indexOf(tile);
        // Over the panel, which would cut it off at its edges.
        const ghost = tile.cloneNode(true) as HTMLElement;
        ghost.classList.add("tile-ghost");
        ghost.setAttribute("aria-hidden", "true");
        Object.assign(ghost.style, { left: `${boxes[from].left}px`, top: `${boxes[from].top}px`, width: `${boxes[from].width}px` });
        el.closest(".app")!.append(ghost);
        tile.dataset.lifted = "";
        el.classList.add("reordering");
        l = {
          tiles,
          keys: latest.current.pages.map(keyOf),
          slots: boxes.map((b) => ({ x: b.left + b.width / 2 - box.left + el.scrollLeft, y: b.top + b.height / 2 - box.top + el.scrollTop })),
          from,
          to: from,
          ghost,
          startX: x,
          startY: y,
          still: true,
          x,
          y,
          frame: 0,
        };
        layout();
        l.frame = requestAnimationFrame(scroll);
      },
      move(x, y) {
        const s = l!;
        if (Math.hypot(x - s.startX, y - s.startY) > SLOP) s.still = false;
        s.x = x;
        s.y = y;
        layout();
      },
      end(drop) {
        const { tiles, keys, from, to, ghost, frame } = l!;
        l = null;
        cancelAnimationFrame(frame);
        ghost.remove();
        delete tiles[from].dataset.lifted;
        el.classList.remove("reordering");
        for (const t of tiles) t.style.transform = "";
        if (drop && to !== from) latest.current.arrange(moved(keys.length, from, to).map((i) => keys[i]));
      },
    });
    // Pages come or go meanwhile, from another device say: no drop.
    const changed = new MutationObserver(() => drags.cancel());
    changed.observe(el, { childList: true });
    return () => {
      changed.disconnect();
      drags.stop();
    };
  }, []);
  const names = pages.map(named);
  return (
    <div className="plugin-tiles" ref={list}>
      {pages.map((of, i) => {
        const { title, name } = names[i];
        // Its plugin's name under a title another page has too.
        const twin = names.some((n, j) => j !== i && n.title === title);
        const here = !!at && keyOf(at) === keyOf(of);
        return (
          <button key={keyOf(of)} className={`plugin-tile${here ? " on" : ""}`} onClick={() => onOpen(of, here)}>
            <span className="plugin-tile-ic">
              <PluginIcon k={of.plugin.package!} path={of.page.icon} size={26} />
            </span>
            <span className="plugin-tile-title">{title}</span>
            {twin && <span className="plugin-tile-sub">{name}</span>}
          </button>
        );
      })}
    </div>
  );
}
