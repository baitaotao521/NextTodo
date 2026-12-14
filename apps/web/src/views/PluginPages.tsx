// The plugins' pages (docs/ui/plugins.md#页面): on a computer in the sidebar under the calendar, shown in the
// middle column; on a phone a tab before the settings, listing them, or the page when there is one.

import { Puzzle, Settings } from "lucide-react";
import { useState } from "react";
import { useLocation } from "wouter";
import type { Package } from "../api/types/Package";
import type { FolderId } from "../api/types/FolderId";
import type { PluginId } from "../api/types/PluginId";
import { type PluginPageOf, usePluginPages, useRunning } from "../plugins/here";
import { PluginBlock, usePackageImage } from "../plugins/host";
import { Modal, Tip } from "../ui/feedback";
import { tr } from "../i18n";
import { Icon } from "../ui/icons";
import { PLUGIN_PAGES_URL, pluginPageUrl } from "./nav";
import { PanelSwitches } from "./PluginPanels";
import { installedName, said } from "./plugin-switches";

/** The plugin page `location` asks for: none where it asks for none; `null` where that page isn't here. */
export function usePluginPageAt(location: string): PluginPageOf | null | undefined {
  const pages = usePluginPages();
  const [, plugin, page] = /^\/plugins\/(.+)\/([^/]+)$/.exec(location) ?? [];
  if (!plugin) return undefined;
  return pages.find((p) => p.plugin.id === plugin && p.page.id === page) ?? null;
}

/** Where the phone's tab for the plugins' pages goes, and how it looks: the one page there is, or the list;
 * none without any. */
export function usePluginsTab(): { to: string; title: string; icon?: [Package, string] } | null {
  const pages = usePluginPages();
  if (!pages.length) return null;
  if (pages.length > 1) return { to: PLUGIN_PAGES_URL, title: "" };
  const [{ plugin, page }] = pages;
  return { to: pluginPageUrl(plugin.id, page.id), title: said(page.title), icon: [plugin.package!, page.icon] };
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

/** What page `of` shows, filling the room under its title. */
export function PluginPageBody({ of }: { of: PluginPageOf }) {
  return (
    <div className="plugin-page">
      <PluginBlock key={pluginPageUrl(of.plugin.id, of.page.id)} plugin={of.plugin} at={{ place: "page", id: of.page.id }} />
    </div>
  );
}

/** Beside page `of`'s title, “设置” opening in a dialog what its plugin has to set: whether its panels show
 * here, and its settings. */
export function PluginSettingsButton({ of }: { of: PluginPageOf }) {
  const [open, setOpen] = useState(false);
  const m = of.plugin.package!.manifest;
  if (!m.settings && !m.panels?.length) return null;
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

/** Folder `folder` as view `of` shows it, filling the room under its title. */
export function PluginViewBody({ of, folder }: { of: PluginPageOf; folder: FolderId }) {
  return (
    <div className="plugin-page">
      <PluginBlock key={`${of.plugin.id} ${of.page.id}`} plugin={of.plugin} at={{ place: "view", id: of.page.id }} on={{ folder }} />
    </div>
  );
}

/** The plugins' pages, a row each: its icon and title, its plugin's name under it when that is another. */
export function PluginPageList() {
  const pages = usePluginPages();
  const [, navigate] = useLocation();
  return (
    <div className="group">
      {pages.map(({ plugin, page }) => {
        const [title, name] = [said(page.title), installedName(plugin.package!.manifest)];
        return (
          <button key={pluginPageUrl(plugin.id, page.id)} className="row" onClick={() => navigate(pluginPageUrl(plugin.id, page.id))}>
            <div className="row-inner">
              <PluginIcon k={plugin.package!} path={page.icon} />
              <span className="folder-main">
                <span>{title}</span>
                {name !== title && <span className="folder-sub">{name}</span>}
              </span>
            </div>
          </button>
        );
      })}
    </div>
  );
}
