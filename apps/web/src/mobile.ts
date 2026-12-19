// What only the phone apps do: reminders shown by the device, the changes the reminders made,
// and on Android and HarmonyOS the lists the home-screen widgets show, the changes they made and the tasks
// written into the system calendar. See docs/android.md, docs/ios.md and docs/harmonyos.md.

import type { PermissionState, PluginListenerHandle } from "@capacitor/core";
import { App, convertFileSrc, webFetch } from "./capacitor";
import { navigate } from "wouter/use-browser-location";
import { api, app, connectedLocally, inCard, keepComputer, moveServer, pairedComputer, serverUrl, syncToken } from "./api/http";
import type { Attachment } from "./api/types/Attachment";
import type { Language } from "./api/types/Language";
import { sizeLimit, tooLarge } from "./attach";
import type { FolderId } from "./api/types/FolderId";
import type { Mutation } from "./api/types/Mutation";
import type { Tag } from "./api/types/Tag";
import type { Plugin } from "./api/types/Plugin";
import type { Task } from "./api/types/Task";
import type { Telling } from "./api/types/Telling";
import type { Region } from "./api/types/Region";
import type { SetupNeeded } from "./api/types/SetupNeeded";
import type { User } from "./api/types/User";
import type { WeekStart } from "./api/types/WeekStart";
import type { Board } from "./domain/board";
import { agenda, endedBetween, showsAll } from "./domain/calendar";
import { moveTo, nextStart } from "./domain/repeat";
import { day as parseDay, isoDate, monthGrid } from "./domain/dates";
import { dayLabel, holidayIn, holidayName } from "./domain/holidays";
import { deviceDigests, deviceReminders } from "./domain/reminders";
import { badgeCounts, onRemindSettings, remindAgain, telling } from "./remind-settings";
import { atNextChange, badgeFrom } from "./badge";
import { signedIn } from "./plugins/auth";
import type { Started } from "./local";
import type { Store } from "./sync/store";
import type { DeviceNotice } from "./plugins/here";
import { marksOf, pluginsHere } from "./plugins/on-device";
import { pausedNow } from "./plugins/safety";
import type { NativeLook, WidgetLook } from "./domain/widget-look";
import type { Preset } from "./domain/accent";
import { roles } from "./domain/color";
import { type FolderPalette, blockTones, folderColor, hexOfColor } from "./domain/folder-color";
import { countdownTags, markedTags } from "./domain/tags";
import { back } from "./ui/back";
import { forUser } from "./ui/feedback";
import { type NextFilter, type WidgetFilter, chosenFilter, madeWithin, nextFilter, onFilters, passes, readyIn, widgetFilter } from "./next-filter";
import { onTaskColors, prefsOf, taskColorsOn, weekStartOf } from "./prefs";
import { builtInHere, digestTime, markedRegion } from "./builtins";
import { tr } from "./i18n";
import { NextTodo } from "./native";

/** A calendar on the device the app may write to; `synced` unless it is on this device alone. */
export interface DeviceCalendar {
  id: number;
  name: string;
  account: string;
  synced: boolean;
}

/** Where the tasks with a deadline are written: the app's own calendar, or one of the device's by id. */
export type CalendarTarget = "own" | number;

/** What reminders are allowed: `notify`, to show; `exact`, to come on time; and whether the reminder
 * card is on and allowed to draw over other apps (`overlay`). On Android, whether their channel is turned
 * down (`quiet`): no banner or no sound; whether their notifications stay when cleared (`ongoing`), and
 * sound until seen (`insistent`). */
export interface ReminderSettings {
  notify: boolean;
  exact: boolean;
  card: boolean;
  overlay: boolean;
  quiet?: boolean;
  ongoing?: boolean;
  insistent?: boolean;
  /** On Android, whether reminders are set as alarm clocks. */
  alarmClock?: boolean;
  /** On Android, whether the launcher takes a number on the icon. */
  badge?: boolean;
}

/** The tile of an app icon: deep, as the app's own, or white (docs/ui.md#换图标). */
export type IconBase = "dark" | "white";
/** An app icon: an accent's colour, or black and white, on a tile. */
export type AppIcon = `${IconColour}-${IconBase}`;
export type IconColour = "emerald" | Preset | "mono";

/** The app's own plugin, in `apps/android`, `apps/ios` and `apps/harmony`; iOS and HarmonyOS have what they need
 * only (docs/ios.md#结构, docs/harmonyos.md#和网页端的桥). */
export interface NextTodoPlugin {
  /** Hands the device the reminders and the daily digests, as JSON in the shapes `deviceReminders`
   * and `deviceDigests` give, of the local copy as of change `seq`: the device leaves out the times
   * done on it that the copy may not have yet (docs/android/reminders.md). And the plugins'
   * notifications, `notices`, as `deviceNotices` gives them, with the latest `made` given on the device then.
   * The first time there are some, asks for notifications first. */
  /** `again`, minutes after which a reminder not handled comes again; none for never. `telling` and
   * `digestTime`, how they say what they are of and when the digest comes, none while off: Android
   * fetches them anew with these (docs/android/reminders.md#弹出前先取最新的). `badge`, the tasks the
   * number on the app's icon counts and when, as `badgeFrom` gives them, as JSON; none, no number
   * (docs/ui.md#应用图标上的数字). */
  setReminders(o: {
    reminders: string;
    digest: string;
    notices: string;
    made: number;
    seq: number;
    again?: number;
    telling: Telling;
    digestTime: string | null;
    badge: string;
  }): Promise<void>;
  /** Takes every reminder away, those put off and those shown too. */
  /** With the latest `made` given on the device: those scheduled till then are not new as they come back. */
  clearReminders(o: { made: number }): Promise<void>;
  reminderSettings(): Promise<ReminderSettings>;
  /** Asks for notifications where Android asks; whether they are allowed. */
  allowNotifications(): Promise<{ notify: boolean }>;
  openExactAlarmSettings(): Promise<void>;
  /** Shows the system bars as over a page of `color`, `#rrggbb` (docs/android.md#结构). */
  setSystemBars(o: { color: string; dark: boolean }): Promise<void>;
  /** The system settings choosing the sound and vibration of reminders (docs/android/reminders.md#通知). */
  openReminderSound(): Promise<void>;
  /** Turns the reminder card on or off (docs/android/reminders.md#弹窗提醒). */
  setCard(o: { on: boolean }): Promise<void>;
  /** Has reminders' notifications stay when notifications are cleared, or not (docs/android/reminders.md#通知). */
  setOngoing(o: { on: boolean }): Promise<void>;
  /** Has reminders' notifications sound until seen, or once (docs/android/reminders.md#通知). */
  setInsistent(o: { on: boolean }): Promise<void>;
  /** Has reminders set as alarm clocks from now on, or as exact alarms (docs/android/reminders.md#提醒). */
  setAlarmClock(o: { on: boolean }): Promise<void>;
  /** The system page that allows drawing over other apps, which the card needs. */
  openOverlaySettings(): Promise<void>;
  /** Signing in as `user`: the changes the widget and reminders made for anyone else go, before the
   * token is written, so that none is sent under it. */
  signIn(o: { user: string }): Promise<void>;
  /** The changes the widget and reminders made for `user` and could not send yet, as
   * JSON `[{id, ops}]`, for the app to take in as its own; they go from there too, the server taking
   * each once (docs/android.md#原生发出的改动). */
  takeChanges(o: { user: string }): Promise<{ changes: string }>;
  /** Deletes those changes: signed out. */
  forgetChanges(): Promise<void>;
  /** The widgets on the home screen, in the order they were put there, each with what it lists as
   * `chosenFilter` gave it (docs/android/widgets.md#小组件的设置). */
  widgets(): Promise<{ widgets: PlacedWidget[] }>;
  /** Has the widget `id` list what `filter` lets through, as `chosenFilter` gives it, its own fetches
   * asking for it as `serverFilter` does. */
  setWidgetFilter(o: { id: PlacedWidget["id"]; filter?: string; folders?: string[]; tags?: string[] }): Promise<void>;
  /** Hands the widgets their lists, `lists` as JSON (`WidgetLists`), as of the change `seq`. At
   * `nextStart`, as the `next` tool's `next_start` gives it, they fetch their lists themselves. */
  updateWidgets(o: { lists: string; seq: number; nextStart?: string; plugins: string[] }): Promise<void>;
  /** Empties the widgets: signed out. */
  clearWidgets(): Promise<void>;
  /** Hands the widgets what is written with each day (`widgetDays`), as JSON. */
  updateDays(o: { days: string }): Promise<void>;
  /** Hands the widgets and the reminder card their colours (`nativeColors`), as JSON. */
  updateColors(o: { colors: string }): Promise<void>;
  /** Which tasks' due dates the widgets write as the days left, as `useCountdown` says: all of them, `on`
   * (as pages from before `tags` call it: a newer APK may run one), or those with one of `tags`
   * (docs/ui.md#事项行). */
  updateCountdown(o: { on: boolean; tags: Tag[] }): Promise<void>;
  /** Has the widgets, the notifications and the native screens speak `language`, this page's
   * (docs/design/languages.md#用哪种). */
  setLanguage(o: { language: Language }): Promise<void>;
  /** How the widgets look, which they keep. */
  widgetLook(): Promise<WidgetLook>;
  setWidgetLook(look: WidgetLook): Promise<void>;
  /** Where the tasks with a deadline are written in the system calendar, if anywhere
   * (docs/android.md#写入系统日历). */
  calendar(): Promise<{ target?: CalendarTarget }>;
  /** The device's calendars the app may write to, but its own; with the permission. */
  calendars(): Promise<{ calendars: DeviceCalendar[] }>;
  /** Writes there from now on, or nowhere without a target; what was written before goes. */
  setCalendar(o: { target?: CalendarTarget }): Promise<void>;
  /** Makes the calendar show `events`, as JSON in the shape `calendarEvents` gives. */
  updateCalendar(o: { events: string }): Promise<void>;
  /** Deletes what was written, keeping where to write. */
  clearCalendar(): Promise<void>;
  checkPermissions(): Promise<{ calendar: PermissionState }>;
  requestPermissions(o: { permissions: "calendar"[] }): Promise<{ calendar: PermissionState }>;
  /** The system settings page of this app, where autostart and battery use are allowed; on iOS, its
   * notification settings. */
  openAppSettings(): Promise<void>;
  /** The installed version, and its native version, which builds of the web app may need. */
  appInfo(): Promise<{ version: string; native: number }>;
  /** Says the web app has started, so that the build being tried is kept. */
  webReady(): Promise<void>;
  /** Shows the keyboard for the field just focused, which a page cannot but on a tap. */
  showKeyboard(): Promise<void>;
  /** What another app shared, when it opened the quick add card: the text, and the files copied into
   * the app's cache, but for those larger than `sizeLimit` allows, or why one could not be read;
   * nothing else, or once taken. */
  takeShared(limit: ReturnType<typeof sizeLimit>): Promise<{
    text?: string;
    files?: ({ path: string; name: string; type: string } | { name: string; tooLarge: true } | { error: string })[];
  }>;
  /** Closes the quick add card, back to the app it was opened over, saying `toast` there if given. */
  closeCard(o?: { toast?: string }): Promise<void>;
  /** Opens the app at `url`, `nexttodo://…`, and closes the quick add card. */
  openApp(o: { url: string }): Promise<void>;
  /** Downloads `server`'s build of the web app for the next start; the version when there was one. */
  updateWeb(o: { server: string }): Promise<{ staged?: string }>;
  /** Downloads the APK at `url`, or at `elsewhere` should that fail or be slow, and hands it to the
   * system installer; `elsewhere` tells where it came from, but not from an APK before it, nor when a
   * download was under way already. `started: false` when the app may not install apps yet, and the
   * settings page that allows it opened instead. */
  installApp(o: { url: string; elsewhere?: string }): Promise<{ started: boolean; elsewhere?: boolean }>;
  /** Follows `installApp`'s download: the `percent` come, as it grows, should the size be known. */
  addListener(event: "installProgress", f: (e: { percent?: number }) => void): Promise<PluginListenerHandle>;
  /** Local mode (docs/local.md), as the app's start opened it; should the server not have started,
   * tries again, and rejects with code `locked` while an earlier process of the app has the data. */
  openLocal(): Promise<Started>;
  /** Starts local mode's server, to enter it: whose data it has. */
  startLocal(): Promise<{ user: string }>;
  /** Enters local mode or leaves it, from the next start. */
  setLocalMode(o: { on: boolean }): Promise<void>;
  /** Ends the app's process and opens the app again; iOS, where an app cannot, stops local mode's
   * server and loads the page again (docs/ios.md#本机模式). */
  restart(): Promise<void>;
  /** Scans a QR code that starts with `prefix`: its `text`, nothing when the user went back. */
  scanQr(o: { prefix: string }): Promise<{ text?: string }>;
  /** Looks on the local network for the computer with id `computer` for at most `ms`
   * (docs/local/lan.md#地址变了): the `server` it is at, nothing when not found. */
  findComputer(o: { computer: string; ms: number }): Promise<{ server?: string }>;
  /** Whether connecting to `url` fails for the certificate the server shows: one not trusted, out of
   * date or for another name (docs/web.md#出错). */
  certificateInvalid(o: { url: string }): Promise<{ invalid: boolean }>;
  /** The app icon on the home screen. */
  appIcon(): Promise<{ icon: AppIcon }>;
  /** Puts `icon` on the home screen; nothing when it is there already. */
  setAppIcon(o: { icon: AppIcon }): Promise<void>;
  /** Asks where to save a backup, offering `name`, and writes it there; `saved` is what the file is
   * called, nothing when the user cancelled. */
  backupLocal(o: { name: string }): Promise<{ saved?: string }>;
  /** Asks for a backup and prepares it to replace the data; whether the user picked one. */
  prepareRestore(): Promise<{ picked: boolean }>;
  /** The backup prepared replaces the data at the next start. */
  commitRestore(): Promise<void>;
  /** Writes the `first` piece of attachment `id`'s file, or the next, base64 `data`, to be opened or
   * saved as `name` (docs/android.md#附件); the `last` puts it in place. */
  writeAttachment(o: { id: string; name: string; data: string; first: boolean; last: boolean }): Promise<void>;
  /** Hands the file written to an app for its `type`. */
  openAttachment(o: { id: string; name: string; type: string }): Promise<void>;
  /** Asks where to save the file written and copies it there; `saved` is what the file is called,
   * nothing when the user cancelled. */
  saveAttachment(o: { id: string; name: string; type: string }): Promise<{ saved?: string }>;
  /** For a plugin (docs/design/plugins/runtime.md#这台设备), Android and HarmonyOS: offers `text` under `title` and the files
   * written (`files`, as `writeAttachment` had them) to other apps in the system's sheet; some text or a file. */
  share(o: { title?: string; text?: string; files: { id: string; name: string; type: string }[] }): Promise<void>;
  /** For a plugin, Android: the text on the clipboard. */
  paste(): Promise<{ text?: string }>;
  /** Android: puts `text` on the clipboard. */
  copy(o: { text: string }): Promise<void>;
  /** For a plugin, iOS and HarmonyOS: vibrates for `ms` milliseconds. */
  vibrate(o: { ms: number }): Promise<void>;
  /** For a plugin, iOS and HarmonyOS: where the device is, roughly; null when the user doesn't allow it. */
  location(): Promise<{ at: { latitude: number; longitude: number } | null }>;
  /** For the plugins' safe mode (plugins/safety.ts), Android and HarmonyOS: the app's page, by the id it goes by,
   * watched from now on for getting stuck; and of `pages`, those that got stuck or whose renderer went. */
  watch(options: { page: string }): Promise<void>;
  troubled(options: { pages: string[] }): Promise<{ pages: string[] }>;
}

/** How long the app looks for the computer it is paired with (docs/local/lan.md#地址变了). */
const FINDING_MS = 3000;

/** Remembers the id of the computer the app is connected to, as it is online there, to find it by when
 * its address changes; paired before the computers told it, too. */
export async function learnComputer(user: User) {
  if (!user.local || connectedLocally() || pairedComputer()) return;
  const still = connectedAsNow();
  const { computer } = await api<SetupNeeded>("GET", "/auth/setup");
  if (computer && still()) await keepComputer(computer);
}

/** Looks on the local network for the computer the app is paired with, which did not answer at its
 * address, and connects to it where it is: whether that is somewhere else. */
export async function findComputer(): Promise<boolean> {
  const computer = pairedComputer();
  if (!computer) return false;
  const still = connectedAsNow();
  const { server } = await NextTodo.findComputer({ computer, ms: FINDING_MS });
  if (!server || server === serverUrl() || !still()) return false;
  await moveServer(server);
  return true;
}

/** Whether the app still connects where and as it does now: not signed out, nor in elsewhere, while an
 * answer about this server was waited for. */
function connectedAsNow() {
  const [url, token] = [serverUrl(), syncToken()];
  return () => serverUrl() === url && syncToken() === token;
}

/** What another app shared to the quick add card, its files fetched from where the app copied them;
 * and why each of the others is not there. */
export async function takeShared(): Promise<{ text: string; files: File[]; errors: string[] }> {
  const { text = "", files = [] } = await NextTodo.takeShared(sizeLimit());
  const fetched: File[] = [];
  const errors: string[] = [];
  for (const f of files) {
    if ("error" in f) errors.push(f.error);
    else if ("tooLarge" in f) errors.push(tooLarge(f.name));
    else {
      try {
        const r = await webFetch(convertFileSrc(f.path));
        if (!r.ok) throw new Error(`${r.status}`);
        fetched.push(new File([await r.blob()], f.name, { type: f.type }));
      } catch (e) {
        errors.push(forUser(tr("读取“{{name}}”", { name: f.name }), e));
      }
    }
  }
  return { text, files: fetched, errors };
}

/** How much of a file goes over the bridge at a time. */
const PIECE = 512 * 1024;

export const base64 = (b: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).split(",", 2)[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(b);
  });

/** Files handed to the app go one at a time: two of the same, opened twice say, would be written
 * together. */
let handing = Promise.resolve();

/** Hands attachment `a`'s file to the app, a piece at a time, to open or save. */
export function writeAttachment(a: Pick<Attachment, "id" | "name">, file: Blob): Promise<void> {
  const done = handing.then(async () => {
    for (let at = 0; at === 0 || at < file.size; at += PIECE) {
      const data = await base64(file.slice(at, at + PIECE));
      await NextTodo.writeAttachment({ id: a.id, name: a.name, data, first: at === 0, last: at + PIECE >= file.size });
    }
  });
  // eslint-disable-next-line no-restricted-syntax -- the caller hears of the failure from `done`; the next goes on
  handing = done.catch(() => {});
  return done;
}

/** Changes coming close together are handled once, at most this long after the first: a stream of
 * them does not hold back a reminder. */
const SETTLE_MS = 2000;

/** Updates and clearing go one at a time, across sessions too: an update may wait for the user to
 * answer the permission prompt, and a session's clearing up must not come after the next one's
 * first update. */
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(f: () => Promise<T>) {
  const done = queue.then(f);
  // eslint-disable-next-line no-restricted-syntax -- the caller hears of the failure from `done`; the next goes on
  queue = done.catch(() => {});
  return done;
}

/** Whether the app has home-screen widgets: Android's, and HarmonyOS's cards. */
export const widgetsHere = app === "android" || app === "harmony";

export type WidgetKind = "next" | "agenda" | "week" | "timeline" | "month";

export interface PlacedWidget {
  /** As the system numbers it: on HarmonyOS a 64-bit number, as a string. */
  id: number | string;
  kind: WidgetKind;
  filter?: string;
  /** There as the version with one list for all of them was left: it is to list what “接下来” did. */
  inherits?: true;
}

/** `filter` as the `next` tool takes it, for the widgets to fetch their lists by themselves. */
const serverFilter = (board: Board, filter: WidgetFilter) => ({
  ...(!filter.folders.includes(null) && { folders: filter.folders.map((f) => board.folderPath(f)) }),
  ...(filter.tags.length > 0 && { tags: filter.tags }),
  ...(filter.within !== undefined && { within: filter.within }),
});

/** The widgets' lists, one for each filter some list by (`chosenFilter`), with the paths and tags they
 * fetch by (`serverFilter`): the “接下来” widgets' tasks, and the others' agenda; with what `plugins` keep. */
function widgetLists(board: Board, widgets: PlacedWidget[], plugins: Plugin[]) {
  return [...new Set(widgets.map((w) => w.filter))].map((chosen) => {
    const by = widgets.filter((w) => w.filter === chosen);
    const filter = widgetFilter(board, chosen);
    return {
      ...(chosen !== undefined && { filter: chosen }),
      ...serverFilter(board, filter),
      ...(by.some((w) => w.kind === "next") && { tasks: widgetTasks(board, filter, plugins) }),
      ...(by.some((w) => w.kind !== "next") && { agenda: widgetAgenda(board, filter, plugins) }),
    };
  });
}

/** Has the widget `id` list what `filter` lets through, and hands it its list. */
export async function setWidgetFilter(board: Board, id: PlacedWidget["id"], filter: WidgetFilter) {
  await NextTodo.setWidgetFilter({ id, filter: chosenFilter(filter), ...serverFilter(board, filter) });
  updateWidgets?.();
}

/** A tag renamed `from` → `to` keeps its place in the widgets' filters, as in the app's (`retagFilter`).
 * Returns how to put them back as they were, as the renaming is undone, each unless changed since. A
 * failure goes to `failed`. */
export function retagWidgets(board: Board, from: Tag, to: Tag, failed: (e: unknown) => void): () => void {
  if (!widgetsHere) return () => {};
  const retag = (f: WidgetFilter, a: Tag, b: Tag) => ({ ...f, tags: [...new Set(f.tags.map((g) => (g === a ? b : g)))] });
  // In turn, as another renaming may follow before this one is through.
  const done = inTurn(async () => {
    const { widgets } = await NextTodo.widgets();
    const had = widgets.filter((w) => widgetFilter(board, w.filter).tags.includes(from));
    for (const w of had) await setWidgetFilter(board, w.id, retag(widgetFilter(board, w.filter), from, to));
    return had;
  });
  done.catch(failed);
  return () =>
    void inTurn(async () => {
      const had = await done;
      const now = new Map((await NextTodo.widgets()).widgets.map((w) => [w.id, w.filter]));
      for (const w of had) if (now.get(w.id) === chosenFilter(retag(widgetFilter(board, w.filter), from, to))) await setWidgetFilter(board, w.id, widgetFilter(board, w.filter));
    }).catch(failed);
}

/** The widgets with their filters, those put there before they each had one taking “接下来”'s
 * (docs/android/widgets.md#小组件的设置). */
async function placedWidgets(board: Board): Promise<PlacedWidget[]> {
  const { widgets } = await NextTodo.widgets();
  const next = nextFilter(board);
  for (const w of widgets) if (w.inherits) await NextTodo.setWidgetFilter({ id: w.id, filter: chosenFilter(next), ...serverFilter(board, next) });
  return widgets.map((w) => (w.inherits ? { id: w.id, kind: w.kind, filter: chosenFilter(next) } : w));
}

/** What `plugins` put right after task `t`'s title, in their order, as the tools give it (docs/design/plugins/runtime.md). */
function titleBadges(board: Board, plugins: Plugin[], t: Task) {
  const badges = plugins.flatMap((p) => board.badges(t.id).filter((b) => b.plugin === p.id && b.place === "title").map(({ plugin, text, color }) => ({ plugin, text, color })));
  return badges.length > 0 && { badges };
}

/** What the widget lists: the ready tasks “接下来” lists, as the `next` tool gives them for `plugins`. */
const widgetTasks = (board: Board, filter: WidgetFilter, plugins: Plugin[]) =>
  readyIn(board, filter)
    .filter(madeWithin(board, filter.within, new Date()))
    .map((t) => ({
      id: t.id,
      number: t.number,
      title: t.title,
      folder: board.folderPath(t.folder_id),
      due: t.due,
      completions: t.completions,
      step: board.step(t),
      ...(t.tags && { tags: t.tags }),
      ...dueBy(board, t),
      ...titleBadges(board, plugins, t),
    }));

/** The deadline of a task after `t` that it is to make, as the `next` tool gives it (docs/design/dates.md#后续的截止):
 * the start of its span, `from`, should it have one. */
function dueBy(board: Board, t: Task) {
  const by = board.dueBy().get(t.id);
  if (!by) return undefined;
  const at = by.due.from ?? by.due;
  return { due_by: { date: at.date, ...(at.time && { time: at.time }), ...(by.due.from && { from: true }), number: by.number, title: by.title, ...(by.tags && { tags: by.tags }) } };
}

/** The days the widgets' data has: from the first of last month's six weeks to the last of the month
 * after next's, which the “月历” widget turns through (docs/android/widgets.md#月历), its weeks from
 * `start`. The widgets ask the server for as many (`Agenda.span`). */
function agendaSpan(today: string, start: WeekStart) {
  const d = parseDay(today);
  const [first, last] = [monthGrid(d.getFullYear(), d.getMonth() - 1, start)[0], monthGrid(d.getFullYear(), d.getMonth() + 2, start)[41]];
  return { from: isoDate(first), to: isoDate(last), days: Math.round((last.getTime() - first.getTime()) / 86_400_000) + 1 };
}

/** What the agenda widgets list: what is due in the folders “接下来” lists, and what was due and has
 * ended, as the `agenda` tool gives it with `done` and `plugins`; with whether each can be done now, and the times a
 * repeating one was done, for “一周” to tick them off. */
export function widgetAgenda(board: Board, filter: NextFilter, plugins: Plugin[]) {
  const { from, to, days } = agendaSpan(board.now.today, weekStartOf(prefsOf(board)));
  const shows = showsAll(board, (t) => board.onCalendar(t) && passes(board, filter, t));
  const { overdue, days: due } = agenda(board, from, days, shows);
  const ended = endedBetween(board, from, to, shows);
  const entry = (t: Task, more: { later?: true; later_due?: string; later_start?: string; later_from?: { date: string; time?: string }; done_on?: string } = {}) => ({
    id: t.id,
    title: t.title,
    folder: board.folderPath(t.folder_id),
    due: t.due,
    ...(t.start && { start: t.start }),
    completions: t.completions,
    status: board.status(t),
    ...(t.tags && { tags: t.tags }),
    ...(!board.mine(t) && { mine: false }),
    ...(!board.editable(t.folder_id) && { editable: false }),
    ...titleBadges(board, plugins, t),
    ...more,
  });
  const dueOn = new Map(due);
  return {
    overdue: overdue.map((t) => entry(t)),
    days: [...new Set([...dueOn.keys(), ...ended.keys()])]
      .sort()
      .map((date) => {
        // A later time, due `on`: when it can be done from and its span's start, moved on with its due as completing
        // would move them, as the tool has it.
        const later = ({ due, start, start_time }: Task, on: string) => {
          const from = due && moveTo(due, on).from;
          return {
            later: true as const,
            later_due: on,
            ...(due && start && { later_start: nextStart(due, start, start_time, on) }),
            ...(from && { later_from: { date: from.date, ...(from.time && { time: from.time }) } }),
          };
        };
        const tasks = (dueOn.get(date) ?? []).map((d) => entry(d.task, d.later ? later(d.task, d.due) : {}));
        const done = (ended.get(date) ?? []).map((d) => entry(d.task, d.record ? { done_on: d.record.done } : {}));
        return { date, tasks, ...(done.length > 0 && { done }) };
      })
      .filter((d) => d.tasks.length > 0 || d.done),
    plugin_marks: [...marksOf(board, plugins, from, to).values()].sort((a, b) => (a.day < b.day ? -1 : 1)).map(({ day, plugin, text, color }) => ({ date: day, plugin, text, color })),
  };
}

/** How many days the widgets get written with them: from the first of this month's six weeks, a year
 * and more, which lasts them until the app is next opened. */
const LABELLED = 400;

/** The first day of the widgets' data, from which they are given what is written with the days. */
const labelledFrom = (today: string, start: WeekStart) => agendaSpan(today, start).from;

/** The colours the widgets and the reminder card take (docs/android/widgets.md): `look`, light and
 * dark; unless tasks are to be in the theme's, by its path each folder's whose tasks have a colour, for
 * their circles and dots (`roles`) and their blocks in the calendar; and by its name each tag's marked on
 * the month that has a colour; the presets as `palette` has them. */
function nativeColors(board: Board, look: NativeLook, palette: FolderPalette) {
  const prefs = prefsOf(board);
  const folders = !taskColorsOn() ? [] : board.everyFolder().flatMap((f) => {
    const hex = folderColor(board, f, palette);
    return hex ? [[board.folderPath(f), { mark: roles(hex), block: blockTones(hex) }]] : [];
  });
  const tags = (prefs.tag_styles ?? []).flatMap((s) => {
    const hex = s.mark && s.color && hexOfColor(s.color, palette);
    if (!hex) return [];
    const { light, dark } = roles(hex);
    return [[s.name, { light, dark }]];
  });
  return { ...look, folders: Object.fromEntries(folders), tags: Object.fromEntries(tags) };
}

/** How the settings have the calendars: with the days off of `region`, with the lunar days and solar
 * terms, and the day their weeks start on. */
type Calendars = { region?: Region; lunar: boolean; week_start: WeekStart };

/** What the widgets write with each day (docs/design/repeat.md#节日和放假), `from` on: its holiday,
 * festival, solar term or lunar day, the holiday's full name where only 补假 is written, for screen
 * readers, and whether it is a day off or a made-up working day in `region`. */
function widgetDays(from: string, { region, lunar, week_start }: Calendars) {
  const start = parseDay(from);
  const days = Array.from({ length: LABELLED }, (_, i) => {
    const date = isoDate(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
    const { text, note } = dayLabel(date, lunar, region);
    const name = region && holidayName(date, region);
    const h = region && holidayIn(date, region);
    return { text, ...(note && { note }), ...(name && name !== text && { name }), ...(h && { holiday: h }) };
  });
  return { from, week_start, days };
}

/** What the system calendar shows when it is written to: the open tasks with a deadline in `folders`
 * (the root is all of them; those out of the folder tree are none, as `CalendarFolders` shows them), the user's and those in plugins' view-only folders but those a plugin leaves off
 * calendars (docs/design/plugins/folders.md), and where each is. */
const calendarEvents = (board: Board, folders: (FolderId | null)[]) =>
  board.snapshot.tasks.flatMap((t) =>
    t.done_at === null &&
    !t.paused &&
    t.due &&
    (board.mine(t) || board.viewed(t.folder_id)) &&
    board.shows(t.folder_id, "calendar") &&
    folders.some((f) => board.inTree(f) && board.inSubtree(t.folder_id, f))
      ? [{ task: t.id, title: t.title, due: t.due, description: t.folder_id ? tr("{{v1}}\n来自 NextTodo", { v1: board.place(t.folder_id) }) : tr("来自 NextTodo") }]
      : [],
  );

/** Writes the calendar for the session being watched: none once it has stopped, so that nothing
 * asked of a session that has ended, such as while the permission prompt waited, writes its tasks. */
let writeCalendar: (() => Promise<void>) | undefined;

/** Runs the session's update waiting to settle, if one is. */
let updateNow: (() => void) | undefined;

/** Has the session's update run, the widgets' filters having changed. */
let updateWidgets: (() => void) | undefined;

/** The look here, light and dark, and the presets' colours, the widgets take their colours from: given as the app
 * starts. */
let look: () => NativeLook;
let palette: () => FolderPalette;

/** The widgets take their colours from `read` and `presets`, anew each time the look `changes`, as it is being picked
 * too. */
export function paintWith(read: () => NativeLook, presets: () => FolderPalette, changes: (l: () => void) => void) {
  look = read;
  palette = presets;
  changes(() => updateWidgets?.());
}

/** Brings the reminders, widgets and calendar up to date at once, not when the changes settle: the
 * quick add card closes after adding, its page with it. */
export async function settle() {
  updateNow?.();
  await queue;
}

/** Where the tasks with a deadline are written, as of the changes asked before; with `calendars`, the
 * calendars on the phone they could be written into too, read along. */
export const calendarState = (calendars: boolean) =>
  inTurn(async () => ({ target: (await NextTodo.calendar()).target, calendars: calendars ? (await NextTodo.calendars()).calendars : null }));

/** Writes the tasks with a deadline to `target` from now on, or nowhere without one. */
export const setCalendar = (target: CalendarTarget | undefined) =>
  inTurn(async () => {
    await NextTodo.setCalendar({ target });
    await writeCalendar?.();
  });

/** The folders, each with those inside it, whose tasks the calendar gets on this phone, by user: the
 * root, which is all of them, until others are picked; one that has gone matches nothing. Kept on signing out, as the calendar
 * is: signing in again would otherwise write the folders left out. */
const FOLDERS = "calendar-folders:";

export const calendarFolders = (userId: string): (FolderId | null)[] => JSON.parse(localStorage.getItem(FOLDERS + userId) ?? "[null]");

export function setCalendarFolders(userId: string, folders: (FolderId | null)[]) {
  localStorage.setItem(FOLDERS + userId, JSON.stringify(folders));
  return inTurn(async () => await writeCalendar?.());
}

/** The plugins' notifications to hand over with the reminders, `hidden` saying only whose they are; the latest
 * `made` given here; and how to hear of a change but the local copy's (plugins/here.ts). */
export interface Notices {
  list(board: Board, hidden: boolean): DeviceNotice[];
  made(): number;
  on(changed: () => void): () => void;
}

/** Keeps the reminders, the plugins' `notices`, and on Android and HarmonyOS the widgets and the calendar, in
 * step with the local copy of `user`'s data, also when the app comes back to the front: the time has moved on,
 * and the permissions may have changed.
 * Takes in the changes made by the widget and reminders meanwhile. An update that fails is reported to
 * `failed`; the next change tries again. Returns how to stop and clear them. */
export function watch(store: Store, user: string, notices: Notices, failed: (e: unknown) => void): () => Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  // What the widgets were last given to write with the days: from which day, and whether marking days off.
  let labelled: string | undefined;
  // And the colours they were last given, as JSON.
  let painted: string | undefined;
  // And which due dates they were last told to write as the days left, as JSON.
  let counted: string | undefined;
  // On HarmonyOS, when to hand the number over again, which it doesn't keep the times of; none once stopped,
  // lest a handover under way then hand over the old session's again later.
  let recount: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const update = async () => {
    // With the change the copy is as of, read together before any wait: the widgets keep lists they
    // fetched since, should the copy be behind the server.
    const { board } = store.getView();
    const seq = store.since;
    const start = board.nextStart();
    const nextStart = start ? [start.date, start.time].filter(Boolean).join(" ") : undefined;
    if (widgetsHere) {
      const widgets = await placedWidgets(board);
      // The widgets fetch with the plugins whose badges and marks they draw: only those that have some, for a server
      // from before, which turns `plugins` down, to be asked as before where there are none.
      const plugins = pluginsHere(board, pausedNow());
      const drawn = plugins.filter((p) => board.snapshot.plugin_badges.some((b) => b.plugin === p.id && b.place === "title") || board.snapshot.plugin_marks.some((m) => m.plugin === p.id));
      await NextTodo.updateWidgets({ lists: JSON.stringify(widgetLists(board, widgets, plugins)), seq, nextStart, plugins: drawn.map((p) => p.id) });
      const prefs = prefsOf(board);
      const calendars: Calendars = { region: markedRegion(board), lunar: builtInHere(board, "lunar"), week_start: weekStartOf(prefs) };
      const from = labelledFrom(board.now.today, calendars.week_start);
      const marks = markedTags(prefs.tag_styles ?? []);
      const days = JSON.stringify({ from, ...calendars, marks });
      // Not the quick add card, whose copy may be behind the app's: the days last the widgets 400 days.
      if (!inCard && days !== labelled) {
        await NextTodo.updateDays({ days: JSON.stringify({ ...widgetDays(from, calendars), marks }) });
        labelled = days;
      }
      const colors = !inCard && JSON.stringify(nativeColors(board, look(), palette()));
      if (colors && colors !== painted) {
        await NextTodo.updateColors({ colors });
        painted = colors;
      }
      const counting = builtInHere(board, "countdown");
      const countdown = { on: counting && prefs.countdown_all === true, tags: counting ? countdownTags(prefs.tag_styles ?? []) : [] };
      if (!inCard && JSON.stringify(countdown) !== counted) {
        await NextTodo.updateCountdown(countdown);
        counted = JSON.stringify(countdown);
      }
    }
    const says = telling(false);
    const again = remindAgain() ?? undefined;
    const time = digestTime(board);
    const counts = badgeCounts();
    const now = Date.now();
    const badge = counts ? badgeFrom(board, counts, now) : [];
    // Before the handover, which may wait for the system asking for notifications, or fail.
    if (app === "harmony" && !stopped) {
      clearTimeout(recount);
      recount = atNextChange(badge, now, changed);
    }
    await NextTodo.setReminders({
      reminders: JSON.stringify(deviceReminders(board, says, { takenOver: app !== "harmony" })),
      digest: JSON.stringify(deviceDigests(board, time, says === "hidden")),
      // Of the plugins as they are now, with the latest `made`: one scheduled meanwhile, by a plugin turned on
      // since the copy above was read, is in the list as its `made` is in the bound.
      notices: JSON.stringify(notices.list(store.getView().board, says === "hidden")),
      made: notices.made(),
      seq,
      again,
      telling: says,
      digestTime: time,
      badge: JSON.stringify(badge),
    });
  };
  const calendar = () => NextTodo.updateCalendar({ events: JSON.stringify(calendarEvents(store.getView().board, calendarFolders(user))) });
  const takeOver = async () => {
    const { changes } = await NextTodo.takeChanges({ user });
    store.adopt(JSON.parse(changes) as Mutation[]);
  };
  // The calendar in a turn of its own: failing, it holds back neither the reminders nor the widget.
  const run = () => {
    inTurn(update).catch(failed);
    if (app === "android" || app === "harmony") inTurn(calendar).catch(failed);
  };
  const now = () => {
    clearTimeout(timer);
    timer = undefined;
    run();
  };
  const changed = () => {
    timer ??= setTimeout(now, SETTLE_MS);
  };
  const waiting = () => timer !== undefined && now();
  const shown = () => {
    // Leaving, what waits to settle is handed over at once: the system may soon freeze the app.
    if (document.visibilityState !== "visible") {
      waiting();
      return;
    }
    takeOver().catch(failed);
    changed();
  };
  const unsubscribe = store.subscribe(changed);
  const unpicked = onFilters(changed);
  const unset = onRemindSettings(changed);
  const unlooked = widgetsHere ? onTaskColors(changed) : () => {};
  const unnoticed = notices.on(changed);
  document.addEventListener("visibilitychange", shown);
  if (app === "android" || app === "harmony") writeCalendar = calendar;
  updateNow = waiting;
  updateWidgets = changed;
  takeOver().catch(failed);
  run();
  return async () => {
    // The next session may have started watching already.
    if (writeCalendar === calendar) writeCalendar = undefined;
    if (updateNow === waiting) updateNow = undefined;
    if (updateWidgets === changed) updateWidgets = undefined;
    unsubscribe();
    unpicked();
    unset();
    unlooked();
    unnoticed();
    document.removeEventListener("visibilitychange", shown);
    clearTimeout(timer);
    stopped = true;
    clearTimeout(recount);
    // Saved with the user's own: the native side forgets them should the next session be another
    // account's (docs/design/accounts.md#离线数据).
    await takeOver().catch(failed);
    await clear(notices.made(), failed);
  };
}

/** Takes away every reminder, those shown already too, and on Android and HarmonyOS deletes the events
 * written in the calendar, emptying the widgets too; after the updates under way. The calendar failing goes to
 * `failed` and holds back neither the rest nor the sign-out: what is left there stays noted, and the
 * next session's first update deletes it, reporting should it fail again. Before a session there is no one to tell, and
 * that update alone reports. */
export const clear = async (made: number, failed: (e: unknown) => void = () => {}) => {
  if (app === "ios") return await inTurn(() => NextTodo.clearReminders({ made }));
  const calendar = inTurn(() => NextTodo.clearCalendar()).catch(failed);
  await inTurn(async () => {
    try {
      if (widgetsHere) await NextTodo.clearWidgets();
    } finally {
      await NextTodo.clearReminders({ made });
    }
  });
  await calendar;
};

/** Signed out: the changes the widget and reminders could not send yet go. A session that just ended
 * keeps them for the same user's next sign-in. */
export const forget = () => NextTodo.forgetChanges();

/** Opens what a notification or a widget points at: `nexttodo://task/<id>`, `nexttodo://home`,
 * `nexttodo://calendar`, or its month, week or time grid on a day, `nexttodo://calendar/time/2026-11-26`,
 * with the add box focused to add to it, at an hour of the time grid too,
 * `nexttodo://calendar/time/2026-11-26?add&at=09:00`; or
 * the quick add card, `nexttodo://page/<path>`, another page; or in the HarmonyOS app, another app's
 * share, `nexttodo://shared`, into what is next's add box; or a plugin's sign-in on another site coming
 * back, `nexttodo://oauth?…` (docs/design/plugins/runtime.md#登录别的网站). */
function open(url: string) {
  const [, kind, id] = /^nexttodo:\/\/(task|home|calendar|page|shared|oauth)\/?(.*)$/.exec(url) ?? [];
  if (kind === "oauth") signedIn(new URL(url).searchParams);
  else if (kind === "task") navigate(`/?open=${id}`);
  else if (kind === "home") navigate("/");
  else if (kind === "shared") navigate("/?add&shared");
  else if (kind === "calendar") {
    const [, view, on, add, at] = /^(time|month|week)?\/?(\d{4}-\d{2}-\d{2})?(\?add(?:&at=(\d{2}:\d{2}))?)?$/.exec(id) ?? [];
    // A day there is, from another app too.
    const day = on && isoDate(parseDay(on)) === on ? `&on=${on}` : "";
    navigate(view ? `/calendar?view=${view}${day}${add ? "&add" : ""}${at ? `&at=${at}` : ""}` : "/calendar");
  } else if (kind === "page") navigate(`/${id}`);
}

/** Listens for taps on notifications and the widget, and for Android's back button. The plugin keeps
 * the tap that started the app until there is a listener. */
export async function listen() {
  await App.addListener("appUrlOpen", (e) => open(e.url));
  await App.addListener("backButton", () => {
    // The quick add card's page closes it with a step of its own, once what was added is saved.
    if (!back()) void (inCard ? NextTodo.closeCard() : App.minimizeApp());
  });
}
