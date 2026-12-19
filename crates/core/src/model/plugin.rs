//! Plugins (docs/design/plugins.md): which are on the account, on which of its devices each is turned on, and
//! what each keeps. Nothing of it is in the history, nor undone.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{Date, DeviceId, DeviceKind, FileId, FileSize, FolderId, Localized, Manifest, MediaType, PluginVersion, TaskId};
use crate::tr;

text_enum!(
    /// NextTodo's own plugins whose being on goes with the account (docs/design/plugins.md#内置插件). The
    /// privacy lock and writing into the system's calendar are each device's own setting, not here.
    BuiltIn {
        Calendar = "calendar", Lunar = "lunar", Holidays = "holidays", Countdown = "countdown", Ai = "ai",
        DailySummary = "daily_summary", Attachments = "attachments", Recap = "recap", Ical = "ical", Push = "push",
    }
);

impl BuiltIn {
    /// As the 插件 page calls it.
    pub fn name(self) -> String {
        match self {
            Self::Calendar => tr!("日历"),
            Self::Lunar => tr!("农历"),
            Self::Holidays => tr!("节假日"),
            Self::Countdown => tr!("倒数日"),
            Self::Ai => tr!("AI 整理"),
            Self::DailySummary => tr!("每日汇总"),
            Self::Attachments => tr!("附件"),
            Self::Recap => tr!("回顾"),
            Self::Ical => tr!("日历订阅"),
            Self::Push => tr!("邮件和推送"),
        }
    }

    /// Where it is on until the user says otherwise: as things were before it was a plugin.
    pub fn default_on(self) -> Enabled {
        match self {
            Self::Countdown | Self::DailySummary | Self::Recap => Enabled::OFF,
            _ => Enabled::Kind(EnabledKind::All),
        }
    }

    /// Where it is turned on, of the user's `plugins`.
    pub fn on(self, plugins: &[Plugin]) -> Enabled {
        plugins.iter().find(|p| p.id.built_in() == Some(self)).map_or_else(|| self.default_on(), |p| p.on.clone())
    }

    /// Done by the server rather than the devices: on or off for all of them.
    pub fn on_server(self) -> bool {
        matches!(self, Self::Ical | Self::Push)
    }
}

text_type!(
    /// A plugin's id: a built-in's name, a GitHub repository `owner/name` in lowercase, or `file/<name>` for
    /// one installed from a file (docs/design/plugins/package.md#插件包).
    PluginId,
    |s| {
        let ok = BuiltIn::ALL.iter().any(|b| b.as_str() == s)
            || match s.split_once('/') {
                Some(("file", name)) => slug(name),
                Some((owner, repo)) => repository(owner, repo),
                None => false,
            };
        if ok {
            Ok(s)
        } else {
            Err(tr!("插件 ID 应为内置插件的名称、GitHub 仓库“所有者/仓库名”或“file/名称”"))
        }
    }
);

/// A GitHub repository's owner and name, as GitHub has them, in lowercase.
fn repository(owner: &str, repo: &str) -> bool {
    let lower = |s: &str, also: &[u8]| s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || also.contains(&b));
    (1..=39).contains(&owner.len())
        && !owner.starts_with('-')
        && lower(owner, b"-")
        && repo.len() <= 100
        && !matches!(repo, "" | "." | "..")
        && lower(repo, b"-_.")
}

/// Lowercase letters, digits and hyphens between them, as a plugin installed from a file is named.
fn slug(s: &str) -> bool {
    (1..=64).contains(&s.len())
        && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        && !s.starts_with('-')
        && !s.ends_with('-')
}

impl PluginId {
    pub fn built_in(&self) -> Option<BuiltIn> {
        BuiltIn::ALL.iter().copied().find(|b| b.as_str() == self.as_str())
    }

    /// Whether it is a GitHub repository's.
    pub fn github(&self) -> bool {
        self.built_in().is_none() && !self.as_str().starts_with("file/")
    }

    /// The plugin of the GitHub repository `said`, as people write it: `owner/name` or its address, in any
    /// case.
    pub fn repository(said: &str) -> Result<Self, String> {
        let s = said.trim();
        let s = s.split(['?', '#']).next().unwrap_or_default();
        let s = s.strip_prefix("https://").or_else(|| s.strip_prefix("http://")).unwrap_or(s);
        let s = s.strip_prefix("www.").unwrap_or(s);
        let s = s.strip_prefix("github.com/").unwrap_or(s);
        let mut parts = s.split('/');
        let (owner, repo) = (parts.next().unwrap_or_default(), parts.next().unwrap_or_default());
        let repo = repo.strip_suffix(".git").unwrap_or(repo);
        match Self::try_from(format!("{owner}/{repo}").to_lowercase()) {
            Ok(id) if id.github() => Ok(id),
            _ => Err(tr!("应为 GitHub 仓库的地址或“所有者/仓库名”")),
        }
    }
}

impl From<BuiltIn> for PluginId {
    fn from(b: BuiltIn) -> Self {
        Self(b.as_str().to_owned())
    }
}

text_enum!(
    /// All of the user's devices or all of one kind, those signed in later too; or none of them.
    EnabledKind { All = "all", Phones = "phones", Computers = "computers", None = "none" }
);

/// Where a plugin is turned on: all devices, all phones, all computers, none; or those listed
/// (docs/design/plugins.md#启用和设备).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(untagged, try_from = "Said")]
#[ts(export, untagged)]
pub enum Enabled {
    Kind(EnabledKind),
    /// Sorted, none twice, never empty: off is `none`.
    Devices(Vec<DeviceId>),
}

#[derive(Deserialize, schemars::JsonSchema)]
#[serde(untagged)]
enum Said {
    Kind(String),
    Devices(Vec<DeviceId>),
}

impl TryFrom<Said> for Enabled {
    type Error = String;

    fn try_from(s: Said) -> Result<Self, String> {
        match s {
            Said::Kind(k) => EnabledKind::ALL
                .iter()
                .find(|w| w.as_str() == k)
                .map(|&w| Self::Kind(w))
                .ok_or_else(|| tr!("启用范围应为 all、phones、computers、none 之一，或设备 ID 的列表")),
            Said::Devices(ids) => Self::devices(ids),
        }
    }
}

impl Enabled {
    pub const OFF: Self = Self::Kind(EnabledKind::None);

    /// On devices `ids`, of which there is one at least.
    pub fn devices(mut ids: Vec<DeviceId>) -> Result<Self, String> {
        if ids.is_empty() {
            return Err(tr!("设备 ID 的列表不可为空；不在任何设备上启用时用 none"));
        }
        ids.sort();
        ids.dedup();
        Ok(Self::Devices(ids))
    }

    /// Whether it takes in device `id`, a `kind`.
    pub fn covers(&self, id: DeviceId, kind: DeviceKind) -> bool {
        match self {
            Self::Kind(EnabledKind::All) => true,
            Self::Kind(EnabledKind::Phones) => kind == DeviceKind::Phone,
            Self::Kind(EnabledKind::Computers) => kind == DeviceKind::Computer,
            Self::Kind(EnabledKind::None) => false,
            Self::Devices(ids) => ids.contains(&id),
        }
    }
}

/// A plugin on the account: where it is turned on; one of the community's, its package. A built-in one not here
/// is where `default_on` says.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Plugin {
    pub id: PluginId,
    pub on: Enabled,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub package: Option<Package>,
    /// The folders, and all in them, an installed one may read and change beyond its own, as the user chose; all
    /// without (docs/design/plugins/permissions.md).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub scope: Option<Vec<FolderId>>,
    /// Whether the daily check puts a newer version from GitHub in place by itself; off, each waits for the user
    /// (docs/design/plugins/install.md).
    #[serde(default = "super::manifest::yes", skip_serializing_if = "super::manifest::is_yes")]
    #[ts(optional, as = "Option<bool>")]
    pub auto_update: bool,
}

impl Plugin {
    /// The packages it keeps, each in use.
    pub fn files(&self) -> impl Iterator<Item = (FileId, FileSize)> + '_ {
        self.package.iter().flat_map(Package::files)
    }
}

/// The version of a plugin installed: its `plugin.json`, and its package, kept as a file whose entries are
/// stored as they are (docs/design/plugins/install.md).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Package {
    pub manifest: Box<Manifest>,
    pub file: FileId,
    pub size: FileSize,
    pub installed_at: i64,
    pub updated_at: i64,
    /// Which data its data is, a write made for other data being refused (docs/design/plugins/data.md):
    /// a file new as the data starts anew, its package's as it is installed or imported.
    pub generation: FileId,
    /// Downloaded from GitHub, the release it is.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub release: Option<Release>,
    /// Brought in by an import, what it may do not agreed to yet: off till turned on, which asks first.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(optional, as = "Option<bool>")]
    pub unconfirmed: bool,
    /// The version before the last update, to go back to.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub previous: Option<Box<Previous>>,
    /// A newer version that may do more than this one, waiting for the user to agree to it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub pending: Option<Box<Pending>>,
    /// The version gone back from, not updated to again by itself.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub declined: Option<PluginVersion>,
    /// Why the blocklist has this version: off, and not to be turned on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub blocked: Option<Localized>,
}

/// A plugin's version before an update, with what the plugin kept then: a newer one may keep it otherwise, which
/// this one cannot read.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Previous {
    pub manifest: Manifest,
    pub file: FileId,
    pub size: FileSize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub release: Option<Release>,
    #[ts(type = "Record<string, unknown>")]
    pub data: BTreeMap<DataKey, serde_json::Value>,
    pub badges: BTreeMap<TaskId, Badge>,
    /// None for a version kept before marks were, as a server or a copy from before them has it.
    #[serde(default)]
    #[ts(as = "Option<BTreeMap<Date, Mark>>", optional)]
    pub marks: BTreeMap<Date, Mark>,
}

/// A newer version of a plugin from GitHub, kept until the user agrees to what more it may do.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Pending {
    pub manifest: Manifest,
    pub file: FileId,
    pub size: FileSize,
    pub release: Release,
}

/// The GitHub release a plugin's package was downloaded from, as it was then (docs/design/plugins/package.md#插件包).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Release {
    /// Not known when GitHub's API turned the server away for the hour (docs/design/plugins/install.md).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub published_at: Option<i64>,
    /// What changed, in Markdown; empty when it says nothing.
    pub notes: String,
}

impl Package {
    /// What its file is.
    pub fn media_type() -> MediaType {
        MediaType::try_from("application/zip".to_owned()).expect("a media type")
    }

    /// The packages it keeps, each in use: its own, the one before and the one waiting.
    pub fn files(&self) -> impl Iterator<Item = (FileId, FileSize)> + '_ {
        let previous = self.previous.as_ref().map(|p| (p.file, p.size));
        [Some((self.file, self.size)), previous, self.pending.as_ref().map(|p| (p.file, p.size))].into_iter().flatten()
    }
}

text_type!(
    /// A key in a plugin's data.
    DataKey,
    |s| if (1..=200).contains(&s.chars().count()) { Ok(s) } else { Err(tr!("键应为 1 到 200 个字")) }
);

/// The most of its data a plugin keeps, keys and values written as JSON, in bytes.
pub const PLUGIN_DATA_MAX: usize = 1 << 20;

/// A value a plugin keeps under a key, the user's (docs/design/plugins/data.md).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PluginData {
    pub plugin: PluginId,
    pub key: DataKey,
    #[ts(type = "unknown")]
    pub value: serde_json::Value,
}

impl PluginData {
    /// How much of `PLUGIN_DATA_MAX` it takes.
    pub fn size(&self) -> usize {
        self.key.as_str().len() + self.text().len()
    }

    /// The value as JavaScript's `JSON.stringify` writes it, which a web page counts its size by: as
    /// serde_json does, but numbers as JavaScript has them (`1` for `1.0`, `0.000001` for `1e-6`,
    /// `10000000000000000` for `9999999999999999`).
    pub fn text(&self) -> String {
        let mut out = Vec::new();
        self.value.serialize(&mut serde_json::Serializer::with_formatter(&mut out, Js)).expect("JSON serializes");
        String::from_utf8(out).expect("JSON is UTF-8")
    }

    /// As it is kept and read back: its numbers as JavaScript has them.
    pub fn kept(self) -> PluginData {
        let value = serde_json::from_str(&self.text()).expect("its own JSON");
        PluginData { value, ..self }
    }
}

struct Js;

// JavaScript reads every number as an f64, rounding integers past 2^53.
impl serde_json::ser::Formatter for Js {
    fn write_f64<W: ?Sized + std::io::Write>(&mut self, w: &mut W, x: f64) -> std::io::Result<()> {
        w.write_all(js_number(x).as_bytes())
    }

    fn write_i64<W: ?Sized + std::io::Write>(&mut self, w: &mut W, x: i64) -> std::io::Result<()> {
        w.write_all(js_number(x as f64).as_bytes())
    }

    fn write_u64<W: ?Sized + std::io::Write>(&mut self, w: &mut W, x: u64) -> std::io::Result<()> {
        w.write_all(js_number(x as f64).as_bytes())
    }
}

/// `x` as ECMAScript's Number::toString writes it, from the same shortest digits as Rust's.
fn js_number(x: f64) -> String {
    if x == 0.0 {
        return "0".to_owned();
    }
    let sign = if x < 0.0 { "-" } else { "" };
    let sci = format!("{:e}", x.abs());
    let (mantissa, exp) = sci.split_once('e').expect("an exponent");
    let digits = mantissa.replace('.', "");
    let k = digits.len() as i32;
    let n = exp.parse::<i32>().expect("an exponent") + 1;
    let body = if k <= n && n <= 21 {
        format!("{digits}{}", "0".repeat((n - k) as usize))
    } else if 0 < n && n <= 21 {
        format!("{}.{}", &digits[..n as usize], &digits[n as usize..])
    } else if -6 < n && n <= 0 {
        format!("0.{}{digits}", "0".repeat(-n as usize))
    } else {
        let e = if n > 0 { format!("+{}", n - 1) } else { (n - 1).to_string() };
        if k == 1 { format!("{digits}e{e}") } else { format!("{}.{}e{e}", &digits[..1], &digits[1..]) }
    };
    format!("{sign}{body}")
}

text_type!(
    /// What a badge says: up to 8 characters, on one line.
    BadgeText,
    |s| {
        let t = s.trim();
        if !t.is_empty() && t.chars().count() <= 8 && !t.contains(['\n', '\r']) {
            Ok(t.to_owned())
        } else {
            Err(tr!("小标签的文字应为 1 到 8 个字，仅一行"))
        }
    }
);

text_enum!(
    /// A badge's colour, of the theme's.
    BadgeColor { Primary = "primary", Error = "error", Warn = "warn", Neutral = "neutral" }
);

text_enum!(
    /// Where a badge goes on a task's row: right after the title, rather than with the tags under it, where it may not
    /// fit (docs/ui/plugins.md#小标签).
    BadgePlace { Title = "title" }
);

/// What a plugin puts on a task's row and in its details.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[ts(export)]
pub struct Badge {
    pub text: BadgeText,
    pub color: BadgeColor,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub place: Option<BadgePlace>,
    /// What the task sorts by, the smallest first, where the user lists a folder by the plugin's badges
    /// (docs/design/plugins/runtime.md).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub rank: Option<i32>,
}

/// A plugin's badge on a task, the user's: one for each plugin and task.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PluginBadge {
    pub plugin: PluginId,
    pub task: TaskId,
    pub text: BadgeText,
    pub color: BadgeColor,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub place: Option<BadgePlace>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub rank: Option<i32>,
}

text_type!(
    /// What a mark on a day says: up to 4 characters, on one line.
    MarkText,
    |s| {
        let t = s.trim();
        if !t.is_empty() && t.chars().count() <= 4 && !t.contains(['\n', '\r']) {
            Ok(t.to_owned())
        } else {
            Err(tr!("日历上的标记应为 1 到 4 个字，仅一行"))
        }
    }
);

/// What a plugin puts on a day in the calendar (docs/design/plugins/runtime.md).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[ts(export)]
pub struct Mark {
    pub text: MarkText,
    pub color: BadgeColor,
}

/// A plugin's mark on a day, the user's: one for each plugin and day.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PluginMark {
    pub plugin: PluginId,
    pub day: Date,
    pub text: MarkText,
    pub color: BadgeColor,
}

/// The most days a plugin marks.
pub const MARKS_MAX: usize = 2000;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_repository_is_known_however_it_is_written() {
        for said in [
            "JunieXD/Pomodoro",
            " https://github.com/juniexd/pomodoro.git ",
            "github.com/JunieXD/pomodoro/releases?q=1",
            "www.github.com/juniexd/pomodoro#readme",
        ] {
            assert_eq!(PluginId::repository(said).map(String::from), Ok("juniexd/pomodoro".to_owned()), "{said}");
        }
        for said in ["pomodoro", "file/pomodoro", "https://gitlab.com/a/b", "a/b c", ""] {
            assert!(PluginId::repository(said).is_err(), "{said}");
        }
    }

    #[test]
    fn data_is_written_as_in_javascript() {
        // What JSON.stringify gives for each, read from the JSON on the left.
        let cases = [
            ("1.0", "1"),
            ("-2.50", "-2.5"),
            ("0.1", "0.1"),
            ("1e-6", "0.000001"),
            ("1.5e-7", "1.5e-7"),
            ("1e20", "100000000000000000000"),
            ("1e21", "1e+21"),
            ("1.2345e300", "1.2345e+300"),
            ("123456.789", "123456.789"),
            ("-0.0", "0"),
            ("5e-324", "5e-324"),
            ("1.0119376818971761e-10", "1.0119376818971761e-10"),
            ("1.7976931348623157e308", "1.7976931348623157e+308"),
            ("9007199254740993.5", "9007199254740994"),
            ("42", "42"),
            ("9007199254740993", "9007199254740992"),
            ("9999999999999999", "10000000000000000"),
            ("-9999999999999999", "-10000000000000000"),
            ("18446744073709551615", "18446744073709552000"),
            (r#"{"a":[1.0,"é\n"],"b":null}"#, r#"{"a":[1,"é\n"],"b":null}"#),
        ];
        for (json, js) in cases {
            let d = PluginData {
                plugin: PluginId::try_from("file/p".to_owned()).unwrap(),
                key: DataKey::try_from("k".to_owned()).unwrap(),
                value: serde_json::from_str(json).unwrap(),
            };
            assert_eq!(d.text(), js, "{json}");
            assert_eq!(d.size(), 1 + js.len());
            let kept = d.kept();
            assert_eq!((kept.text(), kept.value), (js.to_owned(), serde_json::from_str::<serde_json::Value>(js).unwrap()), "{json}");
        }
    }
}
