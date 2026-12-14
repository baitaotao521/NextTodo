// The accounts the app is signed in to, kept to switch between (docs/design/accounts.md). Beside the
// current one's server and token (api/http.ts), which are all the native side reads.

import { Preferences } from "./capacitor";
import { useSyncExternalStore } from "react";
import { ApiError, api, connectedLocally, native, pairedComputer, serverUrl, syncToken } from "./api/http";
import type { User } from "./api/types/User";
import { exclusive } from "./sync/locks";
import { forget } from "./sync/persist";

/** Where an account is: local mode, a server, or a computer paired with. */
type Place = { local: true } | { local: false; server: string; computer?: string };

/** And with the session, a server's or a computer's. */
type Where = { local: true } | { local: false; server: string; token: string; computer?: string };

export type Account = Where & {
  user: User;
  /** Given on this device. */
  name?: string;
  /** When it was the current account last, in milliseconds. */
  used: number;
};

const KEY = "accounts";

let accounts: Account[] = [];
const listeners = new Set<() => void>();

/** Reads the accounts kept, in the app. Call before anything opens a session. */
export async function loadAccounts() {
  if (native) accounts = JSON.parse((await Preferences.get({ key: KEY })).value ?? "[]") as Account[];
}

/** Changes the accounts kept as `f` says, read anew and in turn with the desktop app's other windows. */
const change = (f: (kept: Account[]) => Account[] | Promise<Account[]>) =>
  exclusive("nexttodo.accounts", async () => {
    await loadAccounts();
    const to = await f(accounts);
    if (to === accounts) return;
    accounts = to;
    for (const l of listeners) l();
    await Preferences.set({ key: KEY, value: JSON.stringify(to) });
  });

export const useAccounts = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => accounts,
  );

/** The users whose data stays on the device: the accounts' kept. */
export const keptUsers = () => accounts.map((a) => a.user.id);

/** Where the app is connected now, with `token`: null in the browser, whose session is the cookie, or
 * once the session has gone, signed out or switched from. */
function here(token: string | undefined): Where | null {
  if (!native || token !== syncToken()) return null;
  if (connectedLocally()) return { local: true };
  const computer = pairedComputer();
  return token ? { local: false, server: serverUrl(), token, ...(computer && { computer }) } : null;
}

/** The account `user` here and where it is, as one string: what this device keeps for it alone goes by
 * it, such as the files opened on a computer to save back (views/save-back.tsx). */
export function accountKey(user: string): string {
  const p = here(syncToken());
  return `${user}@${!p ? "browser" : p.local ? "local" : p.computer ? `computer:${p.computer}` : `server:${p.server}`}`;
}

/** Whether two places are one: local mode; the same computer, by its id (its address may change); or
 * the same server's address. */
function same(a: Place, b: Place) {
  if (a.local || b.local) return a.local === b.local;
  return a.computer && b.computer ? a.computer === b.computer : a.server === b.server;
}

/** Whether `user`, signing in where the app is now, has the id of an account kept elsewhere, whose data on
 * the device is not theirs: local mode's restored from the server it was signed in to, or two computers
 * restored from one backup, say. */
export function takesAnothersId(user: User) {
  const was = accounts.find((a) => a.user.id === user.id);
  const now = here(syncToken());
  return !!was && !!now && !same(was, now);
}

/** Keeps the account the app is in now as `user`, in place of any with their id, while `token` is the
 * session's still: a sign-in elsewhere since has another, and a sign-out none. Local mode and a computer
 * have one user, the local one: another kept there was replaced, by a backup restored say, and goes with
 * its data. */
export async function noteAccount(user: User, token: string | undefined) {
  const where = here(token);
  if (!where) return;
  let gone: Account[] = [];
  await change(async (kept) => {
    // Gone meanwhile from the device's storage, in another window of the desktop app say.
    if (!where.local && (await Preferences.get({ key: "token" })).value !== where.token) return kept;
    const replaces = (a: Account) => a.user.id === user.id || (user.local && same(a, where));
    const at = kept.findIndex(replaces);
    const was = at < 0 ? undefined : kept[at];
    const now: Account = { ...where, user, ...(was?.name && { name: was.name }), used: Date.now() };
    gone = kept.filter((a) => replaces(a) && a.user.id !== user.id);
    const rest = kept.filter((a) => !replaces(a));
    rest.splice(at < 0 ? rest.length : at, 0, now);
    return rest;
  });
  for (const a of gone) await forget(a.user.id);
}

/** Ends the session kept of `user`'s account where the app signs in now, at `computer` if a computer,
 * which the new one replaces: sent to that server while the app still points at it. Done, or it had
 * ended; failing, it is left to be signed out from the list of devices. */
export async function endReplaced(user: User, computer: string | undefined) {
  await loadAccounts();
  const at: Place = { local: false, server: serverUrl(), ...(computer && { computer }) };
  const was = accounts.find((a) => a.user.id === user.id && same(a, at));
  if (!was || was.local) return;
  try {
    await api("POST", "/auth/logout", undefined, undefined, was.token);
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
  }
}

export const renameAccount = (id: string, name: string) => change((kept) => kept.map((a) => (a.user.id === id ? { ...a, name: name || undefined } : a)));

/** Forgets `id`'s account, in the app. */
export async function dropAccount(id: string) {
  if (native) await change((kept) => kept.filter((a) => a.user.id !== id));
}

/** The account used last, if any. */
export const latestAccount = (): Account | undefined => accounts.reduce<Account | undefined>((a, b) => (a && a.used >= b.used ? a : b), undefined);
