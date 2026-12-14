//! QQ reminders (docs/design/push.md#qq-机器人): the bot the administrator sets, kept connected to QQ's
//! gateway while it is set; each user's QQ, bound to it by a code they send it; and the messages it sends.

use std::collections::HashMap;
use std::convert::Infallible;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::extract::State;
use axum::http::StatusCode;
use futures_util::{SinkExt, StreamExt};
use nexttodo_core::{i18n, tr};
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::sync::watch;
use tokio_tungstenite::Connector;
use tokio_tungstenite::tungstenite::Message as Frame;
use ts_rs::TS;

use crate::ai::llm::Http;
use crate::auth::Auth;
use crate::channels::{self, Note};
use crate::error::{ApiError, Json};
use crate::hooks::{self, Unsent};
use crate::{AppState, store};

const MINUTE: i64 = 60_000;
const TIMEOUT: Duration = Duration::from_secs(10);
/// How long a code to bind a QQ with holds.
const CODE_HOLDS: i64 = 10 * MINUTE;
/// How many messages binding nothing a QQ may send in 10 minutes before the bot stops answering it.
const WRONG: usize = 5;
/// How long the gateway is waited for after it drops, at first and at most.
const FIRST_WAIT: Duration = Duration::from_secs(5);
const LONGEST_WAIT: Duration = Duration::from_secs(300);
/// What the bot hears on the gateway: messages to it, one to one and in groups.
const INTENTS: u32 = 1 << 25;

/// The bot QQ reminders come from, as its administrator sets it.
#[derive(Clone, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, rename = "QqBotSettings")]
pub struct Bot {
    pub app_id: String,
    /// Given, never read back: empty where the one kept stays.
    pub secret: String,
    /// Where users add the bot: none for one in its sandbox, which those its administrator adds there add
    /// by its QR code.
    pub share: Option<String>,
}

/// A user's QQ, bound to the bot (docs/design/push.md#绑定-qq).
#[derive(Clone, Serialize, Deserialize)]
pub(crate) struct Bound {
    /// The QQ, as the bot knows it.
    pub openid: String,
    /// Where the user's device reaches the server, for links to tasks.
    pub origin: String,
    /// When it was bound.
    pub at: i64,
}

/// Where QQ's open platform is: its own, or for tests one on this computer.
#[derive(Clone)]
pub struct Platform {
    pub token: String,
    pub api: String,
}

impl Default for Platform {
    fn default() -> Self {
        Platform { token: "https://bots.qq.com/app/getAppAccessToken".into(), api: "https://api.sgroup.qq.com".into() }
    }
}

/// The bot set, and the codes users bind a QQ to it with.
pub struct Qq {
    platform: Platform,
    /// A new one each time the administrator sets it, which the gateway connects anew for.
    bot: watch::Sender<Option<Arc<Live>>>,
    /// By user, the code they bind a QQ with.
    codes: Mutex<HashMap<String, Code>>,
    /// By QQ, when it sent the bot what bound nothing.
    wrong: Mutex<HashMap<String, Vec<i64>>>,
}

/// A bot set, with its access token while it holds.
pub struct Live {
    bot: Bot,
    /// The token and when it runs out.
    token: Mutex<Option<(String, i64)>>,
}

struct Code {
    digits: String,
    origin: String,
    until: i64,
}

impl Qq {
    pub fn new(platform: Platform) -> Self {
        Qq { platform, bot: watch::Sender::new(None), codes: Mutex::default(), wrong: Mutex::default() }
    }

    /// Sends by `bot` from now on, none for none.
    pub fn set(&self, bot: Option<Bot>) {
        self.bot.send_replace(bot.map(|bot| Arc::new(Live { bot, token: Mutex::new(None) })));
    }

    /// Whether a bot is set.
    pub fn sends(&self) -> bool {
        self.bot.borrow().is_some()
    }

    /// The bot set now.
    pub fn live(&self) -> Option<Arc<Live>> {
        self.bot.borrow().clone()
    }

    /// The access token of `live`, a new one asked for a minute before the one there is runs out; blocking.
    fn token(&self, http: &Http, live: &Live, now: i64) -> Result<String, Unsent> {
        let mut token = live.token.lock().expect("not poisoned");
        if let Some((token, until)) = &*token
            && until - MINUTE > now
        {
            return Ok(token.clone());
        }
        let body = json!({ "appId": live.bot.app_id, "clientSecret": live.bot.secret }).to_string();
        let answer = answer(http.post_json(&self.platform.token, &[], &body, TIMEOUT))?;
        // Seconds, in a string, as QQ writes them; or a number, should it ever.
        let seconds = answer["expires_in"].as_str().and_then(|s| s.parse().ok()).or_else(|| answer["expires_in"].as_i64());
        match (answer["access_token"].as_str(), seconds) {
            (Some(got), Some(seconds)) => {
                *token = Some((got.to_owned(), now + seconds * 1000));
                Ok(got.to_owned())
            }
            _ => Err(Unsent {
                told: said(&answer).unwrap_or_else(|| tr!("QQ 开放平台未返回访问令牌")), logged: "no token".into()
            }),
        }
    }

    /// Calls QQ's API at `path` as `live`: POST with `body`, else GET; blocking.
    fn call(&self, http: &Http, live: &Live, path: &str, body: Option<&Value>, now: i64) -> Result<Value, Unsent> {
        let token = format!("QQBot {}", self.token(http, live, now)?);
        let headers = [("Authorization", token.as_str()), ("X-Union-Appid", live.bot.app_id.as_str())];
        let url = format!("{}{path}", self.platform.api);
        let answered = match body {
            Some(body) => http.post_json(&url, &headers, &body.to_string(), TIMEOUT),
            None => http.get_json(&url, &headers, TIMEOUT),
        };
        if matches!(answered, Ok((401, _))) {
            *live.token.lock().expect("not poisoned") = None;
        }
        answer(answered)
    }

    /// A new code for `user` to bind a QQ with, the one before no longer: `origin` where their device
    /// reaches the server.
    fn new_code(&self, user: String, origin: String, now: i64) -> String {
        let mut codes = self.codes.lock().expect("not poisoned");
        codes.retain(|_, c| c.until > now);
        let digits = loop {
            let digits = format!("{:06}", rand::random_range(0..1_000_000));
            if !codes.values().any(|c| c.digits == digits) {
                break digits;
            }
        };
        codes.insert(user, Code { digits: digits.clone(), origin, until: now + CODE_HOLDS });
        digits
    }

    /// The user whose code `typed` is, and where their device reaches the server; the code used up.
    fn take_code(&self, typed: &str, now: i64) -> Option<(String, String)> {
        let mut codes = self.codes.lock().expect("not poisoned");
        let user = codes.iter().find(|(_, c)| c.digits == typed && c.until > now)?.0.clone();
        let code = codes.remove(&user).expect("found");
        Some((user, code.origin))
    }

    /// Whether `openid` may be answered now, having sent what bound nothing fewer than 5 times in 10 minutes.
    fn may_try(&self, openid: &str, now: i64) -> bool {
        let mut wrong = self.wrong.lock().expect("not poisoned");
        wrong.retain(|_, at| {
            at.retain(|&at| at > now - CODE_HOLDS);
            !at.is_empty()
        });
        wrong.get(openid).is_none_or(|at| at.len() < WRONG)
    }

    fn tried_wrong(&self, openid: &str, now: i64) {
        self.wrong.lock().expect("not poisoned").entry(openid.to_owned()).or_default().push(now);
    }
}

/// What QQ answered, as JSON; why it is not one sent, for the user and for the log.
fn answer(answered: Result<crate::ai::llm::Answered, String>) -> Result<Value, Unsent> {
    let (status, text) = answered.map_err(|told| Unsent { told, logged: "not reached".into() })?;
    let ok = (200..300).contains(&status);
    let text = match text {
        Ok(text) => text,
        // Taken, whatever follows (docs/design/push.md#群机器人和-webhook).
        Err(_) if ok => return Ok(Value::Null),
        Err(told) => return Err(Unsent { told, logged: format!("answered {status}, not read") }),
    };
    let answer: Value = serde_json::from_str(&text).unwrap_or_default();
    if ok {
        return Ok(answer);
    }
    let code = answer["code"].as_i64().map_or_else(String::new, |code| format!(" code {code}"));
    Err(Unsent { told: said(&answer).unwrap_or_else(|| format!("HTTP {status}")), logged: format!("answered {status}{code}") })
}

/// What QQ says went wrong.
fn said(answer: &Value) -> Option<String> {
    answer["message"].as_str().filter(|m| !m.is_empty()).map(str::to_owned)
}

fn http(st: &AppState) -> Http {
    Http { public_only: st.public_only.clone() }
}

/// Sends `note` to the QQ `to`, at moment `now`; blocking.
pub(crate) fn send(st: &AppState, to: &Bound, note: &Note) -> Result<(), Unsent> {
    let live = st.qq.live().ok_or_else(|| Unsent { told: tr!("服务器未配置 QQ 机器人"), logged: "no bot".into() })?;
    let body = json!({ "content": hooks::text(note, &to.origin), "msg_type": 0 });
    st.qq.call(&http(st), &live, &format!("/v2/users/{}/messages", to.openid), Some(&body), st.clock.now()).map(drop)
}

/// The bot kept, with its secret.
pub fn kept(c: &Connection) -> rusqlite::Result<Option<Bot>> {
    let bot: Option<String> = c.query_row("SELECT qq FROM server_settings", [], |r| r.get(0))?;
    Ok(bot.map(|b| serde_json::from_str(&b).expect("written by `put_bot`")))
}

/// The QQ `user` bound, if any.
pub(crate) fn bound(c: &Connection, user: &str) -> rusqlite::Result<Option<Bound>> {
    let bound: Option<String> = c.query_row("SELECT qq FROM users WHERE id = ?1", [user], |r| r.get(0))?;
    Ok(bound.map(|b| serde_json::from_str(&b).expect("written by `heard`")))
}

/// Keeps the bot set connected to QQ's gateway, to hear the codes users send it, and as QQ has a bot that
/// sends messages online: anew as it is set, 5 seconds after it drops, longer the more it keeps failing.
pub async fn run(st: AppState) {
    let mut set = st.qq.bot.subscribe();
    let mut wait = FIRST_WAIT;
    loop {
        let Some(live) = set.borrow_and_update().clone() else {
            // The sender is the state's, there as long as it.
            let _ = set.changed().await;
            continue;
        };
        let mut ready = false;
        tokio::select! {
            Err(why) = connected(&st, &live, &mut ready) => {
                tracing::warn!(why, "QQ gateway dropped");
                wait = if ready { FIRST_WAIT } else { (wait * 2).min(LONGEST_WAIT) };
                tokio::select! {
                    () = tokio::time::sleep(wait) => {}
                    _ = set.changed() => wait = FIRST_WAIT,
                }
            }
            _ = set.changed() => wait = FIRST_WAIT,
        }
    }
}

/// Connected to the gateway as `live`, hearing what is sent to it, until it drops; then why. `ready` once
/// it has said the bot is in.
async fn connected(st: &AppState, live: &Arc<Live>, ready: &mut bool) -> Result<Infallible, String> {
    let (st2, live2) = (st.clone(), live.clone());
    let gateway = crate::spawn_blocking(move || st2.qq.call(&http(&st2), &live2, "/gateway/bot", None, st2.clock.now()))
        .await
        .expect("asking panicked")
        .map_err(|why| why.told)?;
    let url = gateway["url"].as_str().ok_or("no gateway address")?;
    // A connection that says nothing is as good as none.
    let late = |_| "no answer".to_owned();
    let (mut ws, _) = tokio::time::timeout(
        TIMEOUT,
        tokio_tungstenite::connect_async_tls_with_config(url, None, false, Some(Connector::Rustls(crate::tls::rustls()))),
    )
    .await
    .map_err(late)?
    .map_err(|e| e.to_string())?;
    let hello = event(tokio::time::timeout(TIMEOUT, ws.next()).await.map_err(late)?)?.ok_or("no hello")?;
    let every = hello["d"]["heartbeat_interval"].as_u64().ok_or("no heartbeat interval")?;
    let (st2, live2) = (st.clone(), live.clone());
    let token = crate::spawn_blocking(move || st2.qq.token(&http(&st2), &live2, st2.clock.now()))
        .await
        .expect("asking panicked")
        .map_err(|why| why.told)?;
    let identify = json!({ "op": 2, "d": { "token": format!("QQBot {token}"), "intents": INTENTS, "shard": [0, 1] } });
    ws.send(Frame::text(identify.to_string())).await.map_err(|e| e.to_string())?;
    let mut beat = tokio::time::interval(Duration::from_millis(every));
    // The first goes at once: one heartbeat interval from now is the first due.
    beat.tick().await;
    let mut seq = Value::Null;
    // Whether the gateway answered the last heartbeat: one it doesn't by the next has it gone quiet.
    let mut acked = true;
    loop {
        tokio::select! {
            _ = beat.tick() => {
                if !std::mem::replace(&mut acked, false) {
                    return Err("heartbeat not answered".into());
                }
                ws.send(Frame::text(json!({ "op": 1, "d": seq }).to_string())).await.map_err(|e| e.to_string())?;
            }
            frame = ws.next() => {
                let Some(e) = event(frame)? else { continue };
                match e["op"].as_u64() {
                    Some(0) => {
                        if !e["s"].is_null() {
                            seq = e["s"].clone();
                        }
                        match e["t"].as_str() {
                            Some("READY") => *ready = true,
                            Some("C2C_MESSAGE_CREATE") => {
                                let d = &e["d"];
                                if let (Some(openid), Some(id)) = (d["author"]["user_openid"].as_str(), d["id"].as_str()) {
                                    let (st, by, openid, id) = (st.clone(), live.clone(), openid.to_owned(), id.to_owned());
                                    let content = d["content"].as_str().unwrap_or_default().to_owned();
                                    crate::spawn(async move { heard(&st, &by, &openid, &id, &content).await });
                                }
                            }
                            _ => {}
                        }
                    }
                    Some(11) => acked = true,
                    Some(7) => return Err("asked to reconnect".into()),
                    Some(9) => return Err("session not valid".into()),
                    _ => {}
                }
            }
        }
    }
}

/// The event in `frame`, none for frames of no event; why the connection ended.
fn event(frame: Option<Result<Frame, tokio_tungstenite::tungstenite::Error>>) -> Result<Option<Value>, String> {
    match frame.ok_or("closed")?.map_err(|e| e.to_string())? {
        Frame::Text(text) => serde_json::from_str(text.as_str()).map(Some).map_err(|e| e.to_string()),
        Frame::Close(frame) => Err(frame.map_or_else(|| "closed".into(), |f| format!("closed, code {}", u16::from(f.code)))),
        _ => Ok(None),
    }
}

/// What bot `by` heard from `openid` in message `id`: a code binds the QQ to its user, with QQ reminders on,
/// while `by` is still the bot set (an openid is one bot's); anything else is answered with how to bind.
/// Answered as a reply, which QQ counts as none of the bot's own messages; not at all once it has sent what
/// bound nothing 5 times in 10 minutes, should someone try to guess another's code.
pub async fn heard(st: &AppState, by: &Arc<Live>, openid: &str, id: &str, content: &str) {
    let now = st.clock.now();
    if !st.qq.may_try(openid, now) {
        return;
    }
    let typed: String = content.chars().filter(|c| !c.is_whitespace()).collect();
    let reply = match st.qq.take_code(&typed, now) {
        Some((user, origin)) => {
            let bound = serde_json::to_string(&Bound { openid: openid.to_owned(), origin, at: now }).expect("plain data");
            let app_id = by.bot.app_id.clone();
            let reply = st
                .db
                .call(move |c| {
                    let tx = c.transaction()?;
                    // Set anew meanwhile, the bot's QQ are no more.
                    if kept(&tx)?.is_none_or(|k| k.app_id != app_id) {
                        return Ok(None);
                    }
                    tx.execute("UPDATE users SET qq = ?1 WHERE id = ?2", params![bound, user])?;
                    channels::turn_on(&tx, &user, channels::ChannelKind::Qq)?;
                    let language = store::language(&tx, &user)?;
                    tx.commit()?;
                    Ok(Some(i18n::answering_blocking(language, || tr!("已绑定，NextTodo 的提醒将发送到此处。"))))
                })
                .await;
            let Ok(Some(reply)) = reply else { return };
            reply
        }
        None => {
            st.qq.tried_wrong(openid, now);
            tr!("如需绑定 NextTodo 账号，请发送“设置 → 提醒 → QQ”中的 6 位绑定码。")
        }
    };
    let body = json!({ "content": reply, "msg_type": 0, "msg_id": id, "msg_seq": 1 });
    let (st2, live, path) = (st.clone(), by.clone(), format!("/v2/users/{openid}/messages"));
    let replied = crate::spawn_blocking(move || st2.qq.call(&http(&st2), &live, &path, Some(&body), st2.clock.now()));
    if let Err(why) = replied.await.expect("replying panicked") {
        tracing::warn!(why = why.logged, "QQ reply not sent");
    }
}

#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct QqOrigin {
    origin: String,
}

#[derive(Serialize, TS)]
#[ts(export)]
pub struct QqCode {
    /// Six digits.
    code: String,
    /// Where the user adds the bot, if it has a link.
    share: Option<String>,
}

/// A code for the user to send the bot, to bind their QQ with (docs/design/push.md#绑定-qq).
pub async fn new_code(State(st): State<AppState>, auth: Auth, Json(req): Json<QqOrigin>) -> Result<Json<QqCode>, ApiError> {
    auth.require_device()?;
    let live = st.qq.live().ok_or_else(not_set)?;
    let origin = channels::link(&req.origin).ok_or_else(|| ApiError::invalid(tr!("网页版地址无效"), Some("origin".into())))?;
    let code = st.qq.new_code(auth.user_id, origin.trim_end_matches('/').to_owned(), st.clock.now());
    Ok(Json(QqCode { code, share: live.bot.share.clone() }))
}

pub(crate) fn not_set() -> ApiError {
    ApiError::not_found(tr!("服务器未配置 QQ 机器人"))
}

/// The administrator's, from a device: none other may see or change the bot.
fn admin(auth: &Auth) -> Result<(), ApiError> {
    auth.require_device()?;
    if !auth.is_admin {
        return Err(ApiError::forbidden(tr!("仅管理员可修改服务器的设置")));
    }
    Ok(())
}

impl Bot {
    /// It tidied, should it be one: the secret kept where it gives none and the AppID is the one kept.
    fn checked(self, c: &Connection) -> Result<Bot, ApiError> {
        let invalid = |message: String, field: &str| ApiError::invalid(message, Some(field.into()));
        let app_id = self.app_id.trim().to_owned();
        if !(1..=20).contains(&app_id.len()) || !app_id.bytes().all(|b| b.is_ascii_digit()) {
            return Err(invalid(tr!("AppID 是一串数字"), "app_id"));
        }
        let share = self.share.map(|s| {
            channels::link(&s)
                .filter(|s| s.starts_with("https://"))
                .ok_or_else(|| invalid(tr!("分享链接须为 https:// 开头的网址"), "share"))
        });
        let share = share.transpose()?;
        let secret = match self.secret.trim() {
            "" => kept(c)?.filter(|k| k.app_id == app_id).map(|k| k.secret),
            given if given.len() <= 200 && !given.contains(char::is_whitespace) => Some(given.to_owned()),
            _ => return Err(invalid(tr!("AppSecret 不含空格，最多 200 个字符"), "secret")),
        };
        let secret = secret.ok_or_else(|| invalid(tr!("请填写 AppSecret"), "secret"))?;
        Ok(Bot { app_id, secret, share })
    }

    fn shown(self) -> Bot {
        Bot { secret: String::new(), ..self }
    }
}

/// Unbinds every user's QQ, which is the bot's own; their QQ reminders off.
fn unbind_all(c: &Connection) -> rusqlite::Result<()> {
    c.execute("UPDATE users SET qq = NULL WHERE qq IS NOT NULL", [])?;
    c.execute("UPDATE channels SET enabled = 0 WHERE kind = 'qq'", [])?;
    Ok(())
}

/// The bot QQ reminders come from, without its secret; none until it is set.
pub async fn get_bot(State(st): State<AppState>, auth: Auth) -> Result<Json<Option<Bot>>, ApiError> {
    admin(&auth)?;
    Ok(Json(st.db.call(|c| Ok(kept(c)?)).await?.map(Bot::shown)))
}

/// Sends by `bot` from now on; QQ bound to another bot before unbound.
pub async fn put_bot(State(st): State<AppState>, auth: Auth, Json(bot): Json<Bot>) -> Result<Json<Bot>, ApiError> {
    admin(&auth)?;
    let qq = st.qq.clone();
    // In one turn of the database, so that what sends is what was saved last.
    let bot = st
        .db
        .call(move |c| {
            let tx = c.transaction()?;
            let bot = bot.checked(&tx)?;
            if kept(&tx)?.is_none_or(|k| k.app_id != bot.app_id) {
                unbind_all(&tx)?;
            }
            tx.execute("UPDATE server_settings SET qq = ?1", [serde_json::to_string(&bot).expect("plain data")])?;
            tx.commit()?;
            qq.set(Some(bot.clone()));
            Ok(bot)
        })
        .await?;
    Ok(Json(bot.shown()))
}

/// Sends by no bot from now on, every QQ unbound.
pub async fn delete_bot(State(st): State<AppState>, auth: Auth) -> Result<StatusCode, ApiError> {
    admin(&auth)?;
    let qq = st.qq.clone();
    st.db
        .call(move |c| {
            let tx = c.transaction()?;
            tx.execute("UPDATE server_settings SET qq = NULL", [])?;
            unbind_all(&tx)?;
            tx.commit()?;
            qq.set(None);
            Ok(())
        })
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Asks QQ for a token and the gateway's address as `bot`, not kept: what failed, as QQ answered it.
pub async fn test_bot(State(st): State<AppState>, auth: Auth, Json(bot): Json<Bot>) -> Result<StatusCode, ApiError> {
    admin(&auth)?;
    let bot = st.db.call(move |c| bot.checked(c)).await?;
    let live = Live { bot, token: Mutex::new(None) };
    let st2 = st.clone();
    crate::spawn_blocking(move || st2.qq.call(&http(&st2), &live, "/gateway/bot", None, st2.clock.now()))
        .await
        .expect("asking panicked")
        .map_err(|why| ApiError::upstream(tr!("连接失败：{{why}}", why = why.told)))?;
    Ok(StatusCode::NO_CONTENT)
}
