//! Reminders to a group's bot or a Webhook (docs/design/push.md#群机器人和-webhook).

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::sync::atomic::Ordering;
use std::sync::mpsc;

use axum::http::StatusCode;
use nexttodo_server::push::send_due;
use serde_json::{Value, json};

use crate::common::{Reply, TestApp};

/// A Webhook on this computer, answering the requests in turn with `statuses`: its address, and the
/// bodies it was sent.
pub(crate) fn webhook(statuses: Vec<u16>) -> (String, mpsc::Receiver<Value>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/hook", listener.local_addr().unwrap());
    let (sent, bodies) = mpsc::channel();
    std::thread::spawn(move || {
        for (s, status) in listener.incoming().zip(statuses) {
            let mut s = BufReader::new(s.unwrap());
            let mut length = 0;
            loop {
                let mut line = String::new();
                s.read_line(&mut line).unwrap();
                if line == "\r\n" {
                    break;
                }
                if let Some(n) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                    length = n.trim().parse().unwrap();
                }
            }
            let mut body = vec![0; length];
            s.read_exact(&mut body).unwrap();
            sent.send(serde_json::from_slice(&body).unwrap()).unwrap();
            write!(s.get_mut(), "HTTP/1.1 {status} X\r\ncontent-length: 0\r\nconnection: close\r\n\r\n").unwrap();
        }
    });
    (url, bodies)
}

#[tokio::test]
async fn a_bot_or_webhook_is_on_once_its_address_is_one() {
    let t = TestApp::new();
    let alice = t.admin().await;
    assert_eq!(t.call("GET", "/settings", Some(&alice), None).await.body["channels"], true, "with no mailbox too");
    let kinds = t.call("GET", "/me/channels", Some(&alice), None).await.body;
    assert_eq!(kinds.as_array().unwrap().iter().map(|c| c["kind"].clone()).collect::<Vec<_>>(), ["feishu", "dingtalk", "wecom", "webhook"]);
    let put = async |kind: &str, body: Value| t.call("PUT", &format!("/me/channels/{kind}"), Some(&alice), Some(body)).await;
    let refused = |r: Reply| (r.status, r.body["details"]["field"].clone(), r.body["message"].clone());
    assert_eq!(
        refused(put("webhook", json!({ "enabled": true })).await),
        (StatusCode::BAD_REQUEST, json!("enabled"), json!("须先填写地址"))
    );
    let target = |url: &str| json!({ "target": { "url": url, "origin": "https://todo.example.com/" } });
    assert_eq!(
        refused(put("feishu", target("https://open.feishu.cn/open-apis/bot/v2/hook/")).await),
        (StatusCode::BAD_REQUEST, json!("url"), json!("不是飞书机器人的 Webhook 地址"))
    );
    assert_eq!(refused(put("dingtalk", target("https://oapi.dingtalk.com.example.com/robot/send?access_token=a")).await).1, json!("url"));
    let (url, bodies) = webhook(vec![204, 500]);
    assert_eq!(refused(put("webhook", target(&url)).await).1, json!("url"), "only https, on a server keeping to the internet");
    for url in [
        "https://hook.example.com:99999/x",
        "https://hook.example.com:x/x",
        "https://[zz]/x",
        "https://a b/x",
        "https://user@hook.example.com/x",
        "https://256.1.1.1/x",
        "https://hook.example.com:+443/x",
    ] {
        assert_eq!(refused(put("webhook", target(url)).await).1, json!("url"), "{url}");
    }
    for url in ["https://hook.example.com:8443/x?k=1", "https://[2001:db8::1]/x", "https://my_hook.example.com/x"] {
        assert_eq!(put("webhook", target(url)).await.status, StatusCode::OK, "{url}");
    }
    // A name in Chinese, kept as browsers write it; the server reached at one too.
    let chinese = json!({ "target": { "url": "https://提醒.例子.cn/hook?k=1", "origin": "https://待办.例子.cn" } });
    let r = put("webhook", chinese).await;
    assert_eq!(
        (r.status, r.body["target"].clone()),
        (StatusCode::OK, json!({ "url": "https://xn--o0uo23h.xn--fsqu00a.cn/hook?k=1", "origin": "https://xn--wfr131a.xn--fsqu00a.cn" }))
    );
    t.state.public_only.store(false, Ordering::Relaxed);
    let own = json!({ "target": { "url": url, "origin": "https://todo.example.com", "body": r#"{"t": {{title}}}"# } });
    assert_eq!(refused(put("webhook", own).await).1, json!("body"));
    let mut on = target(&format!(" {url} "));
    on["enabled"] = json!(true);
    on["target"]["secret"] = json!("for bots only");
    let r = put("webhook", on).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(
        (r.body["enabled"].clone(), r.body["target"].clone()),
        (json!(true), json!({ "url": url, "origin": "https://todo.example.com" }))
    );
    // Changing the rest, the address stays.
    assert_eq!(put("webhook", json!({ "enabled": false })).await.body["target"]["url"], json!(url));

    let test = async || t.call("POST", "/me/channels/webhook/test", Some(&alice), None).await;
    assert_eq!(test().await.status, StatusCode::NO_CONTENT);
    let link = "https://todo.example.com/";
    let tried = json!({ "title": "NextTodo 测试消息", "text": "提醒将以此形式发送到此处。", "time": "", "folder": "", "link": link });
    assert_eq!(bodies.try_iter().collect::<Vec<_>>(), [tried]);
    let r = test().await;
    assert_eq!((r.status, r.body["message"].clone()), (StatusCode::BAD_GATEWAY, json!("无法发送测试消息：HTTP 500")));
}

#[tokio::test]
async fn a_webhook_is_sent_each_reminder_with_a_link_to_its_task() {
    let t = TestApp::with_mail();
    t.state.public_only.store(false, Ordering::Relaxed);
    let alice = t.admin().await;
    assert_eq!(t.mutate(&alice, json!([{ "op": "prefs.set", "time_zone": "Asia/Shanghai" }])).await.status, StatusCode::OK);
    let (url, bodies) = webhook(vec![500, 200, 200]);
    let on = json!({ "enabled": true, "target": { "url": url, "origin": "http://192.168.1.5:7878" } });
    assert_eq!(t.call("PUT", "/me/channels/webhook", Some(&alice), Some(on)).await.status, StatusCode::OK);
    // The clock is at 2025-11-01 20:26:40 in Shanghai.
    t.ok(&alice, "mkdir", json!({ "path": "/工作" })).await;
    t.ok(&alice, "add", json!({ "title": "交周报", "folder": "/工作", "due": "2025-11-01 20:30", "remind": 0 })).await;
    let id = t.snapshot(&alice).await["tasks"][0]["id"].as_str().unwrap().to_owned();
    t.advance(4 * 60_000);
    send_due(&t.state).await;
    let sent = json!({
        "title": "交周报",
        "text": "今天 20:30 截止 · 工作",
        "time": "今天 20:30 截止",
        "folder": "工作",
        "link": format!("http://192.168.1.5:7878/?t={id}"),
    });
    assert_eq!(bodies.try_iter().collect::<Vec<_>>(), std::slice::from_ref(&sent), "answered 500");
    t.advance(60_000);
    send_due(&t.state).await;
    assert_eq!(bodies.try_iter().collect::<Vec<_>>(), [sent], "tried again");
    t.advance(60_000);
    send_due(&t.state).await;
    assert_eq!(bodies.try_iter().count(), 0, "sent once");
}
