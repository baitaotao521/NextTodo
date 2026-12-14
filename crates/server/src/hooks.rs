//! Sending to a group's bot on Feishu, DingTalk or WeCom, or to a Webhook
//! (docs/design/push.md#群机器人和-webhook).

use std::time::Duration;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use hmac::{Hmac, KeyInit, Mac};
use serde::Deserialize;
use serde::de::IgnoredAny;
use serde_json::json;
use sha2::Sha256;

use crate::ai::llm::Http;
use crate::channels::{ChannelKind, Note, Target};

const TIMEOUT: Duration = Duration::from_secs(10);
/// How long a bot's message may be, in bytes: WeCom takes 2048 at most.
const MAX_TEXT: usize = 2000;

/// Why a message was not sent: for the user, what the other side answered or why it was not reached; for
/// the log, the same with nothing in it the other side wrote.
pub(crate) struct Unsent {
    pub told: String,
    pub logged: String,
}

/// Sends `note` by `kind` to `to` at moment `now`, in milliseconds; blocking, for 10 seconds at most.
pub(crate) fn send(http: &Http, kind: ChannelKind, to: &Target, note: &Note, now: i64) -> Result<(), Unsent> {
    let (url, body) = request(kind, to, note, now);
    let (status, answer) = http.post_json(&url, &[], &body, TIMEOUT).map_err(|told| Unsent { told, logged: "not reached".into() })?;
    answered(kind, status, answer)
}

/// Where to post what, to send `note` by `kind` to `to` at moment `now`.
fn request(kind: ChannelKind, to: &Target, note: &Note, now: i64) -> (String, String) {
    let text = text(note, &to.origin);
    match kind {
        ChannelKind::Feishu => {
            let mut body = json!({ "msg_type": "text", "content": { "text": text } });
            if let Some(secret) = &to.secret {
                let at = (now / 1000).to_string();
                body["sign"] = signed(format!("{at}\n{secret}").as_bytes(), b"").into();
                body["timestamp"] = at.into();
            }
            (to.url.clone(), body.to_string())
        }
        ChannelKind::Dingtalk | ChannelKind::Wecom => {
            let url = match &to.secret {
                // Base64 written in a URL's query.
                Some(secret) => {
                    let sign = signed(secret.as_bytes(), format!("{now}\n{secret}").as_bytes());
                    format!("{}&timestamp={now}&sign={}", to.url, sign.replace('+', "%2B").replace('/', "%2F").replace('=', "%3D"))
                }
                None => to.url.clone(),
            };
            (url, json!({ "msgtype": "text", "text": { "content": text } }).to_string())
        }
        ChannelKind::Webhook => {
            let link = link(note, &to.origin);
            let fields = fields(note, &link);
            let body = match &to.body {
                Some(template) => filled(template, &fields),
                // In the order the fields are written in, which a map would not keep.
                None => format!("{{{}}}", fields.map(|(name, value)| format!("{}:{}", json!(name), json!(value))).join(",")),
            };
            (to.url.clone(), body)
        }
        ChannelKind::Email | ChannelKind::Qq => unreachable!("sent by mail and by the bot"),
    }
}

/// A link to the task `note` is of, or to the next tasks, at `origin`.
fn link(note: &Note, origin: &str) -> String {
    match note.task {
        Some(task) => format!("{origin}/?t={task}"),
        None => format!("{origin}/"),
    }
}

/// The plain text a bot or QQ is sent of `note`: the title, the body, cut off to fit, and a link at `origin`.
pub(crate) fn text(note: &Note, origin: &str) -> String {
    let link = link(note, origin);
    let said = [note.title.as_str(), &note.body].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join("\n");
    format!("{}\n{link}", cut(&said, MAX_TEXT - link.len() - 1))
}

/// `text` in `max` bytes at most: its end cut off for "…" where it is longer.
fn cut(text: &str, max: usize) -> String {
    if text.len() <= max {
        return text.to_owned();
    }
    format!("{}…", &text[..text.floor_char_boundary(max.saturating_sub("…".len()))])
}

/// HMAC-SHA256 of `message` by `key`, in Base64: a bot's signature.
fn signed(key: &[u8], message: &[u8]) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(key).expect("HMAC takes keys of any length");
    mac.update(message);
    STANDARD.encode(mac.finalize().into_bytes())
}

/// What a Webhook's body has, by the names it is written with.
fn fields<'a>(note: &'a Note, link: &'a str) -> [(&'static str, &'a str); 5] {
    [
        ("title", &note.title),
        ("text", &note.body),
        ("time", note.time.as_deref().unwrap_or_default()),
        ("folder", note.folder.as_deref().unwrap_or_default()),
        ("link", link),
    ]
}

/// `template` with each `{{name}}` of `fields` its value, escaped as in a JSON string.
fn filled(template: &str, fields: &[(&str, &str)]) -> String {
    let mut out = String::with_capacity(template.len());
    let mut rest = template;
    while let Some(at) = rest.find("{{") {
        out.push_str(&rest[..at]);
        rest = &rest[at..];
        match fields.iter().find_map(|&(name, value)| Some((value, rest[2..].strip_prefix(name)?.strip_prefix("}}")?))) {
            Some((value, after)) => {
                let quoted = serde_json::to_string(value).expect("a string");
                out.push_str(&quoted[1..quoted.len() - 1]);
                rest = after;
            }
            None => {
                out.push('{');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// Whether a Webhook's body written as `template` is JSON, whatever goes in it.
pub(crate) fn fills_as_json(template: &str) -> bool {
    let x = || Some("x".to_owned());
    let note = Note { time: x(), folder: x(), ..Note::new("x".into(), "x".into()) };
    serde_json::from_str::<IgnoredAny>(&filled(template, &fields(&note, "x"))).is_ok()
}

/// What a bot answers: Feishu's `code` and `msg`, DingTalk's and WeCom's `errcode` and `errmsg`.
#[derive(Deserialize)]
struct Answer {
    code: Option<i64>,
    msg: Option<String>,
    errcode: Option<i64>,
    errmsg: Option<String>,
}

/// Whether `kind`'s answer, `status` and `text` or why it was not read, says the message got there: a
/// Webhook's any 2xx, whatever follows; a bot's a code of 0.
fn answered(kind: ChannelKind, status: u16, text: Result<String, String>) -> Result<(), Unsent> {
    let http = || Unsent { told: format!("HTTP {status}"), logged: format!("answered {status}") };
    if kind == ChannelKind::Webhook {
        return if (200..300).contains(&status) { Ok(()) } else { Err(http()) };
    }
    let text = text.map_err(|told| Unsent { told, logged: format!("answered {status}, not read") })?;
    let answer: Answer = serde_json::from_str(&text).map_err(|_| http())?;
    let (code, message) = if kind == ChannelKind::Feishu { (answer.code, answer.msg) } else { (answer.errcode, answer.errmsg) };
    match code {
        Some(0) => Ok(()),
        Some(code) => Err(Unsent {
            told: message.filter(|m| !m.is_empty()).unwrap_or_else(|| code.to_string()),
            logged: format!("answered code {code}"),
        }),
        None => Err(http()),
    }
}

#[cfg(test)]
mod tests {
    use serde_json::Value;

    use super::*;

    fn target(url: &str, secret: Option<&str>, body: Option<&str>) -> Target {
        Target { url: url.into(), secret: secret.map(Into::into), body: body.map(Into::into), origin: "https://todo.example.com".into() }
    }

    fn report() -> Note {
        let task = Some(serde_json::from_value(json!("0197a1b2-0000-7000-8000-000000000001")).unwrap());
        let time = Some("今天 20:30 截止".to_owned());
        Note {
            time, folder: Some("工作".into()), task, ..Note::new("周报 \"{{text}}\"".into(), "今天 20:30 截止 · 工作".into())
        }
    }

    /// Signatures as the platforms' own samples, in Python, make them.
    #[test]
    fn bots_are_sent_plain_text_signed_as_their_platform_has_it() {
        let link = "https://todo.example.com/?t=0197a1b2-0000-7000-8000-000000000001";
        let text = format!("周报 \"{{{{text}}}}\"\n今天 20:30 截止 · 工作\n{link}");
        let feishu = target("https://open.feishu.cn/open-apis/bot/v2/hook/abc", Some("SEC0123456789abcdef"), None);
        let (url, body) = request(ChannelKind::Feishu, &feishu, &report(), 1_762_000_000_123);
        assert_eq!(url, feishu.url);
        assert_eq!(
            serde_json::from_str::<Value>(&body).unwrap(),
            json!({ "msg_type": "text", "content": { "text": text }, "timestamp": "1762000000", "sign": "xwzgz9dP1SJsBO2k2+spV9k89cyp7CZdLROPnxGMr+s=" })
        );
        let dingtalk = target("https://oapi.dingtalk.com/robot/send?access_token=abc", Some("SEC0123456789abcdef"), None);
        let (url, body) = request(ChannelKind::Dingtalk, &dingtalk, &report(), 1_762_000_000_123);
        let sign = "BBB3rzNqVmM%2BJ0QPcKxikRQn%2F48TJRRzcFbLwyxQ%2FwU%3D";
        assert_eq!(url, format!("{}&timestamp=1762000000123&sign={sign}", dingtalk.url));
        assert_eq!(serde_json::from_str::<Value>(&body).unwrap(), json!({ "msgtype": "text", "text": { "content": text } }));
        // Unsigned; and a message of no one task, linking to the next tasks.
        let wecom = target("https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=abc", None, None);
        let (url, body) = request(ChannelKind::Wecom, &wecom, &Note::new("3 项提醒".into(), String::new()), 0);
        assert_eq!(url, wecom.url);
        let text = "3 项提醒\nhttps://todo.example.com/";
        assert_eq!(serde_json::from_str::<Value>(&body).unwrap(), json!({ "msgtype": "text", "text": { "content": text } }));
        // A digest of many, cut off within the bytes WeCom takes, its link kept.
        let many = Note::new("今天还有 400 项未完成".into(), vec!["写周报"; 400].join("、"));
        let (_, body) = request(ChannelKind::Wecom, &wecom, &many, 0);
        let text = serde_json::from_str::<Value>(&body).unwrap()["text"]["content"].as_str().unwrap().to_owned();
        assert!(
            text.len() <= MAX_TEXT && text.starts_with("今天还有 400 项未完成\n写周报、") && text.ends_with("…\nhttps://todo.example.com/"),
            "{text}"
        );
    }

    #[test]
    fn a_webhooks_body_is_the_default_or_its_own_with_what_goes_in_escaped() {
        let link = "https://todo.example.com/?t=0197a1b2-0000-7000-8000-000000000001";
        let (_, body) = request(ChannelKind::Webhook, &target("https://hook.example.com", None, None), &report(), 0);
        let sent = format!(
            r#"{{"title":"周报 \"{{{{text}}}}\"","text":"今天 20:30 截止 · 工作","time":"今天 20:30 截止","folder":"工作","link":"{link}"}}"#
        );
        assert_eq!(body, sent, "in the order the design has");
        // `{{text}}` in the title stays as it is; a name it has not, and a brace before one, too.
        let own = r#"{"t": "{{{title}}", "b": "{{text}} {{when}}", "u": "{{link}}", "f": "{{folder}}{{time}}"}"#;
        let (_, body) = request(ChannelKind::Webhook, &target("https://hook.example.com", None, Some(own)), &report(), 0);
        assert_eq!(
            serde_json::from_str::<Value>(&body).unwrap(),
            json!({ "t": "{周报 \"{{text}}\"", "b": "今天 20:30 截止 · 工作 {{when}}", "u": link, "f": "工作今天 20:30 截止" })
        );
        let (_, body) =
            request(ChannelKind::Webhook, &target("https://hook.example.com", None, Some(own)), &Note::new("x".into(), "".into()), 0);
        assert_eq!(serde_json::from_str::<Value>(&body).unwrap()["f"], "");

        assert!(fills_as_json(r#"{"title": "{{title}}", "body": "{{text}}", "url": "{{link}}"}"#));
        assert!(!fills_as_json(r#"{"title": {{title}}}"#), "outside a string");
        assert!(!fills_as_json(r#"{"title": "\{{title}}"}"#), "escaping what goes in");
        assert!(!fills_as_json(r#"{"title": "{{title}}"} x"#));
    }

    #[test]
    fn a_message_got_there_by_what_was_answered() {
        let told = |kind, status, text: &str| answered(kind, status, Ok(text.into())).err().map(|u| (u.told, u.logged));
        assert_eq!(told(ChannelKind::Feishu, 200, r#"{"StatusCode":0,"code":0,"data":{},"msg":"success"}"#), None);
        assert_eq!(
            told(ChannelKind::Feishu, 200, r#"{"code":19024,"data":{},"msg":"Key Words Not Found"}"#),
            Some(("Key Words Not Found".into(), "answered code 19024".into()))
        );
        assert_eq!(told(ChannelKind::Dingtalk, 200, r#"{"errcode":0,"errmsg":"ok"}"#), None);
        assert_eq!(
            told(ChannelKind::Wecom, 200, r#"{"errcode":93000,"errmsg":"invalid webhook url"}"#),
            Some(("invalid webhook url".into(), "answered code 93000".into()))
        );
        assert_eq!(told(ChannelKind::Dingtalk, 502, "<html>Bad Gateway</html>"), Some(("HTTP 502".into(), "answered 502".into())));
        assert_eq!(told(ChannelKind::Webhook, 204, ""), None);
        assert_eq!(told(ChannelKind::Webhook, 404, r#"{"errcode":0}"#), Some(("HTTP 404".into(), "answered 404".into())));
        // Answered, and then cut off: a Webhook took it, a bot's code is not known.
        let cut_off = |kind| answered(kind, 200, Err("接口超时，请稍后重试".into())).err().map(|u| u.told);
        assert_eq!(cut_off(ChannelKind::Webhook), None);
        assert_eq!(cut_off(ChannelKind::Feishu), Some("接口超时，请稍后重试".into()));
    }
}
