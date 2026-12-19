//! Plugins' packages (docs/design/plugins/package.md#插件包): read as the server installs them, and checked as the
//! check tool of @nexttodo/plugin tells their authors what goes against the rules for plugins
//! (docs/design/plugins/develop.md#开发规范), one and the same code.

use std::collections::{BTreeMap, BTreeSet};
use std::io::{Cursor, Read, Write};

use nexttodo_core::model::{
    API_VERSION, ApiVersion, Asks, Language, Localized, MAX_FILE_SIZE, Manifest, PackagePath, Permission, PluginTheme,
};
use nexttodo_core::tr;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

#[cfg(target_family = "wasm")]
mod wasm;

/// The most files a package may have.
const MAX_FILES: usize = 1000;

/// A package read: its `plugin.json`, and its files by their paths.
pub struct Unpacked {
    pub manifest: Manifest,
    pub files: BTreeMap<PackagePath, Vec<u8>>,
}

/// Why a package cannot be installed.
#[derive(Debug, PartialEq, Eq)]
pub enum Refused {
    /// It asks for a version of the API newer than this NextTodo has, whose `plugin.json` this NextTodo may well not
    /// read.
    Newer,
    /// What is wrong with it.
    Invalid(String),
}

impl From<String> for Refused {
    fn from(m: String) -> Self {
        Self::Invalid(m)
    }
}

fn unreadable(e: zip::result::ZipError) -> String {
    tr!("插件包不是有效的 zip 文件：{{e}}", e = e.to_string())
}

/// Reads package `zip`, or says why it cannot be installed.
pub fn unpack(zip: &[u8]) -> Result<Unpacked, Refused> {
    // No larger than a file uploaded or downloaded may be, what the Mac adds included.
    if zip.len() > MAX_FILE_SIZE as usize {
        return Err(tr!("插件包不可超过 20 MB").into());
    }
    let mut archive = ZipArchive::new(Cursor::new(zip)).map_err(unreadable)?;
    // Of a name twice, the archive reads only one.
    if archive.has_duplicate_names() {
        return Err(tr!("插件包中有同名的文件").into());
    }
    let (mut files, mut total) = (BTreeMap::new(), 0_u64);
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(unreadable)?;
        let raw = entry.name().map_err(unreadable)?.into_owned();
        // What the Mac's Archive Utility adds of its own.
        if entry.is_dir() || raw.starts_with("__MACOSX/") {
            continue;
        }
        if files.len() == MAX_FILES {
            return Err(tr!("插件包最多 {{count}} 个文件", count = MAX_FILES).into());
        }
        let name = PackagePath::try_from(raw.clone()).map_err(|m| format!("{raw}：{m}"))?;
        let size = entry.size();
        total += size;
        if total > u64::from(MAX_FILE_SIZE) {
            return Err(tr!("插件包解压后不可超过 20 MB").into());
        }
        let mut bytes = Vec::with_capacity(usize::try_from(size).unwrap_or(0));
        // Its size as said, which a broken or crafted package may not keep to.
        entry.by_ref().take(size + 1).read_to_end(&mut bytes).map_err(|e| tr!("插件包读取失败：{{e}}", e = e.to_string()))?;
        if bytes.len() as u64 != size {
            return Err(tr!("插件包读取失败：{{e}}", e = name.as_str()).into());
        }
        // A name written in two encodings.
        if files.insert(name, bytes).is_some() {
            return Err(tr!("插件包中有同名的文件").into());
        }
    }
    let files = unwrapped(files);
    let json = files.get(&path("plugin.json")).ok_or_else(|| tr!("插件包的根目录中缺少 plugin.json"))?;
    // Its API first, for one newer than this NextTodo's not to be turned down for fields this NextTodo doesn't know.
    if let Ok(Asks { api }) = serde_json::from_slice::<Asks>(json) {
        asking(&api)?;
    }
    let manifest = serde_json::from_slice::<Manifest>(json).map_err(|e| tr!("plugin.json 不符合要求：{{e}}", e = e.to_string()))?;
    manifest.check_combinations().map_err(|e| tr!("plugin.json 不符合要求：{{e}}", e = e))?;
    if let Some(missing) = manifest.files().find(|f| !files.contains_key(*f)) {
        return Err(tr!("plugin.json 中的 {{file}} 不在插件包中", file = missing.as_str()).into());
    }
    Ok(Unpacked { manifest, files })
}

/// Whether a plugin asking for API `api` can be installed, as far as that goes: not one newer than this NextTodo's,
/// nor one of an older major version, none being left to convert (docs/design/plugins/package.md#接口和版本).
pub fn asking(api: &ApiVersion) -> Result<(), Refused> {
    if api.parts() > API_VERSION {
        return Err(Refused::Newer);
    }
    if api.parts().0 < API_VERSION.0 {
        return Err(tr!("plugin.json 的 api 须为 {{least}} 或更高", least = format!("{}.0", API_VERSION.0)).into());
    }
    Ok(())
}

/// `files` zipped with the folder they are in, with none beside it nor `plugin.json` outside it: in that
/// folder as their root.
fn unwrapped(files: BTreeMap<PackagePath, Vec<u8>>) -> BTreeMap<PackagePath, Vec<u8>> {
    let folder = |p: &PackagePath| p.as_str().split_once('/').map(|(folder, _)| folder.to_owned());
    let Some(Some(only)) = files.keys().next().map(folder) else { return files };
    if !files.keys().all(|p| folder(p).as_ref() == Some(&only)) {
        return files;
    }
    files.into_iter().map(|(p, bytes)| (path(&p.as_str()[only.len() + 1..]), bytes)).collect()
}

fn path(s: &str) -> PackagePath {
    PackagePath::try_from(s.to_owned()).expect("a path in a package")
}

/// Package `zip` as it is kept installed: its files stored as they are, for devices to read without
/// unpacking anything (docs/design/plugins/install.md); with what it is. Or why it cannot be installed.
pub fn repack(zip: &[u8]) -> Result<(Manifest, Vec<u8>), Refused> {
    let Unpacked { manifest, files } = unpack(zip)?;
    Ok((manifest, stored(&files)?))
}

/// `files` in a zip as they are, no larger than a file kept may be: the headers of many files can take
/// files a little short of it over.
fn stored(files: &BTreeMap<PackagePath, Vec<u8>>) -> Result<Vec<u8>, Refused> {
    let mut out = ZipWriter::new(Cursor::new(Vec::new()));
    let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    for (name, bytes) in files {
        out.start_file(name.as_str(), stored).map_err(unreadable)?;
        out.write_all(bytes).map_err(|e| e.to_string())?;
    }
    let kept = out.finish().map_err(unreadable)?.into_inner();
    if kept.len() > MAX_FILE_SIZE as usize {
        return Err(tr!("插件包解压后不可超过 20 MB").into());
    }
    Ok(kept)
}

/// Package `zip` as its author checks it: what of it goes against the rules for plugins, none when it keeps
/// to them; or why it cannot be installed.
pub fn check(zip: &[u8]) -> Result<(Manifest, Vec<String>), Refused> {
    let u = unpack(zip)?;
    stored(&u.files)?;
    let m = &u.manifest;
    let mut said = untranslated(m);
    said.extend(wordy(m));
    said.extend(media(&u));
    for file in pages(m).collect::<BTreeSet<_>>() {
        let html = String::from_utf8_lossy(u.files.get(file).map_or(&[][..], Vec::as_slice));
        let name = file.as_str();
        said.extend(loaded(&html).into_iter().map(|src| {
            if web(&src) {
                tr!("{{file}} 从网上加载 {{src}}：安装后仅运行包内的代码，脚本须打包进页面", file = name, src = src)
            } else {
                tr!("{{file}} 引用了 {{src}}：每个页面须自成一体，脚本、样式和图片须打包进页面", file = name, src = src)
            }
        }));
        said.extend(unasked(m, &html).into_iter().map(|(api, permission)| {
            tr!(
                "{{file}} 使用了 {{api}}：须在 plugin.json 的 permissions 中添加 {{permission}}",
                file = name,
                api = api,
                permission = permission
            )
        }));
        said.extend(unreachable(m, &html).into_iter().map(|(url, host)| match host {
            Some(host) => tr!("{{file}} 连接 {{host}}：须在 plugin.json 的 network 中添加该网站", file = name, host = host),
            None => tr!("{{file}} 连接 {{url}}：插件仅可使用 HTTPS 连接", file = name, url = url),
        }));
        let lower = html.to_ascii_lowercase();
        let count = colours(&html);
        if count > 0 {
            said.push(tr!("{{file}} 的样式中有 {{count}} 处固定的颜色：请改用 --nt- 开头的主题变量", count = count, file = name));
        }
        if lower
            .match_indices("<form")
            .any(|(at, _)| lower[at + 5..].starts_with(|c: char| c.is_ascii_whitespace() || c == '>') && !in_comment(&lower, at))
        {
            said.push(tr!("{{file}} 使用了表单：插件页面中的表单无法提交，请改用按钮点击和输入框回车", file = name));
        }
        if uses(&html, "nt.experimental") {
            said.push(tr!("{{file}} 使用了试用接口 nt.experimental：社区列表不收录使用它的插件", file = name));
        }
    }
    Ok((u.manifest, said))
}

/// The HTML files of plugin `m`'s pages, views, panels, menu items, dialogs, settings and background.
fn pages(m: &Manifest) -> impl Iterator<Item = &PackagePath> {
    m.pages
        .iter()
        .chain(&m.views)
        .map(|p| &p.file)
        .chain(m.panels.iter().map(|p| &p.file))
        .chain(m.menus.iter().map(|m| &m.file))
        .chain(m.dialogs.iter().flatten().map(|d| &d.file))
        .chain(&m.settings)
        .chain(&m.background)
}

/// What plugin `m` says in one of Chinese and English only, which both are to have.
fn untranslated(m: &Manifest) -> Vec<String> {
    let mut said: Vec<(String, &Localized)> = vec![("name".into(), &m.name), ("description".into(), &m.description)];
    said.extend(m.network_reason.iter().map(|r| ("network_reason".to_owned(), r)));
    said.extend(m.pages.iter().map(|p| (format!("pages.{}.title", p.id.as_str()), &p.title)));
    said.extend(m.views.iter().map(|p| (format!("views.{}.title", p.id.as_str()), &p.title)));
    said.extend(m.menus.iter().map(|p| (format!("menus.{}.title", p.id.as_str()), &p.title)));
    said.extend(m.themes.iter().map(|t| (format!("themes.{}.name", t.id.as_str()), &t.name)));
    for t in &m.themes {
        for o in t.options.iter().flatten() {
            let option = format!("themes.{}.options.{}", t.id.as_str(), o.id.as_str());
            said.push((format!("{option}.name"), &o.name));
            said.extend(o.choices.iter().flatten().map(|c| (format!("{option}.choices.{}.name", c.id.as_str()), &c.name)));
        }
    }
    said.extend(m.badges.iter().flat_map(|b| &b.sort).map(|s| ("badges.sort".to_owned(), s)));
    said.into_iter()
        .filter(|(_, l)| !(l.has(Language::Zh) && l.has(Language::En)))
        .map(|(field, _)| tr!("plugin.json 的 {{field}} 须包含中文和英文（zh、en）", field = field))
        .collect()
}

/// What of plugin `m`'s description is longer than the one sentence it is to be, which the lists show a line of.
fn wordy(m: &Manifest) -> Vec<String> {
    let over = |language, most| m.description.has(language) && m.description.of(language).chars().count() > most;
    let mut said = Vec::new();
    if over(Language::Zh, DESCRIPTION_ZH) {
        said.push(tr!("plugin.json 的 description 中文超过 {{most}} 字：只写一句话介绍，详细的写在 README.md", most = DESCRIPTION_ZH));
    }
    if over(Language::En, DESCRIPTION_EN) {
        said.push(tr!("plugin.json 的 description 英文超过 {{most}} 个字符：只写一句话介绍，详细的写在 README.md", most = DESCRIPTION_EN));
    }
    said
}

/// The longest a plugin's description is to be, in characters (docs/design/plugins/develop.md#开发规范).
const DESCRIPTION_ZH: usize = 40;
const DESCRIPTION_EN: usize = 120;

/// The biggest a theme's sound is to be (docs/design/plugins/package.md#插件包).
const SOUND_SIZE: usize = 200 * 1024;
/// The biggest a theme's font or picture is to be (docs/design/plugins/theme.md).
const THEME_FILE_SIZE: usize = 4 * 1024 * 1024;

/// Whether `b` is an SVG file, as icons are to be: its root `<svg`.
pub fn is_svg(b: &[u8]) -> bool {
    let text = String::from_utf8_lossy(b);
    let mut rest = text.trim_start_matches('\u{feff}').trim_start();
    // Before the root, an XML declaration, comments and a doctype.
    loop {
        let close = match rest.get(..4) {
            Some("<!--") => "-->",
            Some(start) if start.starts_with("<?") => "?>",
            Some(start) if start.starts_with("<!") => ">",
            _ => break,
        };
        let Some(end) = rest.find(close) else { return false };
        rest = rest[end + close.len()..].trim_start();
    }
    rest.starts_with("<svg")
}

/// The icons of package `u` that are not SVG, its screenshots not PNG or JPEG, as they are shown; and its themes'
/// sounds not MP3 or WAV, pictures not PNG, JPEG or WebP and fonts not WOFF2, or too big.
fn media(u: &Unpacked) -> Vec<String> {
    let m = &u.manifest;
    let bytes = |p: &PackagePath| u.files.get(p).map_or(&[][..], Vec::as_slice);
    let themes = m.themes.iter().flat_map(|t| t.icons.iter().flat_map(BTreeMap::values));
    let icons: BTreeSet<_> = std::iter::once(&m.icon).chain(m.pages.iter().chain(&m.views).map(|p| &p.icon)).chain(themes).collect();
    let mut said: Vec<String> =
        icons.into_iter().filter(|p| !is_svg(bytes(p))).map(|p| tr!("图标 {{file}} 应为 SVG 文件", file = p.as_str())).collect();
    let picture = |b: &[u8]| b.starts_with(b"\x89PNG") || b.starts_with(&[0xFF, 0xD8, 0xFF]);
    said.extend(m.screenshots.iter().filter(|p| !picture(bytes(p))).map(|p| tr!("截图 {{file}} 应为 PNG 或 JPEG 文件", file = p.as_str())));
    let audio = |b: &[u8]| {
        b.starts_with(b"ID3") || matches!(b, [0xFF, s, ..] if s & 0xE0 == 0xE0) || (b.starts_with(b"RIFF") && b.get(8..12) == Some(b"WAVE"))
    };
    for p in m.themes.iter().flat_map(PluginTheme::sound_files).collect::<BTreeSet<_>>() {
        if !audio(bytes(p)) {
            said.push(tr!("音效 {{file}} 应为 MP3 或 WAV 文件", file = p.as_str()));
        } else if bytes(p).len() > SOUND_SIZE {
            said.push(tr!("音效 {{file}} 不应超过 200 KB", file = p.as_str()));
        }
    }
    let webp = |b: &[u8]| b.starts_with(b"RIFF") && b.get(8..12) == Some(b"WEBP");
    for p in m.themes.iter().flat_map(PluginTheme::backgrounds).flat_map(|i| [&i.light, &i.dark]).collect::<BTreeSet<_>>() {
        if !picture(bytes(p)) && !webp(bytes(p)) {
            said.push(tr!("背景图 {{file}} 应为 PNG、JPEG 或 WebP 文件", file = p.as_str()));
        } else if bytes(p).len() > THEME_FILE_SIZE {
            said.push(tr!("背景图 {{file}} 不应超过 4 MB", file = p.as_str()));
        }
    }
    let decorations = m.themes.iter().flat_map(|t| [&t.empty, &t.header].into_iter().flatten().flat_map(|i| [&i.light, &i.dark]));
    for p in decorations.collect::<BTreeSet<_>>() {
        if !picture(bytes(p)) && !webp(bytes(p)) {
            said.push(tr!("装饰图 {{file}} 应为 PNG、JPEG 或 WebP 文件", file = p.as_str()));
        } else if bytes(p).len() > THEME_FILE_SIZE {
            said.push(tr!("装饰图 {{file}} 不应超过 4 MB", file = p.as_str()));
        }
    }
    for p in m.themes.iter().flat_map(|t| t.fonts.iter().flatten().map(|f| &f.file)).collect::<BTreeSet<_>>() {
        if !bytes(p).starts_with(b"wOF2") {
            said.push(tr!("字体 {{file}} 应为 WOFF2 文件", file = p.as_str()));
        } else if bytes(p).len() > THEME_FILE_SIZE {
            said.push(tr!("字体 {{file}} 不应超过 4 MB", file = p.as_str()));
        }
    }
    said
}

/// Whether `url` is on the web rather than in the package.
fn web(url: &str) -> bool {
    url.starts_with("http:") || url.starts_with("https:") || url.starts_with("//")
}

/// The values of attribute `attribute` of the `name` tags of page `html`, `lower` in lowercase, as written; not
/// those of `data:` addresses, nor those that are code making them, as `${url}` in a template; and for `link`
/// of stylesheets only.
fn attributes<'a>(html: &'a str, lower: &str, name: &str, attribute: &str) -> Vec<&'a str> {
    lower
        .match_indices(&format!("<{name}"))
        .filter(|(at, _)| !in_comment(lower, *at))
        .filter_map(|(at, _)| {
            let end = lower[at..].find('>').map_or(lower.len(), |n| at + n);
            if name == "link" && !lower[at..end].contains("stylesheet") {
                return None;
            }
            value(&html[at..end], &lower[at..end], attribute)
                .filter(|v| !v.starts_with("data:") && !v.contains(['$', '{', '\\', '"', '\'', '`', '+']))
        })
        .collect()
}

/// Whether `at` in page `html` is in an HTML comment, as a tag commented out.
fn in_comment(html: &str, at: usize) -> bool {
    html[..at].rfind("<!--").is_some_and(|open| !html[open..at].contains("-->"))
}

/// What page `html` loads that is not in it: its scripts' `src`, its stylesheets' `href`, the modules it
/// imports from the web, and its pictures in the package.
fn loaded(html: &str) -> Vec<String> {
    // Lowercase in ASCII only, so that what is found in it is at the same place in `html`.
    let lower = html.to_ascii_lowercase();
    let mut found: Vec<String> = attributes(html, &lower, "script", "src").into_iter().map(str::to_owned).collect();
    found.extend(attributes(html, &lower, "link", "href").into_iter().map(str::to_owned));
    for quote in ['"', '\'', '`'] {
        for start in ["from", "import("] {
            for scheme in ["http:", "https:", "//"] {
                for (at, _) in
                    lower.match_indices(&format!("{start}{quote}{scheme}")).chain(lower.match_indices(&format!("{start} {quote}{scheme}")))
                {
                    let from = at + lower[at..].find(quote).expect("found with it") + 1;
                    let end = lower[from..].find(quote).map_or(lower.len(), |n| from + n);
                    found.push(html[from..end].to_owned());
                }
            }
        }
    }
    found.extend(attributes(html, &lower, "img", "src").into_iter().filter(|src| !web(src)).map(str::to_owned));
    found
}

/// Whether page `html` has `api`, of the global `nt`: not of another name ending in `nt`, as `parent.apply(`.
fn uses(html: &str, api: &str) -> bool {
    html.match_indices(api).any(|(at, _)| !html[..at].ends_with(|c: char| c.is_alphanumeric() || matches!(c, '_' | '$' | '.')))
}

/// The `nt` APIs page `html` calls without the permission plugin `m` would need for them, with it. From API
/// 1.1 on, `nt.data`, `nt.apply` and `nt.files.read` need none for the plugin's own folders, which the text can't
/// tell apart.
fn unasked(m: &Manifest, html: &str) -> Vec<(&'static str, &'static str)> {
    let asked = |p| m.permissions.contains(&p);
    let reads = asked(Permission::Read) || asked(Permission::Write);
    let own_folders = m.api.parts() >= (1, 1);
    let on = |event: &str| ['"', '\'', '`'].iter().any(|q| uses(html, &format!("nt.on({q}{event}")));
    // An op handed to `nt.apply`, by its name in quotes.
    let op = |name: &str| ['"', '\'', '`'].iter().any(|q| html.contains(&format!("{q}{name}")));
    [
        ("nt.data", "read", !reads && !own_folders && uses(html, "nt.data(")),
        ("nt.on(\"task.*\")", "read", !reads && on("task.")),
        ("nt.on(\"changed\")", "read", !reads && on("changed")),
        ("nt.history", "read", !reads && uses(html, "nt.history(")),
        ("nt.plugins", "read", !reads && uses(html, "nt.plugins.")),
        ("nt.apply", "write", !asked(Permission::Write) && !own_folders && uses(html, "nt.apply(")),
        ("nt.notify", "notify", !asked(Permission::Notify) && uses(html, "nt.notify.")),
        ("nt.undo", "undo", !asked(Permission::Undo) && uses(html, "nt.undo(")),
        ("nt.files.attach", "attach", !asked(Permission::Attach) && uses(html, "nt.files.attach(")),
        ("attachment.*", "attach", !asked(Permission::Attach) && (op("attachment.update") || op("attachment.delete"))),
        ("prefs.set", "settings", !asked(Permission::Settings) && op("prefs.set")),
        ("share.*", "share", !asked(Permission::Share) && op("share.")),
        ("ai_job.*", "ai", !asked(Permission::Ai) && op("ai_job.")),
        ("ai_job.*", "write", !asked(Permission::Write) && op("ai_job.")),
        ("nt.ai", "ai", !asked(Permission::Ai) && uses(html, "nt.ai.")),
        ("nt.device.paste", "clipboard", !asked(Permission::Clipboard) && uses(html, "nt.device.paste(")),
        ("nt.backup", "backup", !asked(Permission::Backup) && uses(html, "nt.backup(")),
        ("nt.device.location", "location", !asked(Permission::Location) && uses(html, "nt.device.location(")),
        ("nt.auth.signIn", "network", !asked(Permission::Network) && uses(html, "nt.auth.signIn(")),
    ]
    .into_iter()
    .filter_map(|(api, permission, missing)| missing.then_some((api, permission)))
    .collect()
}

/// The addresses page `html` connects to that plugin `m` can't, which its frame blocks
/// (apps/web/src/plugins/frame.ts): of `fetch`, `WebSocket`, `EventSource` and pictures, as written in it.
/// Each with its host when it is over HTTPS to a site `network` doesn't name, without when not over HTTPS.
fn unreachable(m: &Manifest, html: &str) -> BTreeSet<(String, Option<String>)> {
    let lower = html.to_ascii_lowercase();
    let mut urls: Vec<&str> = attributes(html, &lower, "img", "src").into_iter().filter(|src| web(src)).collect();
    for call in ["fetch(", "websocket(", "eventsource("] {
        for (at, _) in lower.match_indices(call) {
            if lower[..at].ends_with(|c: char| c.is_ascii_alphanumeric() || c == '_' || c == '$') {
                continue;
            }
            let rest = html[at + call.len()..].trim_start();
            if let Some(quote @ ('"' | '\'' | '`')) = rest.chars().next() {
                urls.extend(rest[1..].split(quote).next());
            }
        }
    }
    let covers =
        |site: &str, host: &str| site == "*" || site == host || site.strip_prefix('*').is_some_and(|domain| host.ends_with(domain));
    urls.into_iter()
        .filter_map(|url| {
            let (scheme, rest) = url.split_once("://")?;
            let host = rest.split(['/', '?', '#', ':']).next()?.to_ascii_lowercase();
            if host.contains(['$', '{']) {
                return None;
            }
            match scheme.to_ascii_lowercase().as_str() {
                "https" | "wss" if host.is_empty() || m.network.iter().any(|s| covers(s.as_str(), &host)) => None,
                "https" | "wss" => Some((url.to_owned(), Some(host))),
                _ => Some((url.to_owned(), None)),
            }
        })
        .collect()
}

/// The value of attribute `name` in `tag`, as written; `lower`, `tag` in lowercase.
fn value<'a>(tag: &'a str, lower: &str, name: &str) -> Option<&'a str> {
    let (at, _) = lower.match_indices(&format!("{name}=")).find(|(at, _)| lower[..*at].ends_with(|c: char| c.is_ascii_whitespace()))?;
    let rest = &tag[at + name.len() + 1..];
    match rest.chars().next()? {
        quote @ ('"' | '\'') => rest[1..].split(quote).next(),
        _ => rest.split(|c: char| c.is_ascii_whitespace() || c == '>').next(),
    }
}

/// How many colours page `html` writes in its styles, which then don't follow the theme
/// (docs/design/plugins/theme.md): in its stylesheets and `style` attributes.
fn colours(html: &str) -> usize {
    let lower = html.to_ascii_lowercase();
    let sheets: usize = lower
        .match_indices("<style")
        .filter_map(|(at, _)| {
            let start = at + lower[at..].find('>')? + 1;
            let end = lower[start..].find("</style").map_or(lower.len(), |n| start + n);
            Some(in_rules(&lower[start..end]))
        })
        .sum();
    let attributes: usize = lower
        .match_indices("<")
        .filter_map(|(at, _)| {
            let end = lower[at..].find('>').map_or(lower.len(), |n| at + n);
            value(&lower[at..end], &lower[at..end], "style").map(written)
        })
        .sum();
    sheets + attributes
}

/// The colours written in the declarations of stylesheet `css`: those of its innermost blocks, not in its
/// selectors.
fn in_rules(css: &str) -> usize {
    let mut css = css.to_owned();
    while let Some(start) = css.find("/*") {
        let end = css[start + 2..].find("*/").map_or(css.len(), |n| start + n + 4);
        css.replace_range(start..end, " ");
    }
    let (mut count, mut from) = (0, 0);
    for (i, c) in css.char_indices() {
        match c {
            '{' => from = i + 1,
            '}' => {
                count += written(&css[from..i]);
                from = i + 1;
            }
            _ => {}
        }
    }
    count
}

/// CSS's named colours, which minifiers write colours as when shorter.
const NAMED: &str = "aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown \
    burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod \
    darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen \
    darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue \
    firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew \
    hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan \
    lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray \
    lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid \
    mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream \
    mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen \
    paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue \
    saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen \
    steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen";

/// `declarations` without their strings and `url()`s, which name what they show rather than colour it.
fn bare(declarations: &str) -> String {
    let (mut out, mut rest) = (String::with_capacity(declarations.len()), declarations);
    while let Some(at) = rest.find(['"', '\'', '(']) {
        let (before, from) = rest.split_at(at);
        out.push_str(before);
        let skipped = match from.as_bytes()[0] {
            b'(' if !before.ends_with("url") => {
                out.push('(');
                rest = &from[1..];
                continue;
            }
            b'(' => from.find(')').map_or(from.len(), |n| n + 1),
            quote => {
                let mut chars = from.char_indices().skip(1);
                loop {
                    match chars.next() {
                        Some((_, '\\')) => _ = chars.next(),
                        Some((i, c)) if c == char::from(quote) => break i + 1,
                        Some(_) => {}
                        None => break from.len(),
                    }
                }
            }
        };
        out.push(' ');
        rest = &from[skipped..];
    }
    out.push_str(rest);
    out
}

/// The colours in `declarations`, in lowercase: hexadecimal, of colour functions, and named where the property
/// takes colours; elsewhere a name like `green` may be an animation's or a grid area's. Not those of masks, which take
/// only how opaque they are, nor none at all, as minifiers write `transparent` (`#0000`).
fn written(declarations: &str) -> usize {
    let word = |c: char| c.is_ascii_alphanumeric() || c == '-' || c == '_';
    let functions = ["rgb(", "rgba(", "hsl(", "hsla(", "hwb(", "lab(", "lch(", "oklab(", "oklch(", "color("];
    bare(declarations)
        .split(';')
        .map(|d| d.split_once(':').map_or(("", d), |(property, value)| (property.trim(), value)))
        .filter(|(property, _)| !property.starts_with("mask") && !property.starts_with("-webkit-mask"))
        .map(|(property, value)| {
            let hex = value
                .match_indices('#')
                .filter(|(at, _)| {
                    let digits = &value[at + 1..][..value[at + 1..].chars().take_while(char::is_ascii_hexdigit).count()];
                    let clear = (digits.len() == 4 && digits.ends_with('0')) || (digits.len() == 8 && digits.ends_with("00"));
                    matches!(digits.len(), 3 | 4 | 6 | 8) && !clear && !value[at + 1 + digits.len()..].starts_with(word)
                })
                .count();
            let called = functions.iter().flat_map(|f| value.match_indices(f)).filter(|(at, _)| !value[..*at].ends_with(word)).count();
            let coloured = property.ends_with("color")
                || ["background", "border", "outline"].iter().any(|p| property.starts_with(p))
                || ["fill", "stroke", "box-shadow", "text-shadow", "text-decoration", "column-rule"].contains(&property);
            let named = if coloured {
                value
                    .split(|c: char| !c.is_ascii_alphabetic() && c != '-')
                    .filter(|w| NAMED.split_ascii_whitespace().any(|n| n == *w))
                    .count()
            } else {
                0
            };
            hex + called + named
        })
        .sum()
}

#[cfg(test)]
mod tests;
