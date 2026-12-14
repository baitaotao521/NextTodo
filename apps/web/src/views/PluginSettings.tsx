// The plugins (docs/ui/settings.md#插件): the built-in ones and those installed, each turned on or off on this
// device, and a page of each for where it is on.

import type { ReactNode } from "react";
import { useLocation } from "wouter";
import type { BuiltIn } from "../api/types/BuiltIn";
import type { PluginId } from "../api/types/PluginId";
import { app, phoneApp } from "../api/http";
import * as local from "../local";
import { canLock } from "../lock";
import { DEV_SERVER, serves, setDevServer, useDev, useDevServer } from "../plugins/dev";
import { useRunning } from "../plugins/here";
import { useView } from "../session";
import { Fold, FoldTitle } from "../ui/fold";
import { setGroupClosed, useClosedGroups } from "./closed-groups";
import { Action, Switch } from "../ui/controls";
import { useFeedback } from "../ui/feedback";
import { tr } from "../i18n";
import { useSystemCalendar } from "./Background";
import { AddPluginPage, InstalledGroup, InstalledPage } from "./InstalledPlugins";
import { useLockSwitch } from "./Lock";
import { InstalledSettings } from "./PluginPages";
import { type SettingsSection, addPluginUrl, pluginSettingsUrl, pluginUrl, settingsUrl } from "./nav";
import { EnableGroup, PluginRow, Row, installedName, onHere, said } from "./plugin-switches";

/** The built-in plugins each device turns on for itself alone, kept on it (docs/design/plugins.md#内置插件). */
type Own = "system_calendar" | "privacy_lock";

/** A built-in plugin, as the 插件 page lists them. */
export type BuiltInPlugin = BuiltIn | Own;

/** Each one's name, and what it is for; in the order of the list. */
const ABOUT: Record<BuiltInPlugin, [string, string]> = {
  calendar: [tr("日历"), tr("日历页，含时间轴视图和热力图")],
  lunar: [tr("农历"), tr("显示农历日期和节气，可按农历重复")],
  holidays: [tr("节假日"), tr("标注放假和补班，可按法定工作日重复")],
  countdown: [tr("倒数日"), tr("截止时间显示为剩余天数")],
  ai: [tr("AI 整理"), tr("用 AI 添加事项、整理文件夹和识别图片")],
  daily_summary: [tr("每日汇总"), tr("每天定时通知今天截止和已逾期的事项")],
  attachments: [tr("附件"), tr("文件夹的附件页，按月列出其中事项的附件")],
  system_calendar: [tr("写入系统日历"), tr("在系统日历中查看带截止时间的事项")],
  privacy_lock: [tr("隐私锁"), tr("闲置一段时间后锁定 NextTodo，用 PIN 解锁。仅防他人查看，不加密数据")],
  ical: [tr("日历订阅"), tr("在其他日历应用中订阅事项")],
  push: [tr("邮件和推送"), tr("通过邮件、QQ 和群机器人发送提醒")],
};

/** Where the settings of those with some are. */
const SETTINGS: Partial<Record<BuiltInPlugin, SettingsSection>> = {
  calendar: "appearance",
  holidays: "appearance",
  countdown: "appearance",
  ai: "ai",
  daily_summary: "reminders",
  system_calendar: "system",
  privacy_lock: "lock",
  ical: "system",
  push: "reminders",
};

/** A plugin's page, by the plugin's id, or the page to add one; or an installed one's settings, under the
 * page of `settingsOf`, its name. With its title. */
export type PluginAt = { id: BuiltInPlugin | PluginId | "add"; title: string } | { id: PluginId; title: string; settingsOf: string };

const isBuiltIn = (id: string): id is BuiltInPlugin => Object.hasOwn(ABOUT, id);

/** Those this device has a use for: the daily summary in the apps, which notify; the system calendar in the
 * Android and HarmonyOS apps; the privacy lock in the browser and the desktop app; the calendar to subscribe
 * to where there is a server, or the desktop app's own in local mode; reminders by email and the like where
 * there is a server. */
export function useBuiltIns(): BuiltInPlugin[] {
  const inLocal = local.inLocalMode();
  const has: Partial<Record<BuiltInPlugin, boolean>> = {
    daily_summary: app !== null,
    system_calendar: app === "android" || app === "harmony",
    privacy_lock: app === null || app === "desktop",
    ical: !inLocal || app === "desktop",
    push: !inLocal,
  };
  return (Object.keys(ABOUT) as BuiltInPlugin[]).filter((p) => has[p] ?? true);
}

/** The page at `location`, if it is a plugin's here or the page to add one. */
export function usePluginAt(location: string): PluginAt | null {
  const { board } = useView();
  const built = useBuiltIns().find((p) => location === pluginUrl(p));
  const set = useRunning().find((p) => p.package!.manifest.settings && location === pluginSettingsUrl(p.id));
  if (set) return { id: set.id, title: tr("设置"), settingsOf: installedName(set.package!.manifest) };
  if (built) return { id: built, title: ABOUT[built][0] };
  if (location === addPluginUrl) return { id: "add", title: tr("添加插件") };
  const p = board.snapshot.plugins.find((p) => p.package && location === pluginUrl(p.id));
  return p?.package ? { id: p.id, title: installedName(p.package.manifest) } : null;
}

/** How one of a device's own stands here: on, unknown until read; turning it, by `dialog` where one does
 * that; `note`, why it can't be turned on here. */
interface OwnState {
  on: boolean | null;
  turn(on: boolean): void;
  dialog?: ReactNode;
  note?: string;
}

function useLock(): OwnState {
  const { on, turn, dialog } = useLockSwitch();
  return canLock() ? { on, turn, dialog } : { on, turn, note: tr("经 HTTP 打开时无法使用隐私锁，请改用 HTTPS") };
}

function useCalendar(): OwnState {
  const [on, turn] = useSystemCalendar();
  return { on, turn: (to) => void turn(to) };
}

export function PluginsPage() {
  const [, navigate] = useLocation();
  const { board } = useView();
  const builtIns = useBuiltIns();
  const shown = !useClosedGroups(board.me).has("plugins-built-in");
  return (
    <>
      <FoldTitle
        label={tr("内置")}
        open={shown}
        folded={tr("{{count}} 个", { count: builtIns.length })}
        onToggle={() => setGroupClosed(board.me, "plugins-built-in", shown)}
      />
      <Fold open={shown}>
        <div className="group settings">
          {builtIns.map((p) =>
            p === "privacy_lock" ? <LockRow key={p} /> : p === "system_calendar" ? <CalendarRow key={p} /> : <PluginRow key={p} id={p} name={ABOUT[p][0]} about={ABOUT[p][1]} settings={SETTINGS[p]} />,
          )}
        </div>
      </Fold>
      <InstalledGroup />
      <div className="group settings">
        <Action label={tr("添加插件")} onClick={() => navigate(addPluginUrl)} />
      </div>
      {!phoneApp && <DevGroup />}
    </>
  );
}

/** Developer mode: a plugin's pages from `npm run dev` (docs/design/plugins.md#开发). */
function DevGroup() {
  const { board } = useView();
  const { prompt } = useFeedback();
  const address = useDevServer();
  const dev = useDev();
  const change = async () => {
    const to = await prompt({
      title: tr("开发服务器"),
      label: tr("地址"),
      value: address ?? DEV_SERVER,
      ok: tr("确定"),
      check: (s) => (/^https?:\/\/[^/\s]+$/.test(s.trim()) ? { ok: true, value: s.trim() } : { ok: false, error: tr("地址应为 http://主机:端口") }),
    });
    if (to !== null) setDevServer(to);
  };
  const served = board.snapshot.plugins.find((p) => serves(dev, p));
  const status =
    address === null || dev === undefined
      ? undefined
      : dev === "unreachable"
        ? tr("无法连接开发服务器")
        : dev === "nameless"
          ? tr("开发服务器上的 plugin.json 缺少 name")
          : served
            ? tr("正在预览“{{name}}”，修改文件后将自动重新加载", { name: installedName(served.package!.manifest) })
            : tr("尚未安装“{{name}}”：请先用 npm run build 打包，再从文件安装", { name: said(dev.name) });
  return (
    <>
      <div className="group settings">
        <Switch label={tr("开发者模式")} sub={tr("使用 npm run dev 实时预览自己编写的插件")} on={address !== null} onChange={(on) => setDevServer(on ? DEV_SERVER : null)} />
        {address !== null && <Action label={tr("开发服务器")} value={address} onClick={() => void change()} />}
      </div>
      {status && <p className="group-note">{status}</p>}
    </>
  );
}

function OwnRow({ p, own }: { p: Own; own: OwnState }) {
  return (
    <Row id={p} name={ABOUT[p][0]} sub={own.note ?? ABOUT[p][1]} on={own.on === true} disabled={own.on === null || own.note !== undefined} onChange={own.turn}>
      {own.dialog}
    </Row>
  );
}

const LockRow = () => <OwnRow p="privacy_lock" own={useLock()} />;
const CalendarRow = () => <OwnRow p="system_calendar" own={useCalendar()} />;

/** What a plugin is for, and whose. */
function About({ p }: { p: BuiltInPlugin }) {
  return (
    <p className="group-note">
      {ABOUT[p][1]}
      <br />
      {tr("NextTodo · 内置")}
    </p>
  );
}

/** A plugin's page: what it is, where it is on, and where its settings are; or the page to add one. */
export function PluginPage({ at }: { at: PluginAt }) {
  if ("settingsOf" in at) return <InstalledSettings id={at.id} />;
  const { id } = at;
  if (id === "add") return <AddPluginPage />;
  if (!isBuiltIn(id)) return <InstalledPage id={id} />;
  return id === "privacy_lock" ? <LockPluginPage /> : id === "system_calendar" ? <CalendarPluginPage /> : <BuiltInPage b={id} />;
}

/** One of a device's own: turned on and off here alone. */
function OwnPage({ p, own }: { p: Own; own: OwnState }) {
  const [, navigate] = useLocation();
  const settings = SETTINGS[p];
  return (
    <>
      <About p={p} />
      <h2 className="group-title">{tr("启用")}</h2>
      <div className="group settings">
        <Switch label={tr("启用")} on={own.on === true} disabled={own.on === null || own.note !== undefined} onChange={own.turn} />
      </div>
      <p className="group-note">{own.note ?? tr("仅对这台设备生效")}</p>
      {own.on && settings && (
        <div className="group settings">
          <Action label={tr("设置")} onClick={() => navigate(settingsUrl(settings))} />
        </div>
      )}
      {own.dialog}
    </>
  );
}

const LockPluginPage = () => <OwnPage p="privacy_lock" own={useLock()} />;
const CalendarPluginPage = () => <OwnPage p="system_calendar" own={useCalendar()} />;

function BuiltInPage({ b }: { b: BuiltIn }) {
  const [, navigate] = useLocation();
  const { board } = useView();
  const settings = SETTINGS[b];
  return (
    <>
      <About p={b} />
      <EnableGroup id={b} />
      {settings && onHere(board, b) && (
        <div className="group settings">
          <Action label={tr("设置")} onClick={() => navigate(settingsUrl(settings))} />
        </div>
      )}
    </>
  );
}

