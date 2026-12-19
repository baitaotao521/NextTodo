//! Turning the built-in plugins on by device (docs/design/plugins.md#启用和设备).

use axum::http::StatusCode;
use serde_json::json;

use super::text;
use crate::common::{TestApp, id};

#[tokio::test]
async fn an_agent_turns_plugins_on_by_the_devices_names_or_kinds() {
    let t = TestApp::new();
    let s = t.admin().await;
    let (phone, mac) = (id(), id());
    for (id, name, app, kind) in [(&phone, "iPhone", "ios", "phone"), (&mac, "MacBook", "desktop", "computer")] {
        t.mutate(&s, json!([{ "op": "device.set", "id": id, "name": name, "app": app, "kind": kind, "locked": false }])).await;
    }
    t.ok(&s, "enable", json!({ "plugin": "daily_summary", "on": ["MacBook", "iPhone"] })).await;
    t.ok(&s, "enable", json!({ "plugin": "AI 整理", "on": "phones" })).await;
    // Not undone, as settings are not: said as it is now.
    let turned = t.ok(&s, "enable", json!({ "plugin": "lunar", "on": "MacBook" })).await;
    assert_eq!(text(&turned), "农历（lunar）：MacBook");
    t.ok(&s, "enable", json!({ "plugin": "push", "on": "none" })).await;
    let listed = t.ok(&s, "plugins", json!({})).await;
    let mut both = [phone.clone(), mac.clone()];
    both.sort();
    assert_eq!(listed["data"][5], json!({ "id": "daily_summary", "name": "每日汇总", "on": both }));
    assert_eq!(
        text(&listed),
        [
            "日历（calendar）：所有设备",
            "农历（lunar）：MacBook",
            "节假日（holidays）：所有设备",
            "倒数日（countdown）：未启用",
            "AI 整理（ai）：所有手机",
            &format!("每日汇总（daily_summary）：{}", if both[0] == phone { "iPhone、MacBook" } else { "MacBook、iPhone" }),
            "附件（attachments）：所有设备",
            "回顾（recap）：未启用",
            "日历订阅（ical）：已启用",
            "邮件和推送（push）：未启用",
            "隐私锁、写入系统日历：仅可在对应设备上启用或停用",
        ]
        .join("\n")
    );
    assert_eq!(t.tool(&s, "enable", json!({ "plugin": "番茄钟", "on": "all" })).await.status, StatusCode::NOT_FOUND);
    assert_eq!(t.tool(&s, "enable", json!({ "plugin": "lunar", "on": "iPad" })).await.status, StatusCode::NOT_FOUND);
    assert_eq!(t.tool(&s, "enable", json!({ "plugin": "lunar", "on": [] })).await.status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn widgets_get_the_badges_after_titles_and_the_marks_of_the_plugins_they_name_first_named_first() {
    use crate::plugins::{check, forest, install, package};
    let t = TestApp::new();
    let s = t.admin().await;
    let mut generation = vec![];
    for zip in [package("1.0.0"), forest()] {
        let (_, checked) = check(&t, &s, &zip).await;
        assert_eq!(t.mutate(&s, json!([install(&checked)])).await.status, StatusCode::OK);
        generation.push(checked["file"].clone());
    }
    let (pomodoro, forest) = ("file/pomodoro", "file/forest");
    let task = id();
    t.mutate(&s, json!([{ "op": "task.create", "id": task, "title": "写", "due": { "date": "2030-01-02" } }])).await;
    let badge = |plugin: &str, g: usize, badge: serde_json::Value| json!({ "op": "plugin.badge", "plugin": plugin, "generation": generation[g], "task": task, "badge": badge });
    let mark = |plugin: &str, g: usize, day: &str, text: &str| json!({ "op": "plugin.mark", "plugin": plugin, "generation": generation[g], "day": day, "mark": { "text": text, "color": "warn" } });
    let r = t
        .mutate(
            &s,
            json!([
                badge(pomodoro, 0, json!({ "text": "🍅", "color": "primary", "place": "title" })),
                badge(forest, 1, json!({ "text": "林", "color": "neutral" })),
                mark(pomodoro, 0, "2030-01-02", "P"),
                mark(forest, 1, "2030-01-02", "F"),
                mark(forest, 1, "2030-01-03", "F2"),
                mark(forest, 1, "2030-02-01", "out"),
            ]),
        )
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let next =
        async |plugins: serde_json::Value| t.ok(&s, "next", json!({ "plugins": plugins })).await["data"]["tasks"][0]["badges"].clone();
    // Those with the tags don't go after the title.
    assert_eq!(next(json!([forest, pomodoro])).await, json!([{ "plugin": pomodoro, "text": "🍅", "color": "primary" }]));
    t.mutate(&s, json!([badge(forest, 1, json!({ "text": "林", "color": "neutral", "place": "title" }))])).await;
    let both = json!([{ "plugin": forest, "text": "林", "color": "neutral" }, { "plugin": pomodoro, "text": "🍅", "color": "primary" }]);
    assert_eq!(next(json!([forest, pomodoro])).await, both);
    assert_eq!(next(json!(["file/other"])).await, json!(null));
    assert_eq!(next(json!([])).await, json!(null));

    let agenda = async |plugins: serde_json::Value| {
        t.ok(&s, "agenda", json!({ "from": "2030-01-01", "days": 7, "plugins": plugins })).await["data"].clone()
    };
    let a = agenda(json!([pomodoro, forest])).await;
    assert_eq!(a["days"][0]["tasks"][0]["badges"], json!([both[1], both[0]]));
    assert_eq!(
        a["plugin_marks"],
        json!([
            { "date": "2030-01-02", "plugin": pomodoro, "text": "P", "color": "warn" },
            { "date": "2030-01-03", "plugin": forest, "text": "F2", "color": "warn" },
        ])
    );
    assert_eq!(agenda(json!([forest])).await["plugin_marks"][0]["text"], "F");
    assert_eq!(agenda(json!([])).await.get("plugin_marks"), None);
}
