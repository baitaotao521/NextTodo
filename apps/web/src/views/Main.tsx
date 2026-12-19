// The signed-in app: the layout for the screen size, the desktop app's panel, or Android's quick add
// card; and what the session reports.

import { useEffect, useRef } from "react";
import { useLocalRunner } from "../ai";
import { Redirect, useLocation, useSearchParams } from "wouter";
import { app, inCard, webLocal } from "../api/http";
import { inLocalMode } from "../local";
import { fetchServerSettings, serverSettings } from "../attach";
import type { FolderId } from "../api/types/FolderId";
import type { LogEntry } from "../api/types/LogEntry";
import type { PluginId } from "../api/types/PluginId";
import type { Task } from "../api/types/Task";
import type { TaskId } from "../api/types/TaskId";
import type { Board } from "../domain/board";
import { startLabel } from "../domain/dates";
import { inPanel, openMain } from "../desktop";
import { widgetsHere } from "../mobile";
import { takeUnlockedBy } from "../devices";
import { type Session, SessionContext, useSession, useUndo } from "../session";
import { forUser, useFeedback } from "../ui/feedback";
import { useWide } from "../ui/hooks";
import { Root } from "../ui/Root";
import { followPrefs, systemLanguageHere, zoneHere } from "../prefs";
import { keepTap, noticeTap } from "../plugins/here";
import { useDev } from "../plugins/dev";
import { supports } from "../plugins/on-device";
import { KeptPluginTheme } from "../plugins/theme";
import { olderThanApp, useServerVersions } from "../server-update";
import { EVERY_MS, check, install, newer, restart, useDownload, usePending } from "../updates";
import { BatchProvider } from "./batch";
import { Card } from "./Card";
import { WhatsNew } from "./Changelog";
import { Desktop } from "./Desktop";
import { AI_ACTOR, UPDATE_ACTOR, actorName } from "./detail-text";
import { installedName } from "./plugin-switches";
import { MarksProvider } from "./marks";
import { Panel } from "./Panel";
import { Phone } from "./Phone";
import { SaveBack } from "./save-back";
import { ClipboardOffers, offersClipboard } from "./clipboard-offers";
import { ADD_PLUGIN_LINK, addPluginUrl, addedUrl, opensHere, pluginUrl, settingsUrl, useSelection } from "./nav";
import { Tidied } from "./suggestions";
import { WebBanners } from "./WebLocal";
import { PluginsPaused } from "./PluginsPaused";
import { useUpdateNextTodo } from "./About";
import { Banners } from "../ui/banners";
import { afterSignOut } from "./accounts";
import { tr } from "../i18n";
import { PluginBackgrounds } from "./PluginBackgrounds";

export function Main({ session, onSignedOut }: { session: Session; onSignedOut(notice?: string): void }) {
  const wide = useWide();
  // Opened from outside the app: quick add from the widget or the panel opening (`?add`); a task from
  // the widget or a reminder, on the page of what to do next, or from the panel, on the page it shows
  // (`?open=<task>`); the calendar on a day from a widget or the panel (`?view=`). Dialogs make way.
  const [params] = useSearchParams();
  const [location, navigate] = useLocation();
  const open = params.get("open");
  const outside = !!open || params.has("add") || (location === "/calendar" && params.has("view"));
  useEffect(() => followPrefs(session), [session]);
  // A plugin's notification tapped: kept for its background, the page it opened left as it is.
  const search = params.toString();
  useEffect(() => {
    const tap = noticeTap(new URLSearchParams(search));
    if (!tap) return;
    keepTap(session.store.getView().board, session.user.id, tap);
    navigate(location, { replace: true });
  }, [search, location, navigate, session]);
  // On top of the page without details, which closing them goes back to: there may be no page before.
  useEffect(() => {
    if (!open) return;
    navigate(location, { replace: true });
    navigate(`${location}?t=${open}`, { state: { sheet: true } });
  }, [open, location, navigate]);
  const signOut = async () => {
    await session.signOut();
    await afterSignOut(onSignedOut);
  };
  const className = inPanel ? "app phone panel" : inCard ? "app phone card" : wide ? "app desk" : "app phone";
  // A link to install a plugin opens the page plugins are added on (docs/ui/settings.md#插件).
  if (location === ADD_PLUGIN_LINK) return <Redirect to={`${addPluginUrl}?${params}`} replace />;
  return (
    <SessionContext value={session}>
      <MarksProvider>
        <Root className={className} outside={outside}>
          <Banners>
            {webLocal && <WebBanners />}
            <PluginsPaused />
          </Banners>
          {inPanel || inCard ? <KeptPluginTheme /> : <PreviewedPluginTheme />}
          {!inPanel && !inCard && <PluginBackgrounds />}
          <Events onSignedOut={onSignedOut} />
          {/* The main window's, done once; the card hands AI jobs over itself. */}
          {!inPanel && !inCard && (
            <>
              <LocalRunner />
              <Tidied />
              <Updates />
              {app === "desktop" && <SaveBack />}
              {offersClipboard && <ClipboardOffers />}
              <WhatsNew outside={outside} />
              {(session.user.is_admin || app) && !inLocalMode() && <ServerVersions admin={session.user.is_admin} computer={session.user.local} />}
            </>
          )}
          <BatchProvider>{inPanel ? <Panel /> : inCard ? <Card /> : wide ? <Desktop onSignOut={signOut} /> : <Phone onSignOut={signOut} />}</BatchProvider>
        </Root>
      </MarksProvider>
    </SessionContext>
  );
}

/** The main window's: in developer mode, the theme picked as the dev server has it (docs/design/plugins/develop.md#文档模板和工具). */
function PreviewedPluginTheme() {
  return <KeptPluginTheme dev={useDev()} />;
}

/** How long ago an agent's change may be to still be announced when it arrives. */
const RECENT_MS = 2 * 60_000;

/** Tells the user about changes the server turned down, changes their agents and the plugins' daily check
 * made, and changes others made that concern them; and notices when the session has ended elsewhere. */
function Events({ onSignedOut }: { onSignedOut(notice?: string): void }) {
  const session = useSession();
  const { snack } = useFeedback();
  // Shown again, unlocked from another of the user's devices: by which.
  useEffect(() => {
    const by = takeUnlockedBy();
    if (by) snack(tr("已在 {{device}} 上解锁", { device: by }));
  }, [snack]);
  const undo = useUndo();
  // As the page is when a snackbar's 查看 is clicked, which may be another than when it showed.
  const { select: selectNow } = useSelection();
  const select = useRef(selectNow);
  useEffect(() => {
    select.current = selectNow;
  });
  const [, navigate] = useLocation();
  const updateNextTodo = useUpdateNextTodo();
  // The tasks added, which a small widget has the main window list, as it does details.
  const showAdded = (url: string) => (opensHere() ? navigate(url) : void openMain(url));
  useEffect(() => {
    session.listen({
      signedOut: () => onSignedOut(tr("登录已失效，请重新登录")),
      rejected: (m, e) => {
        // This device's entry on the list, kept up by the app itself, and a reminder handled here, which the other
        // devices don't follow on an older server: the user did nothing to be told about.
        if (m.ops.every((op) => op.op === "device.set" || op.op === "reminder.handle")) return;
        if (e.code !== "invalid" || !olderThanApp()) return snack(tr("保存失败：{{message}}", { message: e.message }));
        if (session.user.local) snack(tr("电脑上的 NextTodo 版本较旧，无法保存，请更新电脑上的 NextTodo"));
        else if (session.user.is_admin) snack({ text: tr("服务器版本较旧，无法保存，请先升级服务器"), action: tr("查看"), onAction: () => navigate(settingsUrl("server")) });
        else snack(tr("服务器版本较旧，无法保存，请联系管理员升级服务器"));
      },
      unsaved: () => snack(tr("无法保存到本机，关闭页面前请保持联网")),
      told: (text) => snack(text),
      appFailed: (e) => snack(forUser(widgetsHere ? tr("更新提醒和小组件") : tr("更新提醒"), e)),
      arrived(entries) {
        const board = session.store.getView().board;
        // Not a job starting or failing: its row shows that; nor settings, which show as they are.
        // Nor the devices the privacy lock locks from elsewhere, which say so themselves; nor what plugins have
        // and keep, which shows so and isn't undone.
        const told = (e: LogEntry) =>
          e.effects.some((x) => !((x.kind === "ai_job" && x.before && x.after) || x.kind === "prefs" || x.kind === "device" || x.kind === "plugin" || x.kind === "plugin_data" || x.kind === "plugin_badge" || x.kind === "reminder_handle"));
        const recent = entries.filter((e) => e.created_at > Date.now() - RECENT_MS).reverse();
        const plugins = recent.map((e) => (e.user === board.me && e.actor === UPDATE_ACTOR ? updated(e, board) : null));
        // The latest worth telling.
        for (const [i, e] of recent.entries()) {
          if (e.user === board.me) {
            // Of the plugins', one this device can't run first: it drops out of sight.
            const plugin = plugins[i] && (plugins.find((p) => p?.first) ?? plugins[i]);
            if (plugin?.nextTodo) return snack({ text: plugin.text, action: tr("更新 NextTodo"), onAction: updateNextTodo, news: true });
            if (plugin) return snack({ text: plugin.text, action: tr("查看"), onAction: () => navigate(pluginUrl(plugin.id)), news: true });
            const via = through(e, board);
            if (via === null || !told(e)) continue;
            // What was added: the one task, or the page listing them.
            const added = e.effects.flatMap((x) => (x.kind === "task" && !x.before && x.after ? [x.after.id] : []));
            const view = added.length === 1 ? () => select.current(added[0]) : added.length ? () => showAdded(addedUrl(board.me, e.id, added)) : undefined;
            return snack({ text: describe(e, via, board), action: tr("撤销"), onAction: () => undo(e.id), news: true, view });
          }
          const notice = concerning(e, board);
          if (notice) return snack({ text: notice.text, action: tr("查看"), onAction: () => (notice.open ? select.current(notice.open) : navigate("/")), news: true });
        }
      },
    });
  });
  useEffect(() => {
    void session.check();
    // As the app opens and comes back to the front, the last one in use: where the server sends reminders
    // other ways as it says now, or offline, as it said last; and the language the server writes in.
    const here = () => {
      systemLanguageHere(session);
      if (serverSettings().channels) zoneHere(session);
    };
    void fetchServerSettings().then(here);
    const back = () => {
      if (!document.hidden) here();
    };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [session]);
  return null;
}

/** Has AI organize, with what is set up on this device (ai.ts). */
function LocalRunner() {
  const session = useSession();
  const { snack } = useFeedback();
  useLocalRunner(session.store, session.user.id, (_, e) => snack(forUser(tr("开始 AI 整理"), e)));
  return null;
}

/** Looks for updates when the app opens, comes back to the front, and while it runs, and tells the
 * user once about one waiting. */
function Updates() {
  const { snack } = useFeedback();
  const [, navigate] = useLocation();
  const pending = usePending();
  const download = useDownload();
  const { local } = useSession().user;
  useEffect(() => {
    const shown = () => document.visibilityState === "visible" && void check({ local });
    void check({ local });
    document.addEventListener("visibilitychange", shown);
    // The desktop app may stay open, or in the menu bar or tray, for days.
    const timer = setInterval(() => void check({ local }), EVERY_MS);
    return () => {
      document.removeEventListener("visibilitychange", shown);
      clearInterval(timer);
    };
  }, [local]);
  useEffect(() => {
    if (pending?.kind === "apk") {
      const downloading = () => snack({ text: tr("正在下载 {{version}}…", { version: pending.version }), action: tr("查看"), onAction: () => navigate(settingsUrl("about")), news: true });
      snack({ text: tr("NextTodo {{version}} 可供安装", { version: pending.version }), action: tr("安装"), onAction: () => (downloading(), void install(pending, snack)), news: true });
    }
    if (pending?.kind === "restart") snack({ text: tr("新版本已准备好，重启后生效"), action: tr("重启"), onAction: () => void restart(snack), news: true });
    if (pending?.kind === "sidestore") snack({ text: tr("NextTodo {{version}} 已发布，请在 SideStore 中更新", { version: pending.version }), news: true });
    if (pending?.kind === "sideload") snack({ text: tr("NextTodo {{version}} 已发布，请用侧载工具重新安装", { version: pending.version }), news: true });
  }, [pending, snack, navigate]);
  // In a browser: it loads once downloaded, which would otherwise come out of the blue; nor is the user
  // left waiting for that when the download fails.
  useEffect(() => {
    if (download === "downloading") snack({ text: tr("正在下载新版本，完成后自动刷新"), news: true });
    if (download === "failed") snack({ text: tr("新版本未下载完成，稍后自动重试"), news: true });
  }, [download, snack]);
  return null;
}

/** The latest version told about for each server, and the server's own version told to be older than
 * the app, after these prefixes and the server's address. */
const SERVER_TOLD = "nexttodo.serverUpdateTold:";
const OLDER_TOLD = "nexttodo.olderServerTold:";

/** As the app hears the server's version (`watchServer`): for its admin, beside the latest release,
 * telling once about each newer (docs/design.md#部署); for others, in an app, telling once of each
 * server version older than the app, which may turn down what the app sends (docs/design/updates.md),
 * and so of the computer connected to (docs/local/lan.md). */
function ServerVersions({ admin, computer }: { admin: boolean; computer: boolean }) {
  const { snack } = useFeedback();
  const [, navigate] = useLocation();
  const versions = useServerVersions();
  useEffect(() => {
    if (!versions) return;
    const tell = (key: string, version: string, text: string) => {
      if (localStorage.getItem(key + versions.of) === version) return;
      localStorage.setItem(key + versions.of, version);
      snack(admin ? { text, action: tr("查看"), onAction: () => navigate(settingsUrl("server")), news: true } : { text, news: true });
    };
    const latest = versions.latest;
    if (admin && latest && newer(latest, versions.server)) tell(SERVER_TOLD, latest, tr("服务器可升级到 {{latest}}", { latest }));
    const older = computer
      ? tr("电脑上的 NextTodo 比这台设备旧，部分改动可能无法保存，请更新电脑上的 NextTodo")
      : tr("服务器的版本比 App 旧，部分改动可能无法保存，请联系管理员升级服务器");
    if (!admin && newer(import.meta.env.WEB_VERSION, versions.server)) tell(OLDER_TOLD, versions.server, older);
  }, [versions, admin, computer, snack, navigate]);
  return null;
}

/** What someone else did that concerns the user, which their other changes don't (docs/design/sharing.md):
 * assigning them a task, or completing tasks that leave some of the user's ready; and the task to
 * open, when it is one. */
function concerning(entry: LogEntry, board: Board): { text: string; open: TaskId | null } | null {
  const via = through(entry, board);
  const who = via ? tr("{{v1}} 的 {{actor}}", { v1: board.name(entry.user), actor: actorName(via) }) : board.name(entry.user);
  const changed = entry.effects.flatMap((x) => (x.kind === "task" && x.after ? [{ before: x.before, after: x.after }] : []));
  /** `“装灯具”`, or ` 3 项`; in English, after a space either way. */
  const which = (tasks: Task[]) => (tasks.length > 1 ? tr(" {{count}} 项", { count: tasks.length }) : tr("“{{title}}”", { title: tasks[0].title }));
  const open = (tasks: Task[]) => (tasks.length > 1 ? null : tasks[0].id);
  const assigned = changed.filter(({ before, after }) => after.assignees.includes(board.me) && !before?.assignees.includes(board.me)).map((c) => c.after);
  if (assigned.length) return { text: tr("{{who}} 将{{tasks}}指派给我", { who, tasks: which(assigned) }), open: open(assigned) };
  // Done, or a repeating task done this time, and so no longer holding up what follows.
  const done = changed
    .filter(({ before, after }) => before && board.holdsUp(before) && !board.holdsUp(after) && (after.done_at !== null || after.completions?.count !== before.completions?.count))
    .map((c) => c.after);
  const ready = new Map(
    done
      .flatMap((t) => board.after(t))
      .filter((t) => board.mine(t) && board.status(t) === "ready" && board.shows(t.folder_id, "next"))
      .map((t) => [t.id, t]),
  );
  const unlocked = [...ready.values()];
  if (!unlocked.length) return null;
  const said = { who, tasks: which(done), unlocked: which(unlocked) };
  const text = done.every((t) => t.dropped) ? tr("{{who}} 放弃了{{tasks}}，解锁了{{unlocked}}", said) : tr("{{who}} 完成了{{tasks}}，解锁了{{unlocked}}", said);
  return { text, open: open(unlocked) };
}

/** What the daily check for plugins' updates did to one, as it tells (docs/ui/settings.md#插件), while it still holds:
 * another device may have gone back, removed it or agreed to the version waiting since. It turned it off as the
 * blocklist has it, put a newer version in place, or has one asking for more waiting. `first` when this device can't
 * run the version put in place, told before the others; `nextTodo` when the button updates NextTodo. */
function updated(entry: LogEntry, board: Board): { text: string; id: PluginId; first?: boolean; nextTodo?: boolean } | null {
  // As it was before and is after: the check may turn it off, then put a newer version in place.
  const changed = entry.effects.flatMap((x) => (x.kind === "plugin" && x.before?.package && x.after?.package ? [{ was: x.before.package, k: x.after.package, id: x.after.id }] : []));
  if (!changed.length) return null;
  const { was } = changed[0];
  const { k, id } = changed[changed.length - 1];
  const plugin = board.snapshot.plugins.find((p) => p.id === id);
  const now = plugin?.package;
  const name = installedName(k.manifest);
  if (k.blocked && !was.blocked && now?.file === k.file && now.blocked) return { text: tr("“{{name}}”在停用名单上，已停用", { name }), id };
  if (k.manifest.version !== was.manifest.version) {
    if (now?.file !== k.file) return null;
    const version = k.manifest.version;
    const first = !supports(k.manifest.api);
    // Off as the blocklist has the version before, now or earlier: the new one stays off till turned on.
    if (plugin?.on === "none" && (was.blocked || changed.some((c) => c.k.blocked))) return { text: tr("“{{name}}”的旧版本在停用名单上，已停用；已更新到 {{version}}，可重新启用", { name, version }), id, first };
    if (first) return { text: tr("“{{name}}”已更新到 {{version}}，这台设备要先更新 NextTodo 才能用", { name, version }), id, first, nextTodo: true };
    return { text: tr("“{{name}}”已更新到 {{version}}", { name, version }), id };
  }
  if (k.pending && k.pending.manifest.version !== was.pending?.manifest.version)
    return now?.pending?.file === k.pending.file ? { text: tr("“{{name}}”有新版本 {{version}}，须确认后更新", { name, version: k.pending.manifest.version }), id } : null;
  return null;
}

/** `在“求职”中`, `在“求职”、“面试”中`, `在“求职”等 3 个文件夹中`: where tasks were added (docs/ui.md#交互细节). */
function addedIn(board: Board, folders: (FolderId | null)[]): string {
  const name = (f: FolderId | null) => (f ? (board.folder(f)?.name ?? tr("文件夹", { context: "single" })) : board.folderName(null));
  if (folders.length > 2) return tr("在“{{v1}}”等 {{count}} 个文件夹中", { v1: name(folders[0]), count: folders.length });
  return tr("在{{v1}}中", { v1: folders.map((f) => `“${name(f)}”`).join(tr("、")) });
}

/** What a change was made through, as History says it: the token, or the plugin, `插件“番茄钟”`, named as
 * the user's own of the same ID is, else by the ID; running its action for an agent, `插件“番茄钟”（Claude Code）`. */
function through(entry: LogEntry, board: Board): string | null {
  if (!entry.plugin) return entry.actor;
  const k = board.snapshot.plugins.find((p) => p.id === entry.plugin)?.package;
  const plugin = tr("插件“{{name}}”", { name: k ? installedName(k.manifest) : entry.plugin });
  return entry.actor ? tr("{{plugin}}（{{agent}}）", { plugin, agent: actorName(entry.actor) }) : plugin;
}

/** `Claude Code 在“求职”中添加了 4 项`, of a change the user made `through`. */
function describe(entry: LogEntry, through: string, board: Board): string {
  const actor = actorName(through);
  const tasks = entry.effects.filter((e) => e.kind === "task");
  const created = tasks.filter((e) => !e.before).map((e) => e.after!);
  const folders = [...new Set(created.map((t) => t.folder_id))];
  if (through === AI_ACTOR && created.length) {
    // Said only when some went elsewhere than the job's folder (docs/ai.md#整理请求).
    const job = entry.effects.find((e) => e.kind === "ai_job")?.before;
    const where = folders.length === 1 && folders[0] === job?.folder_id ? "" : addedIn(board, folders);
    // One with a start to come stays out of 接下来 and looks never added: say when it shows.
    const later = created.filter((t) => board.notStarted(t));
    const [t] = later;
    if (created.length === 1 && t) return tr("AI 整理完成，已{{where}}添加“{{title}}”，{{v1}}", { where, title: t.title, v1: startLabel(t.start!, t.start_time, new Date()) });
    return tr("AI 整理完成，已{{where}}添加 {{count}} 项{{v1}}", { where, count: created.length, v1: later.length ? tr("，其中 {{count}} 项未到可做时间", { count: later.length }) : "" });
  }
  if (created.length && created.length === tasks.length) return tr("{{actor}} {{where}}添加了 {{count}} 项", { actor, where: addedIn(board, folders), count: created.length });
  const ended = tasks.filter((e) => e.before && e.after && e.before.done_at === null && e.after.done_at !== null);
  const [dropped, done] = [ended.filter((e) => e.after!.dropped), ended.filter((e) => !e.after!.dropped)];
  if (done.length && done.length === tasks.length) return tr("{{actor}} 完成了 {{count}} 项", { actor, count: done.length });
  if (dropped.length && dropped.length === tasks.length) return tr("{{actor}} 放弃了 {{count}} 项", { actor, count: dropped.length });
  const deleted = tasks.filter((e) => !e.after);
  if (deleted.length && deleted.length === tasks.length) return tr("{{actor}} 删除了 {{count}} 项", { actor, count: deleted.length });
  return tr("{{actor}} 进行了 {{count}} 处改动", { actor, count: entry.effects.length });
}
