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
