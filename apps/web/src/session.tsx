// Who is signed in, and their local copy and connection. The app opens from the copy saved on this
// device without waiting for the network; the server is asked afterwards whether the session still
// holds.

import { createContext, useContext, useSyncExternalStore } from "react";
import { v7 as uuidv7 } from "uuid";
import { accountKey, dropAccount, keptUsers, noteAccount, takesAnothersId } from "./accounts";
import { ApiError, api, app, connectedLocally, dropSession, native, phoneApp, syncToken, syncUrl } from "./api/http";
import type { Attachment } from "./api/types/Attachment";
import type { DeviceId } from "./api/types/DeviceId";
import type { Changes } from "./api/types/Changes";
import type { DriveSync } from "./api/types/DriveSync";
import type { Effect } from "./api/types/Effect";
import type { ErrorBody } from "./api/types/ErrorBody";
import type { LogEntry } from "./api/types/LogEntry";
import type { Mutation } from "./api/types/Mutation";
import type { MutationId } from "./api/types/MutationId";
import type { Op } from "./api/types/Op";
import type { Person } from "./api/types/Person";
import type { PluginId } from "./api/types/PluginId";
import type { SeqSnapshot } from "./api/types/SeqSnapshot";
import type { BuiltIn } from "./api/types/BuiltIn";
import type { Task } from "./api/types/Task";
import type { User } from "./api/types/User";
import { devicesOf, thisDevice } from "./devices";
import { Rejected } from "./domain/apply";
import { countdownTags } from "./domain/tags";
import { type Look, keepLook, prefsOf, weekStartOf } from "./prefs";
import { builtInHere } from "./builtins";
import * as mobile from "./mobile";
import { watchBadge } from "./badge";
import { badgesHere } from "./remind-settings";
import * as desktop from "./desktop";
import { deviceNotices, keepTap, noticeTap, onDeviceNotices } from "./plugins/here";
import { lastMade } from "./plugins/notices";
import { onHere } from "./plugins/on-device";
import { resume, resumedElsewhere } from "./plugins/safety";
import { forgetWidgetFilter, splitWidgetFilters } from "./next-filter";
import { forgetWidgetFolders } from "./views/open-folders";
import { type FileMessage, Files, dropFiles } from "./sync/files";
import { exclusive } from "./sync/locks";
import { type Saver, forget, forgetCopy, forgetOthers, load, outbox, saver } from "./sync/persist";
import * as older from "./sync/older";
import { type Connection, Socket } from "./sync/socket";
import { type Saved, Store } from "./sync/store";
import { forUser, useFeedback } from "./ui/feedback";
import { useWidgetDue } from "./widget";
import { madeByUser } from "./plugins/events";
import { tr } from "./i18n";

const LOGIN = "nexttodo.login";

/** The latest sign-in on this device, shared by its tabs: which one, so that a tab still in an
 * earlier one leaves it alone, and who signed in. */
interface Login {
  /** Its number in the device's sequence of sign-ins and sign-outs. */
  id: number;
  user: User;
}

const COUNT = "nexttodo.count";

/** Whether the app had been signed in to on this device, or out of, before it opened this time. */
export const signedInBefore = localStorage.getItem(COUNT) !== null;

/** The next number in the device's sequence of sign-ins and sign-outs; in `turn`. Never behind the
 * clock in milliseconds: should the site's storage be cleared, tabs left open have smaller ones. */
function next(): number {
  const n = Math.max(Number(localStorage.getItem(COUNT)) + 1, Date.now());
  localStorage.setItem(COUNT, String(n));
  return n;
}

function cachedLogin(): Login | null {
  const cached = localStorage.getItem(LOGIN);
  return cached && JSON.parse(cached);
}

/** Set from the start of a sign-out until it is done, on the server and on this device, to the sign-in
 * it ends, with this device if it is to come off the user's list for remote locking: cut short, it is
 * finished the next time the app opens, rather than the app being signed in again by the cookie or
 * opened from what is left. Whoever signs in next clears it. */
const SIGNED_OUT = "nexttodo.signedOut";

type SignOut = Login & { device?: DeviceId };

function pendingSignOut(): SignOut | null {
  const marked = localStorage.getItem(SIGNED_OUT);
  return marked && JSON.parse(marked);
}

/** Ends the browser's session on the server, `device` off the user's list first while it still can
 * (docs/design.md#远程锁定和解锁); whether that is done, or the session ended already, which leaves
 * the device on the list for the user to remove. */
async function logout(device?: DeviceId): Promise<boolean> {
  try {
    if (device) await api("POST", "/mutations", { id: uuidv7(), ops: [{ op: "device.remove", id: device }] });
    await api("POST", "/auth/logout");
  } catch (e) {
    // A 401 means it has ended already.
    return e instanceof ApiError && e.status === 401;
  }
  return true;
}

/** What a tab tells the others, numbered in the device's sequence: who signed in, so that tabs of
 * anyone else end; who signed out on this device, so that the user's tabs end too, whichever sign-in
 * they are in, instead of saving the data again; that the server turned a change down, which only
 * the tab that sent it hears, so that tabs that took it from the outbox drop it too, and with why when
 * it was a file that could not go, for the tab the user is in; that a file has been uploaded, so that
 * the change waiting for it goes; and the changes a closing tab leaves the server to confirm, so that
 * they go from another, not at the next start. A sign-in the desktop app's panel or widget makes as it
 * opens, with no data saved, says so: it takes on the main window's server and session, nothing for
 * the other to load anew. And that the app's main window left its account, keeping its data, to add
 * another (docs/design/accounts.md#添加账号). */
type Message =
  | { signedIn: Login; panel?: true }
  | { signedOut: Login }
  | { away: true }
  | { rejected: MutationId; told?: { user: string; text: string } }
  | { handed: { user: string; changes: Mutation[] } }
  | { resumed: { user: string; changes: Mutation[]; off: PluginId[] } }
  | FileMessage;
const tabs = new BroadcastChannel("nexttodo");

/** Calls `f` whenever another tab, or the desktop app's main window, signs in, or leaves its account. */
export function onAccountElsewhere(f: () => void) {
  tabs.addEventListener("message", ({ data }: MessageEvent<Message>) => (("signedIn" in data && !data.panel) || "away" in data) && f());
}

/** Runs `f` while no other tab is signing in or out: what it finds on the device stays so until it
 * is done. */
const turn = <T,>(f: () => Promise<T>): Promise<T> => exclusive("nexttodo.login", f);

/** What the UI wants to hear about; set once it is on screen. */
export interface Listeners {
  rejected(m: Mutation, e: ErrorBody): void;
  arrived(entries: LogEntry[]): void;
  /** Saving on this device failed; changes still go to the server. */
  unsaved(): void;
  /** In the app: the reminders, or on Android the widget, could not be brought up to date. */
  appFailed(e: unknown): void;
  /** The session has ended elsewhere, and here too now. */
  signedOut(): void;
  /** Something to tell the user, such as a file the server turned down. */
  told(text: string): void;
}

export class Session {
  readonly store: Store;
  readonly files: Files;
  private readonly saver: Saver;
  private readonly socket: Socket;
  /** In the app: stops keeping the reminders and the widget in step, and clears them. */
  private readonly unwatch?: () => Promise<void>;
  /** Where the page sets the number on the app's icon: stops keeping it, taking it away. */
  private readonly unbadge?: () => void;
  private readonly ticking: ReturnType<typeof setInterval>;
  connection: Connection = "connecting";
  private readonly watchers = new Set<() => void>();
  private listeners: Listeners = { rejected() {}, arrived() {}, unsaved() {}, appFailed() {}, signedOut() {}, told() {} };
  /** How the session has ended here, once it has: when that is done, and whether the user's data
   * stays on this device. */
  private ended?: { done: Promise<void>; keep: boolean };
  private signingOut = false;
  /** Whether signing out has ended the session on the server. */
  private loggedOut = false;
  /** In the app, the token it connects with. */
  private readonly token = syncToken();

  /** Made in `turn`, so that it hears every sign-in and sign-out after what it was made from. */
  constructor(
    public user: User,
    /** The sign-in this session belongs to. */
    private readonly login: number,
    /** Its copy of the user's data on this device. */
    private readonly copy: string,
    saved: Saved,
  ) {
    this.saver = saver(user.id, copy, (e) => {
      console.error(e);
      this.listeners.unsaved();
    });
    this.store = new Store(user.id, saved, {
      save: (copy, queued, settled) => this.saver.save(copy, queued, settled),
      send: (m) => this.socket.send(m),
      uploaded: (m) => this.files.has(m),
      awaiting: (m, missing) => this.files.awaiting(m, missing),
      rejected: (m, e) => {
        tabs.postMessage({ rejected: m.id } satisfies Message);
        this.listeners.rejected(m, e);
      },
      // What a computer saved back stays on it, not to be written over as it is opened again, also as the
      // interface is locked (views/save-back.tsx).
      dropped: (m) => {
        for (const op of m.ops)
          if (op.op === "attachment.save") void desktop.savingBack.stop(accountKey(user.id), op.file).catch((e: unknown) => this.listeners.told(forUser(tr("保存附件的改动"), e)));
      },
      arrived: (entries) => this.listeners.arrived(entries),
      confirmed: (ms) => this.files.confirmed(ms),
    });
    this.named = this.store.getView().board.person(user.id);
    this.store.subscribe(this.followNames);
    this.files = new Files(user.id, this.store, {
      broadcast: (m) => tabs.postMessage(m satisfies Message),
      told: (text) => this.listeners.told(text),
      signedOut: () => this.endedElsewhere(true),
    });
    const failed = (e: unknown) => this.listeners.appFailed(e);
    this.socket = new Socket(this.store, {
      url: syncUrl,
      token: this.token,
      user: user.id,
      resync: async () => this.store.resync(await download(user.id)),
      signedOut: () => this.endedElsewhere(true),
      // A computer the phone is paired with, at another address now (docs/local/lan.md#地址变了).
      ...(phoneApp && {
        relocate: () =>
          mobile.findComputer().then(
            (moved) => {
              if (moved) this.note();
              return moved;
            },
            (e: unknown) => {
              failed(e);
              return false;
            },
          ),
      }),
      status: (c) => {
        this.connection = c;
        if (c === "online" && phoneApp) mobile.learnComputer(user).then(this.note, failed);
        for (const w of this.watchers) w();
      },
    });
    this.socket.start();
    this.note();
    // A start comes ten seconds late at most, also after the device has slept.
    this.ticking = setInterval(this.store.tick, 10_000);
    tabs.addEventListener("message", this.heard);
    const notices: mobile.Notices = { list: (board, hidden) => deviceNotices(board, user.id, hidden), made: lastMade, on: (f) => onDeviceNotices(user.id, f) };
    // The main window hands the desktop app the reminders, not the panel too.
    if (phoneApp) this.unwatch = mobile.watch(this.store, user.id, notices, failed);
    else if (app === "desktop" && !desktop.inPanel) {
      const caughtUp = () => {
        this.socket.reconnect();
        return this.settled();
      };
      // Done on the reminder card, as when ticked here.
      const commit = (ops: Op[]) => {
        const made = this.store.commit(ops);
        madeByUser(this.store, user.id, made.id, made.effects);
      };
      // A button of a plugin's notification clicked on the reminder card, as tapped on a phone's.
      const tap = (link: string) => {
        const t = noticeTap(new URL(link).searchParams);
        if (t) keepTap(this.store.getView().board, user.id, t);
      };
      this.unwatch = desktop.watch(this.store, { ...notices, tap }, this.settled(), caughtUp, commit, failed, (label) => {
        forgetWidgetFilter(label);
        forgetWidgetFolders(label);
        void this.takeOver().catch((e: unknown) => this.listeners.told(forUser(tr("接收桌面小组件未发出的改动"), e)));
      });
      desktop.desktopWidget
        .list()
        .then(({ labels }) => splitWidgetFilters(labels))
        .catch(failed);
    }
    // The phone apps' native part keeps the number with the reminders.
    if (badgesHere && !phoneApp && !desktop.inPanel) this.unbadge = watchBadge(this.store, failed);
  }

  private readonly heard = ({ data }: MessageEvent<Message>) => {
    if ("rejected" in data) {
      void this.store.drop(data.rejected);
      // Android's quick add card, say, whose file the app's window uploads.
      if (data.told?.user === this.user.id && document.visibilityState === "visible") this.listeners.told(data.told.text);
    } else if ("handed" in data) {
      if (data.handed.user === this.user.id) this.store.adopt(data.handed.changes);
    } else if ("resumed" in data) {
      const { user, changes, off } = data.resumed;
      if (user === this.user.id) this.store.adopt(changes);
      // Turning some off, those it paused for too: a page gone that the other did not know of, say.
      resumedElsewhere((mine) => !off.length || this.offHere([...off, ...mine]));
    } else if ("uploaded" in data) this.files.heard(data);
    // The windows that hear it load again.
    else if ("away" in data) return;
    // A message can be heard late: only a sign-in or sign-out after this session's sign-in ends it.
    else if ("signedIn" in data) {
      if (data.signedIn.user.id !== this.user.id && data.signedIn.id > this.login) this.endedElsewhere(false);
    } else if (data.signedOut.user.id === this.user.id && data.signedOut.id > this.login) this.endedElsewhere(false);
  };

  /** Ends the session here after it ended elsewhere, and tells the UI. When the server just stopped
   * accepting it, say because it was signed out on another device, the user's data stays on this
   * device, changes not sent yet included, for when they sign in again (`keep`). */
  private endedElsewhere(keep: boolean) {
    // Signing out here brings word that the session has ended: that is no news.
    if (this.signingOut) return;
    void this.end(keep);
    // Now rather than once that is done: changes made meanwhile would be neither saved nor sent.
    this.listeners.signedOut();
  }

  /** Also tells the UI if the session has ended elsewhere before it listened. */
  listen(listeners: Listeners) {
    this.listeners = listeners;
    if (this.ended && !this.signingOut) listeners.signedOut();
  }

  /** Keeps the account kept in the app up to date with the session, while it lasts. */
  private note = () => {
    if (!this.ended) void noteAccount(this.user, this.token);
  };

  /** The user's name and username as the copy last had them. */
  private named: Person | undefined;

  /** Takes up the user's name and username as the copy's person for the user changes, changed on another
   * device say: as it changes, not as it differs, the answer to changing them here coming before the copy
   * hears; also as it changes back to what it was. */
  private followNames = () => {
    const me = this.store.getView().board.person(this.user.id);
    if (!me || me === this.named) return;
    this.named = me;
    if (me.display_name !== this.user.display_name || me.username !== this.user.username) this.setUser({ ...this.user, display_name: me.display_name, username: me.username });
  };

  setUser(user: User) {
    this.user = user;
    this.note();
    void turn(async () => {
      if (cachedLogin()?.id === this.login) localStorage.setItem(LOGIN, JSON.stringify({ id: this.login, user }));
    });
  }

  watchConnection = (w: () => void) => {
    this.watchers.add(w);
    return () => this.watchers.delete(w);
  };

  /** Once caught up with the server, or found it can't be for now. The app's own server syncing through a
   * drive catches up with the other devices after the page does with it: then once it has read in what
   * the drive has (docs/local/drive.md#立即同步), and the page has what it read. */
  private settled = async () => {
    await this.until(() => this.connection !== "connecting");
    if (!connectedLocally() || this.connection !== "online") return;
    const { drive } = await api<DriveSync>("POST", "/local/sync/now");
    if (!drive) return;
    // Where the server is now. Read in as a snapshot, the copy here is downloaded again first; what the
    // server read in after it, the page gets as it reconnects. Offline, the copy here does.
    const offline = () => this.connection === "offline";
    for (;;) {
      const since = this.store.since;
      const seq = await api<Changes>("GET", `/changes?since=${since}`).then(
        (c) => c.seq,
        (e: unknown) => {
          if (e instanceof ApiError && e.code === "resync") return null;
          throw e;
        },
      );
      if (seq !== null) return this.until(() => this.store.since >= seq || offline());
      await this.until(() => this.store.since > since || offline());
      if (offline()) return;
    }
  };

  /** Resolves once `ready` holds, looking again as the connection or the copy changes. */
  private until = (ready: () => boolean) =>
    new Promise<void>((resolve) => {
      if (ready()) return resolve();
      const look = () => {
        if (!ready()) return;
        unwatch();
        unsubscribe();
        resolve();
      };
      const unwatch = this.watchConnection(look);
      const unsubscribe = this.store.subscribe(look);
    });

  /** Signs in with `request`, which asks the server and says who signed in, and opens their data:
   * the copy on this device, or a fresh one from the server. Anyone else's data on this device goes. */
  static async open(request: () => Promise<User>): Promise<Session> {
    const copy = uuidv7();
    // The request sets the browser's cookie: in turn, so that a sign-out in another tab can neither
    // end this sign-in nor clear its cookie. One cut short goes first, while the cookie is its own.
    const opened = await turn(async () => {
      const out = pendingSignOut();
      if (out) await finishSignOut(out);
      return claim(await request(), copy);
    });
    return opened instanceof Session ? opened : fresh(opened, copy);
  }

  /** Who `resume` would open the session of, before it is opened: no one while a sign-out is to be
   * finished, or once the app's token is gone, which `resume` sees to first. */
  static signedIn(): User | null {
    return pendingSignOut() || (native && !syncToken()) ? null : (cachedLogin()?.user ?? null);
  }

  /** Signs out of the sign-in kept on this device as `signOut` does, without opening its session: its
   * server is too old for this app to read (docs/design/updates.md). */
  static async leave() {
    await turn(async () => {
      const login = cachedLogin();
      if (!login) return;
      localStorage.setItem(SIGNED_OUT, JSON.stringify(login));
      await finishSignOut(login);
    });
  }

  /** Ends the session here for the sign-in page to add another account, its data kept: the desktop
   * app's other windows load again, at the sign-in too. */
  async leaveForAnother() {
    await this.close(true);
    tabs.postMessage({ away: true } satisfies Message);
  }

  /** Makes `user`'s account, kept in the app and connected to now, the device's latest sign-in, for the
   * app to open their data as it starts again (docs/design/accounts.md#切换). A sign-out still to finish
   * goes as when signing in: it is of another account, whose token has gone, and would go out with
   * this one's. */
  static async signInKept(user: User) {
    await turn(async () => {
      const login: Login = { id: next(), user };
      localStorage.setItem(LOGIN, JSON.stringify(login));
      localStorage.removeItem(SIGNED_OUT);
      tabs.postMessage({ signedIn: login } satisfies Message);
    });
  }

  /** Signs out of `user`'s account, kept in the app but not open, as `signOut` does: the app is connected
   * to its server with its session now. Done here or not at all, the server unreachable say: a sign-out
   * left to finish as the app starts again would be of the account open then. */
  static async signOutKept(user: User) {
    await turn(async () => {
      const out: SignOut = { id: next(), user, device: thisDevice(user.id) };
      localStorage.setItem(SIGNED_OUT, JSON.stringify(out));
      await finishSignOut(out);
      localStorage.removeItem(SIGNED_OUT);
    });
  }

  /** The session this device was in last time, if any. */
  static async resume(): Promise<Session | null> {
    // In the app, the session is the token kept on the device: without one, what the widget and the
    // reminders show is no one's. On the Mac they last only while the app runs.
    if (phoneApp && !syncToken()) await mobile.clear(lastMade());
    const copy = uuidv7();
    const found = await turn(async () => {
      const out = pendingSignOut();
      if (out) {
        await finishSignOut(out);
        return null;
      }
      // No token without a sign-out to finish: the server stopped accepting the session, and the
      // widget heard so first. The data stays, as when the app hears so itself.
      if (native && !syncToken()) {
        localStorage.removeItem(LOGIN);
        return null;
      }
      const login = cachedLogin();
      const saved = login && (await load(login.user, copy));
      if (saved) return new Session(login.user, login.id, copy, saved);
      // Nothing to open: ask the server who is signed in, in turn too, so that the answer still
      // holds when acted on.
      try {
        const me = await api<User>("GET", "/me");
        // Still the latest sign-in, its copy not saved yet: a desktop widget loading while the main
        // window downloads it. Kept, for signing out there to find it the latest still.
        return login?.user.id === me.id ? { id: login.id, user: me } : await claim(me, copy);
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 401)) throw e;
        // In the app, the token goes too, as when a session ends.
        if (native) {
          await dropSession();
          if (phoneApp) await mobile.clear(lastMade());
        }
        return null;
      }
    });
    return !found || found instanceof Session ? found : fresh(found, copy);
  }

  /** Hands what the server has not confirmed yet to the user's other tabs, this one closing. */
  handOver() {
    tabs.postMessage({ handed: { user: this.user.id, changes: this.store.queued } } satisfies Message);
  }

  /** Loads plugins again here and in the other windows, each once plugins `off`, those the user turned off here, are
   * off here as its copy has it: the others take on `changes` first, which they may not have heard of. */
  resumePlugins(changes: Mutation[], off: PluginId[]) {
    if (!this.offHere(off)) return;
    tabs.postMessage({ resumed: { user: this.user.id, changes, off } } satisfies Message);
    resume();
  }

  private offHere(off: PluginId[]) {
    const { board } = this.store.getView();
    return !off.some((id) => onHere(board, id));
  }

  /** Takes on what the server has not confirmed yet of the changes saved on this device by a window
   * that closed without handing them over: a removed desktop widget. */
  private async takeOver() {
    this.store.adopt((await outbox(this.user.id)).map((p) => p.mutation));
  }

  /** Asks the server whether the session still holds, and refreshes the user's details. */
  async check() {
    let me: User;
    try {
      me = await api<User>("GET", "/me");
    } catch (e) {
      // Offline, or the server is down: carry on with the local copy.
      if (e instanceof ApiError && e.status === 401) this.endedElsewhere(true);
      return;
    }
    // Ended meanwhile, the app switched to another account say: the answer is not this session's news.
    if (this.ended) return;
    // Someone else signed in meanwhile, in another tab: this copy is not theirs.
    if (me.id !== this.user.id) this.endedElsewhere(false);
    else this.setUser(me);
  }

  /** A check, for what is sent from now on, that it still goes as this session's user, as it does now:
   * the session has not ended, and the device has not signed in again since, in another tab say, which
   * the browser's cookie would be then. */
  goingAsNow = () => {
    const now = cachedLogin();
    return () => !this.ended && now?.user.id === this.user.id && cachedLogin()?.id === now.id;
  };

  /** Whether the device is signed in as this session's user still: the session has not ended, nor is it signing out
   * here, nor has someone else signed in since, in another tab say, before this one heard. */
  signedIn = () => !this.ended && !this.signingOut && cachedLogin()?.user.id === this.user.id;

  /** Ends the session here, and forgets the user's data on this device unless `keep`. When the device
   * has signed in as the same user again since, here or in another tab, the data is that sign-in's
   * now: only this session's copy goes. */
  close(keep = false): Promise<void> {
    return this.end(keep);
  }

  /** Ends the session here; `keep` keeps the user's data on this device. Ending it again without
   * `keep` deletes the data after all. */
  private end(keep: boolean): Promise<void> {
    if (this.ended && (keep || !this.ended.keep)) return this.ended.done;
    const stopped = this.ended?.done ?? this.stop();
    const done = stopped.then(() => turn(() => this.leave(keep)));
    this.ended = { done, keep };
    return done;
  }

  private async stop() {
    this.socket.stop();
    this.files.stop();
    clearInterval(this.ticking);
    this.unbadge?.();
    // The token goes first, so that the widget, emptied next, asks to sign in.
    await dropSession(this.token);
    // Reminders that could not be cleared are told of, and hold back neither the rest nor the sign-out.
    await this.unwatch?.().catch((e: unknown) => this.listeners.appFailed(e));
    await this.saver.close();
  }

  /** Deletes what the session leaves on this device, unless `keep`; in `turn`. Until then the other
   * tabs are heard, so that the user signing out elsewhere has the data deleted after all. */
  private async leave(keep: boolean) {
    tabs.removeEventListener("message", this.heard);
    const latest = cachedLogin();
    const current = latest?.id === this.login;
    if (latest && !current) {
      // Signed in again since: as the same user, the data is that sign-in's now; as someone else,
      // their sign-in deleted it, but this session may have saved some again since. An account kept in
      // the app keeps its data (docs/design/accounts.md).
      if (latest.user.id !== this.user.id) {
        if (!keptUsers().includes(this.user.id)) await forget(this.user.id);
      } else if (!keep) await forgetCopy(this.user.id, this.copy);
    } else if (!keep) await forgetUser(this.user);
    else if (current) localStorage.removeItem(LOGIN);
    // Signed out on the server too, and the data deleted: done.
    if (!keep && this.loggedOut && pendingSignOut()?.id === this.login) localStorage.removeItem(SIGNED_OUT);
  }

  /** Whether the user is signing out on this device, in this tab or another. */
  get leaving() {
    return pendingSignOut()?.user.id === this.user.id;
  }

  /** Signs out on the server, unless the browser has signed in again since in another tab: the
   * cookie is that sign-in's now. Then ends the session as `close` does. */
  async signOut() {
    this.signingOut = true;
    await turn(async () => {
      if (cachedLogin()?.id !== this.login) return;
      // Whether it is on the list or not, nor coming off it in a change not sent yet, which goes now.
      const out: SignOut = { id: this.login, user: this.user, ...(devicesOf(this.store) && { device: thisDevice(this.user.id) }) };
      localStorage.setItem(SIGNED_OUT, JSON.stringify(out));
      this.loggedOut = await logout(out.device);
    });
    await this.close();
  }
}

/** Makes `user` the device's latest sign-in and opens their data saved on the device; anyone
 * else's goes. In `turn`. Without data saved, returns the sign-in to download it for. */
async function claim(user: User, copy: string): Promise<Session | Login> {
  const login: Login = { id: next(), user };
  localStorage.setItem(LOGIN, JSON.stringify(login));
  localStorage.removeItem(SIGNED_OUT);
  tabs.postMessage({ signedIn: login, ...(desktop.inPanel && { panel: true }) } satisfies Message);
  if (takesAnothersId(user)) await forget(user.id);
  await forgetOthers(user.id, keptUsers());
  const saved = await load(user, copy);
  return saved ? new Session(user, login.id, copy, saved) : login;
}

/** A session in `login` with a fresh copy from the server, unless the device has signed out, or in
 * as someone else, while it downloaded. */
async function fresh({ id, user }: Login, copy: string): Promise<Session> {
  const { seq, folders, tasks, dependencies, completions, attachments, ai_jobs, shares, people, prefs, devices, plugins, plugin_data, plugin_badges, plugin_marks, reminder_handles } =
    await download(user.id);
  return turn(async () => {
    if (pendingSignOut() || cachedLogin()?.user.id !== user.id) throw new ApiError(401, "unauthenticated", tr("本机的登录状态已变更，请重新登录"));
    return new Session(user, id, copy, { ...Store.empty(), seq, base: { folders, tasks, dependencies, completions, attachments, ai_jobs, shares, people, prefs, devices, plugins, plugin_data, plugin_badges, plugin_marks, reminder_handles } });
  });
}

/** Signs the user out on this device: deletes their data, and their sign-in if it is still the
 * latest; their tabs still open end. In `turn`. */
async function forgetUser(user: User) {
  // First: the account's session goes with it.
  await dropAccount(user.id);
  await forget(user.id);
  // What the widget and reminders could not send yet is this data's too.
  if (phoneApp) await mobile.forget();
  // The sign-in goes last: cut short before, there is no data left to open with.
  if (cachedLogin()?.user.id === user.id) localStorage.removeItem(LOGIN);
  tabs.postMessage({ signedOut: { id: next(), user } } satisfies Message);
}

/** Finishes a sign-out cut short; in `turn`. */
async function finishSignOut(out: SignOut) {
  // Of a server's account, whose token went as local mode was entered: the session here, the widget
  // and the reminders are the app's own server's now, and the sign-in that follows deletes the
  // account's data as anyone else's.
  if (connectedLocally()) return localStorage.removeItem(SIGNED_OUT);
  await forgetUser(out.user);
  const loggedOut = await logout(out.device);
  // In the app, the token goes too, and then what the widget and the reminders show; on the Mac
  // reminders last only while the app runs.
  if (native) {
    await dropSession();
    if (phoneApp) await mobile.clear(lastMade());
  }
  if (loggedOut) localStorage.removeItem(SIGNED_OUT);
}

/** The user's data from the server, unless this browser has signed in as someone else by now. A server
 * from before attachments has none to send, and one from before completion records none of those; one
 * from before settings went with the account sends none, which is not having set any; one from before
 * members could only view, shares without viewers; one from before remote locking, no devices, as it
 * keeps none; one from before folders had descriptions, folders without. */
async function download(user: string) {
  type Sent = Omit<SeqSnapshot, "folders" | "attachments" | "completions" | "prefs" | "shares" | "devices" | "plugins" | "plugin_data" | "plugin_badges" | "plugin_marks" | "reminder_handles"> &
    Partial<Pick<SeqSnapshot, "completions" | "prefs" | "plugins" | "plugin_data" | "plugin_badges" | "plugin_marks" | "reminder_handles">> & {
      folders: older.OlderFolder[];
      attachments?: older.OlderAttachment[];
      shares: older.OlderShare[];
      devices?: older.OlderDevice[];
    };
  const snapshot = await api<Sent>("GET", "/snapshot");
  if (snapshot.user !== user) throw new ApiError(401, "unauthenticated", tr("本机已切换账号，请重新登录"));
  return {
    ...snapshot,
    folders: snapshot.folders.map(older.folder),
    attachments: (snapshot.attachments ?? []).map(older.attachment),
    completions: snapshot.completions ?? [],
    shares: snapshot.shares.map(older.share),
    devices: snapshot.devices?.map(older.device),
    plugins: snapshot.plugins ?? [],
    plugin_data: snapshot.plugin_data ?? [],
    plugin_badges: snapshot.plugin_badges ?? [],
    plugin_marks: snapshot.plugin_marks ?? [],
    reminder_handles: snapshot.reminder_handles ?? [],
  };
}

export const SessionContext = createContext<Session>(null!);

export const useSession = () => useContext(SessionContext);

/** The data to show, kept up to date. */
export function useView() {
  const { store } = useSession();
  return useSyncExternalStore(store.subscribe, store.getView);
}

/** Whether the server is reachable. */
export function useConnection(): Connection {
  const session = useSession();
  return useSyncExternalStore(session.watchConnection, () => session.connection);
}

/** Makes a change, telling the user when it cannot be made. Returns what changed, or `null`. */
export function useCommit() {
  const { store, user } = useSession();
  const { snack, committed } = useFeedback();
  return (ops: Op[]): { id: MutationId; effects: Effect[] } | null => {
    try {
      const made = store.commit(ops);
      committed();
      madeByUser(store, user.id, made.id, made.effects);
      return made;
    } catch (e) {
      if (!(e instanceof Rejected)) throw e;
      snack(e.message);
      return null;
    }
  };
}

/** Commits `ops`, which add attachments whose files are copies, as `copies` has each with the one it
 * copies; `what` is what the copy is called if it can't be made. */
export function useCommitCopy() {
  const commit = useCommit();
  const { user, store, files } = useSession();
  const { snack } = useFeedback();
  return async (ops: Op[], copies: [string, Attachment][], what: string) => {
    const noted = copies.map(([copy, a]): [string, Attachment, MutationId | undefined] => [copy, a, store.madeBy(a.id)]);
    try {
      // Noted first: the change waits for them as soon as it is made.
      await files.keepCopies(noted);
    } catch (e) {
      snack(forUser(what, e));
      return null;
    }
    const r = commit(ops);
    if (!r) void dropFiles(user.id, noted.map(([copy]) => copy));
    return r;
  };
}

/** The settings that go with the account, in effect (`prefs.ts`). */
export const usePrefs = () => prefsOf(useView().board);

export const useWeekStart = () => weekStartOf(usePrefs());

/** Whether built-in plugin `b` is on on this device (docs/design/plugins.md#内置插件). */
export const useBuiltIn = (b: BuiltIn) => builtInHere(useView().board, b);

/** Whether a task's due date is written as the days left: while the countdown plugin is on here, for every
 * task as its “所有事项” says, or as one of the task's tags does (docs/design/tags.md#颜色和日历标记); in a
 * desktop widget as its own look says, which may follow that (docs/desktop.md#桌面小组件). */
export function useCountdown(): (t: Task) => boolean {
  const prefs = usePrefs();
  const due = useWidgetDue();
  const on = useBuiltIn("countdown");
  const counted = new Set(countdownTags(prefs.tag_styles ?? []));
  return (t) => (due === "follow" ? on && (prefs.countdown_all === true || !!t.tags?.some((g) => counted.has(g))) : due === "countdown");
}

/** Changes settings that go with the account; `null` takes one back to the default. Not in the history,
 * and not undone. Until the account's are known they cannot be changed. */
export function useSetPrefs() {
  const session = useSession();
  const { snack } = useFeedback();
  // Whether they were changed.
  return (fields: Omit<Extract<Op, { op: "prefs.set" }>, "op">): boolean => {
    if (!session.store.getView().board.snapshot.prefs) {
      snack(session.connection === "online" ? tr("服务器版本较旧，无法保存这项设置，请联系管理员升级服务器") : tr("联网后才能修改此设置"));
      return false;
    }
    try {
      session.store.commit([{ op: "prefs.set", ...fields }]);
      return true;
    } catch (e) {
      if (!(e instanceof Rejected)) throw e;
      snack(e.message);
      return false;
    }
  };
}

/** Sets how this device looks (docs/ui/settings.md#跟着账号的设置): here, and once the account's settings
 * are known, as the account's latest pick for devices without their own to start from. */
export function useSetLook() {
  const { store } = useSession();
  return (look: Look) => {
    keepLook(look);
    if (store.getView().board.snapshot.prefs) store.commit([{ op: "prefs.set", ...look }]);
  };
}

/** Undoes a change and says so; whether it could be undone. */
export function useUndo() {
  const commit = useCommit();
  const { snack } = useFeedback();
  return (id: MutationId, said = tr("已撤销")) => {
    const undone = commit([{ op: "undo", mutation: id }]) !== null;
    if (undone) snack(said);
    return undone;
  };
}
