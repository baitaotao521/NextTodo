//! Plugins installed from a file or from GitHub: checked, installed, updated and removed, with the files of
//! their packages kept while in use.

use std::io::{Cursor, Write};
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};

use crate::common::{Reply, TestApp, id};
use crate::hooks::webhook;
use crate::sync::{Client, serve};
use axum::Router;
use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64;
use nexttodo_core::model::API_VERSION;
use nexttodo_server::attachments;
use nexttodo_server::push::send_due;
use nexttodo_server::ws;
use serde_json::{Value, json};
use tokio::sync::mpsc;
use zip::ZipWriter;
use zip::write::SimpleFileOptions;

const DAY: i64 = 24 * 3600 * 1000;

/// A package of Pomodoro at `version`.
pub(crate) fn package(version: &str) -> Vec<u8> {
    asking(version, &["read"])
}

/// A package of Pomodoro at `version`, asking for `permissions`.
fn asking(version: &str, permissions: &[&str]) -> Vec<u8> {
    let manifest = json!({
        "name": { "zh": "番茄钟", "en": "Pomodoro" }, "description": { "zh": "专注 25 分钟" }, "author": { "name": "A" },
        "version": version, "api": "1.0", "categories": ["focus"], "icon": "icon.svg", "screens": ["phone"],
        "permissions": permissions, "pages": [{ "id": "timer", "title": { "zh": "番茄钟" }, "icon": "icon.svg", "file": "timer.html" }]
    });
    zipped(&[("plugin.json", manifest.to_string()), ("icon.svg", "<svg/>".into()), ("timer.html", "<p>25:00</p>".into())])
}

pub(crate) fn zipped(files: &[(&str, String)]) -> Vec<u8> {
    let mut z = ZipWriter::new(Cursor::new(Vec::new()));
    for (name, text) in files {
        z.start_file(*name, SimpleFileOptions::default()).unwrap();
        z.write_all(text.as_bytes()).unwrap();
    }
    z.finish().unwrap().into_inner()
}

/// A package of Pomodoro giving agents actions: `start`, which may wait for a device, and `today`, read-only.
fn acting() -> Vec<u8> {
    let manifest = json!({
        "name": { "zh": "番茄钟", "en": "Pomodoro" }, "description": { "zh": "专注 25 分钟" }, "author": { "name": "A" },
        "version": "1.0.0", "api": "1.1", "categories": ["focus"], "icon": "icon.svg", "screens": ["phone"],
        "background": "background.html",
        "agent": { "about": { "zh": "开始专注、看今天专注了多久" }, "actions": [
            { "id": "start", "description": { "zh": "开始一个番茄" }, "params": { "type": "object", "properties": { "title": { "type": "string" } } }, "queue": true },
            { "id": "today", "description": { "zh": "今天专注了多久" }, "params": { "type": "object" }, "changes": false },
        ] },
    });
    zipped(&[("plugin.json", manifest.to_string()), ("icon.svg", "<svg/>".into()), ("background.html", "<script></script>".into())])
}

/// A package of a theme alone, Forest: dark green over plain.
pub(crate) fn forest() -> Vec<u8> {
    let values = json!({ "font": "Kaiti SC" });
    let manifest = json!({
        "name": { "zh": "森林", "en": "Forest" }, "description": { "zh": "深绿色" }, "author": { "name": "A" }, "version": "1.0.0",
        "api": "1.0", "categories": ["theme"], "icon": "icon.svg", "screens": ["phone", "computer"],
        "themes": [{ "id": "forest", "name": { "zh": "深林", "en": "Deep forest" }, "base": "plain", "light": values, "dark": values }]
    });
    zipped(&[("plugin.json", manifest.to_string()), ("icon.svg", "<svg/>".into())])
}

/// Uploads `zip` and has it checked: what `plugin.install` takes, or what was wrong.
pub(crate) async fn check(t: &TestApp, s: &str, zip: &[u8]) -> (StatusCode, Value) {
    let uploaded = id();
    assert_eq!(t.upload(s, &uploaded, "application/zip", zip).await.status, StatusCode::OK);
    let r = t.call("POST", "/plugins/check", Some(s), Some(json!({ "file": uploaded }))).await;
    (r.status, r.body)
}

pub(crate) fn install(checked: &Value) -> Value {
    json!({ "op": "plugin.install", "plugin": checked["plugin"], "manifest": checked["manifest"], "file": checked["file"], "size": checked["size"] })
}

#[tokio::test]
async fn a_plugin_from_a_file_is_installed_updated_and_removed_with_its_package() {
    let t = TestApp::new();
    let s = t.admin().await;
    let bob = t.user(&s, "bob").await;
    let (status, v1) = check(&t, &s, &package("1.0.0")).await;
    assert_eq!(status, StatusCode::OK, "{v1}");
    assert_eq!(v1["plugin"], "file/pomodoro");

    // Another's package, or under another name, is not installed.
    assert_eq!(t.mutate(&bob, json!([install(&v1)])).await.status, StatusCode::NOT_FOUND);
    let named =
        json!({ "op": "plugin.install", "plugin": "file/tomato", "manifest": v1["manifest"], "file": v1["file"], "size": v1["size"] });
    assert_eq!(t.mutate(&s, json!([named])).await.status, StatusCode::BAD_REQUEST);

    assert_eq!(t.mutate(&s, json!([install(&v1)])).await.status, StatusCode::OK);
    let plugin = &t.snapshot(&s).await["plugins"][0];
    // Made for phones alone, it is on them.
    assert_eq!(
        (&plugin["id"], &plugin["on"], &plugin["package"]["manifest"]["version"]),
        (&json!("file/pomodoro"), &json!("phones"), &json!("1.0.0"))
    );
    let installed_at = plugin["package"]["installed_at"].clone();
    // Its package is in use: attached to nothing else, and not cleared.
    let task = id();
    t.mutate(&s, json!([{ "op": "task.create", "id": task, "title": "x" }])).await;
    let attach = json!({ "op": "attachment.add", "id": v1["file"], "name": "p.zip", "type": "application/zip", "size": v1["size"], "task_id": task });
    assert_eq!(t.mutate(&s, json!([attach])).await.status, StatusCode::CONFLICT);

    t.mutate(&s, json!([{ "op": "plugin.enable", "plugin": "file/pomodoro", "on": "all" }])).await;
    t.advance(DAY);
    let (_, v2) = check(&t, &s, &package("1.1.0")).await;
    assert_eq!(t.mutate(&s, json!([install(&v2)])).await.status, StatusCode::OK);
    let plugin = &t.snapshot(&s).await["plugins"][0];
    assert_eq!(
        (&plugin["on"], &plugin["package"]["manifest"]["version"]),
        (&json!("all"), &json!("1.1.0")),
        "an update stays where it was on"
    );
    assert_eq!(plugin["package"]["installed_at"], installed_at);
    assert_ne!(plugin["package"]["updated_at"], installed_at);

    let clear = |days: i64| {
        let (db, files, now) = (t.state.db.clone(), t.state.files.clone(), t.state.clock.now() + days * DAY);
        async move { db.call(move |c| attachments::clear(c, &files, now)).await.unwrap() }
    };
    clear(91).await;
    let file = |v: &Value| v["file"].as_str().unwrap().to_owned();
    assert_eq!(t.download(&s, &file(&v1)).await.0, StatusCode::OK, "the version updated from is kept to go back to");
    let (_, v3) = check(&t, &s, &package("1.2.0")).await;
    assert_eq!(t.mutate(&s, json!([install(&v3)])).await.status, StatusCode::OK);
    clear(182).await;
    assert_eq!(t.download(&s, &file(&v1)).await.0, StatusCode::NOT_FOUND, "the one before goes in time");
    assert_eq!(t.download(&s, &file(&v2)).await.0, StatusCode::OK);

    assert_eq!(t.mutate(&s, json!([{ "op": "plugin.remove", "plugin": "calendar" }])).await.status, StatusCode::BAD_REQUEST);
    assert_eq!(t.mutate(&s, json!([{ "op": "plugin.remove", "plugin": "file/pomodoro" }])).await.status, StatusCode::OK);
    assert_eq!(t.snapshot(&s).await["plugins"], json!([]));
    let r = t.mutate(&s, json!([{ "op": "plugin.enable", "plugin": "file/pomodoro", "on": "all" }])).await;
    assert_eq!(r.status, StatusCode::NOT_FOUND);
    clear(273).await;
    assert_eq!(t.download(&s, &file(&v2)).await.0, StatusCode::NOT_FOUND);
    assert_eq!(t.download(&s, &file(&v3)).await.0, StatusCode::NOT_FOUND);
    // Not changes to the todos: the history leaves them out.
    assert_eq!(t.ok(&s, "log", json!({})).await["data"].as_array().unwrap().len(), 1, "the task alone");
}

#[tokio::test]
async fn a_package_that_cannot_be_installed_is_turned_down_saying_why() {
    let t = TestApp::new();
    let s = t.admin().await;
    let (status, body) = check(&t, &s, b"not a zip").await;
    assert_eq!((status, &body["details"]["field"]), (StatusCode::BAD_REQUEST, &json!("file")));
    let mut z = ZipWriter::new(Cursor::new(Vec::new()));
    z.start_file("README.md", SimpleFileOptions::default()).unwrap();
    let (status, body) = check(&t, &s, &z.finish().unwrap().into_inner()).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(body["message"].as_str().unwrap().contains("plugin.json"), "{body}");
}

#[tokio::test]
async fn agents_install_list_turn_on_and_uninstall_plugins() {
    let t = TestApp::new();
    let s = t.admin().await;
    let r = t.ok(&s, "install", json!({ "data": BASE64.encode(package("1.0.0")) })).await;
    let text = r["text"].as_str().unwrap();
    assert!(text.contains("番茄钟 1.0.0（file/pomodoro）：所有手机") && text.contains("权限：读取事项、文件夹和共享"), "{text}");

    let r = t.ok(&s, "plugins", json!({})).await;
    assert!(r["text"].as_str().unwrap().contains("番茄钟 1.0.0（file/pomodoro）"), "{}", r["text"]);
    assert_eq!(r["data"].as_array().unwrap().last().unwrap()["permissions"], json!(["read"]));

    t.ok(&s, "enable", json!({ "plugin": "Pomodoro", "on": "none" })).await;
    assert_eq!(t.snapshot(&s).await["plugins"][0]["on"], "none");
    let r = t.ok(&s, "uninstall", json!({ "plugin": "番茄钟" })).await;
    assert!(r["text"].as_str().unwrap().contains("已删除插件：番茄钟 1.0.0（file/pomodoro）"), "{}", r["text"]);
    assert_eq!(t.tool(&s, "uninstall", json!({ "plugin": "lunar" })).await.status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn a_plugin_is_let_into_some_folders_alone_and_back_into_all() {
    let t = TestApp::new();
    let s = t.admin().await;
    let (_, v1) = check(&t, &s, &package("1.0.0")).await;
    let work = id();
    t.mutate(&s, json!([install(&v1), { "op": "folder.create", "id": work, "name": "工作" }])).await;
    let scope = |plugin: &str, folders: Value| json!([{ "op": "plugin.scope", "plugin": plugin, "folders": folders }]);
    assert_eq!(t.mutate(&s, scope("file/pomodoro", json!([work]))).await.status, StatusCode::OK);
    assert_eq!(t.snapshot(&s).await["plugins"][0]["scope"], json!([work]));
    t.advance(DAY);
    let (_, v2) = check(&t, &s, &package("1.1.0")).await;
    t.mutate(&s, json!([install(&v2)])).await;
    assert_eq!(t.snapshot(&s).await["plugins"][0]["scope"], json!([work]), "an update keeps it");

    // As agents set it, by path; none for all.
    t.ok(&s, "scope", json!({ "plugin": "番茄钟" })).await;
    assert_eq!(t.snapshot(&s).await["plugins"][0].get("scope"), None);
    let r = t.ok(&s, "scope", json!({ "plugin": "番茄钟", "folders": ["/工作"] })).await;
    assert!(r["text"].as_str().unwrap().contains("只能读写这些文件夹：/工作"), "{}", r["text"]);
    let r = t.ok(&s, "plugins", json!({})).await;
    assert!(r["text"].as_str().unwrap().contains("只能读写这些文件夹：/工作"), "{}", r["text"]);
    assert_eq!(r["data"].as_array().unwrap().last().unwrap()["scope"], json!(["/工作"]));
    assert_eq!(t.tool(&s, "scope", json!({ "plugin": "番茄钟", "folders": ["/"] })).await.status, StatusCode::BAD_REQUEST);

    assert_eq!(t.mutate(&s, scope("lunar", Value::Null)).await.status, StatusCode::BAD_REQUEST, "built-in plugins have none");
    assert_eq!(t.mutate(&s, scope("file/tomato", Value::Null)).await.status, StatusCode::NOT_FOUND);
    // Not a change to the todos: the history leaves it out.
    assert_eq!(t.ok(&s, "log", json!({})).await["data"].as_array().unwrap().len(), 1, "the folder alone");
}

#[tokio::test]
async fn agents_see_the_themes_a_plugin_adds() {
    let t = TestApp::new();
    let s = t.admin().await;
    t.ok(&s, "install", json!({ "data": BASE64.encode(forest()) })).await;
    let r = t.ok(&s, "plugins", json!({})).await;
    assert!(r["text"].as_str().unwrap().contains("主题：深林（forest）"), "{}", r["text"]);
}

#[tokio::test]
async fn a_plugin_json_is_read_as_at_installing_keeping_nothing() {
    let t = TestApp::new();
    let s = t.admin().await;
    let light = json!({
        "surface": "#FBF8F2", "surface-low": "#F5F1EA", "surface-container": "#EFEAE2", "surface-high": "#E9E4DC", "group": "#FFFFFF",
        "text": "#1F1B16", "text-variant": "#4D463C", "outline": "#7F7667", "outline-variant": "#D0C5B4",
        "warn": "#8A5100", "on-warn": "#FFFFFF", "error": "#BA1A1A", "error-container": "#FFDAD6"
    });
    let dark = json!({
        "surface": "#16130F", "surface-low": "#1E1A16", "surface-container": "#25211C", "surface-high": "#2D2924", "group": "#221E1A",
        "text": "#ECE1D4", "text-variant": "#D0C5B4", "outline": "#99907F", "outline-variant": "#4D463C",
        "warn": "#FFB870", "on-warn": "#4A2800", "error": "#FFB4AB", "error-container": "#93000A"
    });
    let warm = |light: &Value| {
        json!({
            "name": { "zh": "暖纸", "en": "Warm paper" }, "description": { "zh": "米色的底" }, "author": { "name": "A" }, "version": "1.0.0",
            "api": "1.0", "categories": ["theme"], "icon": "icon.svg", "screens": ["phone", "computer"],
            "themes": [{ "id": "warm", "name": { "zh": "暖纸" }, "base": "default", "light": light, "dark": dark }]
        })
    };
    let r = t.call("POST", "/plugins/manifest", Some(&s), Some(warm(&light))).await;
    assert_eq!((r.status, &r.body["themes"][0]["light"]["text"]), (StatusCode::OK, &json!("#1F1B16")), "{}", r.body);

    let mut faint = light.clone();
    faint["text"] = json!("#D0C5B4");
    let r = t.call("POST", "/plugins/manifest", Some(&s), Some(warm(&faint))).await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);
    assert!(r.body["message"].as_str().unwrap().contains("对比度"), "{}", r.body);
    // Each way its options can be, as at installing.
    let mut optioned = warm(&light);
    optioned["api"] = json!("1.3");
    optioned["themes"][0]["options"] = json!([{ "id": "faint", "name": { "zh": "淡" }, "on": { "light": { "text": "#D0C5B4" } } }]);
    let r = t.call("POST", "/plugins/manifest", Some(&s), Some(optioned)).await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);
    assert!(r.body["message"].as_str().unwrap().starts_with("主题 warm 的选项为 faint: on 时："), "{}", r.body);
    // Asking for a newer API, with what this server doesn't know: said to be so.
    let mut newer = warm(&light);
    newer["api"] = json!(format!("{}.{}", API_VERSION.0, API_VERSION.1 + 1));
    newer["something_new"] = json!(true);
    let r = t.call("POST", "/plugins/manifest", Some(&s), Some(newer)).await;
    let said = json!("这个插件要求更新版本的 NextTodo，请联系管理员升级服务器");
    assert_eq!((r.status, &r.body["message"]), (StatusCode::BAD_REQUEST, &said), "{}", r.body);
    assert_eq!(t.call("POST", "/plugins/manifest", None, Some(warm(&light))).await.status, StatusCode::UNAUTHORIZED);
}

/// Pomodoro installed for `s`: its generation.
async fn installed(t: &TestApp, s: &str) -> Value {
    let (_, checked) = check(t, s, &package("1.0.0")).await;
    assert_eq!(t.mutate(s, json!([install(&checked)])).await.status, StatusCode::OK);
    checked["file"].clone()
}

fn set(generation: &Value, key: &str, value: Value) -> Value {
    json!({ "op": "plugin.set", "plugin": "file/pomodoro", "generation": generation, "key": key, "value": value })
}

#[tokio::test]
async fn a_plugin_keeps_its_data_as_of_its_generation_up_to_a_megabyte() {
    let t = TestApp::new();
    let s = t.admin().await;
    let bob = t.user(&s, "bob").await;
    assert_eq!(t.mutate(&s, json!([set(&json!(id()), "k", json!(1))])).await.status, StatusCode::NOT_FOUND, "not installed");
    let generation = installed(&t, &s).await;

    let r = t.mutate(&s, json!([set(&generation, "week", json!({ "done": [1, 2] })), set(&generation, "count", json!(3))])).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let data = |snap: &Value| {
        snap["plugin_data"]
            .as_array()
            .unwrap()
            .iter()
            .map(|d| (d["key"].as_str().unwrap().to_owned(), d["value"].clone()))
            .collect::<Vec<_>>()
    };
    assert_eq!(data(&t.snapshot(&s).await), [("count".to_owned(), json!(3)), ("week".to_owned(), json!({ "done": [1, 2] }))]);
    assert_eq!(t.snapshot(&bob).await["plugin_data"], json!([]), "the user's alone");
    t.mutate(&s, json!([set(&generation, "count", Value::Null)])).await;
    assert_eq!(data(&t.snapshot(&s).await).len(), 1, "null takes it away");

    // Written for other data, as after it was installed again: refused.
    assert_eq!(t.mutate(&s, json!([set(&json!(id()), "count", json!(4))])).await.status, StatusCode::CONFLICT);
    let big = "x".repeat(600_000);
    assert_eq!(t.mutate(&s, json!([set(&generation, "a", json!(big))])).await.status, StatusCode::OK);
    let r = t.mutate(&s, json!([set(&generation, "b", json!(big))])).await;
    assert_eq!((r.status, r.body["message"].as_str()), (StatusCode::BAD_REQUEST, Some("插件的数据不可超过 1 MB")));
    assert_eq!(t.mutate(&s, json!([set(&generation, "a", json!(big))])).await.status, StatusCode::OK, "in place of itself");
    // Not changes to the todos: the history leaves them out.
    assert_eq!(t.ok(&s, "log", json!({})).await["data"], json!([]));
}

#[tokio::test]
async fn marks_go_on_days_up_to_2000_a_plugin_and_go_with_it() {
    let t = TestApp::new();
    let s = t.admin().await;
    let generation = installed(&t, &s).await;
    let mark = |day: &str, mark: Value| json!({ "op": "plugin.mark", "plugin": "file/pomodoro", "generation": generation, "day": day, "mark": mark });

    let r = t.mutate(&s, json!([mark("2026-12-15", json!({ "text": "✓", "color": "primary" }))])).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(
        t.snapshot(&s).await["plugin_marks"],
        json!([{ "plugin": "file/pomodoro", "day": "2026-12-15", "text": "✓", "color": "primary" }])
    );
    for (day, bad) in [
        ("2026-12-16", json!({ "text": "五个字的字", "color": "primary" })),
        ("2026-12-16", json!({ "text": "x", "color": "pink" })),
        ("2026-13-01", json!({ "text": "x", "color": "warn" })),
    ] {
        assert_eq!(t.mutate(&s, json!([mark(day, bad)])).await.status, StatusCode::BAD_REQUEST);
    }
    let elsewhen = json!({ "op": "plugin.mark", "plugin": "file/pomodoro", "generation": id(), "day": "2026-12-16", "mark": { "text": "x", "color": "warn" } });
    assert_eq!(t.mutate(&s, json!([elsewhen])).await.status, StatusCode::CONFLICT);
    t.mutate(&s, json!([mark("2026-12-15", Value::Null)])).await;
    assert_eq!(t.snapshot(&s).await["plugin_marks"], json!([]));

    // 2000 days at most; a day marked again isn't one more.
    let days: Vec<String> = (0..2001).map(|n| format!("{}-{:02}-{:02}", 2000 + n / 336, n % 336 / 28 + 1, n % 28 + 1)).collect();
    let marked = |days: &[String]| json!(days.iter().map(|d| mark(d, json!({ "text": "1", "color": "neutral" }))).collect::<Vec<_>>());
    assert_eq!(t.mutate(&s, marked(&days[..1000])).await.status, StatusCode::OK);
    assert_eq!(t.mutate(&s, marked(&days[1000..2000])).await.status, StatusCode::OK);
    let r = t.mutate(&s, marked(&days[2000..])).await;
    assert_eq!((r.status, r.body["message"].as_str()), (StatusCode::BAD_REQUEST, Some("每个插件最多标记 2000 天")));
    assert_eq!(t.mutate(&s, marked(&days[..1])).await.status, StatusCode::OK);
    assert_eq!(t.ok(&s, "log", json!({})).await["data"], json!([]), "not changes to the todos");

    let r = t.mutate(&s, json!([{ "op": "plugin.remove", "plugin": "file/pomodoro", "keep_data": true }])).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(t.snapshot(&s).await["plugin_marks"], json!([]));
}

#[tokio::test]
async fn badges_go_on_tasks_the_user_sees_and_with_them() {
    let t = TestApp::new();
    let s = t.admin().await;
    let bob = t.user(&s, "bob").await;
    let generation = installed(&t, &s).await;
    let (mine, theirs) = (id(), id());
    t.mutate(&s, json!([{ "op": "task.create", "id": mine, "title": "写" }])).await;
    t.mutate(&bob, json!([{ "op": "task.create", "id": theirs, "title": "Bob 的" }])).await;
    let badge = |task: &str, badge: Value| json!({ "op": "plugin.badge", "plugin": "file/pomodoro", "generation": generation, "task": task, "badge": badge });

    let r = t.mutate(&s, json!([badge(&mine, json!({ "text": "🍅 3", "color": "primary" }))])).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(
        t.snapshot(&s).await["plugin_badges"],
        json!([{ "plugin": "file/pomodoro", "task": mine, "text": "🍅 3", "color": "primary" }])
    );
    // Right after the title, till it is put without a place again.
    t.mutate(&s, json!([badge(&mine, json!({ "text": "31 岁", "color": "neutral", "place": "title" }))])).await;
    assert_eq!(
        t.snapshot(&s).await["plugin_badges"],
        json!([{ "plugin": "file/pomodoro", "task": mine, "text": "31 岁", "color": "neutral", "place": "title" }])
    );
    // With what it sorts by, an integer.
    t.mutate(&s, json!([badge(&mine, json!({ "text": "重要", "color": "error", "rank": -2 }))])).await;
    assert_eq!(t.snapshot(&s).await["plugin_badges"][0]["rank"], -2);
    for rank in [json!(1.5), json!(1u64 << 31)] {
        let r = t.mutate(&s, json!([badge(&mine, json!({ "text": "x", "color": "warn", "rank": rank }))])).await;
        assert_eq!(r.status, StatusCode::BAD_REQUEST);
    }
    t.mutate(&s, json!([badge(&mine, json!({ "text": "🍅 3", "color": "primary" }))])).await;
    assert_eq!(t.snapshot(&s).await["plugin_badges"][0].get("place"), None);
    assert_eq!(
        t.mutate(&s, json!([badge(&mine, json!({ "text": "x", "color": "warn", "place": "end" }))])).await.status,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(t.mutate(&s, json!([badge(&theirs, json!({ "text": "x", "color": "warn" }))])).await.status, StatusCode::NOT_FOUND);
    assert_eq!(
        t.mutate(&s, json!([badge(&mine, json!({ "text": "九个字的小标签啊啊", "color": "warn" }))])).await.status,
        StatusCode::BAD_REQUEST
    );

    t.mutate(&s, json!([badge(&mine, Value::Null)])).await;
    assert_eq!(t.snapshot(&s).await["plugin_badges"], json!([]));
    t.mutate(&s, json!([badge(&mine, json!({ "text": "1", "color": "neutral" }))])).await;
    let r = t.mutate(&s, json!([{ "op": "task.delete", "id": mine }])).await;
    assert!(r.body["effects"].as_array().unwrap().iter().any(|e| e["kind"] == "plugin_badge" && e["after"].is_null()), "{}", r.body);
    assert_eq!(t.snapshot(&s).await["plugin_badges"], json!([]));
}

#[tokio::test]
async fn a_member_badges_what_they_see_and_the_badge_comes_and_goes_with_it() {
    let t = TestApp::new();
    let alice = t.admin().await;
    let bob = t.user(&alice, "bob").await;
    let (home, private, sub, task) = (id(), id(), id(), id());
    let r = t
        .mutate(
            &alice,
            json!([
                { "op": "folder.create", "id": home, "name": "装修" },
                { "op": "folder.create", "id": private, "name": "私人" },
                { "op": "folder.create", "id": sub, "name": "水电", "parent_id": private },
                { "op": "task.create", "id": task, "title": "量尺寸", "folder_id": home },
            ]),
        )
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    t.ok(&alice, "share", json!({ "folder": "/装修", "users": ["bob"], "view": true })).await;
    let generation = installed(&t, &bob).await;
    let badge = json!({ "plugin": "file/pomodoro", "task": task, "text": "3", "color": "primary" });
    let op = json!({ "op": "plugin.badge", "plugin": "file/pomodoro", "generation": generation, "task": task, "badge": { "text": "3", "color": "primary" } });
    let r = t.mutate(&bob, json!([op])).await;
    assert_eq!(r.status, StatusCode::OK, "only viewing it, his own badge: {}", r.body);

    // Bob's badge effects of what Alice does next.
    let badges = async |ops: Value| {
        let since = t.snapshot(&bob).await["seq"].as_i64().unwrap();
        assert_eq!(t.mutate(&alice, ops).await.status, StatusCode::OK);
        let changes = t.call("GET", &format!("/changes?since={since}"), Some(&bob), None).await.body;
        let effects = changes["changes"].as_array().unwrap().iter().flat_map(|c| c["effects"].as_array().unwrap().clone());
        effects.filter(|e| e["kind"] == "plugin_badge").map(|e| (e["before"].clone(), e["after"].clone())).collect::<Vec<_>>()
    };
    let moved = |to: &str| json!([{ "op": "task.update", "id": task, "folder_id": to }]);
    assert_eq!(badges(moved(&private)).await, [(badge.clone(), Value::Null)], "out of his sight");
    assert_eq!(badges(moved(&home)).await, [(Value::Null, badge.clone())], "back in it");
    badges(moved(&sub)).await;
    let carried = json!([{ "op": "folder.update", "id": sub, "parent_id": home }]);
    assert_eq!(badges(carried).await, [(Value::Null, badge.clone())], "with its folder");
    assert_eq!(t.snapshot(&bob).await["plugin_badges"], json!([badge]));
    assert_eq!(badges(json!([{ "op": "folder.delete", "id": home }])).await, [(badge, Value::Null)], "gone with its folder");
    assert_eq!(t.snapshot(&bob).await["plugin_badges"], json!([]));
}

#[tokio::test]
async fn a_members_badge_out_of_his_sight_is_not_told_gone_with_its_task() {
    let t = TestApp::new();
    let alice = t.admin().await;
    let bob = t.user(&alice, "bob").await;
    let (home, private, tiles, paint) = (id(), id(), id(), id());
    t.mutate(
        &alice,
        json!([
            { "op": "folder.create", "id": home, "name": "装修" },
            { "op": "folder.create", "id": private, "name": "私人" },
            { "op": "task.create", "id": tiles, "title": "买瓷砖", "folder_id": home },
            { "op": "task.create", "id": paint, "title": "买油漆", "folder_id": home },
        ]),
    )
    .await;
    t.ok(&alice, "share", json!({ "folder": "/装修", "users": ["bob"], "view": true })).await;
    let generation = installed(&t, &bob).await;
    for task in [&tiles, &paint] {
        let op = json!({ "op": "plugin.badge", "plugin": "file/pomodoro", "generation": generation, "task": task, "badge": { "text": "3", "color": "primary" } });
        assert_eq!(t.mutate(&bob, json!([op])).await.status, StatusCode::OK);
        t.mutate(&alice, json!([{ "op": "task.update", "id": task, "folder_id": private }])).await;
    }

    // Bob's badge effects of what Alice does next.
    let badges = async |ops: Value| {
        let since = t.snapshot(&bob).await["seq"].as_i64().unwrap();
        assert_eq!(t.mutate(&alice, ops).await.status, StatusCode::OK);
        let changes = t.call("GET", &format!("/changes?since={since}"), Some(&bob), None).await.body;
        let effects = changes["changes"].as_array().unwrap().iter().flat_map(|c| c["effects"].as_array().unwrap().clone());
        effects.filter(|e| e["kind"] == "plugin_badge").count()
    };
    assert_eq!(badges(json!([{ "op": "task.delete", "id": tiles }])).await, 0, "deleted out of his sight");
    assert_eq!(badges(json!([{ "op": "folder.delete", "id": private }])).await, 0, "gone with a folder out of his sight");
}

#[tokio::test]
async fn a_plugins_changes_say_so_and_are_found_by_it() {
    let t = TestApp::new();
    let s = t.admin().await;
    installed(&t, &s).await;
    let made = json!({ "id": id(), "ops": [{ "op": "task.create", "id": id(), "title": "番茄" }], "plugin": "file/pomodoro" });
    let r = t.call("POST", "/mutations", Some(&s), Some(made)).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    t.mutate(&s, json!([{ "op": "task.create", "id": id(), "title": "自己加的" }])).await;

    let changes = t.call("GET", "/changes?since=0", Some(&s), None).await.body;
    let by: Vec<Value> = changes["changes"].as_array().unwrap().iter().rev().take(2).map(|c| c["plugin"].clone()).collect();
    assert_eq!(by, [Value::Null, json!("file/pomodoro")]);
    let log = t.ok(&s, "log", json!({})).await;
    assert_eq!(
        (&log["data"][1]["source"], &log["data"][1]["plugin"]),
        (&json!("插件“番茄钟”"), &json!("file/pomodoro")),
        "{}",
        log["text"]
    );
    let only = t.ok(&s, "log", json!({ "plugin": "file/pomodoro" })).await;
    assert_eq!(only["data"].as_array().unwrap().len(), 1);
}

/// Changes made by Pomodoro in `s`'s app.
async fn by_plugin(t: &TestApp, s: &str, ops: Value) -> Reply {
    t.call("POST", "/mutations", Some(s), Some(json!({ "id": id(), "ops": ops, "plugin": "file/pomodoro" }))).await
}

#[tokio::test]
async fn only_an_installed_plugin_makes_changes_and_only_in_the_app() {
    let t = TestApp::new();
    let s = t.admin().await;
    let create = json!([{ "op": "task.create", "id": id(), "title": "番茄" }]);
    let r = by_plugin(&t, &s, create.clone()).await;
    assert_eq!((r.status, r.body["message"].as_str()), (StatusCode::FORBIDDEN, Some("插件“file/pomodoro”没有安装")));
    installed(&t, &s).await;
    let token = t.call("POST", "/tokens", Some(&s), Some(json!({ "name": "agent", "scope": "write" }))).await.body;
    let r = by_plugin(&t, token["secret"].as_str().unwrap(), create.clone()).await;
    assert_eq!((r.status, r.body["message"].as_str()), (StatusCode::FORBIDDEN, Some("API 令牌不能代插件改动")));
    assert_eq!(by_plugin(&t, &s, create).await.status, StatusCode::OK);
}

#[tokio::test]
async fn what_a_plugin_keeps_in_its_hidden_folders_is_for_it_alone() {
    let t = TestApp::new();
    let s = t.admin().await;
    installed(&t, &s).await;
    let (habits, run, mine) = (id(), id(), id());
    let made = json!([
        { "op": "folder.create", "id": habits, "name": "习惯", "access": "hidden" },
        { "op": "task.create", "id": run, "title": "跑步", "folder_id": habits },
    ]);
    let r = by_plugin(&t, &s, made).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let r = t.mutate(&s, json!([{ "op": "folder.create", "id": mine, "name": "习惯" }, { "op": "task.create", "id": id(), "title": "读书", "folder_id": mine }])).await;
    assert_eq!(r.status, StatusCode::OK, "its name is still the user's: {}", r.body);
    by_plugin(&t, &s, json!([{ "op": "task.update", "id": run, "done": true }])).await;

    let data = async |tool: &str, args: Value| t.ok(&s, tool, args).await["data"].to_string();
    let tree = data("tree", json!({})).await;
    assert_eq!(tree.matches("\"/习惯\"").count(), 1, "{tree}");
    for (tool, args) in [("next", json!({})), ("search", json!({ "query": "跑步" })), ("list", json!({ "folder": "/", "all": true }))] {
        let found = data(tool, args).await;
        assert!(!found.contains("跑步"), "{tool}: {found}");
    }
    assert_eq!(t.ok(&s, "log", json!({})).await["data"].as_array().unwrap().len(), 1, "only the user's change");
    // The app has it, to give it to the plugin.
    let snap = t.snapshot(&s).await;
    let kept = snap["folders"].as_array().unwrap().iter().find(|f| f["id"] == habits.as_str()).unwrap();
    assert_eq!(kept["plugin"], json!({ "id": "file/pomodoro", "access": "hidden" }));
}

#[tokio::test]
async fn the_history_tells_what_a_plugin_did_but_in_its_hidden_folders() {
    let t = TestApp::new();
    let s = t.admin().await;
    installed(&t, &s).await;
    let (habits, weekly, run) = (id(), id(), id());
    let made = json!([
        { "op": "folder.create", "id": habits, "name": "习惯", "access": "hidden" },
        { "op": "task.create", "id": run, "title": "跑步", "folder_id": habits },
        { "op": "folder.create", "id": weekly, "name": "周报", "access": "view" },
        { "op": "task.create", "id": id(), "title": "总结", "folder_id": weekly },
    ]);
    assert_eq!(by_plugin(&t, &s, made).await.status, StatusCode::OK);
    let log = t.ok(&s, "log", json!({ "batch": null })).await;
    let text = log["text"].as_str().unwrap();
    assert!(text.contains("总结") && !text.contains("跑步") && !text.contains("习惯"), "{text}");

    // Deleting in one of them alone is no deletion to list.
    let mixed = json!([{ "op": "task.delete", "id": run }, { "op": "task.create", "id": id(), "title": "读书" }]);
    assert_eq!(by_plugin(&t, &s, mixed).await.status, StatusCode::OK);
    let log = t.ok(&s, "log", json!({ "deleted": true })).await;
    assert_eq!(log["data"], json!([]), "{}", log["text"]);

    // Synced whole, for the plugins, saying which are theirs alone.
    let r = t.call("GET", "/changes?since=0", Some(&s), None).await;
    let last = r.body["changes"].as_array().unwrap().last().unwrap().clone();
    assert_eq!((last["effects"].as_array().unwrap().len(), &last["hidden"]), (2, &json!([0])), "{last}");
}

#[tokio::test]
async fn a_plugin_says_where_its_folders_show_and_if_in_the_tree_when_it_makes_them() {
    let t = TestApp::new();
    let s = t.admin().await;
    installed(&t, &s).await;
    let (mine, courses, class, plans) = (id(), id(), id(), id());
    t.mutate(&s, json!([{ "op": "folder.create", "id": mine, "name": "我的" }])).await;
    let create =
        |id: &str, access: &str, show: Value| json!({ "op": "folder.create", "id": id, "name": id, "access": access, "show": show });

    // A plugin's own only, and not a hidden one.
    let user = json!([{ "op": "folder.create", "id": id(), "name": "课", "show": ["calendar"] }]);
    assert_eq!(t.mutate(&s, user).await.status, StatusCode::BAD_REQUEST);
    assert_eq!(by_plugin(&t, &s, json!([create(&id(), "hidden", json!(["calendar"]))])).await.status, StatusCode::BAD_REQUEST);
    // Out of the folder tree, at the root alone.
    let mut nested = create(&id(), "edit", json!(["calendar"]));
    nested["parent_id"] = mine.as_str().into();
    assert_eq!(by_plugin(&t, &s, json!([nested])).await.status, StatusCode::BAD_REQUEST);

    let made = json!([
        create(&courses, "edit", json!(["calendar", "reminders"])),
        { "op": "task.create", "id": class, "title": "高数", "folder_id": courses },
        create(&plans, "edit", Value::Null),
    ]);
    let r = by_plugin(&t, &s, made).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let plugin_of = async |f: &str| {
        let snap = t.snapshot(&s).await;
        snap["folders"].as_array().unwrap().iter().find(|g| g["id"] == f).unwrap()["plugin"].clone()
    };
    assert_eq!(plugin_of(&courses).await, json!({ "id": "file/pomodoro", "access": "edit", "show": ["calendar", "reminders"] }));
    assert_eq!(plugin_of(&plans).await, json!({ "id": "file/pomodoro", "access": "edit" }));

    // Nothing moves out of it or into it, and no plugin's folder goes in it.
    let out = json!([{ "op": "task.update", "id": class, "folder_id": null }]);
    assert_eq!(t.mutate(&s, out).await.status, StatusCode::BAD_REQUEST);
    let into = json!([{ "op": "folder.update", "id": mine, "parent_id": courses }]);
    assert_eq!(t.mutate(&s, into).await.status, StatusCode::BAD_REQUEST);
    let mut inside = create(&id(), "edit", Value::Null);
    inside["parent_id"] = courses.as_str().into();
    assert_eq!(by_plugin(&t, &s, json!([inside])).await.status, StatusCode::BAD_REQUEST);

    // In the folder tree or not, as made.
    for (f, show) in [(&courses, json!(null)), (&courses, json!(["tree", "calendar"])), (&plans, json!(["next"]))] {
        let r = by_plugin(&t, &s, json!([{ "op": "folder.update", "id": f, "show": show }])).await;
        assert_eq!(r.status, StatusCode::BAD_REQUEST, "{}", r.body);
    }

    // Its plugin alone changes where else it shows.
    let calendar = json!([{ "op": "folder.update", "id": courses, "show": ["calendar"] }]);
    assert_eq!(t.mutate(&s, calendar.clone()).await.status, StatusCode::BAD_REQUEST);
    let m = id();
    let r = t.call("POST", "/mutations", Some(&s), Some(json!({ "id": m, "ops": calendar, "plugin": "file/pomodoro" }))).await;
    assert_eq!(r.status, StatusCode::OK);
    assert_eq!(plugin_of(&courses).await, json!({ "id": "file/pomodoro", "access": "edit", "show": ["calendar"] }));
    let log = &t.ok(&s, "log", json!({ "limit": 1 })).await["data"][0]["head"];
    assert_eq!((log["kind"].as_str(), log["detail"].as_str()), (Some("folder_shown"), Some("改文件夹出现的位置")), "{log}");
    // Undone, it is where it was.
    assert_eq!(t.mutate(&s, json!([{ "op": "undo", "mutation": m }])).await.status, StatusCode::OK);
    assert_eq!(plugin_of(&courses).await, json!({ "id": "file/pomodoro", "access": "edit", "show": ["calendar", "reminders"] }));
    let next = json!([{ "op": "folder.update", "id": plans, "show": ["tree", "next"] }]);
    assert_eq!(by_plugin(&t, &s, next).await.status, StatusCode::OK);
    assert_eq!(plugin_of(&plans).await, json!({ "id": "file/pomodoro", "access": "edit", "show": ["tree", "next"] }));
}

#[tokio::test]
async fn a_folder_out_of_the_tree_takes_a_name_apart_from_the_users_till_its_plugin_goes() {
    let t = TestApp::new();
    let s = t.admin().await;
    installed(&t, &s).await;
    t.mutate(&s, json!([{ "op": "folder.create", "id": id(), "name": "书单" }])).await;
    let r = by_plugin(&t, &s, json!([{ "op": "folder.create", "id": id(), "name": "书单", "access": "hidden" }])).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let r = by_plugin(&t, &s, json!([{ "op": "folder.create", "id": id(), "name": "书单", "access": "view" }])).await;
    assert_eq!(r.status, StatusCode::CONFLICT, "{}", r.body);

    let (courses, table) = (id(), id());
    let made = json!([
        { "op": "folder.create", "id": courses, "name": "课", "access": "edit", "show": ["calendar"] },
        { "op": "folder.create", "id": table, "name": "课表", "access": "edit", "show": ["calendar"] },
    ]);
    assert_eq!(by_plugin(&t, &s, made).await.status, StatusCode::OK);
    let r = t
        .mutate(&s, json!([{ "op": "folder.create", "id": id(), "name": "课" }, { "op": "folder.create", "id": id(), "name": "课表" }]))
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let m = id();
    let deleted = json!({ "id": m, "ops": [{ "op": "folder.delete", "id": table }], "plugin": "file/pomodoro" });
    assert_eq!(t.call("POST", "/mutations", Some(&s), Some(deleted)).await.status, StatusCode::OK);
    let r = t.mutate(&s, json!([{ "op": "plugin.remove", "plugin": "file/pomodoro" }])).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    // One its plugin deleted comes back the same way.
    let r = t.mutate(&s, json!([{ "op": "undo", "mutation": m }])).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let snap = t.snapshot(&s).await;
    for (f, name) in [(&courses, "课 副本"), (&table, "课表 副本")] {
        let left = snap["folders"].as_array().unwrap().iter().find(|g| &g["id"] == f).unwrap();
        assert_eq!((&left["name"], &left["plugin"]), (&json!(name), &Value::Null));
    }
}

#[tokio::test]
async fn removing_a_plugin_deletes_its_hidden_folders_unless_kept_and_leaves_the_others_to_the_user() {
    let t = TestApp::new();
    let s = t.admin().await;
    installed(&t, &s).await;
    let (habits, weekly, sum) = (id(), id(), id());
    let made = json!([
        { "op": "folder.create", "id": habits, "name": "习惯", "access": "hidden" },
        { "op": "task.create", "id": id(), "title": "跑步", "folder_id": habits },
        { "op": "folder.create", "id": weekly, "name": "周报", "access": "view" },
        { "op": "task.create", "id": sum, "title": "总结", "folder_id": weekly },
    ]);
    assert_eq!(by_plugin(&t, &s, made).await.status, StatusCode::OK);
    let rename = json!([{ "op": "task.update", "id": sum, "title": "写总结" }]);
    assert_eq!(t.mutate(&s, rename.clone()).await.status, StatusCode::FORBIDDEN);

    let folders = async || {
        let snap = t.snapshot(&s).await;
        snap["folders"]
            .as_array()
            .unwrap()
            .iter()
            .map(|f| (f["name"].as_str().unwrap().to_owned(), f["plugin"].clone()))
            .collect::<Vec<_>>()
    };
    let r = t.mutate(&s, json!([{ "op": "plugin.remove", "plugin": "file/pomodoro", "keep_data": true }])).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let hidden = json!({ "id": "file/pomodoro", "access": "hidden" });
    assert_eq!(folders().await, [("习惯".to_owned(), hidden), ("周报".to_owned(), Value::Null)]);
    assert_eq!(t.mutate(&s, rename).await.status, StatusCode::OK, "the user's now");

    let r = t.ok(&s, "plugins", json!({})).await;
    assert!(r["text"].as_str().unwrap().contains("已删除但保留数据的插件：file/pomodoro"), "{}", r["text"]);

    installed(&t, &s).await;
    let r = t.ok(&s, "uninstall", json!({ "plugin": "file/pomodoro" })).await;
    let text = r["text"].as_str().unwrap();
    assert!(text.contains("已删除插件：") && !text.contains("跑步"), "{text}");
    assert_eq!(folders().await, [("周报".to_owned(), Value::Null)]);
}

#[tokio::test]
async fn removing_a_plugin_takes_its_badges_and_its_data_unless_kept() {
    let t = TestApp::new();
    let s = t.admin().await;
    let generation = installed(&t, &s).await;
    let task = id();
    t.mutate(&s, json!([{ "op": "task.create", "id": task, "title": "写" }])).await;
    let badge = json!({ "op": "plugin.badge", "plugin": "file/pomodoro", "generation": generation, "task": task, "badge": { "text": "1", "color": "primary" } });
    t.mutate(&s, json!([set(&generation, "count", json!(3)), badge])).await;

    let r = t.mutate(&s, json!([{ "op": "plugin.remove", "plugin": "file/pomodoro", "keep_data": true }])).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let snap = t.snapshot(&s).await;
    assert_eq!(
        (snap["plugins"].as_array().unwrap().len(), snap["plugin_data"].as_array().unwrap().len(), &snap["plugin_badges"]),
        (0, 1, &json!([]))
    );
    let listed = t.ok(&s, "plugins", json!({})).await;
    assert!(listed["text"].as_str().unwrap().contains("已删除但保留数据的插件：file/pomodoro"), "{}", listed["text"]);

    // Installed again, it goes on with its data, as other data: what was written for the one before is refused.
    let again = installed(&t, &s).await;
    assert_eq!(t.snapshot(&s).await["plugin_data"][0]["value"], 3);
    assert_eq!(t.mutate(&s, json!([set(&generation, "count", json!(4))])).await.status, StatusCode::CONFLICT);
    assert_eq!(t.mutate(&s, json!([set(&again, "count", json!(4))])).await.status, StatusCode::OK);
    t.mutate(&s, json!([{ "op": "plugin.remove", "plugin": "file/pomodoro" }])).await;
    assert_eq!(t.snapshot(&s).await["plugin_data"], json!([]));
}

/// The latest release of the stand-in for GitHub's repository `juniexd/pomodoro`: its tag and the package
/// attached, if any.
type Latest = Arc<Mutex<(String, Option<Vec<u8>>)>>;

/// The stand-in's blocklist, as `blocked.json` has it.
type Blocked = Arc<Mutex<Value>>;

fn nothing_blocked() -> Blocked {
    Arc::new(Mutex::new(json!({ "blocked": [] })))
}

#[derive(Clone)]
struct Stub {
    latest: Latest,
    blocked: Blocked,
    base: String,
}

/// A stand-in for GitHub's API, at the address it gives: `juniexd/pomodoro`, the community list and the
/// blocklist.
async fn github(latest: Latest, blocked: Blocked) -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let app = Router::new()
        .route("/repos/juniexd/pomodoro/releases/latest", get(release))
        .route("/download/plugin.zip", get(asset))
        .route(
            "/repos/juniexd/pomodoro",
            get(|| async {
                axum::Json(json!({
                    "full_name": "JunieXD/Pomodoro", "stargazers_count": 12, "homepage": "javascript:alert(1)",
                    "license": { "spdx_id": "MIT" }
                }))
            }),
        )
        .route(
            "/repos/JunieXD/nexttodo-plugins/contents/plugins.json",
            get(|| async {
                json!({ "plugins": [
                { "id": "juniexd/pomodoro", "name": { "zh": "番茄钟" }, "description": { "zh": "专注 25 分钟" }, "author": { "name": "A" },
                  "categories": ["focus"], "screens": ["phone"], "added": "2026-12-01" },
                { "id": "juniexd/later", "name": { "zh": "以后的" }, "description": { "zh": "新写法" }, "author": { "name": "B" },
                  "categories": ["someday"], "screens": ["phone"], "added": "2026-12-02" }
            ] })
                .to_string()
            }),
        )
        .route(
            "/repos/juniexd/pomodoro/releases",
            get(|State(s): State<Stub>| async move {
                let zip = |downloads: u64| {
                    json!({ "name": "plugin.zip", "browser_download_url": format!("{}/download/plugin.zip", s.base), "size": 1, "download_count": downloads })
                };
                let other = json!({ "name": "other.zip", "browser_download_url": "", "size": 1, "download_count": 999 });
                axum::Json(json!([
                    { "prerelease": true, "published_at": "2026-12-08T08:00:00Z", "assets": [zip(5)] },
                    { "prerelease": false, "published_at": "2026-12-01T08:00:00Z", "assets": [zip(300), other] },
                    { "prerelease": false, "published_at": "2026-11-01T08:00:00Z", "assets": [zip(35)] },
                ]))
            }),
        )
        .route(
            "/repos/JunieXD/nexttodo-plugins/contents/blocked.json",
            get(|State(s): State<Stub>| async move { s.blocked.lock().unwrap().to_string() }),
        )
        .with_state(Stub { latest, blocked, base: base.clone() });
    nexttodo_server::spawn(axum::serve(listener, app).into_future());
    base
}

async fn release(State(s): State<Stub>) -> Response {
    let (tag, zip) = s.latest.lock().unwrap().clone();
    let assets: Vec<Value> = zip
        .iter()
        .map(|z| json!({ "name": "plugin.zip", "browser_download_url": format!("{}/download/plugin.zip", s.base), "size": z.len() }))
        .collect();
    axum::Json(json!({ "tag_name": tag, "published_at": "2026-12-01T08:00:00Z", "body": "修好了计时", "assets": assets })).into_response()
}

async fn asset(State(s): State<Stub>) -> Response {
    s.latest.lock().unwrap().1.clone().map_or(StatusCode::NOT_FOUND.into_response(), IntoResponse::into_response)
}

async fn from_github(t: &TestApp, s: &str, repo: &str) -> (StatusCode, Value) {
    let r = t.call("POST", "/plugins/check", Some(s), Some(json!({ "repo": repo }))).await;
    (r.status, r.body)
}

#[tokio::test]
async fn while_the_api_turns_the_server_away_plugins_still_install_from_the_website_and_raw_files() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    // The API has had all it allows this hour, more in 22½ minutes by GitHub's clock; the website and the files
    // as they are answer.
    let limited = || async {
        let headers = [("x-ratelimit-remaining", "0"), ("x-ratelimit-reset", "1796986950"), ("date", "Fri, 11 Dec 2026 10:40:00 GMT")];
        (StatusCode::FORBIDDEN, headers, "{}")
    };
    let to = |status: StatusCode, location: String| move || std::future::ready((status, [("location", location)]));
    let list = json!({ "plugins": [{ "id": "juniexd/pomodoro", "name": { "zh": "番茄钟" }, "description": { "zh": "专注 25 分钟" },
        "author": { "name": "A" }, "categories": ["focus"], "screens": ["phone"], "added": "2026-12-01" }] });
    let app = Router::new()
        .route("/JunieXD/nexttodo-plugins/HEAD/plugins.json", get(move || std::future::ready(list.to_string())))
        .route("/JunieXD/nexttodo-plugins/HEAD/blocked.json", get(|| async { r#"{"blocked":[]}"# }))
        // Renamed: its old name goes to its new one first.
        .route("/juniexd/pomodoro/releases/latest", get(to(StatusCode::MOVED_PERMANENTLY, format!("{base}/juniexd/timer/releases/latest"))))
        .route("/juniexd/timer/releases/latest", get(to(StatusCode::FOUND, format!("{base}/juniexd/timer/releases/tag/v1.0.0"))))
        .route("/juniexd/timer/releases/download/v1.0.0/plugin.zip", get(|| async { package("1.0.0") }))
        .fallback(limited);
    nexttodo_server::spawn(axum::serve(listener, app).into_future());
    let t = TestApp::with_github(&base);
    let s = t.admin().await;
    let (status, checked) = from_github(&t, &s, "juniexd/pomodoro").await;
    assert_eq!(status, StatusCode::OK, "{checked}");
    // The website doesn't tell when it was published, nor what changed.
    assert_eq!((&checked["manifest"]["version"], &checked["release"]), (&json!("1.0.0"), &json!({ "notes": "" })));
    let r = t.call("GET", "/plugins/listed", Some(&s), None).await;
    assert_eq!((&r.body["plugins"][0]["id"], &r.body["plugins"][0]["stats"]), (&json!("juniexd/pomodoro"), &Value::Null), "{}", r.body);
    // What only the API tells waits for it.
    let r = t.call("GET", "/plugins/repository?plugin=juniexd/pomodoro", Some(&s), None).await;
    assert_eq!((r.status, r.body["message"].as_str()), (StatusCode::BAD_GATEWAY, Some("GitHub 访问次数已达上限，请 23 分钟后重试")));
    // Counting waits for the reset too, by GitHub's clock.
    let wait = t.state.github.spare(20).unwrap();
    assert!(wait > std::time::Duration::from_secs(22 * 60) && wait <= std::time::Duration::from_secs(1350), "{wait:?}");
}

#[tokio::test]
async fn a_plugin_from_github_is_installed_as_its_repository_with_its_release() {
    let latest: Latest = Arc::new(Mutex::new(("v1.0.0".into(), Some(package("1.0.0")))));
    let t = TestApp::with_github(&github(latest.clone(), nothing_blocked()).await);
    let s = t.admin().await;
    let (status, v1) = from_github(&t, &s, "https://github.com/JunieXD/Pomodoro").await;
    assert_eq!(status, StatusCode::OK, "{v1}");
    assert_eq!(
        (&v1["plugin"], &v1["release"]),
        (&json!("juniexd/pomodoro"), &json!({ "published_at": 1_796_112_000_000_i64, "notes": "修好了计时" }))
    );

    // A package uploaded is not one from GitHub, whatever it is called.
    let (_, uploaded) = check(&t, &s, &package("1.0.0")).await;
    let posing = json!({ "op": "plugin.install", "plugin": "juniexd/pomodoro", "manifest": uploaded["manifest"], "file": uploaded["file"], "size": uploaded["size"] });
    let r = t.mutate(&s, json!([posing])).await;
    assert_eq!((r.status, &r.body["details"]["field"]), (StatusCode::BAD_REQUEST, &json!("file")), "{}", r.body);

    assert_eq!(t.mutate(&s, json!([install(&v1)])).await.status, StatusCode::OK);
    let package_ = &t.snapshot(&s).await["plugins"][0]["package"];
    assert_eq!((&package_["manifest"]["version"], &package_["release"]["notes"]), (&json!("1.0.0"), &json!("修好了计时")));

    // A release whose plugin.json says another version, or without a package, is turned down.
    *latest.lock().unwrap() = ("v1.1.0".into(), Some(package("1.0.0")));
    let (status, body) = from_github(&t, &s, "juniexd/pomodoro").await;
    assert_eq!((status, &body["details"]["field"]), (StatusCode::BAD_REQUEST, &json!("repo")), "{body}");
    *latest.lock().unwrap() = ("1.1.0".into(), None);
    assert_eq!(from_github(&t, &s, "juniexd/pomodoro").await.0, StatusCode::BAD_REQUEST);
    assert_eq!(from_github(&t, &s, "juniexd/none").await.0, StatusCode::NOT_FOUND);

    // Agents install from GitHub too: the newer release here.
    *latest.lock().unwrap() = ("1.1.0".into(), Some(package("1.1.0")));
    let request = id();
    let r = t.ok(&s, "install", json!({ "repo": "juniexd/pomodoro", "request_id": request })).await;
    assert!(r["text"].as_str().unwrap().contains("番茄钟 1.1.0（juniexd/pomodoro）"), "{}", r["text"]);
    // Sent again, it is answered as it was, whatever GitHub has now.
    *latest.lock().unwrap() = ("1.2.0".into(), None);
    assert_eq!(t.ok(&s, "install", json!({ "repo": "juniexd/pomodoro", "request_id": request })).await["text"], r["text"]);
    assert_eq!(t.tool(&s, "install", json!({})).await.status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn the_community_list_and_a_repository_are_read_from_github() {
    let t = TestApp::with_github(&github(Arc::new(Mutex::new(("v1.0.0".into(), Some(package("1.0.0"))))), nothing_blocked()).await);
    let s = t.admin().await;
    let r = t.call("GET", "/plugins/listed", Some(&s), None).await;
    // The one written as a later list has it is left out.
    let ids: Vec<&Value> = r.body["plugins"].as_array().unwrap().iter().map(|p| &p["id"]).collect();
    assert_eq!(ids, [&json!("juniexd/pomodoro")], "{}", r.body);
    // Counted in the background from then on: of plugin.zip in every release, released when the latest that is not
    // a pre-release came out, and the icon in that one's package.
    assert_eq!(r.body["plugins"][0]["stats"], Value::Null);
    let mut listed = Value::Null;
    for _ in 0..300 {
        listed = t.call("GET", "/plugins/listed", Some(&s), None).await.body["plugins"][0].clone();
        if !listed["stats"].is_null() {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(10)).await;
    }
    assert_eq!(listed["stats"], json!({ "stars": 12, "downloads": 340, "released": 1_796_112_000_000_i64 }));
    assert_eq!(listed["icon"], json!("<svg/>"));
    // Its name as GitHub writes it, while the ID is lowercase.
    assert_eq!(listed["repository"], json!("JunieXD/Pomodoro"));
    let r = t.call("GET", "/plugins/repository?plugin=juniexd/pomodoro", Some(&s), None).await;
    // Not a web address, the homepage is left out.
    assert_eq!(r.body, json!({ "name": "JunieXD/Pomodoro", "stars": 12, "license": "MIT" }));
}

/// The daily check of plugins from GitHub, run now.
async fn daily(t: &TestApp) {
    nexttodo_server::plugins::updates::check(&t.state).await.unwrap();
}

#[tokio::test]
async fn plugins_from_github_update_daily_and_go_back_with_their_data() {
    let latest: Latest = Arc::new(Mutex::new(("v1.0.0".into(), Some(package("1.0.0")))));
    let t = TestApp::with_github(&github(latest.clone(), nothing_blocked()).await);
    let s = t.admin().await;
    let (_, v1) = from_github(&t, &s, "juniexd/pomodoro").await;
    let task = id();
    t.mutate(&s, json!([install(&v1), { "op": "task.create", "id": task, "title": "x" }])).await;
    let generation = t.snapshot(&s).await["plugins"][0]["package"]["generation"].clone();
    let badge = json!({ "op": "plugin.badge", "plugin": "juniexd/pomodoro", "generation": generation, "task": task, "badge": { "text": "3", "color": "primary" } });
    let count = |n: i64| json!({ "op": "plugin.set", "plugin": "juniexd/pomodoro", "generation": generation, "key": "count", "value": n });
    let mark = |day: &str| json!({ "op": "plugin.mark", "plugin": "juniexd/pomodoro", "generation": generation, "day": day, "mark": { "text": "✓", "color": "primary" } });
    assert_eq!(t.mutate(&s, json!([count(1), badge, mark("2026-12-15")])).await.status, StatusCode::OK);

    // Asking for nothing more, a newer version goes in place, the one before kept with the data then.
    *latest.lock().unwrap() = ("v1.1.0".into(), Some(package("1.1.0")));
    let seq = t.snapshot(&s).await["seq"].clone();
    daily(&t).await;
    let k = &t.snapshot(&s).await["plugins"][0]["package"];
    assert_eq!((&k["manifest"]["version"], &k["previous"]["manifest"]["version"]), (&json!("1.1.0"), &json!("1.0.0")));
    assert_eq!((&k["previous"]["data"], &k["previous"]["badges"][&task]["text"]), (&json!({ "count": 1 }), &json!("3")));
    let r = t.call("GET", &format!("/changes?since={seq}"), Some(&s), None).await;
    assert_eq!(r.body["changes"][0]["actor"], "自动更新", "{}", r.body);
    let seq = t.snapshot(&s).await["seq"].clone();
    daily(&t).await;
    assert_eq!(t.snapshot(&s).await["seq"], seq, "nothing new, nothing done");
    assert_eq!(t.mutate(&s, json!([count(5)])).await.status, StatusCode::OK, "the data's generation stays");

    // Asking for more, it waits for the user, who agrees by installing it.
    *latest.lock().unwrap() = ("v1.2.0".into(), Some(asking("1.2.0", &["read", "write"])));
    daily(&t).await;
    let k = t.snapshot(&s).await["plugins"][0]["package"].clone();
    assert_eq!((&k["manifest"]["version"], &k["pending"]["manifest"]["version"]), (&json!("1.1.0"), &json!("1.2.0")));
    assert_eq!(k["pending"]["release"]["notes"], "修好了计时");
    // One older than that, found later by a check slower than another, doesn't take its place.
    *latest.lock().unwrap() = ("v1.1.5".into(), Some(asking("1.1.5", &["read", "write"])));
    daily(&t).await;
    assert_eq!(t.snapshot(&s).await["plugins"][0]["package"]["pending"], k["pending"]);
    let agree = json!({ "op": "plugin.install", "plugin": "juniexd/pomodoro", "manifest": k["pending"]["manifest"], "file": k["pending"]["file"], "size": k["pending"]["size"] });
    assert_eq!(t.mutate(&s, json!([agree])).await.status, StatusCode::OK);
    let k = t.snapshot(&s).await["plugins"][0]["package"].clone();
    assert_eq!((&k["manifest"]["version"], &k["release"]["notes"], &k["pending"]), (&json!("1.2.0"), &json!("修好了计时"), &Value::Null));
    assert_eq!(k["previous"]["data"], json!({ "count": 5 }));
    assert_eq!(t.mutate(&s, json!([count(9), mark("2026-12-16")])).await.status, StatusCode::OK);

    // Going back: the version and the data before, as a new generation; not updated to that version again.
    let rollback = |generation: &Value| json!({ "op": "plugin.rollback", "plugin": "juniexd/pomodoro", "generation": generation });
    assert_eq!(t.mutate(&s, json!([rollback(&generation)])).await.status, StatusCode::BAD_REQUEST, "a generation not new");
    let anew = id();
    assert_eq!(t.mutate(&s, json!([rollback(&json!(anew))])).await.status, StatusCode::OK);
    let snap = t.snapshot(&s).await;
    let k = &snap["plugins"][0]["package"];
    assert_eq!((&k["manifest"]["version"], &k["declined"], &k["previous"]), (&json!("1.1.0"), &json!("1.2.0"), &Value::Null));
    assert_eq!((&snap["plugin_data"][0]["value"], &snap["plugin_badges"][0]["text"]), (&json!(5), &json!("3")));
    assert_eq!(snap["plugin_marks"], json!([{ "plugin": "juniexd/pomodoro", "day": "2026-12-15", "text": "✓", "color": "primary" }]));
    assert_eq!(t.mutate(&s, json!([count(7)])).await.status, StatusCode::CONFLICT, "written for the data gone");
    assert_eq!(t.mutate(&s, json!([rollback(&json!(id()))])).await.status, StatusCode::CONFLICT, "nothing to go back to");
    daily(&t).await;
    assert_eq!(t.snapshot(&s).await["plugins"][0]["package"]["manifest"]["version"], "1.1.0");
}

#[tokio::test]
async fn with_auto_update_off_each_newer_version_waits_for_the_user() {
    let latest: Latest = Arc::new(Mutex::new(("v1.0.0".into(), Some(package("1.0.0")))));
    let t = TestApp::with_github(&github(latest.clone(), nothing_blocked()).await);
    let s = t.admin().await;
    let (_, v1) = from_github(&t, &s, "juniexd/pomodoro").await;
    t.mutate(&s, json!([install(&v1)])).await;
    let r = t.ok(&s, "auto_update", json!({ "plugin": "juniexd/pomodoro", "on": false })).await;
    assert!(r["text"].as_str().unwrap().contains("；不自动更新"), "{}", r["text"]);
    assert_eq!(t.snapshot(&s).await["plugins"][0]["auto_update"], false);
    assert!(t.ok(&s, "plugins", json!({})).await["text"].as_str().unwrap().contains("不自动更新"));

    // Asking for nothing more, a newer version waits all the same; agreed to, the choice stays.
    *latest.lock().unwrap() = ("v1.1.0".into(), Some(package("1.1.0")));
    daily(&t).await;
    let k = t.snapshot(&s).await["plugins"][0]["package"].clone();
    assert_eq!((&k["manifest"]["version"], &k["pending"]["manifest"]["version"]), (&json!("1.0.0"), &json!("1.1.0")));
    let listed = t.ok(&s, "plugins", json!({})).await;
    assert!(listed["text"].as_str().unwrap().contains("；有新版本 1.1.0，等用户在插件的详情页确认后更新"), "{}", listed["text"]);
    // Not a change to undo, nor one to list.
    let log = t.ok(&s, "log", json!({})).await;
    assert!(!log["text"].as_str().unwrap().contains("无变化"), "{}", log["text"]);
    let agree = json!({ "op": "plugin.install", "plugin": "juniexd/pomodoro", "manifest": k["pending"]["manifest"], "file": k["pending"]["file"], "size": k["pending"]["size"] });
    assert_eq!(t.mutate(&s, json!([agree])).await.status, StatusCode::OK);
    let p = t.snapshot(&s).await["plugins"][0].clone();
    assert_eq!((&p["package"]["manifest"]["version"], &p["auto_update"]), (&json!("1.1.0"), &json!(false)));

    // Turned on again, the next goes in place by itself.
    let auto = |plugin: &str, on: bool| json!([{ "op": "plugin.auto_update", "plugin": plugin, "on": on }]);
    assert_eq!(t.mutate(&s, auto("juniexd/pomodoro", true)).await.status, StatusCode::OK);
    *latest.lock().unwrap() = ("v1.2.0".into(), Some(package("1.2.0")));
    daily(&t).await;
    let p = t.snapshot(&s).await["plugins"][0].clone();
    assert_eq!((&p["package"]["manifest"]["version"], &p["auto_update"]), (&json!("1.2.0"), &Value::Null));

    // Only those from GitHub update by themselves.
    assert_eq!(t.mutate(&s, auto("file/pomodoro", false)).await.status, StatusCode::BAD_REQUEST);
    assert_eq!(t.mutate(&s, auto("calendar", false)).await.status, StatusCode::BAD_REQUEST);
    assert_eq!(t.mutate(&s, auto("juniexd/none", false)).await.status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn the_blocklist_turns_off_what_it_has_and_keeps_it_from_being_installed() {
    let latest: Latest = Arc::new(Mutex::new(("v1.0.0".into(), Some(package("1.0.0")))));
    let blocked = nothing_blocked();
    let t = TestApp::with_github(&github(latest.clone(), blocked.clone()).await);
    let s = t.admin().await;
    let (_, v1) = from_github(&t, &s, "juniexd/pomodoro").await;
    t.mutate(&s, json!([install(&v1), { "op": "plugin.enable", "plugin": "juniexd/pomodoro", "on": "all" }])).await;

    let listing = |versions: Value| json!({ "blocked": [{ "id": "juniexd/pomodoro", "versions": versions, "reason": { "zh": "上传用户的事项" } }, { "id": "Later" }] });
    *blocked.lock().unwrap() = listing(json!(["1.0.0"]));
    daily(&t).await;
    let p = &t.snapshot(&s).await["plugins"][0];
    assert_eq!((&p["on"], &p["package"]["blocked"]), (&json!("none"), &json!({ "zh": "上传用户的事项" })));
    let on = json!([{ "op": "plugin.enable", "plugin": "juniexd/pomodoro", "on": "all" }]);
    assert_eq!(t.mutate(&s, on.clone()).await.status, StatusCode::BAD_REQUEST);
    assert!(t.ok(&s, "plugins", json!({})).await["text"].as_str().unwrap().contains("在停用名单上，已停用：上传用户的事项"));

    // A version it has is not installed; one after it is, and turned on by the user again.
    *latest.lock().unwrap() = ("v1.1.0".into(), Some(package("1.1.0")));
    *blocked.lock().unwrap() = listing(json!(["*"]));
    let (status, body) = from_github(&t, &s, "juniexd/pomodoro").await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    daily(&t).await;
    assert_eq!(t.snapshot(&s).await["plugins"][0]["package"]["manifest"]["version"], "1.0.0");
    *blocked.lock().unwrap() = listing(json!(["1.0.0"]));
    daily(&t).await;
    let p = &t.snapshot(&s).await["plugins"][0];
    assert_eq!((&p["on"], &p["package"]["manifest"]["version"], &p["package"]["blocked"]), (&json!("none"), &json!("1.1.0"), &Value::Null));
    assert_eq!(p["package"]["previous"], Value::Null, "not one to go back to");
    assert_eq!(t.mutate(&s, on).await.status, StatusCode::OK);

    // The versions kept to go back or on to are dropped as the blocklist has them.
    *latest.lock().unwrap() = ("v1.2.0".into(), Some(package("1.2.0")));
    daily(&t).await;
    *latest.lock().unwrap() = ("v1.3.0".into(), Some(asking("1.3.0", &["read", "write"])));
    daily(&t).await;
    let k = t.snapshot(&s).await["plugins"][0]["package"].clone();
    assert_eq!((&k["previous"]["manifest"]["version"], &k["pending"]["manifest"]["version"]), (&json!("1.1.0"), &json!("1.3.0")));
    let agree = json!({ "op": "plugin.install", "plugin": "juniexd/pomodoro", "manifest": k["pending"]["manifest"], "file": k["pending"]["file"], "size": k["pending"]["size"] });
    *blocked.lock().unwrap() = listing(json!(["1.1.0", "1.3.0"]));
    daily(&t).await;
    let p = &t.snapshot(&s).await["plugins"][0];
    assert_eq!((&p["on"], &p["package"]["previous"], &p["package"]["pending"]), (&json!("all"), &Value::Null, &Value::Null));
    assert_eq!(t.mutate(&s, json!([agree])).await.status, StatusCode::BAD_REQUEST, "agreed to before the blocklist had it");
    // Listed the day a newer version goes in its place: turned off, and not kept to go back to.
    *latest.lock().unwrap() = ("v1.4.0".into(), Some(package("1.4.0")));
    *blocked.lock().unwrap() = listing(json!(["1.2.0"]));
    daily(&t).await;
    let p = &t.snapshot(&s).await["plugins"][0];
    assert_eq!((&p["on"], &p["package"]["manifest"]["version"]), (&json!("none"), &json!("1.4.0")));
    assert_eq!((&p["package"]["previous"], &p["package"]["blocked"]), (&Value::Null, &Value::Null));
}

/// The next message of `kind` the device was told.
async fn heard(said: &mut mpsc::UnboundedReceiver<String>, kind: &str) -> Value {
    loop {
        let m: Value = serde_json::from_str(&said.recv().await.expect("still connected")).unwrap();
        if m["type"] == kind {
            return m;
        }
    }
}

#[tokio::test]
async fn an_agent_runs_a_plugins_action_on_a_device_of_the_users() {
    let t = TestApp::new();
    let s = t.admin().await;
    let me = t.me(&s).await;
    let (_, checked) = check(&t, &s, &acting()).await;
    assert_eq!(t.mutate(&s, json!([install(&checked)])).await.status, StatusCode::OK);
    let token = async |name: &str, scope: &str| {
        let made = t.call("POST", "/tokens", Some(&s), Some(json!({ "name": name, "scope": scope }))).await;
        made.body["secret"].as_str().unwrap().to_owned()
    };
    let (writer, reader) = (token("Claude Code", "write").await, token("Codex", "read").await);
    let listed = t.ok(&reader, "plugins", json!({})).await;
    assert!(listed["text"].as_str().unwrap().contains("start：开始一个番茄"), "{listed}");
    let today = json!({ "id": "today", "description": "今天专注了多久", "params": { "type": "object" }, "changes": false });
    assert_eq!(listed["data"].as_array().unwrap().last().unwrap()["agent"]["actions"][1], today);

    // No device runs it: the one that may wait is queued, the other can't be run now.
    let r = t.tool(&reader, "plugin_run", json!({ "plugin": "番茄钟", "action": "today" })).await;
    assert_eq!(r.status, StatusCode::SERVICE_UNAVAILABLE, "{}", r.body);
    let r = t.tool(&reader, "plugin_run", json!({ "plugin": "番茄钟", "action": "start" })).await;
    assert_eq!(r.status, StatusCode::FORBIDDEN, "a read-only token runs only what changes nothing: {}", r.body);
    let queued = t.ok(&writer, "plugin_run", json!({ "plugin": "番茄钟", "action": "start", "args": { "title": "写报告" } })).await;
    assert_eq!(queued["data"], json!({ "queued": true }));

    // A device that runs its actions gets the queued run; what the plugin changes in it, it changes for the agent.
    let (page, heard_by) = mpsc::unbounded_channel();
    let (say, mut said) = mpsc::unbounded_channel();
    nexttodo_server::spawn(ws::serve_page(t.state.clone(), ws::Page::new(heard_by, move |text| say.send(text).unwrap()), s.clone()));
    page.send(json!({ "type": "hello", "since": 0, "user": me }).to_string()).unwrap();
    heard(&mut said, "changes").await;
    page.send(json!({ "type": "runs", "plugins": ["file/pomodoro"] }).to_string()).unwrap();
    let run = heard(&mut said, "run").await;
    assert_eq!((&run["action"], &run["args"], &run["agent"]), (&json!("start"), &json!({ "title": "写报告" }), &json!("Claude Code")));
    let made = |run: &Value| {
        let ops = json!([{ "op": "task.create", "id": id(), "title": "写报告" }]);
        json!({ "type": "mutate", "mutation": { "id": id(), "ops": ops, "plugin": "file/pomodoro", "run": run["id"] } })
    };
    page.send(made(&run).to_string()).unwrap();
    heard(&mut said, "ack").await;
    let log = t.ok(&s, "log", json!({})).await;
    assert!(log["text"].as_str().unwrap().contains("插件“番茄钟”（Claude Code）"), "{log}");

    // An agent waiting gets the device's answer.
    let (r, ()) = tokio::join!(t.tool(&reader, "plugin_run", json!({ "plugin": "file/pomodoro", "action": "today" })), async {
        let run = heard(&mut said, "run").await;
        page.send(json!({ "type": "ran", "id": run["id"], "result": { "minutes": 50 } }).to_string()).unwrap();
    });
    assert_eq!((r.status, &r.body["data"]), (StatusCode::OK, &json!({ "result": { "minutes": 50 } })), "{}", r.body);

    // Answered, a run makes no more changes.
    page.send(json!({ "type": "ran", "id": run["id"], "result": null }).to_string()).unwrap();
    page.send(made(&run).to_string()).unwrap();
    let refused = heard(&mut said, "reject").await;
    assert_eq!(refused["message"], "这次动作的运行已经结束");
}

#[tokio::test]
async fn a_plugins_queued_runs_go_with_it() {
    let t = TestApp::new();
    let s = t.admin().await;
    let me = t.me(&s).await;
    let (_, checked) = check(&t, &s, &acting()).await;
    let start = |title: &str| json!({ "plugin": "番茄钟", "action": "start", "args": { "title": title } });
    assert_eq!(t.mutate(&s, json!([install(&checked)])).await.status, StatusCode::OK);
    assert_eq!(t.ok(&s, "plugin_run", start("走了的")).await["data"], json!({ "queued": true }));
    t.ok(&s, "uninstall", json!({ "plugin": "番茄钟" })).await;
    assert_eq!(t.mutate(&s, json!([install(&checked)])).await.status, StatusCode::OK);
    assert_eq!(t.ok(&s, "plugin_run", start("回来后的")).await["data"], json!({ "queued": true }));

    // Handed out in the order asked: the first, if it were still there, would come first.
    let (page, heard_by) = mpsc::unbounded_channel();
    let (say, mut said) = mpsc::unbounded_channel();
    nexttodo_server::spawn(ws::serve_page(t.state.clone(), ws::Page::new(heard_by, move |text| say.send(text).unwrap()), s.clone()));
    page.send(json!({ "type": "hello", "since": 0, "user": me }).to_string()).unwrap();
    heard(&mut said, "changes").await;
    page.send(json!({ "type": "runs", "plugins": ["file/pomodoro"] }).to_string()).unwrap();
    assert_eq!(heard(&mut said, "run").await["args"], json!({ "title": "回来后的" }));
}

#[tokio::test]
async fn an_agent_removes_a_plugin_keeping_its_data_and_then_the_data_too() {
    let t = TestApp::new();
    let s = t.admin().await;
    let generation = installed(&t, &s).await;
    assert_eq!(t.mutate(&s, json!([set(&generation, "goal", json!({ "daily": 8 }))])).await.status, StatusCode::OK);
    let r = t.ok(&s, "uninstall", json!({ "plugin": "番茄钟", "keep_data": true })).await;
    assert!(!r["text"].as_str().unwrap().contains("已删除插件的数据"), "{}", r["text"]);
    let r = t.ok(&s, "uninstall", json!({ "plugin": "file/pomodoro" })).await;
    assert!(r["text"].as_str().unwrap().contains("已删除插件的数据 1 项"), "{}", r["text"]);
}

#[tokio::test]
async fn a_plugins_hidden_folder_is_neither_shared_nor_given_to_ai() {
    let t = TestApp::new();
    let alice = t.admin().await;
    installed(&t, &alice).await;
    t.user(&alice, "bob").await;
    let hidden = id();
    let by_plugin = |ops: Value| json!({ "id": id(), "ops": ops, "plugin": "file/pomodoro" });
    let made = |ops: Value| t.call("POST", "/mutations", Some(&alice), Some(by_plugin(ops)));
    let r = made(json!([{ "op": "folder.create", "id": hidden, "name": "习惯", "access": "hidden" }])).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let r = made(json!([{ "op": "share.add", "folder_id": hidden, "username": "bob" }])).await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST, "{}", r.body);
    let job = json!({ "op": "ai_job.create", "id": id(), "text": "明天交报告", "local_time": "2026-12-15T09:00:00", "folder_id": hidden });
    let r = made(json!([job])).await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST, "{}", r.body);
}

#[tokio::test]
async fn a_folder_out_of_the_tree_is_not_shared() {
    let t = TestApp::new();
    let alice = t.admin().await;
    installed(&t, &alice).await;
    t.user(&alice, "bob").await;
    let (courses, plans) = (id(), id());
    let made = json!([
        { "op": "folder.create", "id": courses, "name": "课", "access": "edit", "show": ["calendar"] },
        { "op": "folder.create", "id": plans, "name": "计划", "access": "edit" },
    ]);
    assert_eq!(by_plugin(&t, &alice, made).await.status, StatusCode::OK);
    let share = |f: &str| json!([{ "op": "share.add", "folder_id": f, "username": "bob" }]);
    assert_eq!(by_plugin(&t, &alice, share(&courses)).await.status, StatusCode::BAD_REQUEST);
    let r = t.mutate(&alice, share(&plans)).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
}

#[tokio::test]
async fn a_folder_shared_from_within_a_view_only_one_is_view_only_to_its_members_as_well() {
    let t = TestApp::new();
    let alice = t.admin().await;
    installed(&t, &alice).await;
    let bob = t.user(&alice, "bob").await;
    let (reports, week) = (id(), id());
    let made = json!([
        { "op": "folder.create", "id": reports, "name": "周报", "access": "view" },
        { "op": "folder.create", "id": week, "name": "本周", "parent_id": reports },
    ]);
    assert_eq!(by_plugin(&t, &alice, made).await.status, StatusCode::OK);
    let r = by_plugin(&t, &alice, json!([{ "op": "share.add", "folder_id": week, "username": "bob" }])).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let view = json!({ "id": "file/pomodoro", "access": "view" });
    let snap = t.snapshot(&bob).await;
    assert_eq!(snap["folders"].as_array().unwrap().len(), 1);
    assert_eq!((snap["folders"][0]["parent_id"].clone(), snap["folders"][0]["plugin"].clone()), (Value::Null, view.clone()));
    let since = snap["seq"].as_i64().unwrap();
    let renamed = id();
    let rename = json!({ "id": renamed, "ops": [{ "op": "folder.update", "id": week, "name": "这周" }], "plugin": "file/pomodoro" });
    let r = t.call("POST", "/mutations", Some(&alice), Some(rename)).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let changes = t.call("GET", &format!("/changes?since={since}"), Some(&bob), None).await.body;
    assert_eq!(changes["changes"][0]["effects"][0]["after"]["plugin"], view);
    // Saw all of it, he is told what his device tells him too.
    let r = t.mutate(&bob, json!([{ "op": "undo", "mutation": renamed }])).await;
    assert_eq!((r.status, r.body["message"].as_str()), (StatusCode::FORBIDDEN, Some("只能查看插件的文件夹，不能修改")));
    // Removed, the plugin leaves an ordinary folder, which Bob is told of anew, at once.
    let since = t.snapshot(&bob).await["seq"].as_i64().unwrap();
    let mut online = Client::connect(serve(&t).await, Some(&bob)).await;
    assert_eq!(online.hello(&t.me(&bob).await, None, since).await["type"], "changes");
    assert_eq!(t.mutate(&alice, json!([{ "op": "plugin.remove", "plugin": "file/pomodoro" }])).await.status, StatusCode::OK);
    assert_eq!(online.recv().await, Some(json!({ "type": "resync" })));
    let r = t.call("GET", &format!("/changes?since={since}"), Some(&bob), None).await;
    assert_eq!((r.status, r.body["code"].as_str()), (StatusCode::GONE, Some("resync")));
    assert_eq!(t.snapshot(&bob).await["folders"][0]["plugin"], Value::Null);
}

#[tokio::test]
async fn a_bot_sends_nothing_of_a_folder_out_of_the_tree_in_its_scope_as_its_settings_show_none() {
    let t = TestApp::with_mail();
    t.state.public_only.store(false, Ordering::Relaxed);
    let s = t.admin().await;
    installed(&t, &s).await;
    assert_eq!(t.mutate(&s, json!([{ "op": "prefs.set", "time_zone": "Asia/Shanghai" }])).await.status, StatusCode::OK);
    // The clock is at 2025-11-01 20:26:40 in Shanghai.
    let (courses, work) = (id(), id());
    let due = json!({ "date": "2025-11-01", "time": "20:30", "reminders": [{ "before": 0 }] });
    let made = json!([
        { "op": "folder.create", "id": courses, "name": "课", "access": "edit", "show": ["reminders"] },
        { "op": "task.create", "id": id(), "title": "高数", "folder_id": courses, "due": due },
    ]);
    assert_eq!(by_plugin(&t, &s, made).await.status, StatusCode::OK);
    let mine = json!([
        { "op": "folder.create", "id": work, "name": "工作" },
        { "op": "task.create", "id": id(), "title": "交周报", "folder_id": work, "due": due },
    ]);
    assert_eq!(t.mutate(&s, mine).await.status, StatusCode::OK);
    // Picked on an older device, which knows nothing of `show`.
    let (url, bodies) = webhook(vec![200, 200]);
    let target = json!({ "url": url, "origin": "http://192.168.1.5:7878" });
    let on = json!({ "enabled": true, "target": target, "filter": { "folders": [courses, work] } });
    assert_eq!(t.call("PUT", "/me/channels/webhook", Some(&s), Some(on)).await.status, StatusCode::OK);
    t.advance(4 * 60_000);
    send_due(&t.state).await;
    let titles: Vec<Value> = bodies.try_iter().map(|b| b["title"].clone()).collect();
    assert_eq!(titles, [json!("交周报")]);
}
