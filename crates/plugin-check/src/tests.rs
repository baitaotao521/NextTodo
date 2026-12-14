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
    assert!(repack(&zipped(&[("icon.svg", ICON)])).unwrap_err().contains("plugin.json"));
    assert!(repack(&zipped(&[("plugin.json", MANIFEST), ("icon.svg", ICON)])).unwrap_err().contains("pages/week.html"));
    assert!(repack(&zipped(&[("plugin.json", MANIFEST), ("../icon.svg", ICON)])).is_err());
    assert!(repack(&zipped(&[("plugin.json", "{}")])).unwrap_err().contains("plugin.json"));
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
    assert_eq!(
        said(r#"<script type="module">nt.on("task.completed", f); nt.data()</script>"#),
        [
            "timer.html 使用了 nt.data：须在 plugin.json 的 permissions 中添加 read",
            "timer.html 使用了 nt.on(\"task.*\")：须在 plugin.json 的 permissions 中添加 read"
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
