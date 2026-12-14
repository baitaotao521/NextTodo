// Switching between the accounts kept in the app (docs/design/accounts.md).

import { Check, LogOut, Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { type Account, latestAccount, renameAccount, useAccounts } from "../accounts";
import { connectTo, phoneApp } from "../api/http";
import { checkAccountName } from "../domain/text";
import { tr } from "../i18n";
import * as local from "../local";
import { NextTodo } from "../mobile";
import { Session } from "../session";
import { Modal, forUser, useFeedback } from "../ui/feedback";
import { Icon } from "../ui/icons";
import { type MenuItem, MenuButton } from "../ui/menu";

/** What a kept account is called on this device, and the line under the name. */
export function accountLines(a: Account): { name: string; sub: string } {
  if (a.local) return { name: a.name ?? tr("本机模式"), sub: tr("数据存在这台设备上") };
  const name = a.name ?? a.user.display_name;
  if (a.user.local) return { name, sub: tr("局域网 · {{host}}", { host: a.server.replace(/^https?:\/\//, "") }) };
  // A server in plain HTTP says so.
  return { name, sub: tr("用户名 {{username}} · {{host}}", { username: a.user.username, host: a.server.replace(/^https:\/\//, "") }) };
}

/** Opens `to` in place of `session`, if one is open, which ends keeping its data: the app starts again. */
export async function switchTo(to: Account, session: Session | null) {
  await session?.close(true);
  if (to.local) return local.switchIn();
  const left = local.inLocalMode();
  await local.forgetMode();
  await connect(to);
  await Session.signInKept(to.user);
  if (left) await local.startAgain();
  else location.reload();
}

/** Signs out of `out`, kept but not open, connected to its server meanwhile; then opens `back`, the
 * account open before, or the sign-in page. */
async function signOutOf(out: Account & { local: false }, back: Account | undefined, session: Session | null) {
  await session?.close(true);
  await connect(out);
  await Session.signOutKept(out.user);
  if (back) await switchTo(back, null);
  else location.reload();
}

/** Connects to `to`'s server with its session, the phone apps' native side told first: it forgets the
 * changes it holds of the account before, saved with that account's data by now, rather than send them
 * with this one's token. */
async function connect(to: Account & { local: false }) {
  if (phoneApp) await NextTodo.signIn({ user: to.user.id });
  await connectTo(to);
}

/** Leaves the account open, its data kept, for the sign-in page to add another. */
export async function addAccount(session: Session) {
  if (local.inLocalMode()) return local.leave(session);
  await session.leaveForAnother();
  location.reload();
}

/** Once signed out of the account open: the account used last of those kept, or `out` when none is. */
export async function afterSignOut(out: () => void) {
  const next = latestAccount();
  if (next) await switchTo(next, null);
  else out();
}

/** The accounts kept, to switch to, rename or sign out of; `onAdd`, where given, adds another. */
export function AccountsSheet({ session, onAdd, onClose }: { session: Session | null; onAdd?: () => void; onClose(): void }) {
  const accounts = useAccounts();
  const { prompt, confirm } = useFeedback();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const current = session ? accounts.find((a) => a.user.id === session.user.id) : undefined;
  // Done, the app starts again.
  const run = (what: string, f: () => Promise<void>) => {
    setBusy(true);
    setError("");
    f().catch((e: unknown) => {
      setError(forUser(what, e));
      setBusy(false);
    });
  };
  const rename = async (a: Account) => {
    const own = a.local ? tr("本机模式") : a.user.display_name;
    const typed = await prompt({
      title: tr("账号名称"),
      label: tr("名称"),
      value: a.name ?? "",
      placeholder: own,
      hint: tr("仅在这台设备上显示，留空则显示“{{name}}”", { name: own }),
      ok: tr("保存"),
      check: checkAccountName,
    });
    if (typed !== null) await renameAccount(a.user.id, typed);
  };
  const signOut = async (a: Account & { local: false }) => {
    const title = tr("退出“{{name}}”？", { name: accountLines(a).name });
    if (await confirm({ title, body: tr("该账号在这台设备上的数据将删除，未发出的改动不再发出。"), ok: tr("退出"), danger: true })) run(tr("退出登录"), () => signOutOf(a, current, session));
  };
  return (
    <Modal title={tr("切换账号")} onClose={onClose}>
      {error && <p className="form-error">{error}</p>}
      <div className="group">
        {accounts.map((a) => {
          const { name, sub } = accountLines(a);
          const here = a === current;
          const items: MenuItem[] = [{ icon: Pencil, label: tr("重命名"), onSelect: () => void rename(a).catch((e: unknown) => setError(forUser(tr("保存名称"), e))) }];
          if (!here && !a.local) items.push({ icon: LogOut, label: tr("退出登录"), danger: true, onSelect: () => void signOut(a) });
          return (
            <div key={a.user.id} className="row prop-split">
              <div className="row-inner">
                <button className="prop-main" disabled={busy} onClick={() => (here ? onClose() : run(tr("切换账号"), () => switchTo(a, session)))}>
                  <span className="avatar" style={{ margin: 0 }}>
                    {[...name][0]}
                  </span>
                  <span className="folder-main">
                    <span>{name}</span>
                    <span className="folder-sub">{sub}</span>
                  </span>
                  {here && <Icon of={Check} size={20} />}
                </button>
                <MenuButton label={tr("账号操作")} items={items} />
              </div>
            </div>
          );
        })}
      </div>
      {onAdd && (
        <div className="group">
          <button className="row add-row" disabled={busy} onClick={onAdd}>
            <div className="row-inner">
              <Icon of={Plus} />
              {tr("添加账号")}
            </div>
          </button>
        </div>
      )}
      <p className="group-note">{tr("每个账号的数据分别保存在这台设备上，可离线使用。提醒和小组件只针对当前账号。")}</p>
    </Modal>
  );
}
