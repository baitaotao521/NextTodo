//! The server's daily snapshots of its database, as its administrator sees them, and uploading them with
//! the attachments' files they leave out to a drive (docs/deploy.md#备份和恢复).

use std::collections::HashSet;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use axum::extract::State;
use axum::http::StatusCode;
use nexttodo_core::model::Language;
use nexttodo_core::{i18n, tr};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::auth::Auth;
use crate::drive::remote::{Failed, Remote};
use crate::drive::setup::{Config, View};
use crate::error::{ApiError, Json};
use crate::{AppState, db};

/// The database, where its daily snapshots go, and whether they are being uploaded.
#[derive(Clone)]
pub struct Daily {
    pub db: PathBuf,
    pub dir: PathBuf,
    uploading: Arc<AtomicBool>,
}

impl Daily {
    pub fn new(db: PathBuf, dir: PathBuf) -> Self {
        Daily { db, dir, uploading: Arc::default() }
    }
}

/// How many daily snapshots are kept here.
const KEPT: usize = 7;

/// How many snapshots a drive may keep.
const KEEPS: [usize; 3] = [7, 30, 90];

/// Uploading to a drive, as the administrator set it, and how it last went.
#[derive(Clone, Serialize, Deserialize)]
struct Upload {
    drive: Config,
    keep: usize,
    /// The administrator's who turned it on.
    language: Language,
    /// When an upload last went through, in milliseconds.
    uploaded: Option<i64>,
    /// Why the one after failed.
    failed: Option<String>,
}

#[derive(Serialize, TS)]
#[ts(export)]
pub struct Snapshots {
    /// The directory they are in, as the server sees it.
    pub dir: String,
    /// The directory of the attachments' files.
    pub files: String,
    /// How many are kept, one a day.
    pub kept: usize,
    /// When the newest was taken, in milliseconds; none before the first.
    pub last: Option<i64>,
    /// Uploading them to a drive, when it is on.
    pub upload: Option<UploadShown>,
}

/// Uploading to a drive, its password or key left out.
#[derive(Serialize, TS)]
#[ts(export)]
pub struct UploadShown {
    pub drive: View,
    /// How many snapshots the drive keeps.
    pub keep: usize,
    /// When an upload last went through, in milliseconds.
    pub uploaded: Option<i64>,
    /// Why the one after failed.
    pub failed: Option<String>,
    pub uploading: bool,
}

#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct UploadTo {
    drive: Config,
}

#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct UploadKeep {
    keep: usize,
}

fn kept(c: &Connection) -> rusqlite::Result<Option<Upload>> {
    let upload: Option<String> = c.query_row("SELECT backup FROM server_settings", [], |r| r.get(0))?;
    Ok(upload.map(|u| serde_json::from_str(&u).expect("written by this module")))
}

fn keep(c: &Connection, upload: Option<&Upload>) -> rusqlite::Result<()> {
    c.execute("UPDATE server_settings SET backup = ?1", [upload.map(|u| serde_json::to_string(u).expect("plain data"))])?;
    Ok(())
}

/// Snapshots the database, and on a server uploads the snapshot. A failure is logged and tried again the
/// next day.
pub(crate) async fn take(st: &AppState, daily: &Daily) {
    let (db, dir, now) = (daily.db.clone(), daily.dir.clone(), st.clock.now());
    match crate::spawn_blocking(move || db::snapshot(&db, &dir, now, KEPT)).await.expect("snapshot task panicked") {
        Ok(path) => {
            tracing::info!(path = %path.display(), "snapshot written");
            if st.local.is_none() {
                upload(st, daily, Some(path));
            }
        }
        Err(e) => tracing::error!("snapshot failed: {e:#}"),
    }
}

/// Only the administrator, and from a device signed in: it is the server's, not the user's data. Where
/// the server takes no daily snapshots, there is nothing to see.
fn daily<'a>(st: &'a AppState, auth: &Auth) -> Result<&'a Daily, ApiError> {
    auth.require_device()?;
    if !auth.is_admin {
        return Err(ApiError::forbidden(tr!("仅管理员可管理服务器的备份")));
    }
    st.snapshots.as_ref().ok_or_else(|| ApiError::not_found(tr!("这台服务器暂无每日快照")))
}

/// As `daily`, on a server: local mode's data is on the device it is backed up with.
fn uploads<'a>(st: &'a AppState, auth: &Auth) -> Result<&'a Daily, ApiError> {
    let daily = daily(st, auth)?;
    if st.local.is_some() {
        return Err(ApiError::not_found(tr!("本机模式不上传到网盘")));
    }
    Ok(daily)
}

async fn shown(st: &AppState, daily: &Daily) -> Result<Snapshots, ApiError> {
    let dir = daily.dir.clone();
    let last = crate::spawn_blocking(move || db::last_snapshot(&dir)).await.expect("reading the snapshots panicked")?;
    let upload = st.db.call(|c| Ok(kept(c)?)).await?.map(|u| UploadShown {
        drive: u.drive.view(),
        keep: u.keep,
        uploaded: u.uploaded,
        failed: u.failed,
        uploading: daily.uploading.load(Ordering::SeqCst),
    });
    Ok(Snapshots { dir: daily.dir.display().to_string(), files: st.files.dir().display().to_string(), kept: KEPT, last, upload })
}

pub async fn get(State(st): State<AppState>, auth: Auth) -> Result<Json<Snapshots>, ApiError> {
    let daily = daily(&st, &auth)?;
    shown(&st, daily).await.map(Json)
}

/// Uploads to `drive` from now on, once it is found fit, and now.
pub async fn put_upload(State(st): State<AppState>, auth: Auth, Json(to): Json<UploadTo>) -> Result<Json<Snapshots>, ApiError> {
    let daily = uploads(&st, &auth)?;
    let remote = to.drive.remote()?;
    crate::spawn_blocking(move || probe(&*remote)).await.expect("trying the drive panicked")?;
    let language = i18n::speaking();
    st.db
        .call(move |c| {
            let tx = c.transaction()?;
            let keep_ = kept(&tx)?.map_or(30, |u| u.keep);
            keep(&tx, Some(&Upload { drive: to.drive, keep: keep_, language, uploaded: None, failed: None }))?;
            tx.commit()?;
            Ok(())
        })
        .await?;
    upload(&st, daily, None);
    shown(&st, daily).await.map(Json)
}

pub async fn patch_upload(
    State(st): State<AppState>,
    auth: Auth,
    Json(UploadKeep { keep: n }): Json<UploadKeep>,
) -> Result<Json<Snapshots>, ApiError> {
    let daily = uploads(&st, &auth)?;
    if !KEEPS.contains(&n) {
        return Err(ApiError::invalid(tr!("保留的份数只能是 7、30 或 90"), Some("keep".into())));
    }
    st.db
        .call(move |c| {
            let tx = c.transaction()?;
            let Some(upload) = kept(&tx)? else { return Err(not_on()) };
            keep(&tx, Some(&Upload { keep: n, ..upload }))?;
            tx.commit()?;
            Ok(())
        })
        .await?;
    shown(&st, daily).await.map(Json)
}

/// Uploads a copy of the database made now.
pub async fn post_upload(State(st): State<AppState>, auth: Auth) -> Result<StatusCode, ApiError> {
    let daily = uploads(&st, &auth)?;
    if st.db.call(|c| Ok(kept(c)?)).await?.is_none() {
        return Err(not_on());
    }
    upload(&st, daily, None);
    Ok(StatusCode::ACCEPTED)
}

/// No more uploads; what the drive has stays.
pub async fn delete_upload(State(st): State<AppState>, auth: Auth) -> Result<StatusCode, ApiError> {
    uploads(&st, &auth)?;
    st.db.call(|c| Ok(keep(c, None)?)).await?;
    Ok(StatusCode::NO_CONTENT)
}

fn not_on() -> ApiError {
    ApiError::not_found(tr!("未开启上传到网盘"))
}

/// Checks that `r` can be uploaded to: its folder there or made, holding nothing but what uploading
/// puts there, as files it doesn't know of are deleted.
fn probe(r: &dyn Remote) -> Result<(), ApiError> {
    let failed = |f: Failed| ApiError::unavailable(f.message());
    r.mkdir("").map_err(failed)?;
    if r.list("").map_err(failed)?.iter().any(|name| !DIRS.contains(&name.as_str())) {
        return Err(ApiError::invalid(tr!("该文件夹中有其他文件，请更换为空文件夹或新的文件夹名"), Some("folder".into())));
    }
    Ok(())
}

/// Uploads, in the background unless one is under way, to the drive set if any: the snapshot at
/// `snapshot`, or without one a copy of the database made now. When the drive was changed meanwhile, it
/// uploads again, to that one.
pub(crate) fn upload(st: &AppState, daily: &Daily, snapshot: Option<PathBuf>) {
    if daily.uploading.swap(true, Ordering::SeqCst) {
        return tracing::info!("an upload is under way: not another");
    }
    let (st, daily) = (st.clone(), daily.clone());
    crate::spawn(async move {
        let mut snapshot = snapshot;
        let mut running = Running(daily.uploading.clone());
        loop {
            let drive = match st.db.call(|c| Ok(kept(c)?)).await {
                Ok(Some(set)) => {
                    let drive = set.drive.clone();
                    // Why it failed, in the words of the administrator who turned it on.
                    i18n::answering(set.language, upload_to(&st, &daily, set, snapshot.take())).await;
                    Some(drive)
                }
                _ => None,
            };
            drop(running);
            // Turned on or set to another drive meanwhile, whose upload was turned away: to that one now,
            // unless an upload has started since, which goes there.
            let moved = matches!(st.db.call(|c| Ok(kept(c)?)).await, Ok(Some(now)) if Some(&now.drive) != drive.as_ref());
            if !moved || daily.uploading.swap(true, Ordering::SeqCst) {
                return;
            }
            running = Running(daily.uploading.clone());
        }
    });
}

/// The flag of an upload under way, lowered as it ends, even should it panic.
struct Running(Arc<AtomicBool>);

impl Drop for Running {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

/// Uploads to the drive `set`, as `upload`, and notes how it went for the administrator, unless the drive
/// is no longer the one set.
async fn upload_to(st: &AppState, daily: &Daily, set: Upload, snapshot: Option<PathBuf>) {
    let (drive, keep_, db, files, now) = (set.drive.clone(), set.keep, daily.db.clone(), st.files.clone(), st.clock.now());
    let went = crate::spawn_blocking(move || -> Result<(), String> {
        let remote = drive.remote().map_err(|e| e.to_string())?;
        let copy;
        let (path, secs) = match snapshot {
            Some(path) => {
                let secs = path.file_name().and_then(|n| db::snapshot_secs(n.to_str()?, ".db")).expect("named as a snapshot");
                (path, secs)
            }
            None => {
                copy = files.scratch().map_err(|e| e.to_string())?;
                db::copy(&Connection::open(&db).map_err(|e| e.to_string())?, copy.path()).map_err(|e| format!("{e:#}"))?;
                (copy.path().to_owned(), now / 1000)
            }
        };
        send(&*remote, &path, secs, files.dir(), keep_)
    })
    .await
    .expect("uploading panicked");
    match &went {
        Ok(()) => tracing::info!("snapshot uploaded"),
        Err(why) => tracing::error!("uploading the snapshot failed: {why}"),
    }
    // A failure is logged by the error conversion.
    let _ = st
        .db
        .call(move |c| {
            let tx = c.transaction()?;
            let Some(upload) = kept(&tx)?.filter(|u| u.drive == set.drive) else { return Ok(()) };
            let upload = match went {
                Ok(()) => Upload { uploaded: Some(now), failed: None, ..upload },
                Err(why) => Upload { failed: Some(why), ..upload },
            };
            keep(&tx, Some(&upload))?;
            tx.commit()?;
            Ok(())
        })
        .await;
}

/// What uploading puts in the drive's folder: WebDAV writes go through `tmp/`.
const DIRS: [&str; 3] = ["tmp", "snapshots", "files"];

/// Puts on `r` the attachments' files in `files` it lacks, then the list of those the snapshot at
/// `snapshot`, taken at `secs`, needs, then the snapshot. Then deletes there the snapshots beyond the
/// newest `keep`, and the files none of those left needs, as their lists say: a snapshot kept may need
/// a file long gone here. Snapshots, lists and files never change once written, so what is there stays.
fn send(r: &dyn Remote, snapshot: &Path, secs: i64, files: &Path, keep: usize) -> Result<(), String> {
    let failed = |f: Failed| f.message().to_owned();
    let io = |e: std::io::Error| e.to_string();
    for dir in std::iter::once("").chain(DIRS) {
        r.mkdir(dir).map_err(failed)?;
    }
    // Left by writes cut short: uploads go one at a time.
    for name in r.list("tmp").map_err(failed)? {
        r.delete(&format!("tmp/{name}")).map_err(failed)?;
    }
    let there: HashSet<String> = r.list("files").map_err(failed)?.into_iter().collect();
    let mut here = Vec::new();
    let entries = match std::fs::read_dir(files) {
        Ok(entries) => entries.collect::<Result<Vec<_>, _>>().map_err(io)?,
        Err(e) if e.kind() == ErrorKind::NotFound => Vec::new(),
        Err(e) => return Err(io(e)),
    };
    for entry in entries {
        // An attachment's, named by its id; not one being written.
        let Some(id) = entry.file_name().to_str().filter(|n| Uuid::parse_str(n).is_ok()).map(str::to_owned) else { continue };
        if !there.contains(&id) {
            let body = match std::fs::read(entry.path()) {
                Ok(body) => body,
                // Its attachment deleted meanwhile.
                Err(e) if e.kind() == ErrorKind::NotFound => continue,
                Err(e) => return Err(io(e)),
            };
            r.create(&format!("files/{id}"), &body).map_err(failed)?;
        }
        here.push(id);
    }
    r.create(&needs(secs), here.join("\n").as_bytes()).map_err(failed)?;
    r.create(&format!("snapshots/snapshot-{secs:010}.db"), &std::fs::read(snapshot).map_err(io)?).map_err(failed)?;
    let names = r.list("snapshots").map_err(failed)?;
    let mut taken: Vec<i64> = names.iter().filter_map(|n| db::snapshot_secs(n, ".db")).collect();
    taken.sort();
    let (old, kept) = taken.split_at(taken.len().saturating_sub(keep));
    for secs in old {
        r.delete(&format!("snapshots/snapshot-{secs:010}.db")).map_err(failed)?;
    }
    // Of snapshots deleted, or never written in full.
    for secs in names.iter().filter_map(|n| db::snapshot_secs(n, ".files")).filter(|s| !kept.contains(s)) {
        r.delete(&needs(secs)).map_err(failed)?;
    }
    let mut needed = HashSet::new();
    for secs in kept {
        // Without its list, what the snapshot needs is not known: no file goes.
        let Some(list) = r.get(&needs(*secs)).map_err(failed)? else { return Ok(()) };
        needed.extend(String::from_utf8_lossy(&list).lines().map(str::to_owned));
    }
    for gone in there.iter().filter(|id| !needed.contains(*id) && Uuid::parse_str(id).is_ok()) {
        r.delete(&format!("files/{gone}")).map_err(failed)?;
    }
    Ok(())
}

/// Where the list of the attachments' files the snapshot taken at `secs` needs is on the drive.
fn needs(secs: i64) -> String {
    format!("snapshots/snapshot-{secs:010}.files")
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::*;
    use crate::drive::remote::memory::{Store, View};

    /// A server's files, `ids`, and a snapshot; a drive holding `before`.
    fn setup(ids: &[&str], before: &[(&str, &str)]) -> (PathBuf, Arc<Store>, View) {
        let dir = std::env::temp_dir().join(format!("nexttodo-upload-{}", Uuid::now_v7()));
        std::fs::create_dir_all(dir.join("files")).unwrap();
        for id in ids {
            std::fs::write(dir.join("files").join(id), id).unwrap();
        }
        std::fs::write(dir.join("files/.part-x"), "being written").unwrap();
        std::fs::write(dir.join("snapshot.db"), "db").unwrap();
        let store = Arc::new(Store::default());
        let drive = View::new(store.clone());
        for (path, body) in before {
            drive.create(path, body.as_bytes()).unwrap();
        }
        (dir, store, drive)
    }

    #[test]
    fn an_upload_brings_the_drive_the_snapshot_and_the_files_and_drops_what_no_snapshot_kept_needs() {
        let [a, b, c, d, e] = [(); 5].map(|()| Uuid::now_v7().to_string());
        // Uploaded before: two snapshots, the newer needing a file since gone here; the list of an upload
        // cut short; the files; and what is no snapshot's.
        let (dir, store, drive) = setup(
            &[&a, &b],
            &[
                ("snapshots/snapshot-0000000100.db", "old"),
                ("snapshots/snapshot-0000000100.files", &format!("{d}\n{a}")),
                ("snapshots/snapshot-0000000150.files", &e),
                ("snapshots/snapshot-0000000200.db", "older"),
                ("snapshots/snapshot-0000000200.files", &c),
                (&format!("files/{c}"), "c"),
                (&format!("files/{d}"), "d"),
                (&format!("files/{e}"), "e"),
                ("snapshots/notes.txt", "mine"),
                ("tmp/cut-short", "half"),
            ],
        );

        send(&drive, &dir.join("snapshot.db"), 300, &dir.join("files"), 2).unwrap();
        let mut expected = vec![
            format!("files/{a}"),
            format!("files/{b}"),
            // Gone here, but the snapshot at 200 needs it.
            format!("files/{c}"),
            "snapshots/notes.txt".to_owned(),
            "snapshots/snapshot-0000000200.db".to_owned(),
            "snapshots/snapshot-0000000200.files".to_owned(),
            "snapshots/snapshot-0000000300.db".to_owned(),
            "snapshots/snapshot-0000000300.files".to_owned(),
        ];
        expected.sort();
        assert_eq!(store.paths(), expected);
        assert_eq!(drive.get(&format!("files/{a}")).unwrap().unwrap(), a.as_bytes());
        let list = String::from_utf8(drive.get(&needs(300)).unwrap().unwrap()).unwrap();
        let mut listed: Vec<&str> = list.lines().collect();
        listed.sort();
        assert_eq!(listed, [&a, &b]);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn without_the_list_of_a_snapshot_kept_no_file_is_deleted() {
        let c = Uuid::now_v7().to_string();
        let (dir, store, drive) = setup(&[], &[("snapshots/snapshot-0000000200.db", "older"), (&format!("files/{c}"), "c")]);
        send(&drive, &dir.join("snapshot.db"), 300, &dir.join("files"), 2).unwrap();
        assert!(store.paths().contains(&format!("files/{c}")));
        std::fs::remove_dir_all(dir).unwrap();
    }
}
