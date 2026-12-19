// The plugins' pages (docs/ui/plugins.md#页面): on a computer in the sidebar under the calendar, shown in the
// middle column; on a phone pages of the tab bar, its item the one opened last, with a grid of them to go to another
// (PluginGrid.tsx). Which are shown, in what order and which was opened last are kept on this device
// (docs/ui/settings.md#页面).

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import type { Package } from "../api/types/Package";
import type { FolderId } from "../api/types/FolderId";
import type { PluginId } from "../api/types/PluginId";
import { type PluginPageOf, usePluginPages, useRunning } from "../plugins/here";
import { type Levels, PluginBlock, usePackageImage } from "../plugins/host";
import { Modal, Tip } from "../ui/feedback";
import { tr } from "../i18n";
import { Icon, Puzzle, Settings } from "../ui/icons";
import { Switch } from "../ui/controls";
import { Fold, FoldTitle } from "../ui/fold";
import { keep, useKept } from "../kept";
import { useView } from "../session";
import { setGroupClosed, useClosedGroups } from "./closed-groups";
import { moved, rearranged, useRowDrag } from "./drag";
import { pluginPageUrl } from "./nav";
import { type PanelOf, PanelSwitches, panelsAt, panelsHere, placeName, useKeptPanels } from "./PluginPanels";
import { installedName, said } from "./plugin-switches";

/** The plugin page `location` asks for: none where it asks for none; `null` where that page isn't here. */
export function usePluginPageAt(location: string): PluginPageOf | null | undefined {
  const pages = usePluginPages();
  const [, plugin, page] = /^\/plugins\/(.+)\/([^/]+)$/.exec(location) ?? [];
  if (!plugin) return undefined;
  return pages.find((p) => p.plugin.id === plugin && p.page.id === page) ?? null;
}

const PREFIX = "nexttodo.pluginPages:";

/** What is kept of the pages on this device for each user, each page by `keyOf`: the order they were put in, of
 * those not here now too, which keep their place; those hidden; the one opened last, which the phone's tab bar shows. */
interface Kept {
  order: string[];
  hidden: string[];
  last: string | null;
}

const read = (kept: string | null): Kept => ({ order: [], hidden: [], last: null, ...(kept && JSON.parse(kept)) });

function useKeptPages(): [Kept, (change: Partial<Kept>) => void] {
  const { board } = useView();
  const key = PREFIX + board.me;
  // Onto what is kept as it is changed: another window may have changed something else just before.
  const change = useCallback((change: Partial<Kept>) => keep(key, JSON.stringify({ ...read(localStorage.getItem(key)), ...change })), [key]);
  return [read(useKept(key)[0]), change];
}

/** How a page is kept, as the panels are. */
export const keyOf = ({ plugin, page }: PluginPageOf) => `${plugin.id} ${page.id}`;

/** The plugins' pages here in the order they were put in on this device, those never put in it last. */
function useOrdered(): PluginPageOf[] {
  const [{ order }] = useKeptPages();
  const at = (p: PluginPageOf) => {
    const i = order.indexOf(keyOf(p));
    return i < 0 ? order.length : i;
  };
  return [...usePluginPages()].sort((a, b) => at(a) - at(b));
}

/** The pages the sidebar and the phone's grid show: not hidden on this device, in its order. */
export function useShownPages(): PluginPageOf[] {
  const [{ hidden }] = useKeptPages();
  return useOrdered().filter((p) => !hidden.includes(keyOf(p)));
}

/** Puts the pages `now`, by `keyOf`, in that order, in the places they had among all kept: others, hidden or whose
 * plugin is off meanwhile, keep theirs. */
export function useArrange(): (now: string[]) => void {
  const [{ order }, change] = useKeptPages();
  const here = useOrdered().map(keyOf);
  return (now) => change({ order: rearranged(order, here, now) });
}

/** The phone's tab bar item for the plugins' pages: `page`, the one opened last here, else the one shown, else none
 * for “插件”. None without any page shown or opened. */
export function usePluginsTab(): { page: PluginPageOf | null } | undefined {
  const shown = useShownPages();
  const [{ last }] = useKeptPages();
  const page = usePluginPages().find((p) => keyOf(p) === last) ?? (shown.length === 1 ? shown[0] : null);
  return page || shown.length ? { page } : undefined;
}

/** An icon in package `k`, as big as NextTodo's own and in the text's color like them (an `img` would draw
 * its `currentColor` black): the puzzle piece till it is read. */
export function PluginIcon({ k, path, size = 20 }: { k: Package; path: string; size?: number }) {
  const url = usePackageImage(k.file, path, "icon");
  return url ? (
    <span className="plugin-icon" style={{ "--size": `${size}px`, "--icon": `url(${url})` }} />
  ) : (
    <Icon of={Puzzle} size={size} />
  );
}

/** What page `of` shows, filling the room under its title, telling of its levels to go back from; from then on the one
 * opened last. */
export function PluginPageBody({ of, onLevels }: { of: PluginPageOf; onLevels(levels: Levels | null): void }) {
  const [, change] = useKeptPages();
  const key = keyOf(of);
  useEffect(() => change({ last: key }), [change, key]);
  return (
    <div className="plugin-page">
      <PluginBlock key={pluginPageUrl(of.plugin.id, of.page.id)} plugin={of.plugin} at={{ place: "page", id: of.page.id }} onLevels={onLevels} />
    </div>
  );
}

/** Beside page `of`'s title, “设置” opening in a dialog what its plugin has to set: whether its panels show
 * here, and its settings. */
export function PluginSettingsButton({ of }: { of: PluginPageOf }) {
  const [open, setOpen] = useState(false);
  const m = of.plugin.package!.manifest;
  if (!m.settings && !panelsHere(of.plugin).length) return null;
  return (
    <>
      <Tip label={tr("设置")}>
        <button className="icon-btn" onClick={() => setOpen(true)}>
          <Icon of={Settings} />
        </button>
      </Tip>
      {open && (
        <Modal title={installedName(m)} onClose={() => setOpen(false)}>
          <PanelSwitches plugin={of.plugin} />
          {m.settings && <InstalledSettings id={of.plugin.id} />}
        </Modal>
      )}
    </>
  );
}

/** The settings of plugin `id`, which it shows itself, as tall as they are. */
export function InstalledSettings({ id }: { id: PluginId }) {
  const plugin = useRunning().find((p) => p.id === id);
  return plugin && <PluginBlock plugin={plugin} at={{ place: "settings" }} fit />;
}

/** Folder `folder` as view `of` shows it, filling the room under its title, telling of its levels to go back from. */
export function PluginViewBody({ of, folder, onLevels }: { of: PluginPageOf; folder: FolderId; onLevels?(levels: Levels | null): void }) {
  return (
    <div className="plugin-page">
      <PluginBlock key={`${of.plugin.id} ${of.page.id}`} plugin={of.plugin} at={{ place: "view", id: of.page.id }} on={{ folder }} onLevels={onLevels} />
    </div>
  );
}

/** Over a page's title, the way back down its `levels`, called `names`: each but the latest, going back to it. */
export function LevelCrumbs({ names, levels }: { names: string[]; levels: Levels }) {
  return names.slice(0, -1).map((name, i) => (
    <Fragment key={i}>
      {i > 0 && " / "}
      <button type="button" className="crumb" onClick={() => levels.back(names.length - 1 - i)}>
        {name}
      </button>
    </Fragment>
  ));
}

/** Page `of`'s title, and its plugin's name. */
export const named = ({ plugin, page }: PluginPageOf) => ({ title: said(page.title), name: installedName(plugin.package!.manifest) });

/** “页面” in the plugins' settings: whether each page is shown and in what order. */
export function PageSettings() {
  const { board } = useView();
  const pages = useOrdered();
  const open = !useClosedGroups(board.me).has("plugins-pages");
  if (!pages.length) return null;
  return (
    <>
      <FoldTitle label={tr("页面", { context: "group" })} open={open} count={tr("{{count}} 个", { count: pages.length, context: "pages" })} onToggle={() => setGroupClosed(board.me, "plugins-pages", open)} />
      <Fold open={open}>
        <PageRows pages={pages} />
        <p className="group-note">{tr("长按拖动可调整顺序。仅对这台设备生效")}</p>
      </Fold>
    </>
  );
}

/** “面板” in the plugins' settings: whether each panel shows and in what order, for each place they go in. */
export function PanelSettings() {
  const { board } = useView();
  const running = useRunning();
  const [{ order }] = useKeptPanels();
  const places = (["next", "detail", "tray"] as const).map((at) => ({ at, panels: panelsAt(running, at, order) })).filter((p) => p.panels.length);
  const open = !useClosedGroups(board.me).has("plugins-panels");
  if (!places.length) return null;
  const count = places.reduce((n, p) => n + p.panels.length, 0);
  return (
    <>
      <FoldTitle label={tr("面板", { context: "group" })} open={open} count={tr("{{count}} 个", { count, context: "panels" })} onToggle={() => setGroupClosed(board.me, "plugins-panels", open)} />
      <Fold open={open}>
        {places.map(({ at, panels }) => (
          <Fragment key={at}>
            <h3 className="group-title">{placeName(at)}</h3>
            <PanelRows panels={panels} />
          </Fragment>
        ))}
        <p className="group-note">{tr("长按拖动可调整顺序。仅对这台设备生效")}</p>
      </Fold>
    </>
  );
}

/** The panels of one place, to turn on and off and to drag into another order. */
function PanelRows({ panels }: { panels: PanelOf[] }) {
  const [{ order, hidden }, keep] = useKeptPanels();
  const list = useRef<HTMLDivElement>(null);
  useRowDrag(list, ".row", {
    places: (from) => panels.map((_, at) => ({ at, rows: () => moved(panels.length, from, at) })),
    drop: (from, to) => keep({ order: rearranged(order, panels.map((p) => p.key), moved(panels.length, from, to).map((i) => panels[i].key)) }),
    canInto: () => false,
    into() {},
  });
  return (
    <div className="group settings reorderable" ref={list}>
      {panels.map(({ plugin, panel, key }) => {
        const k = plugin.package!;
        const several = panels.filter((p) => p.plugin.id === plugin.id).length > 1;
        return (
          <Switch
            key={key}
            icon={<PluginIcon k={k} path={k.manifest.icon} />}
            label={installedName(k.manifest)}
            sub={several ? panel.id : undefined}
            on={!hidden.includes(key)}
            onChange={(on) => keep({ hidden: on ? hidden.filter((h) => h !== key) : [...hidden, key] })}
          />
        );
      })}
    </div>
  );
}

function PageRows({ pages }: { pages: PluginPageOf[] }) {
  const [{ hidden, last }, keep] = useKeptPages();
  const arrange = useArrange();
  const list = useRef<HTMLDivElement>(null);
  useRowDrag(list, ".row", {
    places: (from) => pages.map((_, at) => ({ at, rows: () => moved(pages.length, from, at) })),
    drop: (from, to) => arrange(moved(pages.length, from, to).map((i) => keyOf(pages[i]))),
    canInto: () => false,
    into() {},
  });
  // Hidden, it is no longer the tab bar's item either.
  const show = (key: string, on: boolean) => keep(on ? { hidden: hidden.filter((k) => k !== key) } : { hidden: [...hidden, key], last: last === key ? null : last });
  return (
    <div className="group settings reorderable" ref={list}>
      {pages.map((of) => {
        const { title, name } = named(of);
        const key = keyOf(of);
        return (
          <Switch key={key} icon={<PluginIcon k={of.plugin.package!} path={of.page.icon} />} label={title} sub={name === title ? undefined : name} on={!hidden.includes(key)} onChange={(on) => show(key, on)} />
        );
      })}
    </div>
  );
}
