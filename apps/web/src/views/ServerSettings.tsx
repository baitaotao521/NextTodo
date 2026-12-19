// The server's own settings, its admin's: its version and upgrading it, accounts, invites, the mailbox email
// reminders come from, its network, and attachments; in local mode the attachments alone, the server being
// the app's (docs/ui/settings.md).

import { Copy, KeyRound, Mail } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { ApiError, api, serverUrl } from "../api/http";
import type { Account } from "../api/types/Account";
import type { DriveConfigView } from "../api/types/DriveConfigView";
import type { Invite } from "../api/types/Invite";
import type { MailboxTested } from "../api/types/MailboxTested";
import type { QqBotSettings } from "../api/types/QqBotSettings";
import type { ServerSettings } from "../api/types/ServerSettings";
import type { SetPassword } from "../api/types/SetPassword";
import type { SetServerSettings } from "../api/types/SetServerSettings";
import type { SmtpSettings } from "../api/types/SmtpSettings";
import type { Snapshots } from "../api/types/Snapshots";
import type { UploadKeep } from "../api/types/UploadKeep";
import type { UploadTo } from "../api/types/UploadTo";
import { fetchServerSettings, keepServerSettings, serverSettings } from "../attach";
import { ago } from "../domain/dates";
import { inLocalMode } from "../local";
import { type ServerVersions, checkServer, followUpgrade, upgrade, useServerVersions, useUpgrading } from "../server-update";
import { useSession } from "../session";
import { copyText, useCopy } from "../ui/clipboard";
import { Action, Info, Password, Seg, Select, Switch } from "../ui/controls";
import { Modal, Tip, forUser, useFailure, useFeedback } from "../ui/feedback";
import { Help } from "../ui/help";
import { Icon, Trash2 } from "../ui/icons";
import { MenuButton } from "../ui/menu";
import { newer } from "../updates";
import { type FieldError, driveHost, useDriveFields } from "./DriveFields";
import { Avatar } from "./share";
import { BETWEEN, tr } from "../i18n";

export function ServerPage() {
  const { user } = useSession();
  const admin = user.is_admin && !inLocalMode();
  const server = useServerVersions();
  // However lately it was asked: an admin come to look may have just heard of a release.
  useEffect(() => {
    if (admin) void checkServer({ now: true, latest: true });
  }, [admin]);
  if (!admin) return <AttachmentSettings />;
  return (
    <>
      {server && (
        <>
          <h2 className="group-title">{tr("版本")}</h2>
          <div className="group">
            <ServerVersion server={server} />
          </div>
        </>
      )}
      <h2 className="group-title">{tr("用户")}</h2>
      <Accounts />
      <h2 className="group-title">{tr("邀请注册")}</h2>
      <Invites />
      <h2 className="group-title">{tr("邮件和推送")}</h2>
      <PushSettings />
      <h2 className="group-title">{tr("网络")}</h2>
      <div className="group">
        <ServerSwitch
          setting="private_network"
          label={tr("允许连接内网地址")}
          sub={tr("AI 整理和 Webhook 可连接服务器所在内网的地址，也可使用 http://。开启后，所有用户均可经由服务器访问该内网。")}
        />
      </div>
      <h2 className="group-title">{tr("附件")}</h2>
      <AttachmentSettings />
      <h2 className="group-title">{tr("备份")}</h2>
      <Backups />
    </>
  );
}

/** How many snapshots a drive may keep (docs/deploy.md#上传到网盘). */
const KEEPS = [7, 30, 90];

/** How often the settings look again while an upload is under way. */
const UPLOADING_LOOK_MS = 2000;

/** The daily snapshots of the database, where they and the attachments' files are on the server, and
 * uploading them to a drive (docs/deploy.md#备份和恢复). */
function Backups() {
  const [snapshots, setSnapshots] = useState<Snapshots | null>(null);
  const [editing, setEditing] = useState(false);
  const [error, failed] = useFailure();
  // Counts what was asked or changed: an answer to an earlier request, coming in late, would undo it.
  const asked = useRef(0);
  const show = (answer: Promise<Snapshots>) => {
    const n = ++asked.current;
    return answer.then((s) => void (n === asked.current && setSnapshots(s)), failed);
  };
  const changed = (s: Snapshots) => {
    asked.current++;
    setSnapshots(s);
  };
  // Each look ended, whatever came of it.
  const [looked, setLooked] = useState(0);
  const load = () => show(api<Snapshots>("GET", "/admin/snapshots")).finally(() => setLooked((n) => n + 1));
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loads once when opened
  }, []);
  // A while after each look or change, not on a clock: answers slower than that would each be outdated by
  // the next.
  useEffect(() => {
    if (!snapshots?.upload?.uploading) return;
    const timer = setTimeout(() => void load(), UPLOADING_LOOK_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load only sets the state
  }, [snapshots, looked]);
  if (!snapshots) return error && <p className="form-error">{error}</p>;
  const { dir, files, kept, last, upload } = snapshots;
  const keep = (n: string) => void show(api<Snapshots>("PATCH", "/admin/snapshots/upload", { keep: Number(n) } satisfies UploadKeep));
  const now = () => void api("POST", "/admin/snapshots/upload").then(load, failed);
  return (
    <>
      {error && <p className="form-error">{error}</p>}
      <div className="group">
        <Info label={tr("数据库快照")} value={tr("每天一份，保留 {{count}} 份", { count: kept })} />
        <Info label={tr("上次快照")} value={last === null ? tr("暂无") : ago(last, new Date())} />
        <Action
          label={tr("上传到网盘")}
          value={upload ? `${upload.drive.kind === "webdav" ? "WebDAV" : "S3"} · ${driveHost(upload.drive)}` : tr("未开启")}
          onClick={() => setEditing(true)}
        />
        {upload && (
          <>
            <Select
              look="row"
              label={tr("保留")}
              items={KEEPS.map((n): [string, string] => [String(n), tr("{{count}} 份", { count: n })])}
              value={String(upload.keep)}
              onChange={keep}
            />
            <Info label={tr("上次上传")} value={upload.uploading ? tr("正在上传…") : upload.uploaded === null ? tr("暂无") : ago(upload.uploaded, new Date())} />
            <button className="row" disabled={upload.uploading} onClick={now}>
              <div className="row-inner">
                <span>{tr("立即上传")}</span>
              </div>
            </button>
          </>
        )}
      </div>
      {upload?.failed && <p className="group-note error-text">{tr("上传失败：{{failed}}", { failed: upload.failed })}</p>}
      <p className="group-note">
        {tr("快照位于 {{dir}}，附件位于 {{files}}（服务器上的路径），与服务器在同一块磁盘上，磁盘损坏时将一并丢失：请上传到网盘，或定期复制到其他位置。", { dir, files })}
        {BETWEEN}
        <Help to="server#backup">{tr("恢复方法")}</Help>
      </p>
      {editing && (
        <UploadEditor
          shown={upload?.drive}
          onSaved={changed}
          onStopped={() => changed({ ...snapshots, upload: null })}
          onClose={() => setEditing(false)}
        />
      )}
    </>
  );
}

/** Turns uploading to a drive on, or reaches the drive `shown` anew, its password or key given again, or
 * another; or stops it. */
function UploadEditor({ shown, onSaved, onStopped, onClose }: { shown: DriveConfigView | undefined; onSaved(s: Snapshots): void; onStopped(): void; onClose(): void }) {
  const { confirm, snack } = useFeedback();
  const [busy, setBusy] = useState<"save" | "stop" | null>(null);
  const [error, setError] = useState<FieldError | null>(null);
  // A folder's name with neither Chinese nor a space, which some drives and the scripts at them trip on.
  const drive = useDriveFields(shown, "NextTodo-Backup", error, () => setError(null));
  const run = async (what: "save" | "stop", f: () => Promise<void>) => {
    setBusy(what);
    setError(null);
    try {
      await f();
    } catch (e) {
      if (!(e instanceof ApiError)) return snack(forUser(what === "save" ? tr("开启上传") : tr("停止上传"), e));
      setError({ message: e.message, field: e.field });
    } finally {
      setBusy(null);
    }
  };
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    void run("save", async () => {
      onSaved(await api<Snapshots>("PUT", "/admin/snapshots/upload", { drive: drive.config } satisfies UploadTo));
      onClose();
    });
  };
  const stop = async () => {
    if (!(await confirm({ title: tr("停止上传到网盘？"), body: tr("网盘中已上传的快照和附件将保留。"), ok: tr("停止上传"), danger: true }))) return;
    await run("stop", async () => {
      await api("DELETE", "/admin/snapshots/upload");
      onStopped();
      onClose();
      snack(tr("已停止上传到网盘"));
    });
  };
  const form = useId();
  return (
    <Modal
      title={tr("上传到网盘")}
      onClose={onClose}
      footer={
        <>
          {error && (
            <p className="form-error" role="alert">
              {error.message}
            </p>
          )}
          {shown && (
            <button type="button" className="text-btn danger-text" onClick={() => void stop()} disabled={busy !== null}>
              {tr("停止上传")}
            </button>
          )}
          <button type="button" className="text-btn" onClick={onClose}>
            {tr("取消")}
          </button>
          <button className="filled-btn" form={form} disabled={busy !== null}>
            {busy === "save" ? tr("正在连接网盘…") : shown ? tr("保存") : tr("开启")}
          </button>
        </>
      }
    >
      <form id={form} onSubmit={save}>
        <p className="empty">{tr("每天快照后，将快照和新增的附件上传到网盘。")}</p>
        {drive.kinds}
        {drive.fields}
      </form>
    </Modal>
  );
}

/** The server's version, and upgrading it from here where it can (docs/design.md#部署). */
function ServerVersion({ server }: { server: ServerVersions }) {
  const { confirm, snack } = useFeedback();
  const upgrading = useUpgrading();
  useEffect(() => {
    followUpgrade().catch((e: unknown) => {
      // Not reached or turned down, it shows no upgrade under way, as before.
      if (!(e instanceof ApiError)) throw e;
      console.warn("server upgrade not fetched", e);
    });
  }, []);
  const latest = server.latest !== null && newer(server.latest, server.server) ? server.latest : null;
  const howTo = <Help to="server#升级">{tr("查看升级方法")}</Help>;
  const percent = upgrading?.state === "downloading" ? (upgrading.total ? Math.floor((upgrading.received * 100) / upgrading.total) : 0) : null;
  // A download that trickles never times out: a minute at the same percent says so, and what else to do.
  const at = upgrading?.state === "downloading" ? `${upgrading.version} ${percent}` : null;
  const [stalledAt, setStalledAt] = useState<string | null>(null);
  useEffect(() => {
    if (at === null) return;
    const timer = setTimeout(() => setStalledAt(at), 60_000);
    return () => clearTimeout(timer);
  }, [at]);
  const stalled = at !== null && at === stalledAt;
  const start = async (version: string) => {
    setStalledAt(null);
    const body = tr("服务器将下载约 55 MB，更新时各设备断开几秒；新版本无法启动时自动回退。");
    if (await confirm({ title: tr("升级到 {{version}}？", { version }), body, ok: tr("升级") })) await upgrade(version).catch((e) => snack(forUser(tr("升级"), e)));
  };
  // Once the server can upgrade itself: those that cannot, and those not asked yet, have the way by hand.
  const button = latest && (upgrading?.state === "idle" || upgrading?.state === "failed") && (
    <button className="text-btn" onClick={() => void start(latest)}>
      {upgrading.state === "failed" && upgrading.version === latest ? tr("重试") : tr("升级")}
    </button>
  );
  const text =
    upgrading?.state === "downloading" ? (
      stalled ? (
        <>
          {tr("正在下载 {{version}}，{{v1}}%，进展缓慢，", { version: upgrading.version, v1: percent })}
          {howTo}
        </>
      ) : (
        tr("正在下载 {{version}}，{{v1}}%", { version: upgrading.version, v1: percent })
      )
    ) : upgrading?.state === "switching" || upgrading?.state === "restarting" ? (
      tr("正在重启，更新到 {{version}}…", { version: upgrading.version })
    ) : upgrading?.state === "upgraded" ? (
      tr("已升级到 {{version}}", { version: upgrading.version })
    ) : upgrading?.state === "lost" ? (
      tr("服务器未重新启动，请在服务器上查看（docker compose ps）")
    ) : upgrading?.state === "failed" ? (
      <>
        {tr("{{message}}，", { message: upgrading.message })}{howTo}
      </>
    ) : server.latest === null ? (
      tr("无法查询最新版本")
    ) : !latest ? (
      tr("已是最新版本，{{v1}}检查", { v1: ago(server.at, new Date()) })
    ) : button ? (
      tr("可升级到 {{latest}}", { latest })
    ) : (
      <>
        {tr("可升级到 {{latest}}，", { latest })}{howTo}
      </>
    );
  return (
    <div className="row">
      <div className="row-inner">
        <span className="folder-main">
          <span>{tr("服务器版本")}</span>
          <span className="folder-sub full">{text}</span>
        </span>
        <span className="row-value">{server.server}</span>
        {button}
      </div>
    </div>
  );
}

/** Every account on the server; someone else's password set, or their account deleted
 * (docs/design.md#账号). */
function Accounts() {
  const { user } = useSession();
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [resetting, setResetting] = useState<Account | null>(null);
  const [error, failed] = useFailure();
  const { confirm, snack } = useFeedback();
  useEffect(() => {
    api<Account[]>("GET", "/admin/users").then(setAccounts, failed);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loads once when opened
  }, []);
  const remove = async (a: Account) => {
    const body = tr("{{display_name}} 的事项、文件夹、附件和共享给别人的文件夹均将删除，无法撤销。", { display_name: a.display_name });
    if (!(await confirm({ title: tr("删除“{{display_name}}”的账号？", { display_name: a.display_name }), body, ok: tr("删除"), danger: true }))) return;
    if (!(await api("DELETE", `/admin/users/${a.id}`).then(() => true, failed))) return;
    setAccounts((list) => list && list.filter((x) => x.id !== a.id));
    snack(tr("已删除“{{display_name}}”的账号", { display_name: a.display_name }));
  };
  const now = new Date();
  return (
    <>
      {error && <p className="form-error">{error}</p>}
      <div className="group">
        {accounts?.map((a) => (
          <div key={a.id} className="row">
            <div className="row-inner">
              <Avatar name={a.display_name} size={32} />
              <span className="folder-main">
                <span>
                  {a.display_name}
                  {a.id === user.id && tr("（我）")}
                </span>
                <span className="folder-sub">
                  {[tr("用户名 {{username}}", { username: a.username }), a.is_admin && tr("管理员"), a.last_used_at !== null && tr("{{v1}}用过", { v1: ago(a.last_used_at, now) })].filter(Boolean).join(" · ")}
                </span>
              </span>
              {a.id !== user.id && (
                <MenuButton
                  label={tr("账号操作")}
                  items={[
                    { icon: KeyRound, label: tr("重设密码"), onSelect: () => setResetting(a) },
                    { icon: Trash2, label: tr("删除账号"), danger: true, onSelect: () => void remove(a) },
                  ]}
                />
              )}
            </div>
          </div>
        ))}
      </div>
      {resetting && <ResetPassword account={resetting} onClose={() => setResetting(null)} />}
    </>
  );
}

/** A new password for someone who has forgotten theirs. */
function ResetPassword({ account, onClose }: { account: Account; onClose(): void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const { snack } = useFeedback();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) return setError(tr("请填写新密码"));
    try {
      await api("POST", `/admin/users/${account.id}/password`, { password } satisfies SetPassword);
      snack(tr("已重设“{{display_name}}”的密码", { display_name: account.display_name }));
      onClose();
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      setError(e.message);
    }
  };
  const form = useId();
  return (
    <Modal
      title={tr("重设“{{display_name}}”的密码", { display_name: account.display_name })}
      onClose={onClose}
      footer={
        <>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <button type="button" className="text-btn" onClick={onClose}>
            {tr("取消")}
          </button>
          <button className="filled-btn" form={form}>
            {tr("重设")}
          </button>
        </>
      }
    >
      <form id={form} onSubmit={submit}>
        <label className={`field${error ? " error" : ""}`}>
          {tr("新密码")}
          <Password
            autoComplete="new-password"
            value={password}
            onChange={(e) => (setPassword(e.target.value), setError(""))}
            aria-invalid={!!error}
          />
        </label>
      </form>
      <p className="group-note">{tr("{{display_name}} 已登录的设备均须使用新密码重新登录。", { display_name: account.display_name })}</p>
    </Modal>
  );
}

/** The link that opens registration with an invite code: on the server, which in the app is not
 * where the page comes from. */
const inviteLink = (code: string) => `${serverUrl() || location.origin}/?invite=${code}`;

function Invites() {
  const [invites, setInvites] = useState<Invite[] | null>(null);
  const [error, failed] = useFailure();
  const { snack } = useFeedback();
  useEffect(() => {
    api<Invite[]>("GET", "/invites").then(setInvites, failed);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loads once when opened
  }, []);
  const copy = useCopy();
  const invite = async () => {
    const made = await api<Invite>("POST", "/invites").catch(failed);
    if (!made) return;
    setInvites((list) => [made, ...(list ?? [])]);
    // The invite is made whether or not the link reaches the clipboard: a click a while back may no
    // longer allow copying, on a page on plain HTTP.
    await copyText(inviteLink(made.code)).then(
      () => snack(tr("已复制邀请链接")),
      () => snack(tr("邀请码已生成，点按右侧的按钮复制链接")),
    );
  };
  const now = new Date();
  return (
    <>
      {error && <p className="form-error">{error}</p>}
      <div className="group">
        {invites?.map((i) => (
          <div key={i.code} className="row">
            <div className="row-inner">
              <span className="token-ic">
                <Icon of={Mail} size={18} />
              </span>
              <span className="folder-main">
                <span className="tabular-nums">{i.code}</span>
                <span className="folder-sub">{i.used_by ? tr("{{used_by}} 已注册", { used_by: i.used_by }) : tr("未使用，{{v1}}生成", { v1: ago(i.created_at, now) })}</span>
              </span>
              {!i.used_by && (
                <Tip label={tr("复制邀请链接")}>
                  <button className="icon-btn sm" onClick={() => copy(inviteLink(i.code), tr("邀请链接"))}>
                    <Icon of={Copy} size={16} />
                  </button>
                </Tip>
              )}
            </div>
          </div>
        ))}
        <button className="row add-row" onClick={invite}>
          <div className="row-inner">
            <Icon of={Mail} />
            {tr("生成邀请码")}
          </div>
        </button>
      </div>
      <p className="group-note">{tr("每人一个账号，数据彼此独立。每个邀请码只能注册一个账号。")}</p>
    </>
  );
}

/** Whether photos are made smaller before they are uploaded (docs/design/attachments.md), for everyone on the
 * server. */
function AttachmentSettings() {
  return (
    <div className="group">
      <ServerSwitch setting="compress_images" label={tr("压缩图片")} sub={tr("上传前将 JPEG 照片缩小到长边 2560 像素以内，并去除拍摄地点等信息。对所有用户生效。")} />
    </div>
  );
}

/** One of the server's settings that is on or off: as last fetched, then as the server has it. */
function ServerSwitch({ setting, label, sub }: { setting: keyof SetServerSettings; label: string; sub: string }) {
  const { snack } = useFeedback();
  const [on, setOn] = useState(() => serverSettings()[setting]);
  useEffect(() => {
    void fetchServerSettings().then(() => setOn(serverSettings()[setting]));
  }, [setting]);
  const change = async (to: boolean) => {
    try {
      const s = await api<ServerSettings>("PUT", "/settings", { [setting]: to } satisfies SetServerSettings);
      keepServerSettings(s);
      setOn(s[setting]);
    } catch (e) {
      snack(forUser(tr("修改设置"), e));
    }
  };
  return <Switch label={label} sub={sub} on={on} onChange={(to) => void change(to)} />;
}

/** The mailbox email reminders go out from (docs/design/push.md#发信邮箱), and the bot QQ reminders go by
 * (docs/design/push.md#qq-机器人): none until they are set. */
function PushSettings() {
  const [mailbox, setMailbox] = useState<SmtpSettings | null>();
  const [bot, setBot] = useState<QqBotSettings | null>();
  const [editing, setEditing] = useState<"mail" | "qq" | null>(null);
  const [error, failed] = useFailure();
  useEffect(() => {
    api<SmtpSettings | null>("GET", "/settings/mail").then(setMailbox, failed);
    api<QqBotSettings | null>("GET", "/settings/qq").then(setBot, failed);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loads once when opened
  }, []);
  const changed = (smtp: SmtpSettings | null) => {
    setMailbox(smtp);
    keepServerSettings({ ...serverSettings(), mail: smtp !== null });
  };
  return (
    <>
      {error && <p className="form-error">{error}</p>}
      <div className="group">
        <Action label={tr("发信邮箱")} value={mailbox === undefined ? "" : (mailbox?.host ?? tr("未配置"))} onClick={() => mailbox !== undefined && setEditing("mail")} />
        <Action label={tr("QQ 机器人")} value={bot === undefined ? "" : bot ? tr("已配置") : tr("未配置")} onClick={() => bot !== undefined && setEditing("qq")} />
      </div>
      <p className="group-note">{tr("配置后，用户可在“提醒”中开启邮件提醒、绑定 QQ。")}</p>
      {editing === "mail" && mailbox !== undefined && <MailboxEditor kept={mailbox} onSaved={changed} onClose={() => setEditing(null)} />}
      {editing === "qq" && bot !== undefined && <QqBotEditor kept={bot} onSaved={setBot} onClose={() => setEditing(null)} />}
    </>
  );
}

/** Sets the QQ bot, after trying it if the administrator likes; its secret is kept where none is typed
 * and the AppID stays. */
function QqBotEditor({ kept, onSaved, onClose }: { kept: QqBotSettings | null; onSaved(bot: QqBotSettings | null): void; onClose(): void }) {
  const [form, setForm] = useState<QqBotSettings>(() => kept ?? { app_id: "", secret: "", share: null });
  const [ok, setOk] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<Busy | null>(null);
  const { confirm, snack } = useFeedback();
  /** Counts the edits, so that a test's result is not taken for settings changed since. */
  const edits = useRef(0);
  const set = (change: Partial<QqBotSettings>) => {
    edits.current++;
    setForm({ ...form, ...change });
    setOk("");
    setError("");
  };
  const typed: QqBotSettings = { app_id: form.app_id.trim(), secret: form.secret.trim(), share: form.share?.trim() || null };
  const run = async (what: Busy, f: () => Promise<void>) => {
    setBusy(what);
    try {
      await f();
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };
  const test = () =>
    run("test", async () => {
      const at = edits.current;
      await api("POST", "/settings/qq/test", typed, 60_000);
      if (edits.current === at) setOk(tr("连接成功"));
    });
  const save = () =>
    run("save", async () => {
      onSaved(await api<QqBotSettings>("PUT", "/settings/qq", typed));
      onClose();
    });
  const remove = () =>
    run("delete", async () => {
      const body = tr("用户不再收到 QQ 提醒，绑定的 QQ 一并解除。");
      if (!(await confirm({ title: tr("删除 QQ 机器人？"), body, ok: tr("删除"), danger: true }))) return;
      await api("DELETE", "/settings/qq");
      onSaved(null);
      onClose();
      snack(tr("已删除 QQ 机器人"));
    });
  return (
    <Modal
      title={tr("QQ 机器人")}
      onClose={onClose}
      footer={
        <>
          {kept && (
            <button type="button" className="text-btn danger-text" onClick={remove} disabled={busy !== null}>
              {tr("删除")}
            </button>
          )}
          <button type="button" className="tonal-btn" onClick={test} disabled={busy !== null}>
            {busy === "test" ? tr("正在测试…") : tr("测试")}
          </button>
          <button type="button" className="filled-btn" onClick={save} disabled={busy !== null}>
            {tr("保存")}
          </button>
        </>
      }
    >
      <p className="group-note">{tr("在 QQ 开放平台（q.qq.com）创建机器人，将本服务器的公网 IP 加入其 IP 白名单，再填写以下各项。")}</p>
      <label className="field">
        AppID
        <input value={form.app_id} inputMode="numeric" autoComplete="off" spellCheck={false} onChange={(e) => set({ app_id: e.target.value })} />
      </label>
      <label className="field">
        <span>
          AppSecret {kept && form.app_id.trim() === kept.app_id && <span className="hint">{tr("已保存，不修改请留空")}</span>}
        </span>
        <Password autoComplete="off" value={form.secret} onChange={(e) => set({ secret: e.target.value })} />
      </label>
      <label className="field">
        <span>
          {tr("分享链接")} <span className="hint">{tr("用户绑定时由此添加机器人，没有可不填")}</span>
        </span>
        <input value={form.share ?? ""} placeholder="https://" inputMode="url" autoCapitalize="off" spellCheck={false} onChange={(e) => set({ share: e.target.value })} />
      </label>
      {ok && <p className="form-ok">{ok}</p>}
      {error && <p className="form-error">{error}</p>}
    </Modal>
  );
}

type Busy = "test" | "save" | "delete";

/** 465 is encrypted as it connects, any other port with STARTTLS: those two, and another one kept. */
const ports = (port: number): [string, string][] => [
  ["465", tr("SSL（465）")],
  ["587", tr("STARTTLS（587）")],
  ...(port === 465 || port === 587 ? [] : [[String(port), tr("STARTTLS（{{port}}）", { port })] as [string, string]]),
];

function MailboxEditor({ kept, onSaved, onClose }: { kept: SmtpSettings | null; onSaved(smtp: SmtpSettings | null): void; onClose(): void }) {
  const [form, setForm] = useState<SmtpSettings>(() => kept ?? { host: "", port: 465, username: "", password: "", name: "NextTodo" });
  const [sent, setSent] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<Busy | null>(null);
  const { confirm, snack } = useFeedback();
  /** Counts the edits, so that a test's result is not taken for settings changed since. */
  const edits = useRef(0);
  const set = (change: Partial<SmtpSettings>) => {
    edits.current++;
    setForm({ ...form, ...change });
    setSent("");
    setError("");
  };
  const typed: SmtpSettings = { ...form, host: form.host.trim(), username: form.username.trim(), from: form.from?.trim() || undefined, name: form.name.trim() };
  const run = async (what: Busy, f: () => Promise<void>) => {
    setBusy(what);
    try {
      await f();
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };
  // Longer than the server waits for the mail server.
  const test = () =>
    run("test", async () => {
      const at = edits.current;
      const { to } = await api<MailboxTested>("POST", "/settings/mail/test", typed, 60_000);
      if (edits.current === at) setSent(tr("已发送到 {{to}}，请查收", { to }));
    });
  const save = () =>
    run("save", async () => {
      onSaved(await api<SmtpSettings>("PUT", "/settings/mail", typed));
      onClose();
    });
  const remove = () =>
    run("delete", async () => {
      const body = tr("服务器不再发送邮件提醒。用户的邮箱保留，重新配置后照常发送。");
      if (!(await confirm({ title: tr("删除发信邮箱？"), body, ok: tr("删除"), danger: true }))) return;
      await api("DELETE", "/settings/mail");
      onSaved(null);
      onClose();
      snack(tr("已删除发信邮箱"));
    });
  return (
    <Modal
      title={tr("发信邮箱")}
      onClose={onClose}
      footer={
        <>
          {kept && (
            <button type="button" className="text-btn danger-text" onClick={remove} disabled={busy !== null}>
              {tr("删除")}
            </button>
          )}
          <button type="button" className="tonal-btn" onClick={test} disabled={busy !== null}>
            {busy === "test" ? tr("正在发送…") : tr("发送测试邮件")}
          </button>
          <button type="button" className="filled-btn" onClick={save} disabled={busy !== null}>
            {tr("保存")}
          </button>
        </>
      }
    >
      <label className="field">
        {tr("发信服务器")}
        <input value={form.host} placeholder="smtp.qq.com" inputMode="url" autoCapitalize="off" spellCheck={false} onChange={(e) => set({ host: e.target.value })} />
      </label>
      <div className="field">
        {tr("加密方式")}
        <Seg label={tr("加密方式")} items={ports(kept?.port ?? 465)} value={String(form.port)} onChange={(port) => set({ port: Number(port) })} />
      </div>
      <label className="field">
        {tr("账号")}
        <input value={form.username} autoComplete="off" autoCapitalize="off" spellCheck={false} onChange={(e) => set({ username: e.target.value })} />
      </label>
      <label className="field">
        <span>
          {tr("密码")} <span className="hint">{kept?.username && form.username.trim() === kept.username ? tr("已保存，不修改请留空") : tr("QQ、163 等邮箱请填写开启 SMTP 后获得的授权码")}</span>
        </span>
        <Password autoComplete="off" value={form.password} onChange={(e) => set({ password: e.target.value })} />
      </label>
      <label className="field">
        {tr("发件地址")}
        <input value={form.from ?? ""} placeholder={tr("同账号")} autoCapitalize="off" spellCheck={false} onChange={(e) => set({ from: e.target.value })} />
      </label>
      <label className="field">
        {tr("发件人名称")}
        <input value={form.name} onChange={(e) => set({ name: e.target.value })} />
      </label>
      {sent && <p className="form-ok">{sent}</p>}
      {error && <p className="form-error">{error}</p>}
    </Modal>
  );
}
