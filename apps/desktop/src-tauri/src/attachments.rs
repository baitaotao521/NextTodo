//! Attachments' files, which the page hands over to open with the system's default app or to save
//! where the user picks (docs/desktop.md#附件). The request's body is the file; its attachment's id and
//! name are in the headers, the name URL-encoded.
//!
//! A task's attachment opened is watched: once what is in it has changed and stayed so a while, the page
//! is told, reads it and saves it back (docs/design/attachments.md#电脑上改了自动存回). Each account's are
//! apart, in a directory of its own, and what each is of kept beside its directory, so that what was not
//! saved back as the app ended is after it starts again.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use nexttodo_core::model::{AttachmentId, FileId, FileName, MediaType, TaskId};
use nexttodo_core::tr;
use nexttodo_server::error::for_user;
use percent_encoding::{NON_ALPHANUMERIC, percent_decode_str, utf8_percent_encode};
use serde::{Deserialize, Serialize};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

/// How often files opened are looked at, and how long one changed stays as it is to count as saved.
const LOOK_EVERY: Duration = Duration::from_secs(1);
const SETTLED: Duration = Duration::from_secs(2);
/// Files opened this long ago and not changed since go as the app starts.
const KEPT: Duration = Duration::from_secs(7 * 24 * 3600);

/// Where files go to be opened: the user's own. Not the system's temporary directory, which on Linux
/// all users share.
fn dir(app: &AppHandle) -> tauri::Result<PathBuf> {
    Ok(app.path().app_cache_dir()?.join("attachments"))
}

/// What a file is when looked at: changed when either is.
#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
struct Stat {
    size: u64,
    /// Milliseconds since 1970.
    modified: u64,
}

fn stat(path: &Path) -> std::io::Result<Stat> {
    let m = std::fs::metadata(path)?;
    Ok(Stat { size: m.len(), modified: millis(m.modified()?) })
}

fn millis(t: SystemTime) -> u64 {
    t.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

/// What a file opened from a task is of, as the page said, and as it was last written or saved back.
#[derive(Clone, Serialize, Deserialize)]
struct Opened {
    /// The file it was written as or last saved back as, which the attachment it goes back into has.
    file: FileId,
    task: TaskId,
    /// The attachment's name as it was opened.
    name: FileName,
    #[serde(rename = "type")]
    media_type: MediaType,
    stat: Stat,
    /// When it was last opened, in milliseconds since 1970.
    opened: u64,
    /// Saved back as it changes: no longer once that failed, what is in it kept here till the user has
    /// done with it.
    watched: bool,
}

impl Opened {
    /// Whether what is in it, `now`, is not in the attachment: changed since, or not saved back.
    fn unsaved(&self, now: Stat) -> bool {
        !self.watched || now != self.stat
    }
}

/// A file opened, watched while the app runs.
struct Watch {
    opened: Opened,
    /// What it was when last seen changed, and since when.
    seen: Option<(Stat, Instant)>,
    /// What the page was told it is now, not to be told again.
    told: Option<Stat>,
    /// What it was as the page read it.
    read: Option<Stat>,
}

/// The account, and where it is, whose page saves a file back: `accountKey` in apps/web/src/accounts.ts.
type Account = String;

/// The files opened, by whose and which attachment's each is.
#[derive(Default)]
pub struct Watching(Mutex<HashMap<(Account, AttachmentId), Watch>>);

/// What the page is told of a file changed.
#[derive(Clone, Serialize)]
struct Changed {
    id: AttachmentId,
    account: String,
    file: FileId,
    task: TaskId,
    /// The attachment's name as it was opened.
    name: FileName,
    #[serde(rename = "type")]
    media_type: MediaType,
    size: u64,
}

/// The directory of an account's files.
fn of(dir: &Path, account: &str) -> PathBuf {
    dir.join(utf8_percent_encode(account, NON_ALPHANUMERIC).to_string())
}

fn record(dir: &Path, (account, id): &(Account, AttachmentId)) -> PathBuf {
    of(dir, account).join(format!("{id}.json"))
}

/// Where a file is opened: in its account's directory when watched, else among the others.
fn path(dir: &Path, id: AttachmentId, name: &FileName) -> PathBuf {
    dir.join(id.to_string()).join(name.on_disk())
}

fn watched_path(dir: &Path, (account, id): &(Account, AttachmentId), name: &FileName) -> PathBuf {
    path(&of(dir, account), *id, name)
}

/// The attachment a directory or a record is of, named by its id.
fn named(name: &std::ffi::OsStr) -> Option<AttachmentId> {
    let name = name.to_str()?;
    serde_json::from_value(name.strip_suffix(".json").unwrap_or(name).into()).ok()
}

/// Deletes what is in a directory but `kept`.
fn remove_but(dir: &Path, kept: impl Fn(&std::ffi::OsStr) -> bool) {
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        if kept(&entry.file_name()) {
            continue;
        }
        let _ = if entry.path().is_dir() { std::fs::remove_dir_all(entry.path()) } else { std::fs::remove_file(entry.path()) };
    }
}

/// Keeps what was opened of those opened before that are still of use, and deletes the rest: a file
/// with what was not saved back stays, to be; and starts looking at them.
pub fn start(app: &AppHandle) {
    // No home, no files.
    let Ok(dir) = dir(app) else { return };
    let mut kept = HashMap::new();
    let now = SystemTime::now();
    let long_ago = |ms: u64| now.duration_since(UNIX_EPOCH + Duration::from_millis(ms)).is_ok_and(|d| d > KEPT);
    let accounts = std::fs::read_dir(&dir).into_iter().flatten().flatten().filter(|e| e.path().is_dir() && named(&e.file_name()).is_none());
    for entry in accounts {
        let Some(account) = entry.file_name().to_str().and_then(|n| percent_decode_str(n).decode_utf8().ok()).map(|a| a.into_owned())
        else {
            continue;
        };
        let mine = entry.path();
        for record in std::fs::read_dir(&mine).into_iter().flatten().flatten() {
            let Some(id) = named(&record.file_name()).filter(|_| record.path().extension().is_some_and(|e| e == "json")) else { continue };
            let Some(o) = std::fs::read(record.path()).ok().and_then(|b| serde_json::from_slice::<Opened>(&b).ok()) else { continue };
            let Ok(now_is) = stat(&path(&mine, id, &o.name)) else { continue };
            if o.unsaved(now_is) || !long_ago(o.opened) || !long_ago(now_is.modified) {
                kept.insert((account.clone(), id), Watch { opened: o, seen: None, told: None, read: None });
            }
        }
        // The rest: long unopened. An app still having one open on Windows: next time.
        remove_but(&mine, |name| named(name).is_some_and(|id| kept.contains_key(&(account.clone(), id))));
        let _ = std::fs::remove_dir(&mine);
    }
    // And what was opened from an AI organizing request.
    remove_but(&dir, |name| named(name).is_none());
    *app.state::<Watching>().0.lock().unwrap() = kept;
    let app = app.clone();
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(LOOK_EVERY);
            look(&app, &dir);
        }
    });
}

/// Tells the page of each file watched changed since it was written or saved back, once it has stayed
/// as it is a while: the app writing it is done.
fn look(app: &AppHandle, dir: &Path) {
    let state = app.state::<Watching>();
    let mut watching = state.0.lock().unwrap();
    for (key, w) in watching.iter_mut().filter(|(_, w)| w.opened.watched) {
        // Gone a moment while the app saving it puts a new one in its place.
        let Ok(now) = stat(&watched_path(dir, key, &w.opened.name)) else { continue };
        if !w.settled(now, Instant::now()) {
            continue;
        }
        let o = &w.opened;
        let changed = Changed {
            id: key.1,
            account: key.0.clone(),
            file: o.file,
            task: o.task,
            name: o.name.clone(),
            media_type: o.media_type.clone(),
            size: now.size,
        };
        let _ = app.emit_to("main", "attachment-changed", changed);
    }
}

impl Watch {
    /// Whether the file, looked at `at` and found to be `now`, is to be told of: changed since it was
    /// written or saved back, as it was `SETTLED` before, and not told of so yet.
    fn settled(&mut self, now: Stat, at: Instant) -> bool {
        if now == self.opened.stat {
            self.seen = None;
            return false;
        }
        match self.seen {
            Some((seen, since)) if seen == now => {
                let due = at.duration_since(since) >= SETTLED && self.told != Some(now);
                if due {
                    self.told = Some(now);
                }
                due
            }
            _ => {
                self.seen = Some((now, at));
                false
            }
        }
    }
}

fn keep(dir: &Path, key: &(Account, AttachmentId), o: &Opened) -> std::io::Result<()> {
    std::fs::write(record(dir, key), serde_json::to_vec(o).expect("JSON"))
}

/// What a file opened from a task is of, as the page says it in `x-watch`.
#[derive(Deserialize)]
struct Of {
    account: Account,
    file: FileId,
    task: TaskId,
    #[serde(rename = "type")]
    media_type: MediaType,
}

/// The file in `request`, and the attachment's name.
fn file<'a>(request: &'a Request<'_>) -> Result<(AttachmentId, FileName, &'a [u8]), String> {
    let header =
        |name: &str| request.headers().get(name).and_then(|v| v.to_str().ok()).ok_or_else(|| tr!("缺少请求头 {{name}}", name = name));
    let id: AttachmentId = serde_json::from_value(header("x-id")?.into()).map_err(|e| e.to_string())?;
    let name = percent_decode_str(header("x-name")?).decode_utf8().map_err(|e| e.to_string())?;
    let name = FileName::try_from(name.into_owned())?;
    let InvokeBody::Raw(bytes) = request.body() else { return Err(tr!("请求体应为文件")) };
    Ok((id, name, bytes))
}

/// Opens the file with the system's default app for its kind; one of a task's watched from then on. One
/// opened before with changes not saved back is opened as it is: whether it is one that can't be.
#[tauri::command]
pub async fn open_attachment(app: AppHandle, watching: State<'_, Watching>, request: Request<'_>) -> Result<bool, String> {
    let failed = |e: &(dyn std::error::Error + 'static)| for_user(&tr!("打开附件"), e);
    let (id, name, bytes) = file(&request)?;
    let of: Option<Of> = match request.headers().get("x-watch") {
        Some(v) => Some(serde_json::from_slice(v.as_bytes()).map_err(|e| e.to_string())?),
        None => None,
    };
    let dir = dir(&app).map_err(|e| failed(&e))?;
    let (path, left) = match of {
        None => {
            let to = path(&dir, id, &name);
            write(&to, bytes).map_err(|e| failed(&e))?;
            (to, false)
        }
        Some(Of { account, file, task, media_type }) => {
            let key = (account, id);
            let mut watching = watching.0.lock().unwrap();
            let unsaved = watching
                .get(&key)
                .map(|w| watched_path(&dir, &key, &w.opened.name))
                .filter(|at| stat(at).is_ok_and(|s| watching[&key].opened.unsaved(s)));
            match unsaved {
                Some(at) => (at, !watching[&key].opened.watched),
                None => {
                    let to = watched_path(&dir, &key, &name);
                    write(&to, bytes).map_err(|e| failed(&e))?;
                    let stat = stat(&to).map_err(|e| failed(&e))?;
                    let opened = Opened { file, task, name, media_type, stat, opened: millis(SystemTime::now()), watched: true };
                    keep(&dir, &key, &opened).map_err(|e| failed(&e))?;
                    watching.insert(key, Watch { opened, seen: None, told: None, read: None });
                    (to, false)
                }
            }
        }
    };
    tauri::async_runtime::spawn_blocking(move || open::that(path))
        .await
        .map_err(|e| failed(&e))?
        .map_err(|_| tr!("无可打开此类文件的应用"))?;
    Ok(left)
}

/// What is in file `id` of `account` opened, now: noted as what is saved back.
#[tauri::command]
pub async fn read_opened(app: AppHandle, watching: State<'_, Watching>, account: Account, id: AttachmentId) -> Result<Response, String> {
    let failed = |e: &(dyn std::error::Error + 'static)| for_user(&tr!("读取修改过的附件"), e);
    let dir = dir(&app).map_err(|e| failed(&e))?;
    let key = (account, id);
    let mut watching = watching.0.lock().unwrap();
    let w = watching.get_mut(&key).ok_or_else(|| tr!("附件不在这台电脑上打开"))?;
    let path = watched_path(&dir, &key, &w.opened.name);
    // Before reading: changed meanwhile, it is looked at again.
    w.read = Some(stat(&path).map_err(|e| failed(&e))?);
    Ok(Response::new(std::fs::read(&path).map_err(|e| failed(&e))?))
}

/// File `id` of `account` opened, as it was read, is saved back as `file`: what is changed next goes in
/// its place.
#[tauri::command]
pub fn saved_back(app: AppHandle, watching: State<'_, Watching>, account: Account, id: AttachmentId, file: FileId) -> Result<(), String> {
    let dir = dir(&app).map_err(|e| e.to_string())?;
    let key = (account, id);
    let mut watching = watching.0.lock().unwrap();
    let w = watching.get_mut(&key).ok_or_else(|| tr!("附件不在这台电脑上打开"))?;
    let read = w.read.take().ok_or_else(|| tr!("附件尚未读取"))?;
    w.opened = Opened { file, stat: read, ..w.opened.clone() };
    w.told = None;
    keep(&dir, &key, &w.opened).map_err(|e| for_user(&tr!("保存附件的改动"), &e))
}

/// The file opened of `account` last saved back as `file`, or written as it, if any.
#[derive(Serialize)]
pub struct Stopped {
    id: AttachmentId,
    name: FileName,
}

/// The file of `account` opened that is to go into `file`'s place is not saved back: what is in it stays
/// here, for the user to keep elsewhere.
#[tauri::command]
pub fn stop_saving_back(app: AppHandle, watching: State<'_, Watching>, account: Account, file: FileId) -> Result<Option<Stopped>, String> {
    let dir = dir(&app).map_err(|e| e.to_string())?;
    let mut watching = watching.0.lock().unwrap();
    let Some((key, w)) = watching.iter_mut().find(|((a, _), w)| *a == account && w.opened.file == file) else { return Ok(None) };
    w.opened.watched = false;
    keep(&dir, key, &w.opened).map_err(|e| for_user(&tr!("保存附件的改动"), &e))?;
    Ok(Some(Stopped { id: key.1, name: w.opened.name.clone() }))
}

/// Shows file `id` of `account` opened selected in the file manager, for the user to save it elsewhere.
#[tauri::command]
pub async fn reveal_opened(app: AppHandle, watching: State<'_, Watching>, account: Account, id: AttachmentId) -> Result<(), String> {
    let dir = dir(&app).map_err(|e| e.to_string())?;
    let key = (account, id);
    let path = {
        let watching = watching.0.lock().unwrap();
        watched_path(&dir, &key, &watching.get(&key).ok_or_else(|| tr!("附件不在这台电脑上打开"))?.opened.name)
    };
    tauri::async_runtime::spawn_blocking(move || crate::reveal::show(&path))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| for_user(&tr!("在文件管理器中显示"), &e))
}

/// The page is ready to hear of files changed: of those it was told of, again, a page before it having
/// gone without saving them back.
#[tauri::command]
pub fn listening_for_opened(watching: State<'_, Watching>) {
    for w in watching.0.lock().unwrap().values_mut() {
        w.told = None;
    }
}

fn write(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut dirs = std::fs::DirBuilder::new();
    dirs.recursive(true);
    // Only the user may look in.
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut dirs, 0o700);
    dirs.create(path.parent().expect("in the attachment's directory"))?;
    std::fs::write(path, bytes)
}

/// Asks where to save the file, offering its name, over the window asking, and writes it there. Where
/// it went; nothing when the user cancelled.
#[tauri::command]
pub async fn save_attachment(window: WebviewWindow, request: Request<'_>) -> Result<Option<String>, String> {
    let (_, name, bytes) = file(&request)?;
    let dialog = window.dialog().file().set_file_name(name.on_disk()).set_parent(&window);
    let chosen =
        tauri::async_runtime::spawn_blocking(move || dialog.blocking_save_file()).await.map_err(|e| for_user(&tr!("选择保存位置"), &e))?;
    let Some(to) = chosen.map(|f| f.into_path()).transpose().map_err(|e| for_user(&tr!("选择保存位置"), &e))? else {
        return Ok(None);
    };
    std::fs::write(&to, bytes).map_err(|e| for_user(&tr!("保存附件"), &e))?;
    Ok(Some(to.display().to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_change_is_told_of_once_it_has_settled_and_once_only() {
        let at = |size, modified| Stat { size, modified };
        let id = |n: u8| serde_json::from_value::<AttachmentId>(format!("019b0000-0000-7000-8000-00000000000{n}").into()).unwrap();
        let opened = Opened {
            file: serde_json::from_value(serde_json::json!(id(1))).unwrap(),
            task: serde_json::from_value(serde_json::json!(id(2))).unwrap(),
            name: FileName::try_from("报价.xlsx".to_owned()).unwrap(),
            media_type: MediaType::try_from("application/octet-stream".to_owned()).unwrap(),
            stat: at(2, 1),
            opened: 0,
            watched: true,
        };
        let mut w = Watch { opened, seen: None, told: None, read: None };
        let t = Instant::now();
        let s = Duration::from_secs;
        assert!(!w.settled(at(2, 1), t), "as written");
        assert!(!w.settled(at(3, 2), t));
        assert!(!w.settled(at(3, 2), t + s(1)), "still being written, maybe");
        assert!(!w.settled(at(4, 3), t + s(2)), "changed again: seen anew");
        assert!(w.settled(at(4, 3), t + s(4)));
        assert!(!w.settled(at(4, 3), t + s(5)), "told once");
        // Saved back as it was read: nothing more, till it changes again.
        (w.opened.stat, w.told) = (at(4, 3), None);
        assert!(!w.settled(at(4, 3), t + s(6)));
        assert!(!w.settled(at(5, 4), t + s(7)));
        assert!(w.settled(at(5, 4), t + s(9)));
    }
}
