//! Reminders by a QQ bot (docs/design/push.md#qq-机器人), with QQ's open platform played on this computer.

use std::time::Duration;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{get, post};
use axum::{Json, Router};
use nexttodo_server::push::send_due;
use nexttodo_server::qq::{self, Platform};
use serde_json::{Value, json};
use tokio::sync::{Mutex, mpsc};

use crate::common::TestApp;

/// What the platform played here was told, and the events its gateway is to send.
#[derive(Clone)]
struct Fake {
    /// Messages sent: to which QQ, saying what.
    sent: mpsc::UnboundedSender<(String, Value)>,
    /// What the bot identified itself with on the gateway.
    identified: mpsc::UnboundedSender<Value>,
    /// What users send the bot, for the gateway to tell it.
    events: std::sync::Arc<Mutex<mpsc::UnboundedReceiver<Value>>>,
    gateway: String,
}

struct Played {
    platform: Platform,
    sent: mpsc::UnboundedReceiver<(String, Value)>,
    identified: mpsc::UnboundedReceiver<Value>,
    events: mpsc::UnboundedSender<Value>,
}

/// QQ's open platform, as much of it as the bot uses: its AppID 1024, its secret `s3cret`.
async fn platform() -> Played {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let at = listener.local_addr().unwrap();
    let (sent, sent_rx) = mpsc::unbounded_channel();
    let (identified, identified_rx) = mpsc::unbounded_channel();
    let (events_tx, events) = mpsc::unbounded_channel();
    let fake = Fake { sent, identified, events: std::sync::Arc::new(Mutex::new(events)), gateway: format!("ws://{at}/websocket") };
    let app = Router::new()
        .route("/app/getAppAccessToken", post(token))
        .route("/gateway/bot", get(gateway))
        .route(
            "/websocket",
            get(|ws: WebSocketUpgrade, State(fake): State<Fake>| async move { ws.on_upgrade(|socket| connected(socket, fake)) }),
        )
        .route("/v2/users/{openid}/messages", post(message))
        .with_state(fake);
    nexttodo_server::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let platform = Platform { token: format!("http://{at}/app/getAppAccessToken"), api: format!("http://{at}") };
    Played { platform, sent: sent_rx, identified: identified_rx, events: events_tx }
}

async fn token(Json(asked): Json<Value>) -> (StatusCode, Json<Value>) {
    if asked == json!({ "appId": "1024", "clientSecret": "s3cret" }) {
        (StatusCode::OK, Json(json!({ "access_token": "t1", "expires_in": "7200" })))
    } else {
        (StatusCode::BAD_REQUEST, Json(json!({ "code": 100016, "message": "invalid appid or secret" })))
    }
}

fn signed_in(headers: &HeaderMap) -> bool {
    headers["authorization"] == "QQBot t1" && headers["x-union-appid"] == "1024"
}

async fn gateway(State(fake): State<Fake>, headers: HeaderMap) -> (StatusCode, Json<Value>) {
    if !signed_in(&headers) {
        return (StatusCode::UNAUTHORIZED, Json(json!({ "code": 11241, "message": "token not exist" })));
    }
    (StatusCode::OK, Json(json!({ "url": fake.gateway, "shards": 1 })))
}

async fn message(
    State(fake): State<Fake>,
    Path(openid): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> (StatusCode, Json<Value>) {
    if !signed_in(&headers) {
        return (StatusCode::UNAUTHORIZED, Json(json!({ "code": 11241, "message": "token not exist" })));
    }
    if openid == "o-limited" {
        return (StatusCode::BAD_REQUEST, Json(json!({ "code": 22009, "message": "msg limit exceed" })));
    }
    fake.sent.send((openid, body)).unwrap();
    (StatusCode::OK, Json(json!({ "id": "m", "timestamp": "2025-11-01T20:30:00+08:00" })))
}

/// The gateway: hello, the bot identifies itself and is ready, then what users send it.
async fn connected(mut socket: WebSocket, fake: Fake) {
    let send = |v: Value| Message::Text(v.to_string().into());
    socket.send(send(json!({ "op": 10, "d": { "heartbeat_interval": 45000 } }))).await.unwrap();
    let Some(Ok(Message::Text(identify))) = socket.recv().await else { return };
    fake.identified.send(serde_json::from_str(identify.as_str()).unwrap()).unwrap();
    socket.send(send(json!({ "op": 0, "s": 1, "t": "READY", "d": { "session_id": "s" } }))).await.unwrap();
    let mut events = fake.events.lock().await;
    let mut seq = 1;
    while let Some(d) = events.recv().await {
        seq += 1;
        socket.send(send(json!({ "op": 0, "s": seq, "t": "C2C_MESSAGE_CREATE", "d": d }))).await.unwrap();
    }
}

/// The next thing it was told, failing should it not come.
async fn next<T>(rx: &mut mpsc::UnboundedReceiver<T>) -> T {
    tokio::time::timeout(Duration::from_secs(10), rx.recv()).await.expect("in time").expect("open")
}

#[tokio::test]
async fn a_qq_bound_by_the_code_its_user_sends_the_bot_gets_their_reminders() {
    let mut qq = platform().await;
    let t = TestApp::with_qq(qq.platform.clone());
    let alice = t.admin().await;
    let put = async |bot: Value| t.call("PUT", "/settings/qq", Some(&alice), Some(bot)).await;
    let bot = |app_id: &str, secret: &str| json!({ "app_id": app_id, "secret": secret, "share": "https://qun.qq.com/qunpro/robot/share?robot_appid=1024" });

    // Not set, there is no QQ to bind.
    assert_eq!(t.call("GET", "/settings/qq", Some(&alice), None).await.body, Value::Null);
    let r = t.call("POST", "/me/qq", Some(&alice), Some(json!({ "origin": "https://todo.example.com" }))).await;
    assert_eq!(r.status, StatusCode::NOT_FOUND);
    let kinds = |r: Value| r.as_array().unwrap().iter().map(|c| c["kind"].as_str().unwrap().to_owned()).collect::<Vec<_>>();
    assert!(!kinds(t.call("GET", "/me/channels", Some(&alice), None).await.body).contains(&"qq".to_owned()));

    // Set by the administrator alone, tried first.
    assert_eq!(put(bot("abc", "s3cret")).await.body["details"]["field"], "app_id");
    assert_eq!(put(bot("1024", "")).await.body["details"]["field"], "secret", "none kept yet");
    let r = t.call("POST", "/settings/qq/test", Some(&alice), Some(bot("1024", "wrong"))).await;
    assert_eq!((r.status, r.body["message"].clone()), (StatusCode::BAD_GATEWAY, json!("连接失败：invalid appid or secret")));
    assert_eq!(t.call("POST", "/settings/qq/test", Some(&alice), Some(bot("1024", "s3cret"))).await.status, StatusCode::NO_CONTENT);
    let bob = t.user(&alice, "bob").await;
    assert_eq!(t.call("PUT", "/settings/qq", Some(&bob), Some(bot("1024", "s3cret"))).await.status, StatusCode::FORBIDDEN);
    let r = put(bot("1024", "s3cret")).await;
    assert_eq!((r.status, r.body["secret"].clone()), (StatusCode::OK, json!("")), "{}", r.body);
    assert_eq!(put(bot("1024", "")).await.status, StatusCode::OK, "the secret kept");
    let sandboxed = |share: Value| json!({ "app_id": "1024", "secret": "", "share": share });
    let r = put(sandboxed(Value::Null)).await;
    assert_eq!((r.status, r.body["share"].clone()), (StatusCode::OK, Value::Null), "a bot in its sandbox has no link");
    assert_eq!(put(sandboxed(json!("qq.com"))).await.body["details"]["field"], "share");
    assert_eq!(put(bot("1024", "")).await.status, StatusCode::OK);
    nexttodo_server::spawn(qq::run(t.state.clone()));
    let identified = next(&mut qq.identified).await;
    assert_eq!((identified["op"].clone(), identified["d"]["token"].clone()), (json!(2), json!("QQBot t1")));

    // Bound by sending the code, as the bot tells.
    assert_eq!(kinds(t.call("GET", "/me/channels", Some(&alice), None).await.body)[..2], ["email", "qq"]);
    let r = t.call("PUT", "/me/channels/qq", Some(&alice), Some(json!({ "enabled": true }))).await;
    assert_eq!(r.body["message"], "须先绑定 QQ");
    let r = t.call("POST", "/me/qq", Some(&alice), Some(json!({ "origin": "https://提醒.例子.cn/" }))).await;
    assert_eq!(r.body["share"], "https://qun.qq.com/qunpro/robot/share?robot_appid=1024");
    let code = r.body["code"].as_str().unwrap().to_owned();
    qq.events.send(json!({ "id": "e1", "content": "你好", "author": { "user_openid": "o-alice" } })).unwrap();
    let (to, said) = next(&mut qq.sent).await;
    assert_eq!(to, "o-alice");
    assert_eq!(said["msg_id"], "e1", "a reply");
    assert_eq!(said["content"], "如需绑定 NextTodo 账号，请发送“设置 → 提醒 → QQ”中的 6 位绑定码。");
    let typed = format!(" {} {} ", &code[..3], &code[3..]);
    qq.events.send(json!({ "id": "e2", "content": typed, "author": { "user_openid": "o-alice" } })).unwrap();
    let (_, said) = next(&mut qq.sent).await;
    assert_eq!((said["msg_id"].clone(), said["content"].clone()), (json!("e2"), json!("已绑定，NextTodo 的提醒将发送到此处。")));
    assert!(t.call("GET", "/me", Some(&alice), None).await.body["qq"].is_i64());
    let qq_of = async |who: &str| t.call("GET", "/me/channels", Some(who), None).await.body.as_array().unwrap()[1].clone();
    assert_eq!(qq_of(&alice).await["enabled"], true);

    // Someone guessing another's code is not answered after 5 tries, the right one too.
    let theirs = t.call("POST", "/me/qq", Some(&bob), Some(json!({ "origin": "https://todo.example.com" }))).await.body["code"].clone();
    for i in 0..5 {
        qq::heard(&t.state, &t.state.qq.live().unwrap(), "o-mallory", &format!("g{i}"), &format!("guess {i}")).await;
        assert_eq!(next(&mut qq.sent).await.0, "o-mallory");
    }
    qq::heard(&t.state, &t.state.qq.live().unwrap(), "o-mallory", "g5", theirs.as_str().unwrap()).await;
    assert!(qq.sent.try_recv().is_err(), "not answered");
    assert_eq!(t.call("GET", "/me", Some(&bob), None).await.body["qq"], Value::Null);
    qq::heard(&t.state, &t.state.qq.live().unwrap(), "o-bob", "b1", theirs.as_str().unwrap()).await;
    assert_eq!(next(&mut qq.sent).await.0, "o-bob", "the code still good for its own");

    // Reminded, by a message of the bot's own, linking to the task where the device reaches the server.
    assert_eq!(t.mutate(&alice, json!([{ "op": "prefs.set", "time_zone": "Asia/Shanghai" }])).await.status, StatusCode::OK);
    t.ok(&alice, "add", json!({ "title": "交周报", "due": "2025-11-01 20:30", "remind": 0 })).await;
    let id = t.snapshot(&alice).await["tasks"][0]["id"].as_str().unwrap().to_owned();
    t.advance(4 * 60_000);
    send_due(&t.state).await;
    let (to, said) = next(&mut qq.sent).await;
    let link = format!("https://xn--o0uo23h.xn--fsqu00a.cn/?t={id}");
    assert_eq!((to, said), ("o-alice".to_owned(), json!({ "content": format!("交周报\n今天 20:30 截止\n{link}"), "msg_type": 0 })));
    assert_eq!(t.call("POST", "/me/channels/qq/test", Some(&alice), None).await.status, StatusCode::NO_CONTENT);
    assert_eq!(next(&mut qq.sent).await.1["content"], "NextTodo 测试消息\n提醒将以此形式发送到此处。\nhttps://xn--o0uo23h.xn--fsqu00a.cn/");

    // Another bot: the QQ bound to this one are not its, nor a code this one hears after.
    let before = t.state.qq.live().unwrap();
    let code = t.call("POST", "/me/qq", Some(&bob), Some(json!({ "origin": "https://todo.example.com" }))).await.body["code"].clone();
    assert_eq!(put(bot("2048", "other")).await.status, StatusCode::OK);
    qq::heard(&t.state, &before, "o-bob", "b2", code.as_str().unwrap()).await;
    assert!(qq.sent.try_recv().is_err(), "not answered");
    assert_eq!(t.call("GET", "/me", Some(&bob), None).await.body["qq"], Value::Null);
    assert_eq!(t.call("GET", "/me", Some(&alice), None).await.body["qq"], Value::Null);
    assert_eq!(qq_of(&alice).await["enabled"], false);
}

#[tokio::test]
async fn a_message_qq_turns_down_says_why() {
    let qq = platform().await;
    let t = TestApp::with_qq(qq.platform.clone());
    let alice = t.admin().await;
    let bot = json!({ "app_id": "1024", "secret": "s3cret", "share": "https://qun.qq.com/qunpro/robot/share?robot_appid=1024" });
    assert_eq!(t.call("PUT", "/settings/qq", Some(&alice), Some(bot)).await.status, StatusCode::OK);
    let code = t.call("POST", "/me/qq", Some(&alice), Some(json!({ "origin": "https://todo.example.com" }))).await.body["code"].clone();
    // Bound, its reply turned down as the rest.
    qq::heard(&t.state, &t.state.qq.live().unwrap(), "o-limited", "e1", code.as_str().unwrap()).await;
    let r = t.call("POST", "/me/channels/qq/test", Some(&alice), None).await;
    assert_eq!((r.status, r.body["message"].clone()), (StatusCode::BAD_GATEWAY, json!("无法发送测试消息：msg limit exceed")));
    // Deleted, nothing is bound.
    assert_eq!(t.call("DELETE", "/settings/qq", Some(&alice), None).await.status, StatusCode::NO_CONTENT);
    assert_eq!(t.call("GET", "/me", Some(&alice), None).await.body["qq"], Value::Null);
    assert_eq!(t.call("POST", "/me/channels/qq/test", Some(&alice), None).await.status, StatusCode::NOT_FOUND);
}
