//! Reminders, and the daily digests, while the app runs. The web app hands over the ones to
//! come whenever they change (`apps/web/src/desktop.ts`); a thread waits for the earliest, has the web
//! app catch up and hand them over anew, and shows it: on the reminder card (`card.rs`), or as a
//! notification. Those not shown yet are kept on disk, for the ones that come due while the app is not
//! running; and those on the card not handled yet, and those put off from it. The plugins' notifications
//! come with them, and show as the reminders do (docs/design/plugins/runtime.md).

use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::{Condvar, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use nexttodo_server::error::for_user;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
#[cfg(not(windows))]
use tauri_plugin_notification::NotificationExt;

use crate::card;

/// The longest wait between looks at the clock. The wait's own clock stops while the computer sleeps, so
/// a reminder due meanwhile would otherwise come as late as the sleep was long.
const LOOK_AGAIN: Duration = Duration::from_secs(30);

/// How often the card waiting for the screen to be free looks again (docs/desktop.md#弹窗提醒).
const LOOK_HELD: Duration = Duration::from_secs(5);

/// How long after its time a reminder missed is still shown (docs/design/dates.md#提醒).
const CATCH_UP_MS: i64 = 72 * 3600 * 1000;

/// How late a plugin's notification may come for the main window to open with it: later, the computer slept or the
/// app was closed meanwhile, and the user is at something else by then (docs/design/plugins/runtime.md).
#[cfg(not(target_os = "linux"))]
const WINDOW_LATE_MS: i64 = 60 * 1000;

/// How many times a reminder not handled comes again at most.
const MOST_AGAIN: u32 = 5;

/// What asks the page to catch up and hand the reminders over anew, before they are shown: what changed
/// elsewhere counts, as while the computer slept (docs/desktop.md#提醒). And how long they wait for it,
/// in local mode for the drive too.
const FRESH: &str = "reminders-due";
const FRESH_WAIT: Duration = Duration::from_secs(5);
const FRESH_WAIT_LOCAL: Duration = Duration::from_secs(15);

/// What has the main window's page mark a task done from the card, its page having no copy of the data.
const COMPLETE: &str = "complete-reminder";
/// Tells the main window's page a reminder on the card was seen or put off, for the user's other devices to
/// follow (docs/design/dates.md#提醒).
const HANDLED: &str = "reminder-handled";
/// Has the main window's page hand a button of a plugin's notification clicked on the card to the plugin's
/// background, by the link the button would open, the page staying where it is.
const TAPPED: &str = "notice-tapped";

#[derive(Clone, Deserialize, Serialize)]
pub struct Reminder {
    title: String,
    body: String,
    /// The first line of the task's description, when reminders show it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    note: Option<String>,
    /// When to show it, in Unix milliseconds.
    at: i64,
    /// The task, which a click on the reminder opens; none for a daily digest, which opens 接下来.
    task: Option<String>,
    /// Put off elsewhere until then (docs/design/dates.md#提醒).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    until: Option<i64>,
    /// What else the card shows of the task, as the page hands it over (`DeviceReminder`): which time of
    /// it, should it repeat, whether it can be done there, what it waits for. Only passed on.
    #[serde(flatten)]
    card: serde_json::Map<String, serde_json::Value>,
}

impl Reminder {
    /// What a notification says under the title: when and where, and the line of the description.
    fn text(&self) -> String {
        [Some(self.body.as_str()), self.note.as_deref()].into_iter().flatten().filter(|s| !s.is_empty()).collect::<Vec<_>>().join("\n")
    }

    /// Whether it is `task`'s at `at`, or the daily digest's with none.
    fn is(&self, task: Option<&str>, at: i64) -> bool {
        self.task.as_deref() == task && self.at == at
    }
}

/// A plugin's notification as `apps/web/src/plugins/here.ts` gives it: `key`, which it is; `made`, when it was
/// scheduled; `from`, the plugin's name, none where the content is hidden; `open`, the `nexttodo://page` link to
/// the page a click opens; `actions`, its buttons, which only the card shows; `card`, false where the plugin
/// has it a notification only.
#[derive(Clone, Deserialize, Serialize)]
pub struct Notice {
    key: String,
    at: i64,
    made: i64,
    title: String,
    body: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    from: Option<String>,
    open: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    actions: Vec<NoticeAction>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    card: Option<bool>,
    /// The link to the page the main window opens on as it comes, where the plugin asks to.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    window: Option<String>,
}

/// A button of a plugin's notification: what it says, and the link to its page that says which it was.
#[derive(Clone, Deserialize, Serialize)]
struct NoticeAction {
    title: String,
    open: String,
}

impl Notice {
    /// What the notification says under the title: whose it is, and what.
    fn text(&self) -> String {
        [self.from.as_deref(), Some(self.body.as_str())].into_iter().flatten().filter(|s| !s.is_empty()).collect::<Vec<_>>().join("\n")
    }
}

/// The plugins' notifications, and the latest `made` on the page's device as they were handed over: one later
/// and due already as the next list comes was scheduled for now since. Kept on signing out, lest those handed
/// back on signing in again show again.
#[derive(Default, Deserialize, Serialize)]
pub struct Notices {
    list: Vec<Notice>,
    made: i64,
}

#[derive(Default)]
pub struct Reminders {
    queue: Mutex<Queue>,
    changed: Condvar,
}

#[derive(Default)]
struct Queue {
    list: Vec<Reminder>,
    /// When the thread last looked at the clock and showed what was due by then.
    looked: i64,
    /// Whether the web app has handed them over since the app started: until then, `list` is what was
    /// kept from before, which may have been done or changed since.
    handed: bool,
    notices: Notices,
    /// Where `list` is kept, `notices` and `cards`.
    file: Option<PathBuf>,
    notices_file: Option<PathBuf>,
    cards_file: Option<PathBuf>,
    /// Minutes after which a reminder shown and not handled comes again; none for never.
    every: Option<u32>,
    /// The reminders shown and not handled, one a task, to come again (docs/desktop.md#提醒).
    again: Vec<Again>,
    /// How many times the page has been asked to hand them over anew, and the last it answered.
    asked: u64,
    answered: u64,
    /// Whether they show on the reminder card rather than as notifications (docs/desktop.md#弹窗提醒).
    card: bool,
    cards: Cards,
    /// Closed with ×: the card shows again as another comes, or from the tray.
    away: bool,
    /// Whether the card rings as it next shows: one has come since it last did.
    ring: bool,
    /// Whether it waits for the screen, which something full screen has.
    held: bool,
}

/// The reminder card's: those shown and not handled yet, in the order they came, a task's latest, the latest
/// daily digest and the plugins' notifications; and those put off from it, to come again `until` then.
#[derive(Default, Deserialize, Serialize)]
struct Cards {
    shown: Vec<OnCard>,
    snoozed: Vec<Snoozed>,
}

/// One on the card. Told apart by their fields, a notice first: a reminder has no `key`, `made` nor `open`,
/// whereas it would take a notice in, keeping what it doesn't know. So the card kept before notices came on
/// it reads as it was.
#[derive(Clone, Deserialize, Serialize)]
#[serde(untagged)]
pub enum OnCard {
    Notice(Notice),
    Reminder(Reminder),
}

impl OnCard {
    fn reminder(&self) -> Option<&Reminder> {
        match self {
            OnCard::Reminder(r) => Some(r),
            OnCard::Notice(_) => None,
        }
    }

    fn is_notice(&self, key: &str, made: i64) -> bool {
        matches!(self, OnCard::Notice(n) if n.key == key && n.made == made)
    }
}

#[derive(Deserialize, Serialize)]
struct Snoozed {
    reminder: Reminder,
    until: i64,
    /// Taken from the list, put off elsewhere: it goes as the list does (docs/design/dates.md#提醒).
    #[serde(default)]
    listed: bool,
}

struct Again {
    reminder: Reminder,
    /// When it comes again, and the how manyth time that is.
    at: i64,
    n: u32,
}

impl Queue {
    /// `r` has just been shown: it comes again, unless handled, in place of its task's one before.
    fn shown(&mut self, r: &Reminder, n: u32, now: i64) {
        self.again.retain(|a| a.reminder.task != r.task);
        if let Some(every) = self.every
            && n < MOST_AGAIN
        {
            self.again.push(Again { reminder: r.clone(), at: now + i64::from(every) * 60_000, n: n + 1 });
        }
    }

    /// The page handed over `reminders`, to come again `every` so many minutes, on the `card` or not.
    /// Those coming again, on the card and put off go on as handed over now; not those done, deleted or
    /// moved since. None come again with the setting off or another interval, which counts afresh from the
    /// next shown; the card turned off takes what is on it away.
    fn hand(&mut self, reminders: Vec<Reminder>, every: Option<u32>, card: bool, now: i64) {
        let handed = |r: &Reminder| reminders.iter().find(|h| h.is(r.task.as_deref(), r.at)).cloned();
        let again = std::mem::take(&mut self.again);
        if every.is_some() && every == self.every {
            self.again = again.into_iter().filter_map(|a| Some(Again { reminder: handed(&a.reminder)?, ..a })).collect();
        }
        self.every = every;
        let shown = std::mem::take(&mut self.cards.shown);
        // The plugins' notifications go on as they are handed over (`take_notices`).
        let on_card = |c: OnCard| match c {
            OnCard::Reminder(r) => handed(&r).map(OnCard::Reminder),
            notice => Some(notice),
        };
        self.cards.shown = if card { shown.into_iter().filter_map(on_card).collect() } else { Vec::new() };
        let snoozed = std::mem::take(&mut self.cards.snoozed);
        self.cards.snoozed = snoozed.into_iter().filter_map(|s| Some(Snoozed { reminder: handed(&s.reminder)?, ..s })).collect();
        self.card = card;
        // Put off elsewhere, as one put off here: off the card, not coming again, and not due till then. Not once
        // that time has gone by: shown then, or set elsewhere too late to. Taken so from the list, it goes as the list
        // does; put off here, it stays as it was, the list saying so or not (docs/design/dates.md#提醒).
        let (put_off, reminders): (Vec<_>, Vec<_>) = reminders.into_iter().partition(|r| r.until.is_some_and(|until| until > now));
        for r in put_off {
            let until = r.until.expect("partitioned");
            if self.cards.snoozed.iter().any(|s| s.reminder.is(r.task.as_deref(), r.at) && s.until == until) {
                continue;
            }
            self.cards.shown.retain(|c| !c.reminder().is_some_and(|c| c.task == r.task && c.at <= r.at));
            self.again.retain(|a| !(a.reminder.task == r.task && a.reminder.at <= r.at));
            self.cards.snoozed.retain(|s| s.reminder.task != r.task);
            self.cards.snoozed.push(Snoozed { reminder: r, until, listed: true });
        }
        for r in &reminders {
            self.cards.snoozed.retain(|s| !(s.listed && s.reminder.is(r.task.as_deref(), r.at) && Some(s.until) != r.until));
        }
        // Before its task's put off, a reminder is past, its place taken: not missed.
        let reminders = reminders
            .into_iter()
            .filter(|r| !self.cards.snoozed.iter().any(|s| s.reminder.task == r.task && s.reminder.at > r.at))
            .collect();
        self.list = kept(&self.list, reminders, self.looked, now);
        self.handed = true;
    }

    /// The page handed over the plugins' notifications: those on the card go on as handed over; not those
    /// cancelled, scheduled anew or taken away with their plugin since.
    fn take_notices(&mut self, notices: Notices, now: i64) {
        let shown = std::mem::take(&mut self.cards.shown);
        let handed = |c: OnCard| match c {
            OnCard::Notice(n) => notices.list.iter().find(|h| h.key == n.key && h.made == n.made).cloned().map(OnCard::Notice),
            reminder => Some(reminder),
        };
        self.cards.shown = shown.into_iter().filter_map(handed).collect();
        self.notices = Notices { list: kept_notices(&self.notices, notices.list, self.looked, now), made: notices.made };
    }

    /// Puts `r`, come due, on the card, in place of its task's there or the daily digest before, and has
    /// the card show and ring; unless reminders are notifications here. Its task's reminder put off no
    /// longer comes, this one come. Returns whether it went on the card.
    fn on_card(&mut self, r: &Reminder) -> bool {
        self.cards.snoozed.retain(|s| s.reminder.task != r.task);
        if !self.card {
            return false;
        }
        match self.cards.shown.iter_mut().find(|c| c.reminder().is_some_and(|c| c.task == r.task)) {
            Some(on) => *on = OnCard::Reminder(r.clone()),
            None => self.cards.shown.push(OnCard::Reminder(r.clone())),
        }
        self.away = false;
        self.ring = true;
        true
    }

    /// Puts the plugin's notification `n`, come due, on the card, in place of the one of the same ID there,
    /// and has the card show and ring; unless reminders are notifications here, or the plugin has it one.
    /// Returns whether it went on the card.
    fn notice_on_card(&mut self, n: &Notice) -> bool {
        if !self.card || n.card == Some(false) {
            return false;
        }
        match self.cards.shown.iter_mut().find(|c| matches!(c, OnCard::Notice(o) if o.key == n.key)) {
            Some(on) => *on = OnCard::Notice(n.clone()),
            None => self.cards.shown.push(OnCard::Notice(n.clone())),
        }
        self.away = false;
        self.ring = true;
        true
    }

    /// Takes `task`'s reminder at `at` off the card, handled: it no longer comes again.
    fn handled(&mut self, task: Option<&str>, at: i64) -> Option<Reminder> {
        let i = self.cards.shown.iter().position(|c| c.reminder().is_some_and(|c| c.is(task, at)))?;
        self.again.retain(|a| a.reminder.task.as_deref() != task);
        let OnCard::Reminder(r) = self.cards.shown.remove(i) else { unreachable!("found as a reminder") };
        Some(r)
    }

    /// Takes the plugin's notification `key` scheduled as `made` off the card.
    fn notice_handled(&mut self, key: &str, made: i64) -> Option<Notice> {
        let i = self.cards.shown.iter().position(|c| c.is_notice(key, made))?;
        let OnCard::Notice(n) = self.cards.shown.remove(i) else { unreachable!("found as a notice") };
        Some(n)
    }

    /// Whether the card is to be in sight: there are reminders on it, and it wasn't closed.
    fn showing(&self) -> bool {
        !self.cards.shown.is_empty() && !self.away
    }

    /// Writes the list down for the next start, which shows what of it came due meanwhile.
    fn keep(&self) -> std::io::Result<()> {
        let (Some(file), Some(notices)) = (&self.file, &self.notices_file) else { return Ok(()) };
        crate::write_json(file, &self.list)?;
        crate::write_json(notices, &self.notices)
    }

    /// Writes the card's down, for them to be there after a restart too.
    fn keep_cards(&self) {
        let Some(file) = &self.cards_file else { return };
        if let Err(e) = crate::write_json(file, &self.cards) {
            tracing::warn!("reminder card not kept: {e}");
        }
    }

    /// Has the card and the tray icon follow what is on it.
    fn update(&self, app: &AppHandle) {
        card::update(app, self.cards.shown.len(), self.showing());
    }
}

/// The link to the page the main window opens on for the plugins' notifications `noticed`, come due at `now`: the
/// latest's of those asking to, should several come at once, but not of those come late.
#[cfg(not(target_os = "linux"))]
fn window_page(noticed: &[Notice], now: i64) -> Option<&str> {
    noticed.iter().filter(|n| n.at > now - WINDOW_LATE_MS && n.window.is_some()).max_by_key(|n| n.at).and_then(|n| n.window.as_deref())
}

/// Shows `r`, come due: on the card, or as a notification.
fn remind(app: &AppHandle, queue: &mut Queue, r: &Reminder) {
    if !queue.on_card(r)
        && let Err(e) = notify(app, r)
    {
        tracing::warn!("reminder not shown: {e}");
    }
}

/// What was kept in `file`, `T`'s default when there is nothing or it can't be read.
fn kept_before<T: DeserializeOwned + Default>(file: &Path) -> T {
    match std::fs::read(file) {
        Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_else(|e| {
            tracing::warn!("{} unreadable: {e}", file.display());
            T::default()
        }),
        Err(e) if e.kind() == ErrorKind::NotFound => T::default(),
        Err(e) => {
            tracing::warn!("{} not read: {e}", file.display());
            T::default()
        }
    }
}

/// The kind of notification a reminder is: one with an 打开 button. Only with a button does macOS
/// wait for a click on the notification and report it.
#[cfg(not(windows))]
pub const KIND: &str = "reminder";
#[cfg(not(windows))]
pub const OPEN: &str = "open";

/// The page of the web app a click on a reminder opens: its task, or 接下来 for a daily digest.
pub fn page(task: Option<&str>) -> String {
    task.map_or_else(|| "/".into(), |task| format!("/?open={task}"))
}

/// The link a reminder opens on Windows, as on the phones (docs/android.md): `nexttodo://task/<id>`, or
/// `nexttodo://home` for a daily digest. Windows hands it to the app, started anew when it has quit,
/// also from the notification center, where a click no longer reaches the app that showed the toast.
#[cfg(windows)]
fn link(task: Option<&str>) -> String {
    task.map_or_else(|| "nexttodo://home".into(), |task| format!("nexttodo://task/{task}"))
}

/// The page of the web app a `nexttodo://` link opens: a task's; a plugin's or its settings, as a plugin's
/// notification's link has it (`nexttodo://page/plugins/…`), with which notification it is for the plugin;
/// 接下来 for any other.
#[cfg(windows)]
pub fn page_of(url: &tauri::Url) -> String {
    let path = url.path();
    let plugin = url.host_str() == Some("page") && (path.starts_with("/plugins/") || path.starts_with("/settings/plugins/"));
    match url.query() {
        _ if !plugin => page(task_of(url)),
        Some(query) => format!("{path}?{query}"),
        None => path.to_owned(),
    }
}

/// The task a `nexttodo://` link opens; none for any other, as a daily digest's. Anyone can start the
/// app with a link: only an ID is taken from it.
#[cfg(windows)]
pub fn task_of(url: &tauri::Url) -> Option<&str> {
    let id = url.path().trim_start_matches('/');
    let is_id = id.len() == 36 && id.chars().all(|c| c.is_ascii_hexdigit() || c == '-');
    (url.host_str() == Some("task") && is_id).then_some(id)
}

/// Shows `r` as a notification whose 打开 button, and on Windows the notification itself, opens its
/// task: on macOS the notification plugin hears the click (`lib.rs`).
#[cfg(not(windows))]
fn notify(app: &AppHandle, r: &Reminder) -> tauri_plugin_notification::Result<()> {
    app.notification().builder().title(&r.title).body(r.text()).action_type_id(KIND).extra("task", &r.task).show()
}

/// Shows `n` as a notification whose 打开 button opens its page, as a reminder's opens its task.
#[cfg(not(windows))]
fn notify_notice(app: &AppHandle, n: &Notice) -> tauri_plugin_notification::Result<()> {
    app.notification()
        .builder()
        .title(&n.title)
        .body(n.text())
        .action_type_id(KIND)
        .extra("page", n.open.trim_start_matches(PAGE_LINK))
        .show()
}

/// What a plugin's notification's `open` starts with, before the page.
const PAGE_LINK: &str = "nexttodo://page";

#[cfg(windows)]
fn notify(app: &AppHandle, r: &Reminder) -> windows::core::Result<()> {
    toast(app, &link(r.task.as_deref()), &r.title, &r.text())
}

/// Shows `n` as a notification that, and whose 打开 button, opens its page by its link (`page_of`).
#[cfg(windows)]
fn notify_notice(app: &AppHandle, n: &Notice) -> windows::core::Result<()> {
    toast(app, &n.open, &n.title, &n.text())
}

#[cfg(windows)]
fn toast(app: &AppHandle, link: &str, title: &str, text: &str) -> windows::core::Result<()> {
    use windows::Data::Xml::Dom::{XmlDocument, XmlElement};
    use windows::UI::Notifications::{ToastNotification, ToastNotificationManager};
    use windows::core::{HSTRING, Interface, h};
    let toast = XmlDocument::new()?;
    toast.LoadXml(h!(
        r#"<toast activationType="protocol"><visual><binding template="ToastGeneric"><text/><text/></binding></visual><actions><action activationType="protocol"/></actions></toast>"#
    ))?;
    toast.DocumentElement()?.SetAttribute(h!("launch"), &HSTRING::from(link))?;
    let texts = toast.GetElementsByTagName(h!("text"))?;
    texts.Item(0)?.SetInnerText(&HSTRING::from(title))?;
    texts.Item(1)?.SetInnerText(&HSTRING::from(text))?;
    let open = toast.GetElementsByTagName(h!("action"))?.Item(0)?.cast::<XmlElement>()?;
    open.SetAttribute(h!("arguments"), &HSTRING::from(link))?;
    open.SetAttribute(h!("content"), &HSTRING::from(nexttodo_core::tr!("打开")))?;
    let notifier = ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(&app.config().identifier))?;
    notifier.Show(&ToastNotification::CreateToastNotification(&toast)?)
}

/// Whether Windows shows the app's notifications. It has no setting for the app until the app has shown
/// one, and says the setting is not found: they are on then, as for any app new to it.
#[cfg(windows)]
fn notifying(app: &AppHandle) -> windows::core::Result<bool> {
    use windows::UI::Notifications::{NotificationSetting, ToastNotificationManager};
    use windows::Win32::Foundation::ERROR_NOT_FOUND;
    let notifier = ToastNotificationManager::CreateToastNotifierWithId(&windows::core::HSTRING::from(&app.config().identifier))?;
    match notifier.Setting() {
        Err(e) if e.code() == ERROR_NOT_FOUND.to_hresult() => Ok(true),
        setting => Ok(setting? == NotificationSetting::Enabled),
    }
}

/// Started at login on Windows, where a new tray icon goes behind “^”: says so, once, for the app not
/// to seem not to have started. A click opens it (docs/desktop.md#开机自启).
#[cfg(windows)]
pub fn tell_started_hidden(app: &AppHandle) {
    let told = match app.path().app_config_dir() {
        Ok(dir) => dir.join("told-hidden"),
        Err(e) => return tracing::warn!("not told where the app is, no config directory: {e}"),
    };
    if told.exists() {
        return;
    }
    // With the app's notifications turned off, it tells the next time, once they are on.
    match notifying(app) {
        Ok(true) => {}
        Ok(false) => return,
        Err(e) => return tracing::warn!("not told where the app is: {e}"),
    }
    let notice = Reminder {
        title: nexttodo_core::tr!("NextTodo 已在后台运行"),
        body: nexttodo_core::tr!("图标位于右下角，收在“^”中时可拖到任务栏上"),
        note: None,
        at: now_ms(),
        task: None,
        until: None,
        card: serde_json::Map::new(),
    };
    if let Err(e) = notify(app, &notice) {
        return tracing::warn!("not told where the app is: {e}");
    }
    if let Err(e) = std::fs::create_dir_all(told.parent().expect("in the config directory")).and_then(|()| std::fs::write(&told, "")) {
        tracing::warn!("told where the app is, not noted: {e}");
    }
}

/// Takes over the reminders to come, and those due since the last handover that are still wanted; and the
/// plugins' `notices`. Not written down, they are shown all the same while the app runs. `fresh`, the time the page was asked to hand them over anew that this answers,
/// caught up; `card`, whether they show on the reminder card.
#[tauri::command]
pub fn set_reminders(
    app: AppHandle,
    state: State<Reminders>,
    reminders: Vec<Reminder>,
    again: Option<u32>,
    card: bool,
    notices: Notices,
    fresh: Option<u64>,
) -> Result<(), String> {
    let mut queue = state.queue.lock().expect("never poisoned");
    let now = now_ms();
    queue.hand(reminders, again, card, now);
    queue.take_notices(notices, now);
    queue.answered = queue.answered.max(fresh.unwrap_or(0));
    state.changed.notify_one();
    queue.keep_cards();
    queue.update(&app);
    queue.keep().map_err(|e| for_user(&nexttodo_core::tr!("保存提醒"), &e))
}

/// Of `reminders`, those to come, and those due since the thread last `looked` that `list` had already,
/// as when the computer has just woken or the app started again: they are still shown, once, if not
/// longer ago than `CATCH_UP_MS`. One just set in the app for a time already past is not, as on
/// Android. Those due before it looked were shown then, if they were to be; unless the clock has gone
/// back since.
fn kept(list: &[Reminder], reminders: Vec<Reminder>, looked: i64, now: i64) -> Vec<Reminder> {
    let shown = looked.min(now).max(now - CATCH_UP_MS);
    let scheduled = |r: &Reminder| list.iter().any(|s| s.is(r.task.as_deref(), r.at));
    reminders.into_iter().filter(|r| r.at > now || (r.at > shown && scheduled(r))).collect()
}

/// Of the plugins' `notices`, those `kept` keeps of reminders, and those due scheduled since `before` was
/// handed over: for now. Not those handed over before and taken away since, as their plugin was turned off.
fn kept_notices(before: &Notices, notices: Vec<Notice>, looked: i64, now: i64) -> Vec<Notice> {
    let shown = looked.min(now).max(now - CATCH_UP_MS);
    let scheduled = |n: &Notice| before.list.iter().any(|b| b.key == n.key && b.at == n.at);
    notices.into_iter().filter(|n| n.at > now || n.made > before.made || (n.at > shown && scheduled(n))).collect()
}

/// Takes back every reminder, those due but not shown yet too, and those on the card: signed out. `made`, the
/// latest on the page's device then, as a handover has it.
#[tauri::command]
pub fn clear_reminders(app: AppHandle, state: State<Reminders>, made: i64) -> Result<(), String> {
    let mut queue = state.queue.lock().expect("never poisoned");
    queue.list.clear();
    queue.notices = Notices { list: Vec::new(), made };
    queue.again.clear();
    queue.cards = Cards::default();
    queue.keep_cards();
    queue.update(&app);
    queue.keep().map_err(|e| for_user(&nexttodo_core::tr!("清除提醒"), &e))
}

/// `task`'s reminder, or the daily digest's, clicked: it no longer comes again.
pub fn opened(app: &AppHandle, task: Option<&str>) {
    let Some(task) = task else { return };
    let state = app.state::<Reminders>();
    state.queue.lock().expect("never poisoned").again.retain(|a| a.reminder.task.as_deref() != Some(task));
}

/// What is on the reminder card, for its page.
#[tauri::command]
pub fn reminder_cards(state: State<Reminders>) -> Vec<OnCard> {
    state.queue.lock().expect("never poisoned").cards.shown.clone()
}

/// The card's page has drawn it `height` high: placed so, it shows, ringing for one come since, unless it
/// is not to be in sight, or something full screen has the screen meanwhile, which it waits out.
#[tauri::command]
pub fn place_card(card: WebviewWindow, state: State<Reminders>, height: f64) {
    if let Err(e) = card::place(&card, height) {
        tracing::warn!("reminder card not placed: {e}");
    }
    let mut queue = state.queue.lock().expect("never poisoned");
    let held = queue.held;
    queue.held = queue.showing() && card::busy();
    if !queue.showing() || queue.held {
        // From now on the thread looks again every few seconds.
        if queue.held && !held {
            state.changed.notify_one();
        }
        return;
    }
    if let Err(e) = card::show(&card) {
        tracing::warn!("reminder card not shown: {e}");
    }
    if std::mem::take(&mut queue.ring) {
        card::ring();
    }
}

/// Closes the card: with ×, the reminders on it left to the tray; or once its page has nothing left to show.
#[tauri::command]
pub fn close_card(app: AppHandle, state: State<Reminders>) {
    let mut queue = state.queue.lock().expect("never poisoned");
    queue.away = true;
    queue.update(&app);
}

/// Brings the card back, from the tray: not ringing, nothing having come.
pub fn show_cards(app: &AppHandle) {
    let state = app.state::<Reminders>();
    let mut queue = state.queue.lock().expect("never poisoned");
    queue.away = false;
    queue.update(app);
}

/// Whether there are reminders on the card, and it is closed: a click on the tray icon brings it back.
pub fn cards_away(app: &AppHandle) -> bool {
    let state = app.state::<Reminders>();
    let queue = state.queue.lock().expect("never poisoned");
    !queue.cards.shown.is_empty() && queue.away
}

/// How many reminders on the card wait to be handled, for the tray; none until the page has said which of
/// those kept from before it still wants.
pub fn waiting(app: &AppHandle) -> usize {
    let state = app.state::<Reminders>();
    let queue = state.queue.lock().expect("never poisoned");
    if queue.handed { queue.cards.shown.len() } else { 0 }
}

/// Takes `task`'s reminder at `at` off the card, handled, and does `then` with it.
fn handle(app: &AppHandle, task: Option<&str>, at: i64, then: impl FnOnce(&mut Queue, Reminder)) {
    let state = app.state::<Reminders>();
    let mut queue = state.queue.lock().expect("never poisoned");
    // Gone meanwhile, as done elsewhere.
    let Some(r) = queue.handled(task, at) else { return };
    then(&mut queue, r);
    state.changed.notify_one();
    queue.keep_cards();
    queue.update(app);
}

/// “知道了”: the reminder has been seen.
#[tauri::command]
pub fn dismiss_card(app: AppHandle, task: Option<String>, at: i64) {
    handle(&app, task.as_deref(), at, |_, r| handled(&app, &r, None));
}

/// Tells the main window's page that `r`, a task's, was seen, or put off `until` then.
fn handled(app: &AppHandle, r: &Reminder, until: Option<i64>) {
    let Some(task) = &r.task else { return };
    if let Err(e) = app.emit_to("main", HANDLED, serde_json::json!({ "task": task, "at": r.at, "until": until })) {
        tracing::warn!("reminder handled on the card not told to the other devices: {e}");
    }
}

/// Marks the reminder's task done, by the main window's page, which has the data.
#[tauri::command]
pub fn complete_card(app: AppHandle, task: String, at: i64) {
    handle(&app, Some(&task), at, |_, r| {
        if let Err(e) = app.emit_to("main", COMPLETE, r) {
            tracing::warn!("task not marked done from the reminder card: {e}");
        }
    });
}

/// Puts the reminder off `until` (ms), in place of the task's put off before.
#[tauri::command]
pub fn snooze_card(app: AppHandle, task: String, at: i64, until: i64) {
    handle(&app, Some(&task), at, |queue, reminder| {
        handled(&app, &reminder, Some(until));
        queue.cards.snoozed.retain(|s| s.reminder.task.as_deref() != Some(&task));
        queue.cards.snoozed.push(Snoozed { reminder, until, listed: false });
    });
}

/// Opens the reminder's task in the main window, or 接下来 for a daily digest.
#[tauri::command]
pub fn open_card(app: AppHandle, task: Option<String>, at: i64) {
    handle(&app, task.as_deref(), at, |_, _| crate::open_main(app.clone(), page(task.as_deref())));
}

/// Takes the plugin's notification `key` scheduled as `made` off the card, and does `then` with it.
fn handle_notice(app: &AppHandle, key: &str, made: i64, then: impl FnOnce(Notice)) {
    let state = app.state::<Reminders>();
    let mut queue = state.queue.lock().expect("never poisoned");
    // Gone meanwhile, as cancelled by its plugin.
    let Some(n) = queue.notice_handled(key, made) else { return };
    then(n);
    queue.keep_cards();
    queue.update(app);
}

/// “知道了” on a plugin's notification: off the card, its plugin not told (docs/design/plugins/runtime.md).
#[tauri::command]
pub fn dismiss_notice(app: AppHandle, key: String, made: i64) {
    handle_notice(&app, &key, made, |_| {});
}

/// Opens the page of a plugin's notification in the main window, as a click on the notification does: the page
/// hands the click to the plugin's background.
#[tauri::command]
pub fn open_notice(app: AppHandle, key: String, made: i64) {
    handle_notice(&app, &key, made, |n| crate::open_main(app.clone(), n.open.trim_start_matches(PAGE_LINK).to_owned()));
}

/// The plugin's notification's button `action`, the how manyth, clicked: the main window's page hands it to the
/// plugin's background, the window not coming to the front.
#[tauri::command]
pub fn tap_notice(app: AppHandle, key: String, made: i64, action: usize) {
    handle_notice(&app, &key, made, |n| {
        let Some(a) = n.actions.get(action) else { return };
        if let Err(e) = app.emit_to("main", TAPPED, &a.open) {
            tracing::warn!("button of a plugin's notification not handed to its background: {e}");
        }
    });
}

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).expect("after 1970").as_millis() as i64
}

/// Takes back the reminders kept from before, which the web app's first handover is checked against: so
/// before any window is made, whose page may hand them over at once. And those on the card, which show
/// once it has.
pub fn load(app: &AppHandle) {
    let state = app.state::<Reminders>();
    let mut queue = state.queue.lock().expect("never poisoned");
    match app.path().app_data_dir() {
        Ok(dir) => {
            let (file, notices, cards) = (dir.join("reminders.json"), dir.join("notices.json"), dir.join("cards.json"));
            queue.list = kept_before(&file);
            queue.notices = kept_before(&notices);
            queue.cards = kept_before(&cards);
            queue.file = Some(file);
            queue.notices_file = Some(notices);
            queue.cards_file = Some(cards);
        }
        Err(e) => tracing::warn!("reminders not kept, no data directory: {e}"),
    }
}

/// Shows each reminder when its time comes, once the web app has handed them over: of those kept from
/// before, the ones it still wants.
pub fn start(app: AppHandle) {
    // Local mode is switched on or off as the app restarts.
    let fresh_wait = if matches!(crate::local::local_mode(app.clone()), Ok(true)) { FRESH_WAIT_LOCAL } else { FRESH_WAIT };
    std::thread::spawn(move || {
        let state = app.state::<Reminders>();
        let mut queue = state.changed.wait_while(state.queue.lock().expect("never poisoned"), |q| !q.handed).expect("never poisoned");
        loop {
            // Something full screen may have left it.
            if queue.held {
                queue.update(&app);
            }
            let now = now_ms();
            let due = |at: i64| at <= now && at > now - CATCH_UP_MS;
            if queue.list.iter().any(|r| due(r.at))
                || queue.again.iter().any(|a| due(a.at))
                || queue.cards.snoozed.iter().any(|s| due(s.until))
            {
                queue.asked += 1;
                let asked = queue.asked;
                // Handovers meanwhile may be of the page's copy before it caught up.
                if app.emit_to("main", FRESH, asked).is_ok() {
                    queue = state.changed.wait_timeout_while(queue, fresh_wait, |q| q.answered < asked).expect("never poisoned").0;
                }
            }
            let now = now_ms();
            let (due, rest): (Vec<_>, Vec<_>) = queue.list.drain(..).partition(|r| r.at <= now);
            queue.list = rest;
            let (noticed, rest): (Vec<_>, Vec<_>) = queue.notices.list.drain(..).partition(|n| n.at <= now);
            queue.notices.list = rest;
            queue.looked = now;
            if !(due.is_empty() && noticed.is_empty())
                && let Err(e) = queue.keep()
            {
                tracing::warn!("reminders shown not kept: {e}");
            }
            // Not those missed long ago, as while the computer slept for days.
            let due: Vec<_> = due.into_iter().filter(|r| r.at > now - CATCH_UP_MS).collect();
            // Of the daily digests come due while the computer slept, the last: the others are of days gone.
            let digest = due.iter().filter(|r| r.task.is_none()).map(|r| r.at).max();
            let due: Vec<_> = due.into_iter().filter(|r| r.task.is_some() || Some(r.at) == digest).collect();
            // Once, should several times have gone by while the computer slept; not missed long ago, as the
            // reminders are not.
            let (again, rest): (Vec<_>, Vec<_>) = std::mem::take(&mut queue.again).into_iter().partition(|a| a.at <= now);
            queue.again = rest;
            let again: Vec<_> = again.into_iter().filter(|a| a.at > now - CATCH_UP_MS).collect();
            let (snoozed, rest): (Vec<_>, Vec<_>) = std::mem::take(&mut queue.cards.snoozed).into_iter().partition(|s| s.until <= now);
            queue.cards.snoozed = rest;
            let came = !due.is_empty() || !again.is_empty() || !snoozed.is_empty();
            // The oldest first, for a task's reminder come anew to take the place of its own put off or come
            // again, should they come at once. Come again, a reminder put off comes again as one come anew does.
            for s in snoozed {
                remind(&app, &mut queue, &s.reminder);
                queue.shown(&s.reminder, 0, now);
            }
            for a in again {
                remind(&app, &mut queue, &a.reminder);
                queue.shown(&a.reminder, a.n, now);
            }
            for r in due {
                remind(&app, &mut queue, &r);
                if r.task.is_some() {
                    queue.shown(&r, 0, now);
                }
            }
            let mut carded = false;
            for n in noticed.iter().filter(|n| n.at > now - CATCH_UP_MS) {
                if queue.notice_on_card(n) {
                    carded = true;
                } else if let Err(e) = notify_notice(&app, n) {
                    tracing::warn!("plugin's notification not shown: {e}");
                }
            }
            if came || carded {
                queue.keep_cards();
                queue.update(&app);
            }
            // Linux's page never asks: its windows can't come to the front by themselves (`can.notifyWindow`).
            #[cfg(not(target_os = "linux"))]
            if let Some(page) = window_page(&noticed, now) {
                crate::bring_main(&app, page.trim_start_matches(PAGE_LINK).to_owned());
            }
            let next = queue
                .list
                .iter()
                .map(|r| r.at)
                .chain(queue.notices.list.iter().map(|n| n.at))
                .chain(queue.again.iter().map(|a| a.at))
                .chain(queue.cards.snoozed.iter().map(|s| s.until))
                .min();
            let most = if queue.held { LOOK_HELD } else { LOOK_AGAIN };
            let wait = next.map_or(most, |at| most.min(Duration::from_millis((at - now) as u64)));
            queue = state.changed.wait_timeout(queue, wait).expect("never poisoned").0;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn reminder(task: &str, at: i64) -> Reminder {
        Reminder {
            title: task.into(),
            body: String::new(),
            note: None,
            at,
            task: Some(task.into()),
            until: None,
            card: serde_json::Map::new(),
        }
    }

    fn tasks(list: Vec<Reminder>) -> Vec<String> {
        list.into_iter().filter_map(|r| r.task).collect()
    }

    #[test]
    fn keeps_what_is_to_come_and_what_was_scheduled_and_missed() {
        let list = [reminder("missed", 150), reminder("moved", 150)];
        let handed = vec![
            reminder("shown", 50),
            reminder("missed", 150),
            reminder("moved", 160),
            reminder("set-past", 150),
            reminder("to-come", 300),
        ];
        assert_eq!(tasks(kept(&list, handed, 100, 200)), ["missed", "to-come"]);
    }

    fn notice(key: &str, at: i64, made: i64) -> Notice {
        Notice {
            key: key.into(),
            at,
            made,
            title: key.into(),
            body: String::new(),
            from: None,
            open: String::new(),
            actions: Vec::new(),
            card: None,
            window: None,
        }
    }

    #[cfg(not(target_os = "linux"))]
    #[test]
    fn the_main_window_opens_on_the_page_of_the_latest_notice_asking_to_but_not_for_one_come_late() {
        let asking = |key: &str, at: i64| Notice { window: Some(format!("{PAGE_LINK}/plugins/{key}")), ..notice(key, at, 1) };
        let now = 10 * WINDOW_LATE_MS;
        let noticed = [asking("a", now - 2000), asking("b", now - 1000), notice("c", now, 1)];
        assert_eq!(window_page(&noticed, now), Some("nexttodo://page/plugins/b"));
        assert_eq!(window_page(&[asking("slept", now - WINDOW_LATE_MS), notice("c", now, 1)], now), None);
    }

    #[test]
    fn keeps_the_plugins_to_come_missed_and_scheduled_for_now_since_but_not_those_taken_away_meanwhile() {
        let before = Notices { list: vec![notice("missed", 150, 10), notice("moved", 150, 10)], made: 20 };
        let handed = vec![
            notice("missed", 150, 10),
            notice("moved", 160, 11),
            notice("off-and-back", 150, 20),
            notice("now", 190, 21),
            notice("to-come", 300, 12),
        ];
        let kept = kept_notices(&before, handed, 100, 200);
        assert_eq!(kept.iter().map(|n| n.key.as_str()).collect::<Vec<_>>(), ["missed", "now", "to-come"]);
    }

    #[test]
    fn keeps_what_was_missed_only_for_a_while() {
        let day = 24 * 3600 * 1000;
        let now = 10 * day;
        let list = [reminder("days-ago", now - 4 * day), reminder("yesterday", now - day)];
        // Started again: nothing looked since then.
        let handed = vec![reminder("days-ago", now - 4 * day), reminder("yesterday", now - day)];
        assert_eq!(tasks(kept(&list, handed, 0, now)), ["yesterday"]);
    }

    #[test]
    fn handed_again_before_shown_keeps_what_was_missed_while_wanted() {
        let now = 1_000_000;
        let list = [reminder("missed", now - 100)];
        let again = kept(&list, vec![reminder("missed", now - 100)], 0, now);
        assert_eq!(tasks(kept(&again, vec![reminder("missed", now - 100)], 0, now + 10)), ["missed"]);
        assert!(kept(&again, Vec::new(), 0, now + 10).is_empty());
    }

    #[test]
    fn a_reminder_comes_again_five_times_at_most_and_only_its_tasks_last() {
        let mut queue = Queue { every: Some(5), ..Queue::default() };
        queue.shown(&reminder("a", 100), 0, 1000);
        queue.shown(&reminder("a", 200), 0, 2000);
        assert_eq!(queue.again.iter().map(|a| (a.reminder.at, a.at, a.n)).collect::<Vec<_>>(), [(200, 2000 + 300_000, 1)]);
        for n in 1..5 {
            queue.shown(&reminder("a", 200), n, 3000);
        }
        assert_eq!(queue.again[0].n, 5);
        queue.shown(&reminder("a", 200), 5, 4000);
        assert!(queue.again.is_empty());
    }

    #[test]
    fn coming_again_goes_on_as_handed_over_but_stops_for_another_interval() {
        let mut queue = Queue { every: Some(5), ..Queue::default() };
        queue.shown(&reminder("a", 100), 0, 1000);
        queue.shown(&reminder("b", 100), 0, 1000);
        queue.hand(vec![reminder("a", 100)], Some(5), false, 2000);
        assert_eq!(queue.again.iter().map(|a| a.reminder.task.as_deref()).collect::<Vec<_>>(), [Some("a")]);
        queue.hand(vec![reminder("a", 100)], Some(10), false, 3000);
        assert!(queue.again.is_empty());
    }

    #[test]
    fn clock_gone_back_keeps_only_what_is_to_come() {
        let list = [reminder("a", 150)];
        assert_eq!(tasks(kept(&list, vec![reminder("a", 150), reminder("b", 250)], 300, 200)), ["b"]);
    }

    /// A queue showing on the card, as the page has it.
    fn on_card() -> Queue {
        Queue { card: true, ..Queue::default() }
    }

    fn digest(at: i64) -> Reminder {
        Reminder { task: None, ..reminder("digest", at) }
    }

    fn shown(queue: &Queue) -> Vec<(Option<&str>, i64)> {
        queue.cards.shown.iter().filter_map(OnCard::reminder).map(|r| (r.task.as_deref(), r.at)).collect()
    }

    #[test]
    fn the_card_has_a_tasks_latest_reminder_and_the_latest_digest_in_the_order_they_came() {
        let mut queue = on_card();
        for r in [reminder("a", 100), digest(150), reminder("b", 200), reminder("a", 300), digest(400)] {
            assert!(queue.on_card(&r));
        }
        assert_eq!(shown(&queue), [(Some("a"), 300), (None, 400), (Some("b"), 200)]);
        // Notifications here, it is for one.
        assert!(!Queue::default().on_card(&reminder("a", 100)));
    }

    #[test]
    fn the_card_goes_on_as_handed_over_and_without_what_is_done_or_moved() {
        let mut queue = on_card();
        for r in [reminder("kept", 100), reminder("done", 100), reminder("moved", 100), digest(100)] {
            queue.on_card(&r);
        }
        queue.cards.snoozed = vec![
            Snoozed { reminder: reminder("put-off", 100), until: 500, listed: false },
            Snoozed { reminder: reminder("deleted", 100), until: 500, listed: false },
        ];
        let renamed = Reminder { title: "renamed".into(), ..reminder("kept", 100) };
        let handed = vec![renamed, reminder("moved", 200), digest(100), reminder("put-off", 100)];
        queue.hand(handed.clone(), None, true, 300);
        assert_eq!(shown(&queue), [(Some("kept"), 100), (None, 100)]);
        assert_eq!(queue.cards.shown[0].reminder().map(|r| r.title.as_str()), Some("renamed"));
        assert_eq!(queue.cards.snoozed.iter().map(|s| (s.reminder.task.as_deref(), s.until)).collect::<Vec<_>>(), [(Some("put-off"), 500)]);
        // Turned off, the card shows nothing; what is put off still comes, as a notification.
        queue.hand(handed, None, false, 300);
        assert!(queue.cards.shown.is_empty());
        assert_eq!(queue.cards.snoozed.len(), 1);
    }

    #[test]
    fn handled_it_leaves_the_card_and_comes_no_more_again() {
        let mut queue = Queue { every: Some(5), ..on_card() };
        for r in [reminder("a", 100), reminder("b", 100)] {
            queue.on_card(&r);
            queue.shown(&r, 0, 1000);
        }
        assert!(queue.handled(Some("a"), 200).is_none());
        assert_eq!(queue.handled(Some("a"), 100).map(|r| r.at), Some(100));
        assert_eq!(shown(&queue), [(Some("b"), 100)]);
        assert_eq!(queue.again.iter().map(|a| a.reminder.task.as_deref()).collect::<Vec<_>>(), [Some("b")]);
    }

    #[test]
    fn a_tasks_reminder_come_takes_the_place_of_its_put_off_one() {
        let mut queue = on_card();
        queue.cards.snoozed = vec![
            Snoozed { reminder: reminder("a", 100), until: 500, listed: false },
            Snoozed { reminder: reminder("b", 100), until: 500, listed: false },
        ];
        queue.on_card(&reminder("a", 300));
        assert_eq!(queue.cards.snoozed.iter().map(|s| s.reminder.task.as_deref()).collect::<Vec<_>>(), [Some("b")]);
    }

    #[test]
    fn put_off_elsewhere_it_leaves_the_card_and_comes_then_but_not_once_that_has_gone_by() {
        let mut queue = Queue { every: Some(5), ..on_card() };
        for r in [reminder("a", 100), reminder("b", 100)] {
            queue.on_card(&r);
            queue.shown(&r, 0, 1000);
        }
        queue.cards.snoozed = vec![Snoozed { reminder: reminder("a", 100), until: 3000, listed: false }];
        let put_off = Reminder { until: Some(5000), ..reminder("a", 100) };
        queue.hand(vec![put_off.clone(), reminder("b", 100)], Some(5), true, 2000);
        assert_eq!(shown(&queue), [(Some("b"), 100)]);
        assert_eq!(queue.again.iter().map(|a| a.reminder.task.as_deref()).collect::<Vec<_>>(), [Some("b")]);
        assert_eq!(queue.cards.snoozed.iter().map(|s| (s.reminder.task.as_deref(), s.until)).collect::<Vec<_>>(), [(Some("a"), 5000)]);
        // Come since, and on the card again: a list still saying so leaves it there.
        queue.cards.snoozed.clear();
        queue.on_card(&reminder("a", 100));
        queue.hand(vec![put_off, reminder("b", 100)], Some(5), true, 6000);
        assert_eq!(shown(&queue), [(Some("b"), 100), (Some("a"), 100)]);
        assert!(queue.cards.snoozed.is_empty());
        // Missed here, and put off elsewhere till a time gone by as well: missed all the same.
        let mut asleep = Queue::default();
        asleep.hand(vec![reminder("a", 100)], None, false, 50);
        asleep.hand(vec![Reminder { until: Some(5000), ..reminder("a", 100) }], None, false, 6000);
        assert_eq!(tasks(asleep.list), ["a"]);
    }

    fn snoozed(queue: &Queue) -> Vec<(Option<&str>, i64)> {
        queue.cards.snoozed.iter().map(|s| (s.reminder.task.as_deref(), s.until)).collect()
    }

    #[test]
    fn taken_from_the_list_a_put_off_goes_as_the_list_does_and_one_put_off_here_stays() {
        let mut queue = on_card();
        let listed = |task, until| Snoozed { reminder: reminder(task, 100), until, listed: true };
        queue.cards.snoozed = vec![
            listed("revoked", 5000),
            listed("overtaken", 5000),
            listed("same", 3000),
            Snoozed { listed: false, ..listed("here", 5000) },
        ];
        let handed = vec![
            reminder("revoked", 100),
            Reminder { until: Some(3000), ..reminder("overtaken", 100) },
            Reminder { until: Some(3000), ..reminder("same", 100) },
            Reminder { until: Some(3000), ..reminder("here", 100) },
        ];
        queue.hand(handed, None, true, 4000);
        assert_eq!(snoozed(&queue), [(Some("same"), 3000), (Some("here"), 5000)]);
        // Said so by the page as it sends it, then taken back, as by an older server: put off here, it stays.
        let mut queue = on_card();
        queue.cards.snoozed = vec![Snoozed { reminder: reminder("a", 100), until: 5000, listed: false }];
        queue.hand(vec![Reminder { until: Some(5000), ..reminder("a", 100) }], None, true, 2000);
        queue.hand(vec![reminder("a", 100)], None, true, 2100);
        assert_eq!(snoozed(&queue), [(Some("a"), 5000)]);
    }

    #[test]
    fn a_later_reminder_put_off_elsewhere_while_asleep_takes_the_place_of_the_earlier_missed() {
        let mut queue = Queue { every: Some(5), ..on_card() };
        queue.hand(vec![reminder("a", 100), reminder("a", 200)], Some(5), true, 50);
        queue.hand(vec![reminder("a", 100), Reminder { until: Some(400), ..reminder("a", 200) }], Some(5), true, 220);
        assert!(queue.list.is_empty());
        assert_eq!(snoozed(&queue), [(Some("a"), 400)]);
        // Shown here already, the earlier leaves the card and comes no more again.
        let mut queue = Queue { every: Some(5), ..on_card() };
        queue.on_card(&reminder("a", 100));
        queue.shown(&reminder("a", 100), 0, 150);
        queue.hand(vec![reminder("a", 100), Reminder { until: Some(400), ..reminder("a", 200) }], Some(5), true, 220);
        assert!(queue.cards.shown.is_empty() && queue.again.is_empty());
    }

    /// What is on the card, in order: a reminder by its task, a digest as `digest`, a notice by its key and made.
    fn on(queue: &Queue) -> Vec<String> {
        let one = |c: &OnCard| match c {
            OnCard::Notice(n) => format!("{} {}", n.key, n.made),
            OnCard::Reminder(r) => r.task.clone().unwrap_or_else(|| "digest".into()),
        };
        queue.cards.shown.iter().map(one).collect()
    }

    #[test]
    fn a_plugins_notice_goes_on_the_card_in_place_of_its_own_unless_it_is_for_a_notification() {
        let mut queue = on_card();
        assert!(queue.notice_on_card(&notice("p a", 100, 1)));
        assert!(queue.on_card(&reminder("t", 150)));
        assert!(queue.notice_on_card(&notice("p a", 200, 2)));
        assert!(!queue.notice_on_card(&Notice { card: Some(false), ..notice("p b", 200, 3) }));
        assert_eq!(on(&queue), ["p a 2", "t"]);
        // Notifications here, it is one.
        assert!(!Queue::default().notice_on_card(&notice("p a", 100, 1)));
    }

    #[test]
    fn a_notice_on_the_card_goes_on_as_handed_over_and_leaves_it_cancelled_or_scheduled_anew() {
        let mut queue = on_card();
        for n in [notice("kept", 100, 1), notice("cancelled", 100, 2), notice("anew", 100, 3)] {
            queue.notice_on_card(&n);
        }
        queue.on_card(&reminder("t", 100));
        // Locked now, it says only whose it is.
        let hidden = Notice { title: "Plugin".into(), ..notice("kept", 100, 1) };
        queue.hand(vec![reminder("t", 100)], None, true, 300);
        queue.take_notices(Notices { list: vec![hidden, notice("anew", 400, 4)], made: 4 }, 300);
        assert_eq!(on(&queue), ["kept 1", "t"]);
        assert!(matches!(&queue.cards.shown[0], OnCard::Notice(n) if n.title == "Plugin"));
        // Handled, it leaves the card; the reminder stays.
        assert!(queue.notice_handled("kept", 2).is_none());
        assert_eq!(queue.notice_handled("kept", 1).map(|n| n.made), Some(1));
        assert_eq!(on(&queue), ["t"]);
        // Turned off, the card shows none of them.
        queue.notice_on_card(&notice("anew", 400, 4));
        queue.hand(vec![reminder("t", 100)], None, false, 500);
        assert!(queue.cards.shown.is_empty());
    }

    #[test]
    fn the_card_kept_reads_as_it_was_with_notices_and_without() {
        let before: Cards = serde_json::from_str(r#"{"shown":[{"title":"t","body":"","at":100,"task":"t","completable":true},{"title":"d","body":"","at":100,"task":null}],"snoozed":[]}"#)
            .expect("kept before notices came on the card");
        assert!(
            matches!(&before.shown[..], [OnCard::Reminder(t), OnCard::Reminder(d)] if t.task.as_deref() == Some("t") && t.card.contains_key("completable") && d.task.is_none())
        );
        let mut queue = on_card();
        queue.notice_on_card(&Notice {
            actions: vec![NoticeAction { title: "Go".into(), open: "nexttodo://page/x".into() }],
            ..notice("n", 100, 1)
        });
        queue.on_card(&digest(100));
        let kept: Cards = serde_json::from_str(&serde_json::to_string(&queue.cards).expect("written")).expect("read back");
        assert!(matches!(&kept.shown[..], [OnCard::Notice(n), OnCard::Reminder(d)] if n.actions.len() == 1 && d.task.is_none()));
    }
}
