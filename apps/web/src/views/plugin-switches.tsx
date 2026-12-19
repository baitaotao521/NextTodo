// What turns a plugin on the account on and off, here or on other devices (docs/ui/settings.md#插件): its row
// in the list, and the group on its page.

import { Switch as Toggle } from "radix-ui";
import type { ReactNode } from "react";
import { useLocation } from "wouter";
import type { BuiltIn } from "../api/types/BuiltIn";
import type { Enabled } from "../api/types/Enabled";
import type { Localized } from "../api/types/Localized";
import type { Manifest } from "../api/types/Manifest";
import type { Permission } from "../api/types/Permission";
import type { PluginId } from "../api/types/PluginId";
import { shownName, thisDevice, thisKind } from "../devices";
import { Rejected } from "../domain/apply";
import { covers, enabling, turned } from "../domain/plugins";
import { onHere } from "../plugins/on-device";
import { useSession, useView } from "../session";
import { Box, Select, Switch } from "../ui/controls";
import { useFeedback } from "../ui/feedback";
import { language, tr } from "../i18n";
import { type SettingsSection, pluginUrl, settingsUrl } from "./nav";

/** The built-in plugins each device turns on for itself alone, kept on it (docs/design/plugins.md#内置插件). */
export type Own = "system_calendar" | "privacy_lock";

/** A built-in plugin, as the 插件 page lists them. */
export type BuiltInPlugin = BuiltIn | Own;

/** Each one's name, and what it is for; in the order of the list. */
export const ABOUT: Record<BuiltInPlugin, [string, string]> = {
  calendar: [tr("日历"), tr("日历页，含时间轴视图和热力图")],
  lunar: [tr("农历"), tr("显示农历日期和节气，可按农历重复")],
  holidays: [tr("节假日"), tr("标注放假和补班，可按法定工作日重复")],
  countdown: [tr("倒数日"), tr("截止时间显示为剩余天数")],
  ai: [tr("AI 整理"), tr("用 AI 添加事项、整理文件夹和识别图片")],
  daily_summary: [tr("每日汇总"), tr("每天定时通知今天截止和已逾期的事项")],
  attachments: [tr("附件"), tr("文件夹的附件页，按月列出其中事项的附件")],
  recap: [tr("回顾"), tr("在“已完成”页回顾一段时间里完成和逾期的事项，可复制为文字")],
  system_calendar: [tr("写入系统日历"), tr("在系统日历中查看带截止时间的事项")],
  privacy_lock: [tr("隐私锁"), tr("闲置一段时间后锁定 NextTodo，用 PIN 解锁。仅防他人查看，不加密数据")],
  ical: [tr("日历订阅"), tr("在其他日历应用中订阅事项")],
  push: [tr("邮件和推送"), tr("通过邮件、QQ 和群机器人发送提醒")],
};

/** What a plugin says, in the app's language or else the other. */
export const said = (l: Localized) => l[language] ?? Object.values(l)[0]!;

export const installedName = (m: Manifest) => said(m.name);

/** What plugin `m` may do, as installing it says (docs/design/plugins/permissions.md); as the agents' tools say it
 * (`permissions` in crates/server/src/tools/text.rs). Updating from `before`, what that didn't ask for is marked
 * new. */
export function allows(m: Manifest, before?: Manifest): string[] {
  const had = (p: Permission) => !before || !!before.permissions?.includes(p);
  const words = (m.permissions ?? []).map((p) => {
    if (p !== "network") return allowed(p) + added(had(p));
    const reached = (site: string) => had(p) && (!before || !!before.network?.some((s) => s === site || s === "*"));
    if (m.network?.includes("*")) return tr("连接任意网站") + added(reached("*"));
    return tr("连接 {{sites}}", { sites: (m.network ?? []).map((s) => s + added(reached(s))).join(tr("、")) });
  });
  return words.length ? words : [tr("无需权限")];
}

/** What permission `p` lets a plugin do, as installing it says. */
function allowed(p: Exclude<Permission, "network">): string {
  switch (p) {
    case "read":
      return tr("读取事项、文件夹和共享");
    case "write":
      return tr("修改事项和文件夹");
    case "notify":
      return tr("发送通知");
    case "undo":
      return tr("撤销改动");
    case "attach":
      return tr("添加和删除附件");
    case "settings":
      return tr("修改设置");
    case "share":
      return tr("管理共享：把文件夹共享给别人、移除成员");
    case "ai":
      return tr("使用 AI：插件交给它的内容（可能包括事项）会发给你设置的 AI 服务，按你的服务商计费");
    case "clipboard":
      return tr("读取剪贴板里的文字");
    case "backup":
      return tr("读取完整的备份：所有事项、附件、设置和其他插件的数据");
    case "location":
      return tr("获取大致位置");
  }
}

/** After what an update asks for that the version installed didn't. */
export const added = (had: boolean) => (had ? "" : tr("（新增）"));

/** The caution installing plugin `m` gives, by what it may read and where it may send it. */
export function caution(m: Manifest): string {
  if (!m.permissions?.some((p) => p === "read" || p === "write" || p === "backup")) return tr("请仅安装可信作者的插件。");
  if (m.permissions.includes("network"))
    return m.permissions.includes("backup") ? tr("插件读取的备份可能被发送到上述网站。请仅安装可信作者的插件。") : tr("插件读取的事项可能被发送到上述网站。请仅安装可信作者的插件。");
  return tr("NextTodo 将拦截插件的网络连接，但无法完全保证其读取的内容不被传出。请仅安装可信作者的插件。");
}

/** Turns plugin `id` on where `on` says; one imported, what it may do agreed to first, as installing does
 * (docs/design/plugins/data.md). Not in the history, and not undone. */
export function useEnable() {
  const { store } = useSession();
  const { board } = useView();
  const { snack, confirm } = useFeedback();
  const commit = (id: PluginId, on: Enabled) => {
    try {
      store.commit([{ op: "plugin.enable", plugin: id, on }]);
      return true;
    } catch (e) {
      if (!(e instanceof Rejected)) throw e;
      snack(e.message);
      return false;
    }
  };
  // Whether it is done now: not when refused, nor while the user is asked to confirm.
  return (id: PluginId, on: Enabled): boolean => {
    const m = board.snapshot.plugins.find((p) => p.id === id)?.package;
    if (!m?.unconfirmed || on === "none" || !m.manifest.permissions?.length) return commit(id, on);
    const body = tr("从备份导入的插件，启用前请确认其权限：{{permissions}}。{{caution}}", { permissions: allows(m.manifest).join(tr("、")), caution: caution(m.manifest) });
    void confirm({ title: tr("启用“{{name}}”？", { name: installedName(m.manifest) }), body, ok: tr("启用插件") }).then((ok) => ok && commit(id, on));
    return false;
  };
}


/** Turns `id` on or off on this device, as it is on the others. */
export function useTurn(id: PluginId) {
  const { board } = useView();
  const enable = useEnable();
  return (here: boolean) => enable(id, turned(enabling(board.snapshot.plugins, id), thisDevice(board.me), thisKind, board.snapshot.devices ?? [], here));
}


/** A plugin's row: its switch on the right, its page from anywhere else; `sub`, what it is for; `extra`, a line
 * under it; `children`, what turning it opens. */
export function Row(r: { id: string; name: string; sub: string; icon?: ReactNode; on: boolean; disabled?: boolean; extra?: string; onChange(on: boolean): void; children?: ReactNode }) {
  const [, navigate] = useLocation();
  return (
    <>
      <div className="row opens">
        <button className="row-open" aria-label={r.name} onClick={() => navigate(pluginUrl(r.id))} />
        <div className="row-inner">
          {r.icon}
          <span className="folder-main">
            <span>{r.name}</span>
            <span className="folder-sub two-lines">{r.sub}</span>
            {r.extra && <span className="folder-sub full">{r.extra}</span>}
          </span>
          <Toggle.Root className="switch" aria-label={r.name} checked={r.on} disabled={r.disabled} onCheckedChange={r.onChange}>
            <Toggle.Thumb />
          </Toggle.Root>
        </div>
      </div>
      {r.children}
    </>
  );
}


/** The row of a plugin on the account, built in or installed, with its `icon`; `blocked`, not to be turned on;
 * `settings`, where its settings are, offered on turning it on. */
export function PluginRow({ id, name, about, icon, blocked, settings }: { id: PluginId; name: string; about: string; icon?: ReactNode; blocked?: boolean; settings?: SettingsSection }) {
  const [, navigate] = useLocation();
  const { board } = useView();
  const { snack } = useFeedback();
  const turn = useTurn(id);
  const change = (here: boolean) => {
    if (turn(here) && here && settings) snack({ text: tr("已启用“{{name}}”", { name }), action: tr("设置"), onAction: () => navigate(settingsUrl(settings)) });
  };
  const here = onHere(board, id);
  const me = thisDevice(board.me);
  const { on } = enabling(board.snapshot.plugins, id);
  const others = here ? [] : (board.snapshot.devices ?? []).filter((d) => d.id !== me && covers(on, d.id, d.kind));
  const extra = others.length === 1 ? tr("已在 {{device}} 上启用", { device: shownName(others[0]) }) : others.length > 1 ? tr("已在 {{count}} 台设备上启用", { count: others.length }) : undefined;
  return <Row id={id} name={name} sub={about} icon={icon} on={here} disabled={blocked} extra={extra} onChange={change} />;
}

type Which = "all" | "phones" | "computers" | "devices" | "none";


/** Where plugin `id` is turned on: on this device alone with one device or where the server runs it, else on
 * all devices or those of a kind, those to come too, or those picked; as it is while the blocklist has it. */
export function EnableGroup({ id }: { id: PluginId }) {
  const { board } = useView();
  const blocked = !!board.snapshot.plugins.find((p) => p.id === id)?.package?.blocked;
  const enable = useEnable();
  const turn = useTurn(id);
  const { on, server } = enabling(board.snapshot.plugins, id);
  const devices = board.snapshot.devices ?? [];
  const me = thisDevice(board.me);
  const picks = !server && devices.length > 1;
  const choose = (w: Which) => {
    if (w !== "devices") return enable(id, w);
    const covered = devices.filter((d) => covers(on, d.id, d.kind)).map((d) => d.id);
    enable(id, (covered.length ? covered : [me]).sort());
  };
  // Not those taken off the list since.
  const tick = (device: string) => {
    const ids = Array.isArray(on) ? on.filter((x) => devices.some((d) => d.id === x)) : [];
    const next = ids.includes(device) ? ids.filter((x) => x !== device) : [...ids, device];
    enable(id, next.length ? next.sort() : "none");
  };
  return (
    <>
      <h2 className="group-title">{tr("启用")}</h2>
      <div className="group settings">
        {picks ? (
          <Select<Which>
            look="row"
            label={tr("启用于")}
            items={[
              ["all", tr("所有设备")],
              ["phones", tr("所有手机")],
              ["computers", tr("所有电脑")],
              ["devices", tr("指定设备")],
              ["none", tr("不启用")],
            ]}
            value={Array.isArray(on) ? "devices" : on}
            disabled={blocked}
            onChange={choose}
          />
        ) : (
          <Switch label={tr("启用")} on={onHere(board, id)} disabled={blocked} onChange={turn} />
        )}
        {picks &&
          Array.isArray(on) &&
          devices.map((d) => (
            <button key={d.id} className="row" role="checkbox" aria-checked={on.includes(d.id)} onClick={() => tick(d.id)}>
              <div className="row-inner">
                <span className="folder-main">
                  <span>{d.id === me ? tr("{{device}}（本机）", { device: shownName(d) }) : shownName(d)}</span>
                  <span className="folder-sub">{d.kind === "phone" ? tr("手机") : tr("电脑")}</span>
                </span>
                <Box checked={on.includes(d.id)} />
              </div>
            </button>
          ))}
      </div>
    </>
  );
}
