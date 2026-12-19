//! Plugins' packages (docs/design/plugins/install.md): checked as they are installed, and kept with their
//! files stored as they are, for devices to read without unpacking anything.

#[cfg(not(target_family = "wasm"))]
use std::collections::BTreeSet;

#[cfg(not(target_family = "wasm"))]
use axum::extract::Query;
use axum::extract::State;
#[cfg(not(target_family = "wasm"))]
use nexttodo_core::i18n;
use nexttodo_core::model::{Asks, FileId, FileSize, Manifest, Package, PluginId, Release};
#[cfg(not(target_family = "wasm"))]
use nexttodo_core::model::{Author, Category, Date, DeviceKind, Localized, web_link};
use nexttodo_core::tr;
use nexttodo_plugin_check::Refused;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;
use uuid::Uuid;

use crate::AppState;
use crate::auth::Auth;
use crate::drive::Route;
use crate::error::{ApiError, Json};
#[cfg(not(target_family = "wasm"))]
use crate::github;
use crate::store::{self, Fetched, StoredFile};

#[cfg(not(target_family = "wasm"))]
pub mod counts;
#[cfg(not(target_family = "wasm"))]
pub mod updates;

/// Who the daily check's changes are by (`updates::check`).
pub const UPDATE_ACTOR: &str = "自动更新";

/// The most of a release's notes kept, in characters.
#[cfg(not(target_family = "wasm"))]
const MAX_NOTES: usize = 10_000;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Checking {
    /// The package as uploaded, a zip file.
    file: Option<FileId>,
    /// A GitHub repository, as the user wrote it, whose latest release has it.
    repo: Option<String>,
}

/// A package checked, as `plugin.install` takes it.
#[derive(Clone, Serialize, TS)]
#[ts(export)]
pub struct CheckedPackage {
    pub plugin: PluginId,
    pub manifest: Manifest,
    /// The package kept as installed: another file than the one uploaded.
    pub file: FileId,
    pub size: FileSize,
    /// Downloaded from GitHub, the release it is.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub release: Option<Release>,
}

/// Where a package to install comes from.
pub enum Source {
    /// Uploaded as file `FileId`.
    Uploaded(FileId),
    /// Handed over as it is, by an agent.
    Zip(Vec<u8>),
    /// The latest release of a GitHub repository, as the user wrote it.
    GitHub(String),
}

/// Checks the package the user uploaded, or downloads it from GitHub and checks it, and keeps it as
/// installed, not in use until `plugin.install` takes it.
pub async fn check(State(st): State<AppState>, auth: Auth, Json(asked): Json<Checking>) -> Result<Json<CheckedPackage>, ApiError> {
    auth.require_write()?;
    let from = match (asked.file, asked.repo) {
        (Some(file), None) => Source::Uploaded(file),
        (None, Some(repo)) => Source::GitHub(repo),
        _ => return Err(ApiError::invalid(tr!("file 和 repo 须指定且仅指定一个"), None)),
    };
    Ok(Json(checked(&st, &auth.user_id, from).await?))
}

/// A plugin.json read as a package's is as it is installed, its files aside, keeping nothing: for the developer
/// mode to take the themes a dev server has (docs/design/plugins/develop.md#文档模板和工具).
pub async fn manifest(State(st): State<AppState>, _auth: Auth, Json(m): Json<Value>) -> Result<Json<Manifest>, ApiError> {
    if let Ok(Asks { api }) = Asks::deserialize(&m) {
        nexttodo_plugin_check::asking(&api).map_err(|r| refused(&st, r, None))?;
    }
    let manifest: Manifest = crate::error::from_value(m)?;
    manifest.check_combinations().map_err(|m| ApiError::invalid(m, None))?;
    Ok(Json(manifest))
}

/// What is said of a package or plugin.json turned down, about `field`.
fn refused(st: &AppState, r: Refused, field: Option<String>) -> ApiError {
    let m = match r {
        Refused::Newer if st.local.is_some() => tr!("这个插件要求更新版本的 NextTodo，请先更新 App"),
        Refused::Newer => tr!("这个插件要求更新版本的 NextTodo，请联系管理员升级服务器"),
        Refused::Invalid(m) => m,
    };
    ApiError::invalid(m, field)
}

/// The package from `from` checked and kept for `user`.
pub async fn checked(st: &AppState, user: &str, from: Source) -> Result<CheckedPackage, ApiError> {
    let field = match from {
        Source::Uploaded(_) => "file",
        Source::Zip(_) => "data",
        Source::GitHub(_) => "repo",
    };
    let (zip, fetched) = match from {
        Source::Uploaded(file) => {
            let missing = || ApiError::not_found(tr!("插件包不存在，请重新上传"));
            let owner = user.to_owned();
            let found = st.db.call(move |c| Ok(store::load_file(c, file)?)).await?.filter(|f| f.owner == owner).ok_or_else(missing)?;
            let files = st.files.clone();
            (crate::spawn_blocking(move || files.read(file, found.size)).await.expect("reading a package panicked")?, None)
        }
        Source::Zip(zip) => (zip, None),
        Source::GitHub(said) => {
            let (zip, fetched, tag) = from_github(st, &said).await?;
            (zip, Some((fetched, tag)))
        }
    };
    keep(st, user, &repacked(st, zip, fetched, field).await?).await
}

/// A package checked, its files stored as they are, to keep.
pub(crate) struct Repacked {
    manifest: Manifest,
    zip: Vec<u8>,
    size: FileSize,
    fetched: Option<Fetched>,
}

/// `zip` checked, a package from a release with the tag `fetched` has when downloaded from GitHub; what is
/// wrong with it is about `field`.
pub(crate) async fn repacked(
    st: &AppState,
    zip: Vec<u8>,
    fetched: Option<(Fetched, String)>,
    field: &'static str,
) -> Result<Repacked, ApiError> {
    let invalid = |m| ApiError::invalid(m, Some(field.into()));
    let (manifest, zip) = crate::spawn_blocking(move || nexttodo_plugin_check::repack(&zip))
        .await
        .expect("checking a package panicked")
        .map_err(|r| refused(st, r, Some(field.into())))?;
    if let Some((_, tag)) = &fetched
        && version_of(tag) != manifest.version.as_str()
    {
        return Err(invalid(tr!(
            "plugin.json 的版本 {{version}} 和 Release 的标签 {{tag}} 不一致",
            version = manifest.version.as_str(),
            tag = tag
        )));
    }
    let size = FileSize::try_from(u32::try_from(zip.len()).unwrap_or(u32::MAX)).map_err(invalid)?;
    Ok(Repacked { manifest, zip, size, fetched: fetched.map(|(f, _)| f) })
}

/// `package` kept for `user`, not in use until `plugin.install` takes it: one from a file known by its English
/// name, one from GitHub by its repository.
pub(crate) async fn keep(st: &AppState, user: &str, package: &Repacked) -> Result<CheckedPackage, ApiError> {
    let fetched = package.fetched.clone();
    let plugin = fetched.as_ref().map_or_else(|| package.manifest.file_plugin(), |f| f.plugin.clone());
    let release = fetched.as_ref().map(|f| f.release.clone());
    let (file, size) = (FileId(Uuid::now_v7()), package.size);
    let staged = matches!(st.drive.route().await, Route::Drive(_));
    let (files, now, user, zip) = (st.files.clone(), st.clock.now(), user.to_owned(), package.zip.clone());
    st.db
        .call(move |c| {
            let tx = c.transaction()?;
            store::insert_file(&tx, file, &StoredFile { owner: user, media_type: Package::media_type(), size }, now, staged)?;
            if let Some(f) = &fetched {
                store::set_fetched(&tx, file, f)?;
            }
            files.write(file, &zip)?;
            tx.commit()?;
            Ok(())
        })
        .await?;
    tracing::info!(%file, plugin = plugin.as_str(), "plugin package checked");
    Ok(CheckedPackage { plugin, manifest: package.manifest.clone(), file, size, release })
}

/// The package of the latest release of GitHub repository `said`, where it is from, and the release's tag.
#[cfg(not(target_family = "wasm"))]
async fn from_github(st: &AppState, said: &str) -> Result<(Vec<u8>, Fetched, String), ApiError> {
    let plugin = PluginId::repository(said).map_err(|m| ApiError::invalid(m, Some("repo".into())))?;
    let blocklist = blocklist(st).await?;
    let github = st.github.clone();
    let release = crate::spawn_blocking({
        let plugin = plugin.clone();
        move || github.release(&plugin)
    })
    .await
    .expect("reading a release panicked")?;
    if let Some(why) = blocklist.reason(&plugin, version_of(&release.tag)) {
        let m = tr!(
            "{{plugin}} 的 {{tag}} 版本在停用名单上：{{why}}",
            plugin = plugin.as_str(),
            tag = &release.tag,
            why = why.of(i18n::speaking())
        );
        return Err(ApiError::invalid(m, Some("repo".into())));
    }
    download(st, plugin, release).await
}

/// The version a release's tag names, as `plugin.json` has it.
pub(crate) fn version_of(tag: &str) -> &str {
    tag.strip_prefix('v').unwrap_or(tag)
}

/// The package of GitHub repository `plugin`'s `release`, where it is from, and the release's tag.
#[cfg(not(target_family = "wasm"))]
pub(crate) async fn download(st: &AppState, plugin: PluginId, release: github::Release) -> Result<(Vec<u8>, Fetched, String), ApiError> {
    let github = st.github.clone();
    crate::spawn_blocking(move || {
        let missing = || {
            ApiError::invalid(
                tr!("{{repo}} 的 {{tag}} 版本中无 plugin.zip", repo = plugin.as_str(), tag = &release.tag),
                Some("repo".into()),
            )
        };
        let zip = release.package.as_deref().map(|url| github.download(url)).transpose()?.flatten().ok_or_else(missing)?;
        let notes = match release.notes.char_indices().nth(MAX_NOTES) {
            Some((cut, _)) => format!("{}…", &release.notes[..cut]),
            None => release.notes,
        };
        let fetched = Fetched { plugin, release: Release { published_at: release.published_at, notes } };
        Ok((zip, fetched, release.tag))
    })
    .await
    .expect("downloading a package panicked")
}

#[cfg(target_family = "wasm")]
async fn from_github(_: &AppState, _: &str) -> Result<(Vec<u8>, Fetched, String), ApiError> {
    Err(ApiError::invalid(tr!("网页的本机模式仅可从文件安装插件"), Some("repo".into())))
}

/// A plugin on the community list (docs/design/plugins/install.md).
#[cfg(not(target_family = "wasm"))]
#[derive(Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ListedPlugin {
    id: PluginId,
    name: Localized,
    description: Localized,
    author: Author,
    categories: BTreeSet<Category>,
    screens: BTreeSet<DeviceKind>,
    added: Date,
    /// None till this server has counted it, or for one without a release.
    #[serde(skip_deserializing, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    stats: Option<Counted>,
    /// The SVG of the icon in its latest release: none till this server has read it, or when it can't.
    #[serde(skip_deserializing, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    icon: Option<String>,
    /// Its repository's name as GitHub writes it, `Oahgnoh/nexttodo-pixel-blocks`: none till this server has counted
    /// it. The ID is the same in lowercase.
    #[serde(skip_deserializing, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    repository: Option<String>,
}

/// What this server counted of a plugin on the list (docs/design/plugins/install.md).
#[cfg(not(target_family = "wasm"))]
#[derive(Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Counted {
    pub(crate) stars: u32,
    /// Of `plugin.zip` in its latest 100 releases.
    pub(crate) downloads: u64,
    /// When its latest release that is not a pre-release came out, in milliseconds.
    pub(crate) released: i64,
}

#[cfg(not(target_family = "wasm"))]
#[derive(Serialize, TS)]
#[ts(export)]
pub struct CommunityList {
    plugins: Vec<ListedPlugin>,
}

/// The community list, as it is on GitHub.
#[cfg(not(target_family = "wasm"))]
pub async fn listed(State(st): State<AppState>, _: Auth) -> Result<Json<CommunityList>, ApiError> {
    #[derive(Deserialize)]
    struct Plugins<T> {
        plugins: T,
    }
    fn parsed<T: serde::de::DeserializeOwned>(body: &[u8]) -> Result<T, ApiError> {
        serde_json::from_slice::<Plugins<T>>(body)
            .map(|l| l.plugins)
            .map_err(|e| ApiError::upstream(tr!("无法解析社区列表：{{e}}", e = e.to_string())))
    }
    let github = st.github.clone();
    let list = crate::spawn_blocking(move || github.listed()).await.expect("reading the list panicked")?;
    // One written as later versions of the list have it is left out, the rest shown.
    let plugins: Vec<ListedPlugin> = parsed::<Vec<serde_json::Value>>(&list)?
        .into_iter()
        .filter_map(|p| serde_json::from_value::<ListedPlugin>(p).ok())
        .filter(|p| p.id.github() && p.author.url.as_deref().is_none_or(web_link))
        .map(|p| ListedPlugin { stats: st.counts.of(&p.id), icon: st.counts.icon(&p.id), repository: st.counts.name(&p.id), ..p })
        .collect();
    counts::refresh(&st, plugins.iter().map(|p| p.id.clone()).collect());
    Ok(Json(CommunityList { plugins }))
}

/// The versions of plugins turned off for good, as the blocklist has them (docs/design/plugins/install.md).
#[cfg(not(target_family = "wasm"))]
pub struct Blocklist(Vec<Blocked>);

#[cfg(not(target_family = "wasm"))]
#[derive(Deserialize)]
struct Blocked {
    id: PluginId,
    /// `*` for every one.
    versions: Vec<String>,
    reason: Localized,
}

#[cfg(not(target_family = "wasm"))]
impl Blocklist {
    /// Why it has `version` of plugin `id`, if it does.
    pub fn reason(&self, id: &PluginId, version: &str) -> Option<&Localized> {
        self.0.iter().find(|b| b.id == *id && b.versions.iter().any(|v| v == "*" || v == version)).map(|b| &b.reason)
    }
}

/// The blocklist as it is on GitHub, without which no plugin is installed or updated from there.
#[cfg(not(target_family = "wasm"))]
pub async fn blocklist(st: &AppState) -> Result<Blocklist, ApiError> {
    #[derive(Deserialize)]
    struct List {
        blocked: Vec<serde_json::Value>,
    }
    let github = st.github.clone();
    let body = crate::spawn_blocking(move || github.blocklist()).await.expect("reading the blocklist panicked")?;
    let list: List = serde_json::from_slice(&body).map_err(|e| ApiError::upstream(tr!("无法解析停用名单：{{e}}", e = e.to_string())))?;
    // One written as later versions of the list have it is left out, as on the community list.
    Ok(Blocklist(list.blocked.into_iter().filter_map(|b| serde_json::from_value(b).ok()).collect()))
}

#[cfg(not(target_family = "wasm"))]
#[derive(Deserialize)]
pub struct Asking {
    plugin: PluginId,
}

/// What GitHub says of a plugin's repository, as its page shows it.
#[cfg(not(target_family = "wasm"))]
#[derive(Serialize, TS)]
#[ts(export)]
pub struct PluginRepository {
    /// Its name as GitHub writes it, its capitals kept.
    name: String,
    stars: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    homepage: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    license: Option<String>,
}

#[cfg(not(target_family = "wasm"))]
pub async fn repository(State(st): State<AppState>, _: Auth, Query(asked): Query<Asking>) -> Result<Json<PluginRepository>, ApiError> {
    if !asked.plugin.github() {
        return Err(ApiError::invalid(tr!("仅从 GitHub 安装的插件有仓库"), Some("plugin".into())));
    }
    let github = st.github.clone();
    let r = crate::spawn_blocking(move || github.repository(&asked.plugin)).await.expect("reading a repository panicked")?;
    Ok(Json(PluginRepository {
        name: r.full_name,
        stars: r.stargazers_count,
        homepage: r.homepage.filter(|h| web_link(h)),
        license: r.license.and_then(|l| l.spdx_id).filter(|l| l != "NOASSERTION"),
    }))
}

#[cfg(test)]
pub(crate) mod tests {
    use std::io::{Cursor, Write};

    use zip::ZipWriter;
    use zip::write::SimpleFileOptions;

    /// A zip of `files`, compressed.
    pub(crate) fn zipped(files: &[(&str, &str)]) -> Vec<u8> {
        let mut z = ZipWriter::new(Cursor::new(Vec::new()));
        for (name, text) in files {
            z.start_file(*name, SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated)).unwrap();
            z.write_all(text.as_bytes()).unwrap();
        }
        z.finish().unwrap().into_inner()
    }

    pub(crate) const MANIFEST: &str = r#"{"name":{"en":"Habit Tracker!"},"description":{"en":"Weekly habits"},"author":{"name":"A"},
        "version":"1.0.0","api":"1.0","categories":["habit"],"icon":"icon.svg","screens":["phone"],
        "pages":[{"id":"week","title":{"en":"Habits"},"icon":"icon.svg","file":"pages/week.html"}]}"#;
}
