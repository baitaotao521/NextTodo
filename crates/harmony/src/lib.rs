//! What the HarmonyOS app asks of the server's code (docs/harmonyos.md#本机模式): local mode's server, and
//! the rule files are named by. `apps/harmony/entry/src/main/ets/bridge/Server.ets` calls these through
//! N-API; those that fail throw the message for the user.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use log::LevelFilter;
use napi_derive_ohos::napi;
use nexttodo_core::model::FileName;
use nexttodo_core::{i18n, tr};
use nexttodo_server::backup;
use nexttodo_server::error::{Said, Say, for_user};
use nexttodo_server::local::{Local, StartError};
use ohos_hilog_binding::log::Config;
use tokio::sync::Mutex;

/// The server once started, until the process ends.
static SERVER: Mutex<Option<Arc<Local>>> = Mutex::const_new(None);

/// `done`, which was to `what`: its failure as the user is told it.
fn run<T>(what: &str, done: anyhow::Result<T>) -> napi_ohos::Result<T> {
    done.map_err(|e| napi_ohos::Error::from_reason(for_user(what, e.as_ref())))
}

/// The server, started.
async fn running() -> anyhow::Result<Arc<Local>> {
    SERVER.lock().await.clone().said(|| tr!("本机模式未运行"))
}

/// How starting the server went.
#[napi(discriminant = "kind")]
pub enum Start {
    /// Where it listens, whose data it has, and the database's epoch (docs/local.md#数据代号).
    Started { url: String, user: String, epoch: String },
    /// Why not; `locked` while an earlier process of the app still has the data.
    Failed { error: String, locked: bool },
}

/// Starts the server on the data directory `dir`, the first time. One that did not start, a later call
/// tries again.
#[napi]
pub async fn start(dir: String) -> Start {
    ohos_hilog_binding::log::init_once(
        // As the app's own, tagged NextTodo; at the level a server logs at. hilog reads what it is given as
        // a format, where a `%` would take an argument there is not: none goes, as one escaped could be
        // split from its pair where a long message is cut into pieces.
        Config::default()
            .with_tag("NextTodo")
            .with_max_level(LevelFilter::Info)
            .format(|f, r| f.write_str(&format!("{}: {}", r.target(), r.args()).replace('%', "％"))),
    );
    let mut server = SERVER.lock().await;
    let started = match server.take() {
        Some(local) => Ok(local),
        None => Local::start(dir.as_ref()).await.map(Arc::new),
    };
    match started {
        Ok(local) => {
            let local = server.insert(local);
            Start::Started { url: local.url.clone(), user: local.user.clone(), epoch: local.epoch.clone() }
        }
        Err(e) => Start::Failed { error: e.for_user(), locked: matches!(e, StartError::Locked) },
    }
}

/// Signs the app in: a new session's token, the earlier sessions revoked.
#[napi]
pub async fn session() -> napi_ohos::Result<String> {
    let what = tr!("登录本机模式");
    run(&what, async { Ok(running().await?.session().await?) }.await)
}

/// Has the server sync through the drive now, when it does, waiting up to `wait_ms` for what is new
/// there to be read in and what waits here to be written, or for it to be held up
/// (docs/local/drive.md#立即同步). Nothing while it is not running.
#[napi]
pub async fn pull(wait_ms: u32) {
    let server = SERVER.lock().await.clone();
    if let Some(local) = server {
        local.pull(Duration::from_millis(wait_ms.into())).await;
    }
}

/// Writes a backup of the data to the file `to`.
#[napi]
pub async fn backup(to: String) -> napi_ohos::Result<()> {
    let what = tr!("备份");
    run(&what, async { running().await?.backup(to.into()).await }.await)
}

/// Prepares the backup in the file `from` to replace the data in `dir`; works without the server, which
/// may have failed to start.
#[napi]
pub async fn prepare(dir: String, from: String) -> napi_ohos::Result<()> {
    let what = tr!("读取备份");
    let (dir, from) = (PathBuf::from(dir), PathBuf::from(from));
    run(&what, async { nexttodo_server::spawn_blocking(move || backup::prepare(&dir, &from)).await? }.await)
}

/// The user's go-ahead: the backup prepared replaces the data in `dir` when the app starts next.
#[napi]
pub fn commit(dir: String) -> napi_ohos::Result<()> {
    run(&tr!("恢复"), backup::commit(dir.as_ref()))
}

/// What an attachment called `name` is called as a file (docs/desktop.md#附件), to open or save.
#[napi]
pub fn file_name(name: String) -> napi_ohos::Result<String> {
    run(&tr!("读取附件名称"), FileName::try_from(name).map(|n| n.on_disk()).map_err(|e| Said::new(e).into()))
}

/// Speaks `language`, the app's, from now on (docs/design/languages.md#实现): what goes to the user is in
/// it.
#[napi]
pub fn speak(language: String) {
    i18n::speak(i18n::language(&language).expect("a language the app has words in"));
}
