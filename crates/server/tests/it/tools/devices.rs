//! Locking and unlocking the user's devices from elsewhere (docs/design.md#远程锁定和解锁).

use axum::http::StatusCode;
use nexttodo_core::model::UNLOCK_WITHIN_MS;
use serde_json::{Value, json};

use super::text;
use crate::common::{TestApp, id};

#[tokio::test]
async fn an_agent_locks_and_unlocks_the_users_devices_which_no_one_else_sees() {
    let t = TestApp::new();
    let alice = t.admin().await;
    let bob = t.user(&alice, "bob").await;
    let device = id();
    let set = |locked: bool, answered: Option<i64>| json!([{ "op": "device.set", "id": device, "name": "Chrome · macOS", "desktop": false, "locked": locked, "answered": answered }]);
    assert_eq!(t.mutate(&alice, set(false, None)).await.status, StatusCode::OK);
    assert_eq!(t.mutate(&bob, set(false, None)).await.status, StatusCode::CONFLICT, "another's id");
    assert_eq!(t.snapshot(&bob).await["devices"], json!([]));
    assert_eq!(t.tool(&bob, "lock", json!({ "device": "Chrome · macOS" })).await.status, StatusCode::NOT_FOUND);

    let token = t.call("POST", "/tokens", Some(&alice), Some(json!({ "name": "Claude", "scope": "write" }))).await.body["secret"].clone();
    let token = token.as_str().unwrap();
    let locked = t.ok(token, "lock", json!({ "device": "Chrome · macOS" })).await;
    assert_eq!(text(&locked), "已请求锁定 Chrome · macOS，该设备联网后将锁定");
    let request = t.snapshot(&alice).await["devices"][0]["request"].clone();
    assert_eq!((&request["lock"], &request["by"]), (&json!(true), &json!("Claude")));
    let listed = || async { text(&t.ok(&alice, "devices", json!({})).await).to_owned() };
    assert_eq!(listed().await, format!("Chrome · macOS · 电脑 · 浏览器 · 正在锁定，等待该设备联网 · {device}"));

    // The device locks as asked, and says so.
    t.mutate(&alice, set(true, request["at"].as_i64())).await;
    assert_eq!(listed().await, format!("Chrome · macOS · 电脑 · 浏览器 · 已锁定 · {device}"));
    t.ok(token, "lock", json!({ "device": device, "unlock": true })).await;
    assert_eq!(listed().await, format!("Chrome · macOS · 电脑 · 浏览器 · 正在解锁 · {device}"));
    // Not there in time, the unlock is no more.
    t.advance(UNLOCK_WITHIN_MS);
    assert_eq!(listed().await, format!("Chrome · macOS · 电脑 · 浏览器 · 已锁定 · {device}"));

    assert_eq!(t.ok(&alice, "log", json!({})).await["data"], json!([]), "devices are not changes to undo");
    t.mutate(&alice, json!([{ "op": "device.remove", "id": device }])).await;
    assert_eq!(text(&t.ok(&alice, "devices", json!({})).await), "暂无设备。");

    // A phone is on the list too, for plugins, with a lock screen of its own.
    let phone = id();
    let set = json!([{ "op": "device.set", "id": phone, "name": "NextTodo App · Android", "app": "android", "kind": "phone", "pin": false, "locked": false }]);
    assert_eq!(t.mutate(&alice, set).await.status, StatusCode::OK);
    assert_eq!(listed().await, format!("NextTodo App · Android · 手机 · Android App · {phone}"));
    let r = t.tool(token, "lock", json!({ "device": phone })).await;
    assert_eq!((r.status, r.body["message"].as_str()), (StatusCode::BAD_REQUEST, Some("仅可远程锁定网页和桌面 App")));
}

#[tokio::test]
async fn a_device_named_among_the_signed_in_ones_goes_by_that_name_until_it_is_cleared() {
    let t = TestApp::new();
    t.admin().await;
    let login = json!({ "username": "alice", "password": "correct horse", "device": "Chrome · macOS" });
    let alice = t.call("POST", "/auth/login", None, Some(login)).await.body["secret"].as_str().unwrap().to_owned();
    let device = id();
    let set = json!([{ "op": "device.set", "id": device, "name": "Chrome · macOS", "desktop": false, "pin": false, "locked": false }]);
    let token = t.call("POST", "/tokens", Some(&alice), Some(json!({ "name": "Claude", "scope": "write" }))).await.body["token"].clone();
    let secret = t.call("POST", "/tokens", Some(&alice), Some(json!({ "name": "脚本", "scope": "write" }))).await.body["secret"].clone();
    // Registered by no session, then said as it is from one, as by a device registered before names were given.
    t.mutate(secret.as_str().unwrap(), set.clone()).await;
    t.mutate(&alice, set.clone()).await;
    let sessions = || async { t.call("GET", "/tokens", Some(&alice), None).await.body.as_array().unwrap().clone() };
    let this = sessions().await.into_iter().find(|s| s["current"] == json!(true)).unwrap();
    let path = format!("/tokens/{}", this["id"].as_str().unwrap());
    let rename = |name: Value| t.call("PATCH", &path, Some(&alice), Some(json!({ "name": name })));
    let listed = || async { text(&t.ok(&alice, "devices", json!({})).await).to_owned() };
    assert_eq!(listed().await, format!("Chrome · macOS · 电脑 · 浏览器 · 未设隐私锁 · {device}"));

    assert_eq!(rename(json!(" 公司电脑 ")).await.status, StatusCode::NO_CONTENT);
    let this = sessions().await.into_iter().find(|s| s["id"] == this["id"]).unwrap();
    assert_eq!((&this["name"], &this["default_name"]), (&json!("公司电脑"), &json!("Chrome · macOS")));
    assert_eq!(listed().await, format!("公司电脑 · 电脑 · 浏览器 · 未设隐私锁 · {device}"));
    assert_eq!(t.ok(&alice, "log", json!({})).await["data"], json!([]), "naming a device is no change to undo");
    // Its own name, as it says again, does not take it back; changes made on it say where they came from by it.
    t.mutate(&alice, set.clone()).await;
    assert_eq!(listed().await, format!("公司电脑 · 电脑 · 浏览器 · 未设隐私锁 · {device}"));
    // Taken off the list, it registers again by that name too.
    t.mutate(&alice, json!([{ "op": "device.remove", "id": device }])).await;
    t.mutate(&alice, set.clone()).await;
    assert_eq!(listed().await, format!("公司电脑 · 电脑 · 浏览器 · 未设隐私锁 · {device}"));
    t.ok(&alice, "add", json!({ "title": "写周报" })).await;
    assert_eq!(t.ok(&alice, "log", json!({})).await["data"][0]["source"], json!("本人（公司电脑）"));

    assert_eq!(rename(json!("")).await.status, StatusCode::NO_CONTENT);
    assert_eq!(listed().await, format!("Chrome · macOS · 电脑 · 浏览器 · 未设隐私锁 · {device}"));
    assert_eq!(t.ok(&alice, "log", json!({})).await["data"][0]["source"], json!("本人（Chrome · macOS）"));

    let renamed =
        t.call("PATCH", &format!("/tokens/{}", token["id"].as_str().unwrap()), Some(&alice), Some(json!({ "name": "别的" }))).await;
    assert_eq!(renamed.status, StatusCode::BAD_REQUEST, "only a session is a device");
    let bob = t.user(&alice, "bob").await;
    let theirs = t.call("PATCH", &path, Some(&bob), Some(json!({ "name": "我的" }))).await;
    assert_eq!(theirs.status, StatusCode::NOT_FOUND, "another's session");

    // Signed out from elsewhere and in again, it is a session of another name: the device goes by that.
    assert_eq!(rename(json!("公司电脑")).await.status, StatusCode::NO_CONTENT);
    let login = json!({ "username": "alice", "password": "correct horse", "device": "Chrome · macOS" });
    let again = t.call("POST", "/auth/login", None, Some(login)).await.body["secret"].as_str().unwrap().to_owned();
    assert_eq!(t.call("DELETE", &path, Some(&again), None).await.status, StatusCode::NO_CONTENT);
    t.mutate(&again, set).await;
    assert_eq!(text(&t.ok(&again, "devices", json!({})).await), format!("Chrome · macOS · 电脑 · 浏览器 · 未设隐私锁 · {device}"));
}

#[tokio::test]
async fn a_device_without_the_privacy_lock_locks_for_its_password_to_unlock() {
    let t = TestApp::new();
    let alice = t.admin().await;
    let device = id();
    let set = json!([{ "op": "device.set", "id": device, "name": "Chrome · macOS", "desktop": false, "pin": false, "locked": false }]);
    t.mutate(&alice, set).await;
    t.ok(&alice, "lock", json!({ "device": "Chrome · macOS" })).await;
    assert_eq!(t.snapshot(&alice).await["devices"][0]["request"]["lock"], json!(true));
}

#[tokio::test]
async fn a_device_named_and_noted_from_elsewhere_goes_by_that_among_the_signed_in_ones_too() {
    let t = TestApp::new();
    t.admin().await;
    let login = json!({ "username": "alice", "password": "correct horse", "device": "Chrome · macOS" });
    let alice = t.call("POST", "/auth/login", None, Some(login)).await.body["secret"].as_str().unwrap().to_owned();
    let device = id();
    let set = json!([{ "op": "device.set", "id": device, "name": "Chrome · macOS", "desktop": false, "pin": false, "locked": false }]);
    t.mutate(&alice, set.clone()).await;
    let session = || async {
        let all = t.call("GET", "/tokens", Some(&alice), None).await.body;
        all.as_array().unwrap().iter().find(|s| s["current"] == json!(true)).unwrap().clone()
    };
    assert_eq!(session().await["device"], json!(device));
    let listed = || async { text(&t.ok(&alice, "devices", json!({})).await).to_owned() };

    let token = t.call("POST", "/tokens", Some(&alice), Some(json!({ "name": "Claude", "scope": "write" }))).await.body["secret"].clone();
    let token = token.as_str().unwrap();
    let edited = t.ok(token, "device", json!({ "device": "Chrome · macOS", "name": "公司电脑", "note": "三楼左手边" })).await;
    assert_eq!(text(&edited), "设备已修改：公司电脑 · 备注：三楼左手边");
    assert_eq!(listed().await, format!("公司电脑 · 备注：三楼左手边 · 电脑 · 浏览器 · 未设隐私锁 · {device}"));
    assert_eq!(session().await["name"], json!("公司电脑"));
    // Saying its own name again, the device keeps both.
    t.mutate(&alice, set).await;
    assert_eq!(listed().await, format!("公司电脑 · 备注：三楼左手边 · 电脑 · 浏览器 · 未设隐私锁 · {device}"));
    assert_eq!(t.ok(&alice, "log", json!({})).await["data"], json!([]), "no change to undo");

    // Asked to lock meanwhile, a note written is no lock asked.
    t.ok(token, "lock", json!({ "device": device })).await;
    assert_eq!(text(&t.ok(token, "device", json!({ "device": device, "note": "四楼" })).await), "设备已修改：公司电脑 · 备注：四楼");
    t.ok(token, "device", json!({ "device": device, "name": null, "note": null })).await;
    assert_eq!(listed().await, format!("Chrome · macOS · 电脑 · 浏览器 · 正在锁定，等待该设备联网 · {device}"));
    assert_eq!(session().await["name"], json!("Chrome · macOS"));
    let r = t.tool(token, "device", json!({ "device": device })).await;
    assert_eq!((r.status, r.body["message"].as_str()), (StatusCode::BAD_REQUEST, Some("name 和 note 至少指定一个")));
}
