//! GitHub, as plugins are installed from it and shown (docs/design/plugins.md#安装和更新): read through its
//! API without an account, which allows 60 calls an hour, so what does not change often is kept a day. Packages
//! are downloaded from the website, which is not a call of the API; when the API turns the server away for the
//! hour, files come from where GitHub serves them as they are, and the latest release's tag from the website.

use std::collections::HashMap;
use std::io::Read;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use nexttodo_core::model::{MAX_FILE_SIZE, PluginId};
use nexttodo_core::tr;
use serde::Deserialize;
use serde::de::DeserializeOwned;

use crate::error::ApiError;

/// The repository of the community list and the plugins turned off for good.
pub const LIST: &str = "JunieXD/nexttodo-plugins";

const A_DAY: Duration = Duration::from_secs(24 * 3600);
const JSON: &str = "application/vnd.github+json";
/// A file's content as it is.
const RAW: &str = "application/vnd.github.raw";

pub struct GitHub {
    /// `https://api.github.com`.
    api: String,
    /// `https://raw.githubusercontent.com`: files in repositories as they are.
    raw: String,
    /// `https://github.com`.
    web: String,
    agent: ureq::Agent,
    /// What it answered, by what was asked.
    kept: Mutex<HashMap<String, Answer>>,
}

struct Answer {
    at: Instant,
    body: Arc<[u8]>,
}

/// A repository's latest release, as the API tells it or, while the API turns the server away, as the website
/// does: only its tag.
pub struct Release {
    pub tag: String,
    /// Not known from the website.
    pub published_at: Option<i64>,
    /// What changed, in Markdown; empty when it says nothing, or is not known.
    pub notes: String,
    /// Where its `plugin.zip` is downloaded: none when the API lists none.
    pub package: Option<String>,
}

/// A release as the API tells it.
#[derive(Deserialize)]
struct Released {
    tag_name: String,
    #[serde(with = "rfc3339")]
    published_at: i64,
    body: Option<String>,
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    browser_download_url: String,
}

#[derive(Deserialize)]
pub struct Repository {
    pub stargazers_count: u32,
    pub homepage: Option<String>,
    pub license: Option<License>,
}

#[derive(Deserialize)]
pub struct License {
    pub spdx_id: Option<String>,
}

/// Why the API gave no answer.
enum Refused {
    /// It has had all it allows this hour, and allows more in so many minutes.
    Limited(i64),
    Failed(ApiError),
}

impl From<Refused> for ApiError {
    fn from(r: Refused) -> Self {
        match r {
            Refused::Limited(minutes) => ApiError::upstream(tr!("GitHub 访问次数已达上限，请 {{count}} 分钟后重试", count = minutes)),
            Refused::Failed(e) => e,
        }
    }
}

impl Default for GitHub {
    fn default() -> Self {
        GitHub::at("https://api.github.com", "https://raw.githubusercontent.com", "https://github.com")
    }
}

impl GitHub {
    /// What stands in for GitHub at `base`, answering for its API, its files and its website, which ask for
    /// paths of their own.
    pub fn stand_in(base: &str) -> Self {
        GitHub::at(base, base, base)
    }

    fn at(api: &str, raw: &str, web: &str) -> Self {
        let agent = ureq::Agent::config_builder()
            .tls_config(crate::tls::ureq())
            .http_status_as_error(false)
            .timeout_connect(Some(Duration::from_secs(30)))
            .timeout_per_read(Some(Duration::from_secs(60)))
            .build()
            .into();
        GitHub { api: api.into(), raw: raw.into(), web: web.into(), agent, kept: Mutex::default() }
    }

    /// The latest release of `repo` now: one just published is what its author wants installed.
    pub fn release(&self, repo: &PluginId) -> Result<Release, ApiError> {
        let r: Released = match self.api(&format!("/repos/{}/releases/latest", repo.as_str()), JSON) {
            Ok(body) => json(&body)?,
            Err(Refused::Limited(_)) => return self.tagged(repo),
            Err(Refused::Failed(e)) => return Err(e),
        };
        let package = r.assets.into_iter().find(|a| a.name == "plugin.zip").map(|a| a.browser_download_url);
        Ok(Release { tag: r.tag_name, published_at: Some(r.published_at), notes: r.body.unwrap_or_default(), package })
    }

    /// The latest release of `repo` as the website tells it: its tag, which `releases/latest` goes to; by way of
    /// the repository's new name when it was renamed or moved, as the API's answer would be.
    fn tagged(&self, repo: &PluginId) -> Result<Release, ApiError> {
        let mut at = format!("{}/{}/releases/latest", self.web, repo.as_str());
        for _ in 0..3 {
            let res = self.agent.get(&at).config().max_redirects(0).build().call().map_err(|e| unreachable(&e))?;
            let to = match res.status().as_u16() {
                300..=399 => res.headers().get("location").and_then(|l| l.to_str().ok()),
                404 => None,
                status => return Err(failed(status)),
            };
            // Only within the website; a repository without releases goes to its releases page.
            let to = to.map(|l| if l.starts_with('/') { format!("{}{l}", self.web) } else { l.to_owned() });
            let to = to.filter(|l| l.strip_prefix(&self.web).is_some_and(|path| path.starts_with('/'))).ok_or_else(no_release)?;
            if let Some((releases, tag)) = to.split_once("/releases/tag/") {
                let package = format!("{releases}/releases/download/{tag}/plugin.zip");
                return Ok(Release { tag: tag.to_owned(), published_at: None, notes: String::new(), package: Some(package) });
            }
            if !to.ends_with("/releases/latest") {
                return Err(no_release());
            }
            at = to;
        }
        Err(no_release())
    }

    pub fn repository(&self, repo: &PluginId) -> Result<Repository, ApiError> {
        let path = format!("/repos/{}", repo.as_str());
        json(&self.kept(&path, || Ok(self.api(&path, JSON)?))?)
    }

    /// The community list.
    pub fn listed(&self) -> Result<Arc<[u8]>, ApiError> {
        self.kept("plugins.json", || self.listed_file("plugins.json"))
    }

    /// The blocklist now: a version added to it is not to be installed from then on.
    pub fn blocklist(&self) -> Result<Vec<u8>, ApiError> {
        self.listed_file("blocked.json")
    }

    /// The package at `url`, no bigger than any file is; none when there is none there.
    pub fn download(&self, url: &str) -> Result<Option<Vec<u8>>, ApiError> {
        let res = self.agent.get(url).call().map_err(|e| unreachable(&e))?;
        match res.status().as_u16() {
            200..=299 => {}
            404 => return Ok(None),
            status => return Err(failed(status)),
        }
        let mut bytes = Vec::new();
        res.into_body().as_reader().take(u64::from(MAX_FILE_SIZE) + 1).read_to_end(&mut bytes).map_err(|e| unreachable(&e))?;
        if bytes.len() > MAX_FILE_SIZE as usize {
            return Err(ApiError::too_large());
        }
        Ok(Some(bytes))
    }

    /// File `path` of the community list's repository as it is now.
    fn listed_file(&self, path: &str) -> Result<Vec<u8>, ApiError> {
        match self.api(&format!("/repos/{LIST}/contents/{path}"), RAW) {
            Ok(body) => Ok(body),
            Err(Refused::Limited(_)) => self.read(&format!("{}/{LIST}/HEAD/{path}", self.raw)),
            Err(Refused::Failed(e)) => Err(e),
        }
    }

    /// What `read` gave within the last day, or gives now.
    fn kept(&self, key: &str, read: impl FnOnce() -> Result<Vec<u8>, ApiError>) -> Result<Arc<[u8]>, ApiError> {
        if let Some(kept) = self.kept.lock().unwrap_or_else(PoisonError::into_inner).get(key)
            && kept.at.elapsed() < A_DAY
        {
            return Ok(kept.body.clone());
        }
        let body: Arc<[u8]> = read()?.into();
        self.kept.lock().unwrap_or_else(PoisonError::into_inner).insert(key.to_owned(), Answer { at: Instant::now(), body: body.clone() });
        Ok(body)
    }

    /// What the API answers to `path`.
    fn api(&self, path: &str, accept: &str) -> Result<Vec<u8>, Refused> {
        let mut res = self
            .agent
            .get(&format!("{}{path}", self.api))
            .header("Accept", accept)
            .header("X-GitHub-Api-Version", "2022-11-28")
            .call()
            .map_err(|e| Refused::Failed(unreachable(&e)))?;
        if matches!(res.status().as_u16(), 403 | 429)
            && let Some(minutes) = limited(res.headers())
        {
            return Err(Refused::Limited(minutes));
        }
        ok(&res).map_err(Refused::Failed)?;
        res.body_mut().read_to_vec().map_err(|e| Refused::Failed(unreachable(&e)))
    }

    /// What is at `url`, not through the API.
    fn read(&self, url: &str) -> Result<Vec<u8>, ApiError> {
        let mut res = self.agent.get(url).call().map_err(|e| unreachable(&e))?;
        ok(&res)?;
        res.body_mut().read_to_vec().map_err(|e| unreachable(&e))
    }
}

fn ok(res: &ureq::http::Response<ureq::Body>) -> Result<(), ApiError> {
    match res.status().as_u16() {
        200..=299 => Ok(()),
        404 => Err(no_release()),
        status => Err(failed(status)),
    }
}

/// When GitHub turned a call away for having had all it allows this hour, in how many minutes it allows more: by
/// its own clock, which the server's may be off from.
fn limited(headers: &ureq::http::HeaderMap) -> Option<i64> {
    let header = |name| headers.get(name).and_then(|v| v.to_str().ok());
    if header("x-ratelimit-remaining")? != "0" {
        return None;
    }
    let reset: i64 = header("x-ratelimit-reset")?.parse().ok()?;
    let now = jiff::fmt::rfc2822::DateTimeParser::new().parse_timestamp(header("date")?).ok()?;
    Some((reset - now.as_second() + 59).div_euclid(60).max(1))
}

fn no_release() -> ApiError {
    ApiError::not_found(tr!("GitHub 上无此仓库，或该仓库尚未发布版本"))
}

fn failed(status: u16) -> ApiError {
    ApiError::upstream(tr!("GitHub 出错（{{status}}）", status = status))
}

fn unreachable(e: &dyn std::fmt::Display) -> ApiError {
    ApiError::upstream(tr!("无法连接 GitHub：{{e}}", e = e.to_string()))
}

fn json<T: DeserializeOwned>(body: &[u8]) -> Result<T, ApiError> {
    serde_json::from_slice(body).map_err(|e| ApiError::upstream(tr!("无法解析 GitHub 的响应：{{e}}", e = e.to_string())))
}

/// A time GitHub writes, `2026-12-10T08:00:00Z`, in milliseconds.
mod rfc3339 {
    use serde::{Deserialize, Deserializer};

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<i64, D::Error> {
        let at: jiff::Timestamp = String::deserialize(d)?.parse().map_err(serde::de::Error::custom)?;
        Ok(at.as_millisecond())
    }
}
