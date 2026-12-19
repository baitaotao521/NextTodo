//! A plugin's `plugin.json` (docs/design/plugins/package.md#插件包): what it is, what it adds and what it asks for.
//! The server installs none whose `plugin.json` is not so; whether it is written well, the check tool says.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Deserializer, Serialize, Serializer};
use ts_rs::TS;

use super::{DeviceKind, Enabled, EnabledKind, Language, PluginId, PluginTheme};
use crate::tr;

/// What a plugin says in the languages NextTodo has, one at least: where it says nothing in one, the
/// other.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(try_from = "BTreeMap<Language, String>", into = "BTreeMap<Language, String>")]
#[ts(export, as = "BTreeMap<Language, String>")]
pub struct Localized(BTreeMap<Language, String>);

impl Localized {
    /// In `language`, or else the other.
    pub fn of(&self, language: Language) -> &str {
        self.0.get(&language).or_else(|| self.0.values().next()).expect("one at least")
    }

    /// Whether it is said in `language`.
    pub fn has(&self, language: Language) -> bool {
        self.0.contains_key(&language)
    }

    /// Whether it is `s` in one of its languages.
    pub fn says(&self, s: &str) -> bool {
        self.0.values().any(|v| v == s)
    }
}

impl TryFrom<BTreeMap<Language, String>> for Localized {
    type Error = String;

    fn try_from(said: BTreeMap<Language, String>) -> Result<Self, String> {
        if said.is_empty() {
            return Err(tr!("须至少包含一种语言"));
        }
        if said.values().any(|s| s.trim().is_empty() || s.chars().count() > 500) {
            return Err(tr!("文字不能为空，最多 500 字"));
        }
        Ok(Self(said))
    }
}

impl From<Localized> for BTreeMap<Language, String> {
    fn from(s: Localized) -> Self {
        s.0
    }
}

text_type!(
    /// A version, as semantic versioning has it: `1.2.0`, `2.0.0-beta.1`.
    PluginVersion,
    |s| {
        let (core, pre) = s.split_once('-').unwrap_or((&s, ""));
        let numbers: Vec<&str> = core.split('.').collect();
        let number = |n: &&str| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()) && (n.len() == 1 || !n.starts_with('0'));
        let ok = numbers.len() == 3
            && numbers.iter().all(number)
            && (s == core
                || (!pre.is_empty() && pre.split('.').all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'))))
            && s.len() <= 64;
        if ok { Ok(s) } else { Err(tr!("版本号应为语义化版本，如 1.2.0")) }
    }
);

text_type!(
    /// The version of the API a plugin asks for: `1.3` is 1.3 or a later 1.x (docs/design/plugins/package.md#接口和版本).
    ApiVersion,
    |s| {
        let ok = s.split_once('.').is_some_and(|(major, minor)| {
            [major, minor].iter().all(|n| !n.is_empty() && n.len() <= 4 && n.bytes().all(|b| b.is_ascii_digit()))
        });
        if ok { Ok(s) } else { Err(tr!("接口版本应为“大版本.小版本”，如 1.0")) }
    }
);

/// The version of the API this NextTodo has, the server and every device of one release alike: `api` in
/// plugin.json asks for one of its major version up to it.
pub const API_VERSION: (u32, u32) = (1, 4);

impl ApiVersion {
    /// Its major and minor version.
    pub fn parts(&self) -> (u32, u32) {
        let (major, minor) = self.as_str().split_once('.').expect("checked");
        (major.parse().expect("checked"), minor.parse().expect("checked"))
    }
}

/// What a `plugin.json` asks for, read before the rest of it: one asking for a newer API than this NextTodo has
/// is turned down as such, not for fields this NextTodo doesn't know.
#[derive(Deserialize)]
pub struct Asks {
    pub api: ApiVersion,
}

text_type!(
    /// A file in a plugin's package: a path in it, its folders split by `/`.
    PackagePath,
    |s| {
        let ok = !s.is_empty()
            && s.len() <= 200
            && !s.starts_with('/')
            && !s.contains('\\')
            && s.split('/').all(|part| !matches!(part, "" | "." | ".."));
        if ok { Ok(s) } else { Err(tr!("文件路径应为包内的相对路径")) }
    }
);

text_type!(
    /// What a plugin calls one of its pages, views, panels or menu items: lowercase letters, digits and
    /// hyphens.
    PlaceId,
    |s| {
        let ok = !s.is_empty() && s.len() <= 40 && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
        if ok { Ok(s) } else { Err(tr!("ID 仅可包含小写字母、数字和短横线，最多 40 个字符")) }
    }
);

text_type!(
    /// A website a plugin connects to: `api.example.com`, every one under a domain `*.example.org`, or
    /// any `*`.
    Site,
    |s| {
        let host = s.strip_prefix("*.").unwrap_or(&s);
        let ok = s == "*"
            || (host.len() <= 253
                && host.contains('.')
                && host.split('.').all(|label| {
                    !label.is_empty()
                        && label.len() <= 63
                        && !label.starts_with('-')
                        && !label.ends_with('-')
                        && label.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
                }));
        if ok { Ok(s) } else { Err(tr!("网站应为小写的域名，如 api.example.com、*.example.org，或 *")) }
    }
);

text_type!(
    /// What a plugin calls one of the actions it gives agents: lowercase letters, digits and underscores.
    ActionId,
    |s| {
        let ok = !s.is_empty() && s.len() <= 32 && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_');
        if ok { Ok(s) } else { Err(tr!("动作 ID 仅可包含小写字母、数字和下划线，最多 32 个字符")) }
    }
);

text_enum!(
    /// What a plugin is for, as the community list sorts them.
    Category {
        View = "view", Focus = "focus", Habit = "habit", Stats = "stats", Reminder = "reminder",
        Integration = "integration", Theme = "theme", Tool = "tool", Entertainment = "entertainment", Other = "other",
    }
);

text_enum!(
    /// What a plugin may do beyond its own place (docs/design/plugins/permissions.md).
    Permission {
        Read = "read", Write = "write", Network = "network", Notify = "notify", Undo = "undo", Attach = "attach",
        Settings = "settings", Share = "share", Ai = "ai", Clipboard = "clipboard", Backup = "backup", Location = "location",
    }
);

text_enum!(
    /// Where a panel goes: under a task's description in its details, above “接下来”, or in the desktop app's menu bar
    /// panel (since 1.2).
    PanelAt {
        Detail = "detail", Next = "next", Tray = "tray",
    }
);

text_enum!(
    /// What a menu item is in the menu of.
    MenuOn {
        Task = "task", Folder = "folder",
    }
);

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Author {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub url: Option<String>,
}

/// A page of its own, or a view of a folder: listed with its title and icon.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Page {
    pub id: PlaceId,
    pub title: Localized,
    pub icon: PackagePath,
    pub file: PackagePath,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Panel {
    pub id: PlaceId,
    pub at: PanelAt,
    pub file: PackagePath,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Menu {
    pub id: PlaceId,
    pub on: MenuOn,
    pub title: Localized,
    pub file: PackagePath,
}

/// A dialog the plugin opens itself, over the whole window (`nt.ui.dialog`). Since 1.2.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Dialog {
    pub id: PlaceId,
    pub file: PackagePath,
}

/// What a plugin tells agents and lets them do, through its background (docs/design/plugins/agent.md).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Agent {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub about: Option<Localized>,
    pub actions: Vec<Action>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Action {
    pub id: ActionId,
    pub description: Localized,
    /// The JSON Schema of its arguments, an object.
    #[ts(type = "Record<string, unknown>")]
    pub params: serde_json::Map<String, serde_json::Value>,
    /// Whether it may change anything; one that may not, read-only tokens run too.
    #[serde(default = "yes", skip_serializing_if = "is_yes")]
    #[ts(optional, as = "Option<bool>")]
    pub changes: bool,
    /// Whether it waits, when no device can run it, until one can.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(optional, as = "Option<bool>")]
    pub queue: bool,
}

pub(crate) fn yes() -> bool {
    true
}

pub(crate) fn is_yes(b: &bool) -> bool {
    *b
}

/// What the user can do in their own lists with a plugin's badges (docs/design/plugins/runtime.md): pick them in
/// the filters, and list a folder by their ranks, under the name `sort` in its sort menu.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct BadgeUse {
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(optional, as = "Option<bool>")]
    pub filter: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub sort: Option<Localized>,
}

/// A plugin's `plugin.json`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(remote = "Self", deny_unknown_fields)]
#[ts(export)]
pub struct Manifest {
    pub name: Localized,
    pub description: Localized,
    pub author: Author,
    pub version: PluginVersion,
    pub api: ApiVersion,
    pub categories: BTreeSet<Category>,
    pub icon: PackagePath,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(optional, as = "Option<Vec<PackagePath>>")]
    pub screenshots: Vec<PackagePath>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub homepage: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub license: Option<String>,
    pub screens: BTreeSet<DeviceKind>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(optional, as = "Option<bool>")]
    pub one_device: bool,
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    #[ts(optional, as = "Option<BTreeSet<Permission>>")]
    pub permissions: BTreeSet<Permission>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(optional, as = "Option<Vec<Site>>")]
    pub network: Vec<Site>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub network_reason: Option<Localized>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(optional, as = "Option<Vec<Page>>")]
    pub pages: Vec<Page>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(optional, as = "Option<Vec<Page>>")]
    pub views: Vec<Page>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(optional, as = "Option<Vec<Panel>>")]
    pub panels: Vec<Panel>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(optional, as = "Option<Vec<Menu>>")]
    pub menus: Vec<Menu>,
    /// Since 1.2: asking for it written empty too, which older versions refuse.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub dialogs: Option<Vec<Dialog>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub settings: Option<PackagePath>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub background: Option<PackagePath>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(optional, as = "Option<Vec<PluginTheme>>")]
    pub themes: Vec<PluginTheme>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub badges: Option<BadgeUse>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub agent: Option<Agent>,
}

/// Checked as a whole too, as written.
impl<'de> Deserialize<'de> for Manifest {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let m = Manifest::deserialize(d)?;
        m.check().map_err(serde::de::Error::custom)?;
        Ok(m)
    }
}

impl Serialize for Manifest {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        Manifest::serialize(self, s)
    }
}

/// Whether `u` is a web address a link may open: http or https.
pub fn web_link(u: &str) -> bool {
    (u.starts_with("https://") || u.starts_with("http://")) && u.len() <= 2000 && !u.contains(char::is_whitespace)
}

impl Manifest {
    /// Its themes each with every combination of their options' choices (`PluginTheme::check_combinations`).
    pub fn check_combinations(&self) -> Result<(), String> {
        self.themes.iter().try_for_each(PluginTheme::check_combinations)
    }

    fn check(&self) -> Result<(), String> {
        if !(1..=3).contains(&self.categories.len()) {
            return Err(tr!("分类须为 1 到 3 个"));
        }
        if self.screens.is_empty() {
            return Err(tr!("screens 须至少包含一种设备"));
        }
        if self.screenshots.len() > 5 {
            return Err(tr!("截图最多 5 张"));
        }
        let networked = self.permissions.contains(&Permission::Network);
        if networked == self.network.is_empty() || networked != self.network_reason.is_some() {
            return Err(tr!("申请 network 权限时须填写 network 和 network_reason，未申请时不填"));
        }
        let since_1_2 =
            [Permission::Undo, Permission::Attach, Permission::Settings, Permission::Share, Permission::Ai, Permission::Clipboard];
        if self.api.parts() < (1, 2) && since_1_2.iter().any(|p| self.permissions.contains(p)) {
            return Err(tr!("申请 undo、attach、settings、share、ai、clipboard 权限的插件，接口版本须为 1.2 或更高"));
        }
        if self.api.parts() < (1, 3) && [Permission::Backup, Permission::Location].iter().any(|p| self.permissions.contains(p)) {
            return Err(tr!("申请 backup、location 权限的插件，接口版本须为 1.3 或更高"));
        }
        if self.api.parts() < (1, 2) && self.themes.iter().any(PluginTheme::since_1_2) {
            return Err(tr!("主题基于玻璃，或带样子、字体文件、背景、完成音效、标题字体、主题色的插件，接口版本须为 1.2 或更高"));
        }
        if self.api.parts() < (1, 3) && self.themes.iter().any(PluginTheme::since_1_3) {
            return Err(tr!("主题用了接口 1.3 才有的颜色、样子或素材的插件，接口版本须为 1.3 或更高"));
        }
        if self.api.parts() < (1, 4) && self.themes.iter().any(PluginTheme::since_1_4) {
            return Err(tr!("主题换了时段开始的图标的插件，接口版本须为 1.4 或更高"));
        }
        if self.api.parts() < (1, 4) && self.categories.iter().any(|c| matches!(c, Category::Entertainment | Category::Other)) {
            return Err(tr!("分类有 entertainment、other 的插件，接口版本须为 1.4 或更高"));
        }
        if self.api.parts() < (1, 2) && self.badges.is_some() {
            return Err(tr!("用小标签筛选、排序的插件，接口版本须为 1.2 或更高"));
        }
        if self.api.parts() < (1, 2) && self.panels.iter().any(|p| p.at == PanelAt::Tray) {
            return Err(tr!("面板放在菜单栏小窗的插件，接口版本须为 1.2 或更高"));
        }
        if self.api.parts() < (1, 2) && self.dialogs.is_some() {
            return Err(tr!("有对话框的插件，接口版本须为 1.2 或更高"));
        }
        let has = |p| self.permissions.contains(&p);
        if has(Permission::Undo) && !has(Permission::Write) {
            return Err(tr!("申请 undo 权限的插件须同时申请 write：撤销会修改事项，批次要从改动记录里找"));
        }
        if has(Permission::Share) && !has(Permission::Read) && !has(Permission::Write) {
            return Err(tr!("申请 share 权限的插件须同时申请 read 或 write：管理共享要看到文件夹和成员"));
        }
        let unique = |ids: Vec<&PlaceId>| ids.len() == ids.iter().collect::<BTreeSet<_>>().len();
        if !(unique(self.pages.iter().map(|p| &p.id).collect())
            && unique(self.views.iter().map(|p| &p.id).collect())
            && unique(self.panels.iter().map(|p| &p.id).collect())
            && unique(self.menus.iter().map(|m| &m.id).collect())
            && unique(self.dialogs.iter().flatten().map(|d| &d.id).collect())
            && unique(self.themes.iter().map(|t| &t.id).collect()))
        {
            return Err(tr!("同一种扩展点的 ID 不能重复"));
        }
        if !self.homepage.iter().chain(&self.author.url).all(|u| web_link(u)) {
            return Err(tr!("主页和作者的链接应为 http 或 https 网址"));
        }
        for theme in &self.themes {
            theme.check()?;
        }
        if let Some(agent) = &self.agent {
            if self.api.parts() < (1, 1) {
                return Err(tr!("有给 agent 的说明或动作的插件，接口版本须为 1.1 或更高"));
            }
            if !agent.actions.is_empty() && self.background.is_none() {
                return Err(tr!("有给 agent 的动作的插件须有后台"));
            }
            if agent.actions.iter().map(|a| &a.id).collect::<BTreeSet<_>>().len() != agent.actions.len() {
                return Err(tr!("动作的 ID 不能重复"));
            }
            for a in &agent.actions {
                if a.params.get("type") != Some(&serde_json::Value::from("object")) {
                    return Err(tr!("动作“{{action}}”的 params 须为 type 是 object 的 JSON Schema", action = a.id.as_str()));
                }
                if a.queue && !a.changes {
                    return Err(tr!("动作“{{action}}”只读，不能排队", action = a.id.as_str()));
                }
            }
        }
        let places = [self.pages.len(), self.views.len(), self.panels.len(), self.menus.len(), self.themes.len()];
        if places.iter().all(|&n| n == 0) && self.settings.is_none() && self.background.is_none() {
            return Err(tr!("插件须至少包含一个页面、视图、面板、菜单项、设置页、后台或主题"));
        }
        Ok(())
    }

    /// What it is known by installed from a file: `file/` and its English name in lowercase letters, digits
    /// and hyphens.
    pub fn file_plugin(&self) -> PluginId {
        let mut s = String::new();
        for c in self.name.of(Language::En).chars().flat_map(char::to_lowercase) {
            if c.is_ascii_alphanumeric() {
                s.push(c);
            } else if !s.is_empty() && !s.ends_with('-') {
                s.push('-');
            }
        }
        let s = s[..s.len().min(64)].trim_end_matches('-');
        PluginId::try_from(format!("file/{}", if s.is_empty() { "plugin" } else { s })).expect("a name of letters, digits and hyphens")
    }

    /// Where it is turned on once installed, unless said: on the devices it is made for; nowhere when it
    /// should be on one alone, not knowing which (docs/design/plugins.md#启用和设备).
    pub fn default_on(&self) -> Enabled {
        let phone = self.screens.contains(&DeviceKind::Phone);
        let computer = self.screens.contains(&DeviceKind::Computer);
        Enabled::Kind(match (self.one_device, phone, computer) {
            (true, _, _) => EnabledKind::None,
            (false, true, false) => EnabledKind::Phones,
            (false, false, true) => EnabledKind::Computers,
            _ => EnabledKind::All,
        })
    }

    /// Every file it names, for the package to have.
    pub fn files(&self) -> impl Iterator<Item = &PackagePath> {
        let pages = self.pages.iter().chain(&self.views).flat_map(|p| [&p.icon, &p.file]);
        std::iter::once(&self.icon)
            .chain(&self.screenshots)
            .chain(pages)
            .chain(self.panels.iter().map(|p| &p.file))
            .chain(self.menus.iter().map(|m| &m.file))
            .chain(self.dialogs.iter().flatten().map(|d| &d.file))
            .chain(&self.settings)
            .chain(&self.background)
            .chain(self.themes.iter().flat_map(PluginTheme::files))
    }

    /// Whether, in place of `old`, it may do what the user did not agree to: another permission, a site
    /// other than `old`'s unless that is any, or running in the background (docs/design/plugins/permissions.md).
    pub fn asks_more_than(&self, old: &Manifest) -> bool {
        let any = old.network.iter().any(|s| s.as_str() == "*");
        !self.permissions.is_subset(&old.permissions)
            || (!any && self.network.iter().any(|s| !old.network.contains(s)))
            || (self.background.is_some() && old.background.is_none())
    }
}

impl PluginVersion {
    /// Whether it comes after `other` as semantic versioning orders versions: by their numbers, a release
    /// after its pre-releases, and these by their parts, numbers before words.
    pub fn newer_than(&self, other: &Self) -> bool {
        self.order() > other.order()
    }

    /// Its numbers, whether it is a release, and its pre-release's parts, in the order to compare them.
    fn order(&self) -> (Vec<Number<'_>>, bool, Vec<Part<'_>>) {
        let (core, pre) = self.as_str().split_once('-').unwrap_or((self.as_str(), ""));
        let part = |p| if Number::is(p) { Part::Number(Number::of(p)) } else { Part::Word(p) };
        let parts = if pre.is_empty() { Vec::new() } else { pre.split('.').map(part).collect() };
        (core.split('.').map(Number::of).collect(), pre.is_empty(), parts)
    }
}

/// A number as written, compared by its value however long it is: its digits after any leading zeros, the
/// fewer the smaller.
#[derive(PartialEq, Eq, PartialOrd, Ord)]
struct Number<'a>(usize, &'a str);

impl<'a> Number<'a> {
    fn is(s: &str) -> bool {
        s.bytes().all(|b| b.is_ascii_digit())
    }

    fn of(s: &'a str) -> Self {
        let digits = s.trim_start_matches('0');
        Number(digits.len(), digits)
    }
}

/// A part of a pre-release, numbers sorting before words.
#[derive(PartialEq, Eq, PartialOrd, Ord)]
enum Part<'a> {
    Number(Number<'a>),
    Word(&'a str),
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;

    fn pomodoro() -> Value {
        json!({
            "name": { "zh": "番茄钟", "en": "Pomodoro" },
            "description": { "zh": "专注 25 分钟" },
            "author": { "name": "Junie" },
            "version": "1.2.0",
            "api": "1.0",
            "categories": ["focus"],
            "icon": "icon.svg",
            "screens": ["phone", "computer"],
            "permissions": ["read", "network"],
            "network": ["api.example.com"],
            "network_reason": { "zh": "同步番茄数" },
            "pages": [{ "id": "timer", "title": { "zh": "番茄钟" }, "icon": "timer.svg", "file": "timer.html" }],
            "panels": [{ "id": "count", "at": "detail", "file": "count.html" }]
        })
    }

    fn read(m: Value) -> Result<Manifest, String> {
        serde_json::from_value(m).map_err(|e| e.to_string())
    }

    #[test]
    fn reads_a_plugin_json_and_the_files_it_names() {
        let m = read(pomodoro()).unwrap();
        assert_eq!(m.name.of(Language::En), "Pomodoro");
        assert_eq!(m.file_plugin().as_str(), "file/pomodoro");
        assert_eq!(m.description.of(Language::En), "专注 25 分钟");
        let files: Vec<&str> = m.files().map(PackagePath::as_str).collect();
        assert_eq!(files, ["icon.svg", "timer.svg", "timer.html", "count.html"]);
    }

    #[test]
    fn turns_down_what_cannot_be_installed() {
        let with = |key: &str, value: Value| {
            let mut m = pomodoro();
            m[key] = value;
            read(m)
        };
        // Connecting without saying where and why, or saying so without asking.
        assert!(with("network", json!([])).is_err());
        assert!(with("permissions", json!(["read"])).is_err());
        assert!(with("version", json!("1.2")).is_err());
        assert!(with("icon", json!("../icon.svg")).is_err());
        assert!(with("network", json!(["HTTP://x.com"])).is_err());
        assert!(with("categories", json!([])).is_err());
        assert!(with("homepage", json!("javascript:alert(1)")).is_err());
        let twice = json!([{ "id": "a", "at": "next", "file": "a.html" }, { "id": "a", "at": "detail", "file": "b.html" }]);
        assert!(with("panels", twice).is_err());
        assert!(with("unknown", json!(1)).is_err());
        let mut nothing = pomodoro();
        nothing.as_object_mut().unwrap().retain(|k, _| !matches!(k.as_str(), "pages" | "panels"));
        assert!(read(nothing).is_err());
    }

    #[test]
    fn asks_for_the_api_of_a_field_written_empty() {
        // Older versions refuse a field they don't know, empty or not.
        let with = |api: &str, set: &dyn Fn(&mut Value)| {
            let mut m = pomodoro();
            m["api"] = json!(api);
            m["themes"] = json!([{ "id": "t", "name": { "zh": "主题" }, "base": "plain", "light": {}, "dark": {} }]);
            set(&mut m);
            read(m)
        };
        assert!(with("1.2", &|_| ()).is_ok());
        assert!(with("1.2", &|m| m["themes"][0]["folders"] = json!({})).is_err());
        assert!(with("1.3", &|m| m["themes"][0]["folders"] = json!({})).is_ok());
        assert!(with("1.1", &|m| m["themes"][0]["fonts"] = json!([])).is_err());
        assert!(with("1.1", &|m| m["dialogs"] = json!([])).is_err());
        assert!(with("1.2", &|m| m["dialogs"] = json!([])).is_ok());
        // Nor a category they don't know.
        assert!(with("1.3", &|m| m["categories"] = json!(["entertainment"])).is_err());
        assert!(with("1.4", &|m| m["categories"] = json!(["other"])).is_ok());
    }

    #[test]
    fn orders_versions_as_semantic_versioning_does() {
        let v = |s: &str| PluginVersion::try_from(s.to_owned()).unwrap();
        let ordered = [
            "1.0.0-alpha",
            "1.0.0-alpha.1",
            "1.0.0-alpha.beta",
            "1.0.0-beta",
            "1.0.0-beta.2",
            "1.0.0-beta.11",
            "1.0.0-rc.1",
            "1.0.0",
            "1.0.1",
            "1.2.0",
            "1.10.0",
            "2.0.0",
            "100000000000000000000000.0.0",
        ];
        for pair in ordered.windows(2) {
            assert!(v(pair[1]).newer_than(&v(pair[0])), "{} after {}", pair[1], pair[0]);
            assert!(!v(pair[0]).newer_than(&v(pair[1])), "{} not after {}", pair[0], pair[1]);
        }
        assert!(!v("1.2.0").newer_than(&v("1.2.0")));
    }

    #[test]
    fn asks_more_with_another_permission_site_or_a_background() {
        let old = read(pomodoro()).unwrap();
        let with = |key: &str, value: Value| {
            let mut m = pomodoro();
            m[key] = value;
            read(m).unwrap()
        };
        // Only more to see: a page.
        let page = json!([{ "id": "timer", "title": { "zh": "番茄钟" }, "icon": "timer.svg", "file": "timer.html" },
            { "id": "stats", "title": { "zh": "统计" }, "icon": "timer.svg", "file": "stats.html" }]);
        assert!(!with("pages", page).asks_more_than(&old));
        assert!(!with("network", json!(["api.example.com"])).asks_more_than(&old));
        assert!(with("permissions", json!(["read", "write", "network"])).asks_more_than(&old));
        assert!(with("network", json!(["api.example.com", "cdn.example.com"])).asks_more_than(&old));
        assert!(with("background", json!("bg.js")).asks_more_than(&old));
        // Any site already.
        let any = with("network", json!(["*"]));
        assert!(!with("network", json!(["cdn.example.com"])).asks_more_than(&any));
    }
}

/// [`API_VERSION`] for the web, written where the TypeScript types go.
#[test]
fn export_bindings_api_version() {
    let dir = std::env::var("TS_RS_EXPORT_DIR").expect("TS_RS_EXPORT_DIR");
    let (major, minor) = API_VERSION;
    let ts = format!(
        "// This file was generated from API_VERSION in crates/core/src/model/manifest.rs. Do not edit this file manually.\n\n\
         /** The version of the API this NextTodo has: `api` in plugin.json asks for one of its major version up to it. */\n\
         export const API_VERSION = \"{major}.{minor}\";\n"
    );
    std::fs::write(format!("{dir}/API_VERSION.ts"), ts).expect("the version is written");
}

/// The JSON Schema of `plugin.json`, for plugins' authors' editors (@nexttodo/plugin, packages/plugin): written
/// where the TypeScript types go, as they are.
#[test]
fn export_bindings_manifest_schema() {
    let dir = std::env::var("TS_RS_EXPORT_DIR").expect("TS_RS_EXPORT_DIR");
    let schema = serde_json::to_string_pretty(&schemars::schema_for!(Manifest)).expect("a schema serializes");
    std::fs::write(format!("{dir}/Manifest.schema.json"), schema + "\n").expect("the schema is written");
}
