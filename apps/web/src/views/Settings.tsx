// The settings: a home page that lists the sections, each a page of its own (docs/ui/settings.md).

import { ArrowLeftRight, ChevronRight, HardDrive, History, Info, KeyRound, LayoutGrid, ListPlus, Lock, type LucideIcon, MonitorSmartphone, Palette, Server, Sparkles } from "lucide-react";
import { Fragment, type ReactNode, useState } from "react";
import { useAccounts } from "../accounts";
import { useLocation } from "wouter";
import type { ChannelKind } from "../api/types/ChannelKind";
import { app, desktopOs, phoneApp, webLocal } from "../api/http";
import * as local from "../local";
import { useServerVersions } from "../server-update";
import { builtInHere } from "../builtins";
import { lockable, thisDevice } from "../devices";
import { usePrivacyLock } from "../lock";
import { useBuiltIn, useSession, useView } from "../session";
import { Bell, Icon, Paperclip, Puzzle, Tag } from "../ui/icons";
import { newer, usePending } from "../updates";
import { About } from "./About";
import { AiPage, useAiSummary } from "./AiSettings";
import { NotificationSettings, SystemSettings } from "./Background";
import { DesktopSystem } from "./DesktopSystem";
import { ChannelPage, channelAt, channelTitle } from "./Channels";
import { CalendarLinks } from "./ical";
import { widgetsHere } from "../mobile";
import { LanCalendarLinks } from "./lan";
import { RemindSettings } from "./RemindSettings";
import { syncLine, useDriveSync } from "./DriveSync";
import { LockPage } from "./Lock";
import { LogPage } from "./Log";
import { ServerPage } from "./ServerSettings";
import { WidgetSettings } from "./WidgetSettings";
import { type SettingsSection, pluginUrl, settingsUrl } from "./nav";
import { Account } from "./AccountSettings";
import { AccountsSheet, accountLines, addAccount } from "./accounts";
import { LocalMode } from "./LocalSettings";
import { WebLocalMode } from "./WebLocal";
import { Appearance } from "./AppearanceSettings";
import { Lists } from "./ListSettings";
import { TagSettings } from "./TagSettings";
import { Agent } from "./AgentSettings";
import { type PluginAt, PluginPage, PluginsPage, usePluginAt } from "./PluginSettings";
import { tr } from "../i18n";

const TITLES: Record<SettingsSection, string> = {
  account: tr("账号"),
  local: tr("本机模式"),
  log: tr("改动记录"),
  lock: tr("隐私锁"),
  appearance: tr("外观"),
  lists: tr("列表和添加"),
  tags: tr("标签"),
  reminders: tr("提醒"),
  widget: tr("小组件"),
  system: tr("系统"),
  plugins: tr("插件"),
  ai: tr("AI 整理"),
  agent: tr("agent 接入"),
  server: tr("服务器"),
  about: tr("关于"),
};

const ICONS: Record<Exclude<SettingsSection, "account">, LucideIcon> = {
  local: HardDrive,
  log: History,
  lock: Lock,
  appearance: Palette,
  lists: ListPlus,
  tags: Tag,
  reminders: Bell,
  widget: LayoutGrid,
  system: MonitorSmartphone,
  plugins: Puzzle,
  ai: Sparkles,
  agent: KeyRound,
  server: Server,
  about: Info,
};

/** In local mode the server is the app's, and has nothing of its own to set but the attachments. */
export const settingsTitle = (section: SettingsSection) => (section === "server" && local.inLocalMode() ? tr("附件") : TITLES[section]);

const icon = (section: Exclude<SettingsSection, "account">) => (section === "server" && local.inLocalMode() ? Paperclip : ICONS[section]);

/** The sections here, in the home page's groups. Agents reach no phone in local mode: its server
 * listens on the phone alone, which has no command line. */
function useSections(): SettingsSection[][] {
  const { user } = useSession();
  const { board } = useView();
  const { devices } = board.snapshot;
  const me = thisDevice(user.id);
  const inLocal = local.inLocalMode();
  const apps = app === "android" || app === "harmony" || app === "desktop";
  // Under Wayland, Linux lets a window neither place itself nor stay on top (docs/desktop.md#linux).
  const widgets = widgetsHere || (app === "desktop" && desktopOs !== "Linux");
  // The privacy lock's settings while it is on here, and the user's web and desktop apps to lock
  // (docs/ui/lock.md).
  const locks = usePrivacyLock() !== null || devices?.some((d) => d.id !== me && lockable(d, user.local));
  const groups: SettingsSection[][] = [
    [inLocal ? "local" : "account", "log", ...(locks ? (["lock"] as const) : [])],
    // Widgets and the system's settings only in the apps, the web has the browser's; with a server, the
    // calendar to subscribe to everywhere (docs/design/ical.md).
    ["appearance", "lists", "tags", "reminders", ...(widgets ? (["widget"] as const) : []), ...(apps || !inLocal ? (["system"] as const) : [])],
  ];
  groups.push(["plugins", ...(builtInHere(board, "ai") ? (["ai"] as const) : []), ...(!inLocal || app === "desktop" ? (["agent"] as const) : [])]);
  // The server's own: its admin's, or in local mode the user's, who has it alone.
  if (user.is_admin || inLocal) groups.push(["server"]);
  groups.push(["about"]);
  return groups;
}

/** A page of the settings: the home page, with no section; a section; a way's page in “提醒”; or a plugin's
 * page in “插件”. */
export interface SettingsAt {
  section: SettingsSection | null;
  channel: ChannelKind | null;
  plugin: PluginAt | null;
}

/** The page at `location`; undefined for one not here, such as the invites for someone not an admin. A
 * way's page where the server sends nothing, an app's own, finds so itself. */
export function useSettingsAt(location: string): SettingsAt | undefined {
  const sections = useSections().flat();
  const plugin = usePluginAt(location);
  const channel = channelAt(location);
  const pushed = useBuiltIn("push");
  if (channel) return pushed ? { section: "reminders", channel, plugin: null } : undefined;
  if (plugin) return { section: "plugins", channel: null, plugin };
  if (location === settingsUrl()) return { section: null, channel: null, plugin: null };
  const section = sections.find((s) => location === settingsUrl(s));
  return section && { section, channel: null, plugin: null };
}

/** The title of page `at`, and the address and title of the page above it, for going back to. */
export function settingsHead({ section, channel, plugin }: SettingsAt): { title: string; up: [string, string] | null } {
  if (channel) return { title: channelTitle(channel), up: [settingsUrl("reminders"), settingsTitle("reminders")] };
  if (plugin) return { title: plugin.title, up: "settingsOf" in plugin ? [pluginUrl(plugin.id), plugin.settingsOf] : [settingsUrl("plugins"), settingsTitle("plugins")] };
  return section ? { title: settingsTitle(section), up: [settingsUrl(), tr("设置")] } : { title: tr("设置"), up: null };
}

function SettingsHome() {
  const [, navigate] = useLocation();
  const session = useSession();
  const { user } = session;
  const accounts = useAccounts();
  const [switching, setSwitching] = useState(false);
  const kept = accounts.find((a) => a.user.id === user.id);
  // In the app, as in the list of accounts to switch to.
  const card = kept ? accountLines(kept) : { name: user.display_name, sub: tr("用户名 {{username}}", { username: user.username }) };
  const ai = useAiSummary();
  const pending = usePending();
  const server = useServerVersions();
  const upgradable = user.is_admin && !local.inLocalMode() && server?.latest && newer(server.latest, server.server);
  // Only what is worth seeing without opening it.
  const values: Partial<Record<SettingsSection, string>> = {
    ai,
    server: upgradable ? tr("可升级") : undefined,
    about: pending ? tr("有新版本") : undefined,
  };
  const open = (s: SettingsSection) => () => navigate(settingsUrl(s));
  return (
    <div className="settings-page">
      {useSections().map((group) => (
        <div key={group[0]} className="group">
          {group.map((s) => (
            <Fragment key={s}>
              <Entry onClick={open(s)}>
                {s === "account" ? (
                  <>
                    <span className="avatar" style={{ margin: 0 }}>
                      {[...card.name][0]}
                    </span>
                    <span className="folder-main">
                      <span>{card.name}</span>
                      <span className="folder-sub">{card.sub}</span>
                    </span>
                  </>
                ) : (
                  <>
                    <span className="token-ic">
                      <Icon of={icon(s)} size={18} />
                    </span>
                    {s === "local" && !webLocal ? (
                      <LocalCard />
                    ) : (
                      <>
                        <span className="row-name">{settingsTitle(s)}</span>
                        <span className="row-value long">{values[s]}</span>
                      </>
                    )}
                  </>
                )}
              </Entry>
              {(s === "account" || s === "local") && accounts.length > 1 && (
                <Entry onClick={() => setSwitching(true)}>
                  <span className="token-ic">
                    <Icon of={ArrowLeftRight} size={18} />
                  </span>
                  <span className="row-name">{tr("切换账号")}</span>
                  <span className="row-value long">{tr("{{count}} 个", { count: accounts.length, context: "account" })}</span>
                </Entry>
              )}
            </Fragment>
          ))}
        </div>
      ))}
      {switching && <AccountsSheet session={session} onAdd={() => void addAccount(session)} onClose={() => setSwitching(false)} />}
    </div>
  );
}

/** A row on the home page that leads to a section. */
function Entry({ onClick, children }: { onClick(): void; children: ReactNode }) {
  return (
    <button className="row" onClick={onClick}>
      <div className="row-inner">
        {children}
        <span className="chev">
          <Icon of={ChevronRight} size={18} />
        </span>
      </div>
    </button>
  );
}

export function SettingsPage({ at: { section, channel, plugin }, onSignOut }: { at: SettingsAt; onSignOut(): void }) {
  const { board } = useView();
  if (plugin) {
    return (
      <div className="settings-page">
        <PluginPage at={plugin} />
      </div>
    );
  }
  if (channel) {
    return (
      <div className="settings-page">
        <ChannelPage kind={channel} />
      </div>
    );
  }
  if (!section) return <SettingsHome />;
  const pages: Record<SettingsSection, () => ReactNode> = {
    account: () => <Account onSignOut={onSignOut} />,
    local: () => (webLocal ? <WebLocalMode /> : <LocalMode />),
    log: () => <LogPage />,
    lock: () => <LockPage />,
    appearance: () => <Appearance />,
    lists: () => <Lists />,
    tags: () => <TagSettings />,
    reminders: () => (
      <>
        <RemindSettings />
        {phoneApp && <NotificationSettings />}
      </>
    ),
    widget: () => <WidgetSettings />,
    system: () => (
      <>
        {builtInHere(board, "ical") && (local.inLocalMode() ? app === "desktop" && <LanCalendarLinks /> : <CalendarLinks />)}
        {app === "android" || app === "harmony" ? <SystemSettings /> : app === "desktop" && <DesktopSystem />}
      </>
    ),
    plugins: () => <PluginsPage />,
    ai: () => <AiPage />,
    agent: () => <Agent />,
    server: () => <ServerPage />,
    about: () => <About />,
  };
  return <div className="settings-page">{pages[section]()}</div>;
}

/** In place of the account's row: where the data is, and how syncing it through a drive goes. */
function LocalCard() {
  const [sync] = useDriveSync(false);
  // Held up or stopped, the reason whole: it says what to do (docs/ui.md#同步状态).
  const held = sync?.status?.problem || sync?.stopped;
  return (
    <span className="folder-main">
      <span>{tr("本机模式")}</span>
      <span className={held ? "folder-sub full" : "folder-sub"}>{sync ? syncLine(sync, new Date()) : " "}</span>
    </span>
  );
}
