use nexttodo_core::model::API_VERSION;

use super::*;

/// A zip of `files`, compressed.
fn zipped<T: AsRef<[u8]>>(files: &[(&str, T)]) -> Vec<u8> {
    let mut z = ZipWriter::new(Cursor::new(Vec::new()));
    for (name, bytes) in files {
        z.start_file(*name, SimpleFileOptions::default().compression_method(CompressionMethod::Deflated)).unwrap();
        z.write_all(bytes.as_ref()).unwrap();
    }
    z.finish().unwrap().into_inner()
}

/// What is wrong with package `zip`, as it is turned down.
fn refused(zip: &[u8]) -> String {
    match repack(zip) {
        Err(Refused::Invalid(m)) => m,
        other => panic!("not turned down for what is wrong with it: {:?}", other.err()),
    }
}

const MANIFEST: &str = r#"{"name":{"en":"Habit Tracker!"},"description":{"en":"Weekly habits"},"author":{"name":"A"},
    "version":"1.0.0","api":"1.0","categories":["habit"],"icon":"icon.svg","screens":["phone"],
    "pages":[{"id":"week","title":{"en":"Habits"},"icon":"icon.svg","file":"pages/week.html"}]}"#;

const ICON: &str = r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"/>"#;

#[test]
fn keeps_a_package_with_its_files_stored_as_they_are() {
    let zip = zipped(&[("plugin.json", MANIFEST), ("icon.svg", ICON), ("pages/week.html", "<p>hi</p>")]);
    let (manifest, kept) = repack(&zip).unwrap();
    assert_eq!(manifest.file_plugin().as_str(), "file/habit-tracker");
    let mut kept = ZipArchive::new(Cursor::new(kept)).unwrap();
    let page = kept.by_name("pages/week.html").unwrap();
    assert_eq!((page.compression(), page.size()), (CompressionMethod::Stored, 9));
}

#[test]
fn turns_down_a_package_it_cannot_install() {
    assert!(repack(b"not a zip").is_err());
    assert!(refused(&zipped(&[("icon.svg", ICON)])).contains("plugin.json"));
    assert!(refused(&zipped(&[("plugin.json", MANIFEST), ("icon.svg", ICON)])).contains("pages/week.html"));
    assert!(repack(&zipped(&[("plugin.json", MANIFEST), ("../icon.svg", ICON)])).is_err());
    assert!(refused(&zipped(&[("plugin.json", "{}")])).contains("plugin.json"));
    let undoing = POMODORO.replace(r#""screens":["phone"],"#, r#""screens":["phone"],"permissions":["undo"],"#);
    let page = [("plugin.json", undoing.as_bytes()), ("icon.svg", ICON.as_bytes()), ("timer.html", b"<p></p>")];
    assert!(refused(&zipped(&page)).contains("1.2"));
    let organizing = undoing.replace(r#""api":"1.0""#, r#""api":"1.2""#).replace(r#"["undo"]"#, r#"["read","ai"]"#);
    let undoing = organizing.replace(r#"["read","ai"]"#, r#"["read","undo"]"#);
    let page = [("plugin.json", undoing.as_bytes()), ("icon.svg", ICON.as_bytes()), ("timer.html", b"<p></p>")];
    assert!(refused(&zipped(&page)).contains("write"));
    let sharing = organizing.replace(r#"["read","ai"]"#, r#"["share"]"#);
    let page = [("plugin.json", sharing.as_bytes()), ("icon.svg", ICON.as_bytes()), ("timer.html", b"<p></p>")];
    assert!(refused(&zipped(&page)).contains("read"));
}

#[test]
fn takes_a_package_zipped_with_its_folder_as_in_that_folder() {
    let wrapped = zipped(&[
        ("habits/plugin.json", MANIFEST),
        ("habits/icon.svg", ICON),
        ("habits/pages/week.html", "<p>hi</p>"),
        ("__MACOSX/habits/._plugin.json", ""),
    ]);
    let kept = ZipArchive::new(Cursor::new(repack(&wrapped).unwrap().1)).unwrap();
    let names: BTreeSet<String> = kept.file_names().map(|n| n.unwrap().into_owned()).collect();
    assert_eq!(names, ["plugin.json", "icon.svg", "pages/week.html"].map(String::from).into());
    let beside = zipped(&[("habits/plugin.json", MANIFEST), ("habits/icon.svg", ICON), ("notes.txt", "")]);
    assert!(refused(&beside).contains("plugin.json"));
    // The Mac's own files aren't counted among the most a package may have.
    let mut most =
        vec![("habits/plugin.json".to_owned(), MANIFEST), ("habits/icon.svg".into(), ICON), ("habits/pages/week.html".into(), "")];
    most.extend((3..MAX_FILES).map(|i| (format!("habits/{i}.txt"), "")));
    most.push(("__MACOSX/habits/._icon.svg".into(), ""));
    let most: Vec<_> = most.iter().map(|(name, bytes)| (name.as_str(), *bytes)).collect();
    assert!(repack(&zipped(&most)).is_ok());
}

#[test]
fn turns_down_a_package_over_20_mb_with_what_the_mac_adds() {
    let mut z = ZipWriter::new(Cursor::new(Vec::new()));
    let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    let big = vec![0; MAX_FILE_SIZE as usize];
    for (name, bytes) in
        [("plugin.json", MANIFEST.as_bytes()), ("icon.svg", ICON.as_bytes()), ("pages/week.html", b""), ("__MACOSX/._icon.svg", &big)]
    {
        z.start_file(name, stored).unwrap();
        z.write_all(bytes).unwrap();
    }
    assert_eq!(refused(&z.finish().unwrap().into_inner()), tr!("插件包不可超过 20 MB"));
}

#[test]
fn turns_down_a_package_over_20_mb_kept_as_installed() {
    // A little short of it unpacked, but not with the headers of so many files stored.
    let mut files = vec![
        ("plugin.json".to_owned(), MANIFEST.as_bytes().to_vec()),
        ("icon.svg".into(), ICON.into()),
        ("pages/week.html".into(), vec![]),
    ];
    let each = (MAX_FILE_SIZE as usize - 30_000) / 990;
    files.extend((0..990).map(|i| (format!("data/{i}.bin"), vec![b'a'; each])));
    let zip = zipped(&files.iter().map(|(name, bytes)| (name.as_str(), bytes.as_slice())).collect::<Vec<_>>());
    assert!(unpack(&zip).is_ok());
    assert_eq!(check(&zip).err(), Some(Refused::Invalid(tr!("插件包解压后不可超过 20 MB"))));
    assert_eq!(refused(&zip), tr!("插件包解压后不可超过 20 MB"));
}

#[test]
fn turns_down_a_package_with_a_name_twice() {
    let mut twice = zipped(&[("plugin.json", MANIFEST), ("icon.svg", ICON), ("pages/week.html", "first"), ("pages/weeK.html", "last")]);
    // Both written as one name, which the zip writer won't do.
    let (from, to) = (b"pages/weeK.html", b"pages/week.html");
    for i in 0..=twice.len() - from.len() {
        if &twice[i..i + from.len()] == from {
            twice[i..i + from.len()].copy_from_slice(to);
        }
    }
    assert_eq!(refused(&twice), tr!("插件包中有同名的文件"));
}

#[test]
fn turns_down_one_asking_for_a_newer_api_as_such() {
    let (major, minor) = API_VERSION;
    let newer = format!(r#""api":"{major}.{}","something_new":true"#, minor + 1);
    let asking = |api: &str| zipped(&[("plugin.json", MANIFEST.replace(r#""api":"1.0""#, api)), ("icon.svg", ICON.into())]);
    assert_eq!(repack(&asking(&newer)).err(), Some(Refused::Newer));
    assert_eq!(check(&asking(&format!(r#""api":"{}.0""#, major + 1))).err(), Some(Refused::Newer));
    assert!(refused(&asking(&format!(r#""api":"{major}.{minor}","something_new":true"#))).contains("something_new"));
    assert!(refused(&asking(&format!(r#""api":"{}.9""#, major - 1))).contains(&format!("{major}.0")));
}

/// Pomodoro's plugin.json, its timer page in `timer.html`, with a screenshot.
const POMODORO: &str = r#"{"name":{"zh":"番茄钟","en":"Pomodoro"},"description":{"zh":"专注 25 分钟","en":"Focus for 25 minutes"},
    "author":{"name":"A"},"version":"1.0.0","api":"1.0","categories":["focus"],"icon":"icon.svg","screens":["phone"],
    "screenshots":["shot.png"],
    "pages":[{"id":"timer","title":{"zh":"番茄钟","en":"Pomodoro"},"icon":"icon.svg","file":"timer.html"}]}"#;

/// What `check` says of Pomodoro with page `timer`.
fn said(timer: &str) -> Vec<String> {
    said_of(POMODORO, timer)
}

/// What `check` says of Pomodoro with plugin.json `manifest` and page `timer`.
fn said_of(manifest: &str, timer: &str) -> Vec<String> {
    let zip = zipped(&[
        ("plugin.json", manifest.as_bytes()),
        ("icon.svg", ICON.as_bytes()),
        ("shot.png", &b"\x89PNG"[..]),
        ("timer.html", timer.as_bytes()),
    ]);
    check(&zip).unwrap().1
}

#[test]
fn a_page_keeping_to_the_rules_has_nothing_said_of_it() {
    let page = r##"<!doctype html><style>
        /* #fff in a comment */
        #add, .x:hover { color: var(--nt-on-surface); border-radius: var(--nt-radius) }
        @media (min-width: 600px) { .card { background: var(--nt-surface-container) } }
        .blur { filter: url("#fade") } .n::before { content: "#fff red" } .t { transition: color .2s }
        .q::after { content: "It's \"#fff\" today" } .g { animation: green 1s; grid-area: tomato }
        @keyframes green { to { background: var(--nt-primary) } }
        .r { -webkit-mask: radial-gradient(#0000 50%, #000 50%); mask-image: linear-gradient(black, rgba(0, 0, 0, 0)) }
        .h { border-color: #0000; background: linear-gradient(#00000000, var(--nt-group)) }
    </style><!-- <form> was replaced by a button --><!-- <img src="old.png"> --><script type="module">const a = "#fff"; nt.ui.toast(a); el.innerHTML = `<img src="${u}">`;
        fetch(`https://api.${region}.example.org/v1`)</script>
    <div style="padding: var(--nt-space-2)"><img src="data:image/png;base64,AAAA"></div>"##;
    assert_eq!(said(page), Vec::<String>::new());
}

#[test]
fn says_what_goes_against_the_rules_for_plugins() {
    let page = r##"<link rel="stylesheet" href="style.css"><script src="https://cdn.example.com/lib.js"></script>
        <script src=./main.js></script><script type="module">import x from "https://esm.sh/x"; nt.experimental.y()</script>
        <style>.a { color: #2563eb; background: rgba(0, 0, 0, .5) } @media print { .b { fill: oklch(0.7 0.1 200) } } .c{color:red}</style>
        <p style="color:#FFF">hi</p><form><input></form>"##;
    assert_eq!(
        said(page),
        [
            "timer.html 从网上加载 https://cdn.example.com/lib.js：安装后仅运行包内的代码，脚本须打包进页面",
            "timer.html 引用了 ./main.js：每个页面须自成一体，脚本、样式和图片须打包进页面",
            "timer.html 引用了 style.css：每个页面须自成一体，脚本、样式和图片须打包进页面",
            "timer.html 从网上加载 https://esm.sh/x：安装后仅运行包内的代码，脚本须打包进页面",
            "timer.html 的样式中有 5 处固定的颜色：请改用 --nt- 开头的主题变量",
            "timer.html 使用了表单：插件页面中的表单无法提交，请改用按钮点击和输入框回车",
            "timer.html 使用了试用接口 nt.experimental：社区列表不收录使用它的插件",
        ]
    );
}

#[test]
fn says_what_a_page_uses_that_plugin_json_does_not_ask_for() {
    let page = r#"<script type="module">nt.data().then(() => nt.apply([])); nt.on(`task.created`, f); nt.notify.cancel("x");
        fetch("https://api.example.com/v1"); window.fetch(`https://cdn.example.org/${x}`); prefetch("https://no.example.net");
        new WebSocket('ws://live.example.com'); fetch(`https://${host}/x`); fetch(url)</script>
        <img src="https://img.example.org/a.png"><img src="pic.png"><img src="data:image/png;base64,AAAA">"#;
    let reading = POMODORO.replace(
        r#""screens":["phone"],"#,
        r#""screens":["phone"],"permissions":["read","network"],"network":["*.example.org"],"network_reason":{"zh":"取图","en":"Pictures"},"#,
    );
    assert_eq!(
        said_of(&reading, page),
        [
            "timer.html 引用了 pic.png：每个页面须自成一体，脚本、样式和图片须打包进页面",
            "timer.html 使用了 nt.apply：须在 plugin.json 的 permissions 中添加 write",
            "timer.html 使用了 nt.notify：须在 plugin.json 的 permissions 中添加 notify",
            "timer.html 连接 api.example.com：须在 plugin.json 的 network 中添加该网站",
            "timer.html 连接 ws://live.example.com：插件仅可使用 HTTPS 连接",
        ]
    );
    assert_eq!(said(r#"<script type="module">Component.apply(this, a); event.data(); x.nt.notify.y</script>"#), Vec::<String>::new());
    // From 1.1 on, a plugin reads and writes its own folders with no permission.
    assert_eq!(
        said_of(
            &POMODORO.replace(r#""api":"1.0""#, r#""api":"1.1""#),
            r#"<script type="module">nt.data().then(() => nt.apply([])); nt.on("task.created", f); nt.files.read(a); nt.dates.day(d)</script>"#
        ),
        ["timer.html 使用了 nt.on(\"task.*\")：须在 plugin.json 的 permissions 中添加 read"]
    );
    // What reaches beyond its own folders needs `read` all the same.
    assert_eq!(
        said_of(
            &POMODORO.replace(r#""api":"1.0""#, r#""api":"1.2""#),
            r#"<script type="module">nt.on('changed', f); nt.history({}); nt.plugins.get("juniexd/habits", "public:week")</script>"#
        ),
        [
            "timer.html 使用了 nt.on(\"changed\")：须在 plugin.json 的 permissions 中添加 read",
            "timer.html 使用了 nt.history：须在 plugin.json 的 permissions 中添加 read",
            "timer.html 使用了 nt.plugins：须在 plugin.json 的 permissions 中添加 read"
        ]
    );
    // What 1.2 asks permissions of, in its own folders too.
    assert_eq!(
        said_of(
            &POMODORO.replace(r#""api":"1.0""#, r#""api":"1.2""#),
            r#"<script type="module">nt.undo(id); nt.files.attach(t, f, "a.png");
            nt.apply([{ op: "attachment.delete", id }, { op: 'prefs.set', accent: null }, { op: `share.add` }, { op: "ai_job.create" }]);
            nt.device.paste(); nt.ai.complete({ messages })</script>"#
        ),
        [
            "timer.html 使用了 nt.undo：须在 plugin.json 的 permissions 中添加 undo",
            "timer.html 使用了 nt.files.attach：须在 plugin.json 的 permissions 中添加 attach",
            "timer.html 使用了 attachment.*：须在 plugin.json 的 permissions 中添加 attach",
            "timer.html 使用了 prefs.set：须在 plugin.json 的 permissions 中添加 settings",
            "timer.html 使用了 share.*：须在 plugin.json 的 permissions 中添加 share",
            "timer.html 使用了 ai_job.*：须在 plugin.json 的 permissions 中添加 ai",
            "timer.html 使用了 ai_job.*：须在 plugin.json 的 permissions 中添加 write",
            "timer.html 使用了 nt.ai：须在 plugin.json 的 permissions 中添加 ai",
            "timer.html 使用了 nt.device.paste：须在 plugin.json 的 permissions 中添加 clipboard"
        ]
    );
    assert_eq!(
        said(r#"<script type="module">nt.on("task.completed", f); nt.data()</script>"#),
        [
            "timer.html 使用了 nt.data：须在 plugin.json 的 permissions 中添加 read",
            "timer.html 使用了 nt.on(\"task.*\")：须在 plugin.json 的 permissions 中添加 read"
        ]
    );
}

#[test]
fn says_a_description_longer_than_a_sentence() {
    let page = "<p>25:00</p>";
    let at_most = POMODORO.replace("专注 25 分钟", &"专".repeat(40)).replace("Focus for 25 minutes", &"f".repeat(120));
    assert_eq!(said_of(&at_most, page), Vec::<String>::new());
    let over = POMODORO.replace("专注 25 分钟", &"专".repeat(41)).replace("Focus for 25 minutes", &"f".repeat(121));
    assert_eq!(
        said_of(&over, page),
        [
            "plugin.json 的 description 中文超过 40 字：只写一句话介绍，详细的写在 README.md",
            "plugin.json 的 description 英文超过 120 个字符：只写一句话介绍，详细的写在 README.md",
        ]
    );
}

#[test]
fn says_what_plugin_json_has_in_one_language_and_images_not_shown_as_they_are() {
    let zip = zipped(&[("plugin.json", MANIFEST), ("icon.svg", "icon"), ("pages/week.html", "<p>hi</p>")]);
    assert_eq!(
        check(&zip).unwrap().1,
        [
            "plugin.json 的 name 须包含中文和英文（zh、en）",
            "plugin.json 的 description 须包含中文和英文（zh、en）",
            "plugin.json 的 pages.week.title 须包含中文和英文（zh、en）",
            "图标 icon.svg 应为 SVG 文件",
        ]
    );
    let licensed = format!("<?xml version=\"1.0\"?>\n<!-- (c) A, MIT -->\n<!DOCTYPE svg>\n{ICON}");
    let zip = zipped(&[("plugin.json", POMODORO), ("icon.svg", &licensed), ("shot.png", "GIF89a"), ("timer.html", "<p>25:00</p>")]);
    assert_eq!(check(&zip).unwrap().1, ["截图 shot.png 应为 PNG 或 JPEG 文件"]);
}

#[test]
fn a_themes_sound_is_in_the_package_an_mp3_or_wav_of_200_kb_at_most() {
    let sounding = |api: &str, sound: &str| {
        POMODORO.replace(r#""api":"1.0""#, &format!(r#""api":"{api}""#)).replace(
            r#""screenshots":["shot.png"],"#,
            &format!(
                r#""screenshots":["shot.png"],"themes":[{{"id":"wood","name":{{"zh":"木鱼","en":"Wooden fish"}},"base":"plain","light":{{}},"dark":{{}},"sound":"{sound}"}}],"#
            ),
        )
    };
    let with = |manifest: &str, sound: (&str, &[u8])| {
        zipped(&[("plugin.json", manifest.as_bytes()), ("icon.svg", ICON.as_bytes()), ("shot.png", b"\x89PNG"), ("timer.html", b""), sound])
    };
    let wav = |size: usize| [&b"RIFF\0\0\0\0WAVE"[..], &vec![0; size - 12]].concat();
    assert!(check(&with(&sounding("1.2", "ding.mp3"), ("ding.mp3", b"ID3\x04"))).unwrap().1.is_empty());
    assert!(check(&with(&sounding("1.2", "ding.mp3"), ("ding.mp3", b"\xFF\xFB\x90"))).unwrap().1.is_empty());
    assert!(check(&with(&sounding("1.2", "ding.wav"), ("ding.wav", &wav(200 * 1024)))).unwrap().1.is_empty());
    assert_eq!(check(&with(&sounding("1.2", "big.wav"), ("big.wav", &wav(200 * 1024 + 1)))).unwrap().1, ["音效 big.wav 不应超过 200 KB"]);
    assert_eq!(check(&with(&sounding("1.2", "ding.ogg"), ("ding.ogg", b"OggS"))).unwrap().1, ["音效 ding.ogg 应为 MP3 或 WAV 文件"]);
    assert!(refused(&with(&sounding("1.2", "ding.mp3"), ("other.mp3", b"ID3"))).contains("ding.mp3"));
    assert!(refused(&with(&sounding("1.1", "ding.mp3"), ("ding.mp3", b"ID3"))).contains("1.2"));
}

#[test]
fn a_themes_pictures_and_fonts_are_in_the_package_of_4_mb_at_most() {
    let themed = |api: &str| {
        POMODORO.replace(r#""api":"1.0""#, &format!(r#""api":"{api}""#)).replace(
            r#""screenshots":["shot.png"],"#,
            r#""screenshots":["shot.png"],"themes":[{"id":"wood","name":{"zh":"木纹","en":"Wood"},"base":"paper","light":{"font":"Wood"},"dark":{"font":"Wood"},"images":{"light":"day.webp","dark":"night.jpg"},"fonts":[{"family":"Wood","file":"wood.woff2"}]}],"#,
        )
    };
    let with = |manifest: &str, files: [(&str, &[u8]); 3]| {
        let mut all =
            vec![("plugin.json", manifest.as_bytes()), ("icon.svg", ICON.as_bytes()), ("shot.png", b"\x89PNG"), ("timer.html", b"")];
        all.extend(files);
        zipped(&all)
    };
    let big = |head: &[u8]| [head, &vec![0; 4 * 1024 * 1024 + 1 - head.len()]].concat();
    let fine: [(&str, &[u8]); 3] = [("day.webp", b"RIFF\0\0\0\0WEBP"), ("night.jpg", b"\xFF\xD8\xFF"), ("wood.woff2", b"wOF2")];
    assert!(check(&with(&themed("1.2"), fine)).unwrap().1.is_empty());
    assert_eq!(
        check(&with(&themed("1.2"), [("day.webp", b"GIF89a"), ("night.jpg", b"\xFF\xD8\xFF"), ("wood.woff2", b"wOFF")])).unwrap().1,
        ["背景图 day.webp 应为 PNG、JPEG 或 WebP 文件", "字体 wood.woff2 应为 WOFF2 文件"]
    );
    let (night, wood) = (big(b"\xFF\xD8\xFF"), big(b"wOF2"));
    assert_eq!(
        check(&with(&themed("1.2"), [fine[0], ("night.jpg", &night), ("wood.woff2", &wood)])).unwrap().1,
        ["背景图 night.jpg 不应超过 4 MB", "字体 wood.woff2 不应超过 4 MB"]
    );
    assert!(refused(&with(&themed("1.2"), [fine[0], fine[1], ("other.woff2", b"wOF2")])).contains("wood.woff2"));
    assert!(refused(&with(&themed("1.1"), fine)).contains("1.2"));
}

#[test]
fn a_themes_icons_decorations_and_sounds_since_1_3_are_checked_as_its_other_files() {
    let themed = |api: &str| {
        POMODORO.replace(r#""api":"1.0""#, &format!(r#""api":"{api}""#)).replace(
            r#""screenshots":["shot.png"],"#,
            r#""screenshots":["shot.png"],"themes":[{"id":"wood","name":{"zh":"木纹","en":"Wood"},"base":"paper","light":{},"dark":{},"icons":{"add":"add.svg"},"empty":{"light":"empty.png","dark":"empty.png"},"header":{"light":"day.webp","dark":"night.jpg"},"sounds":{"unlock":"up.mp3","clear":"all.wav"}}],"#,
        )
    };
    let with = |manifest: &str, files: [(&str, &[u8]); 6]| {
        let mut all =
            vec![("plugin.json", manifest.as_bytes()), ("icon.svg", ICON.as_bytes()), ("shot.png", b"\x89PNG"), ("timer.html", b"")];
        all.extend(files);
        zipped(&all)
    };
    let fine: [(&str, &[u8]); 6] = [
        ("add.svg", ICON.as_bytes()),
        ("empty.png", b"\x89PNG"),
        ("day.webp", b"RIFF\0\0\0\0WEBP"),
        ("night.jpg", b"\xFF\xD8\xFF"),
        ("up.mp3", b"ID3"),
        ("all.wav", b"RIFF\0\0\0\0WAVE"),
    ];
    assert!(check(&with(&themed("1.3"), fine)).unwrap().1.is_empty());
    let big = [&b"\xFF\xD8\xFF"[..], &vec![0; 4 * 1024 * 1024]].concat();
    let wrong = [("add.svg", &b"\x89PNG"[..]), ("empty.png", b"GIF89a"), fine[2], ("night.jpg", &big), ("up.mp3", b"OggS"), fine[5]];
    assert_eq!(
        check(&with(&themed("1.3"), wrong)).unwrap().1,
        [
            "图标 add.svg 应为 SVG 文件",
            "音效 up.mp3 应为 MP3 或 WAV 文件",
            "装饰图 empty.png 应为 PNG、JPEG 或 WebP 文件",
            "装饰图 night.jpg 不应超过 4 MB",
        ]
    );
    assert!(refused(&with(&themed("1.2"), fine)).contains("1.3"));
}

#[test]
fn a_themes_options_are_named_in_both_languages_and_their_pictures_checked() {
    let themed = POMODORO.replace(r#""api":"1.0""#, r#""api":"1.3""#).replace(
        r#""screenshots":["shot.png"],"#,
        r#""screenshots":["shot.png"],"themes":[{"id":"wood","name":{"zh":"木纹","en":"Wood"},"base":"paper","light":{},"dark":{},"options":[{"id":"night","name":{"zh":"夜"},"choices":[{"id":"no","name":{"zh":"不","en":"No"}},{"id":"yes","name":{"zh":"是"},"images":{"light":"day.webp","dark":"night.gif"}}]}]}],"#,
    );
    let zip = zipped(&[
        ("plugin.json", themed.as_bytes()),
        ("icon.svg", ICON.as_bytes()),
        ("shot.png", b"\x89PNG"),
        ("timer.html", b""),
        ("day.webp", b"RIFF\0\0\0\0WEBP"),
        ("night.gif", b"GIF89a"),
    ]);
    assert_eq!(
        check(&zip).unwrap().1,
        [
            "plugin.json 的 themes.wood.options.night.name 须包含中文和英文（zh、en）",
            "plugin.json 的 themes.wood.options.night.choices.yes.name 须包含中文和英文（zh、en）",
            "背景图 night.gif 应为 PNG、JPEG 或 WebP 文件",
        ]
    );
    let unlike = themed.replace(r#""images":{"light":"day.webp","dark":"night.gif"}"#, r##""dark":{"surface":"#000000"}"##);
    let zip = zipped(&[("plugin.json", unlike.as_bytes()), ("icon.svg", ICON.as_bytes()), ("shot.png", b"\x89PNG"), ("timer.html", b"")]);
    assert_eq!(refused(&zip), "plugin.json 不符合要求：主题 wood 的选项为 night: yes 时：主题 wood 的浅色和深色须设置相同的变量");
}

#[test]
fn badges_to_filter_and_sort_by_need_api_1_2_and_the_sort_named_in_both_languages() {
    let badged = |api: &str, badges: &str| {
        let manifest = POMODORO
            .replace(r#""api":"1.0""#, &format!(r#""api":"{api}""#))
            .replace(r#""screenshots":["shot.png"],"#, &format!(r#""screenshots":["shot.png"],"badges":{badges},"#));
        zipped(&[("plugin.json", manifest.as_bytes()), ("icon.svg", ICON.as_bytes()), ("shot.png", b"\x89PNG"), ("timer.html", b"")])
    };
    assert!(check(&badged("1.2", r#"{"filter":true,"sort":{"zh":"按象限","en":"By quadrant"}}"#)).unwrap().1.is_empty());
    assert_eq!(check(&badged("1.2", r#"{"sort":{"zh":"按象限"}}"#)).unwrap().1, ["plugin.json 的 badges.sort 须包含中文和英文（zh、en）"]);
    assert!(refused(&badged("1.1", r#"{"filter":true}"#)).contains("1.2"));
}

#[test]
fn a_panel_in_the_menu_bar_panel_needs_api_1_2() {
    let tray = |api: &str| {
        let manifest = POMODORO.replace(r#""api":"1.0""#, &format!(r#""api":"{api}""#)).replace(
            r#""screenshots":["shot.png"],"#,
            r#""screenshots":["shot.png"],"panels":[{"id":"left","at":"tray","file":"timer.html"}],"#,
        );
        zipped(&[("plugin.json", manifest.as_bytes()), ("icon.svg", ICON.as_bytes()), ("shot.png", b"\x89PNG"), ("timer.html", b"")])
    };
    assert!(check(&tray("1.2")).unwrap().1.is_empty());
    assert!(refused(&tray("1.1")).contains("1.2"));
}

#[test]
fn dialogs_need_api_1_2_and_their_files() {
    let with = |api: &str, files: &[(&str, &[u8])]| {
        let manifest = POMODORO
            .replace(r#""api":"1.0""#, &format!(r#""api":"{api}""#))
            .replace(r#""screenshots":["shot.png"],"#, r#""screenshots":["shot.png"],"dialogs":[{"id":"edit","file":"edit.html"}],"#);
        let mut all: Vec<(&str, &[u8])> =
            vec![("plugin.json", manifest.as_bytes()), ("icon.svg", ICON.as_bytes()), ("shot.png", b"\x89PNG"), ("timer.html", b"")];
        all.extend_from_slice(files);
        zipped(&all)
    };
    assert!(check(&with("1.2", &[("edit.html", b"")])).unwrap().1.is_empty());
    assert!(refused(&with("1.1", &[("edit.html", b"")])).contains("1.2"));
    assert!(refused(&with("1.2", &[])).contains("edit.html"));
}
