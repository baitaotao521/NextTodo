//! Email reminders (docs/design/push.md): the mailbox they come from, which the administrator sets, and
//! the user's address verified with a code.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock};
use std::time::Duration;

use anyhow::{Context, bail};
use axum::extract::State;
use axum::http::StatusCode;
use lettre::message::{Mailbox, header::ContentType};
use lettre::transport::smtp::authentication::Credentials;
use lettre::transport::smtp::client::Tls;
use lettre::{Address, AsyncFileTransport, AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};
use nexttodo_core::tr;
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::auth::{self, Auth, User};
use crate::error::{ApiError, Json};
use crate::{AppState, channels};

const MINUTE: i64 = 60_000;
const DAY: i64 = 24 * 60 * MINUTE;
/// How long a code to verify an address with holds.
const CODE_HOLDS: i64 = 10 * MINUTE;
/// How often a code may be entered wrong before it no longer holds.
const CODE_TRIES: u8 = 5;
/// How many codes a user may be sent in a day.
const CODES_A_DAY: usize = 10;

/// The mailbox reminders go out from, as its administrator sets it (docs/design/push.md#发信邮箱).
#[derive(Serialize, Deserialize, TS, Clone)]
#[serde(deny_unknown_fields)]
#[ts(export, rename = "SmtpSettings")]
pub struct Smtp {
    /// The mail server, such as `smtp.qq.com`.
    pub host: String,
    /// 465, encrypted as it connects; any other, with STARTTLS.
    pub port: u16,
    /// Empty to send without signing in.
    pub username: String,
    /// Never given back: empty there, and when saving, kept as it was.
    pub password: String,
    /// The address it comes from; none for the username.
    #[ts(optional)]
    pub from: Option<String>,
    /// The name it comes from.
    pub name: String,
}

impl Smtp {
    /// As the environment `var` gave it before the app could set it (docs/deploy.md); none without a
    /// mail server.
    pub fn from_env(var: impl Fn(&str) -> Option<String>) -> anyhow::Result<Option<Smtp>> {
        let Some(host) = var("NEXTTODO_SMTP_HOST") else { return Ok(None) };
        let port = var("NEXTTODO_SMTP_PORT").map(|p| p.parse()).transpose().with_context(|| tr!("NEXTTODO_SMTP_PORT 须为端口号"))?;
        let (username, password) = (var("NEXTTODO_SMTP_USERNAME").unwrap_or_default(), var("NEXTTODO_SMTP_PASSWORD").unwrap_or_default());
        if username.is_empty() != password.is_empty() {
            bail!(tr!("NEXTTODO_SMTP_USERNAME 和 NEXTTODO_SMTP_PASSWORD 须同时设置"));
        }
        let smtp = Smtp { host, port: port.unwrap_or(465), username, password, from: var("NEXTTODO_MAIL_FROM"), name: "NextTodo".into() };
        smtp.sender(None)?;
        Ok(Some(smtp))
    }

    /// What sends from it; into the files of `dir` instead, where one is given.
    fn sender(&self, dir: Option<&Path>) -> Result<Sender, ApiError> {
        let wrong = |message: String, field: &str| ApiError::invalid(message, Some(field.into()));
        let from = self.from.as_deref().filter(|f| !f.trim().is_empty()).unwrap_or(&self.username).trim();
        if from.is_empty() {
            return Err(wrong(tr!("请填写发件地址"), "from"));
        }
        let from: Address = from.parse().map_err(|_| wrong(tr!("发件地址 {{from}} 格式错误", from = from), "from"))?;
        let name = self.name.trim();
        if name.is_empty() || name.chars().count() > 64 {
            return Err(wrong(tr!("发件人名称须为 1–64 个字符"), "name"));
        }
        let host = self.host.trim();
        if !host_name(host) {
            return Err(wrong(tr!("发信服务器地址格式错误"), "host"));
        }
        let transport = match dir {
            Some(dir) => Transport::Dir(AsyncFileTransport::new(dir)),
            None => {
                let tls = crate::tls::lettre(host).map_err(|_| wrong(tr!("发信服务器地址格式错误"), "host"))?;
                let smtp = AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous(host).port(self.port);
                // SMTPS on 465, STARTTLS elsewhere, as `relay` and `starttls_relay` do.
                let smtp = smtp.tls(if self.port == 465 { Tls::Wrapper(tls) } else { Tls::Required(tls) });
                let smtp = match self.username.trim() {
                    "" => smtp,
                    username => smtp.credentials(Credentials::new(username.into(), self.password.clone())),
                };
                Transport::Smtp(smtp.timeout(Some(Duration::from_secs(20))).build())
            }
        };
        Ok(Sender { from: Mailbox::new(Some(name.into()), from), transport })
    }
}

/// Where email goes out from: the mailbox set, should there be one, and the codes asked for.
pub struct Mail {
    sender: RwLock<Option<Arc<Sender>>>,
    /// For development: each message a file in it, not sent (`NEXTTODO_MAIL_DIR`).
    dir: Option<PathBuf>,
    /// By user, the codes sent to verify an address with.
    asked: Mutex<HashMap<String, Asked>>,
    /// The users and time zones logged as unknown here, once each: a device may give one the database
    /// here doesn't have.
    unknown: Mutex<HashSet<(String, String)>>,
}

struct Sender {
    from: Mailbox,
    transport: Transport,
}

enum Transport {
    Smtp(AsyncSmtpTransport<Tokio1Executor>),
    Dir(AsyncFileTransport<Tokio1Executor>),
}

#[derive(Default)]
struct Asked {
    /// When codes were sent in the last day, the latest last.
    sent: Vec<i64>,
    code: Option<Code>,
}

struct Code {
    address: Address,
    digits: String,
    until: i64,
    tries: u8,
}

impl Mail {
    /// Sending from the mailbox `smtp`, as kept; into the files of `dir` instead, for development, from
    /// there whatever is kept.
    pub fn new(smtp: Option<Smtp>, dir: Option<PathBuf>) -> anyhow::Result<Mail> {
        let sender = match (&dir, smtp) {
            (Some(dir), smtp) => {
                std::fs::create_dir_all(dir)?;
                let smtp = smtp.unwrap_or_else(|| Smtp {
                    host: "localhost".into(),
                    port: 465,
                    username: String::new(),
                    password: String::new(),
                    from: Some("nexttodo@localhost".into()),
                    name: "NextTodo".into(),
                });
                Some(Arc::new(smtp.sender(Some(dir))?))
            }
            // Kept by the app, it was good then.
            (None, Some(smtp)) => Some(Arc::new(smtp.sender(None)?)),
            (None, None) => None,
        };
        Ok(Mail { sender: RwLock::new(sender), dir, asked: Mutex::default(), unknown: Mutex::default() })
    }

    /// Whether a mailbox is set to send from.
    /// Whether `zone` of `user` is told unknown for the first time here.
    pub(crate) fn first_unknown(&self, user: &str, zone: &str) -> bool {
        self.unknown.lock().expect("not poisoned").insert((user.to_owned(), zone.to_owned()))
    }

    pub fn sends(&self) -> bool {
        self.sender.read().expect("not poisoned").is_some()
    }

    fn sender(&self) -> Option<Arc<Sender>> {
        self.sender.read().expect("not poisoned").clone()
    }

    /// Sends `body` to `to` under `subject`; on failure, why, to be logged.
    pub(crate) async fn send(&self, to: Address, subject: &str, body: String) -> Result<(), String> {
        let sender = self.sender().ok_or("no mailbox")?;
        send(&sender, to, subject, body).await.map_err(|why| why.logged)
    }
}

/// Why a message was not sent.
struct Unsent {
    /// All of it, for the administrator trying the mailbox out.
    told: String,
    /// For the log: of what the mail server answered, the code alone, as what it said may have the address.
    logged: String,
}

/// Whether `host` is a domain name, written with the root's dot at the end or not, or an IP address, as
/// a mail server's is given: not a URL.
fn host_name(host: &str) -> bool {
    let label = |l: &str| {
        (1..=63).contains(&l.len()) && !l.starts_with('-') && !l.ends_with('-') && l.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    };
    let name = host.strip_suffix('.').unwrap_or(host);
    host.parse::<std::net::IpAddr>().is_ok() || (name.len() <= 253 && name.split('.').all(label))
}

/// Sends `body` from `sender` to `to` under `subject`.
async fn send(sender: &Sender, to: Address, subject: &str, body: String) -> Result<(), Unsent> {
    let message = Message::builder()
        .message_id(Some(format!("<{}@{}>", Uuid::now_v7(), sender.from.email.domain())))
        .from(sender.from.clone())
        .to(Mailbox::new(None, to))
        .subject(subject)
        .header(ContentType::TEXT_PLAIN)
        .body(body)
        .expect("a sender and a recipient");
    match &sender.transport {
        Transport::Smtp(smtp) => smtp.send(message).await.map(drop).map_err(|e| Unsent {
            told: e.to_string(),
            logged: e.status().map_or_else(|| e.to_string(), |code| format!("the mail server answered {code}")),
        }),
        Transport::Dir(dir) => dir.send(message).await.map(drop).map_err(|e| Unsent { told: e.to_string(), logged: e.to_string() }),
    }
}

impl AppState {
    pub fn with_mail(self, mail: Mail) -> Self {
        AppState { mail: Some(Arc::new(mail)), ..self }
    }

    /// Sending to QQ through `qq`, a platform for tests say.
    pub fn with_qq(self, qq: crate::qq::Qq) -> Self {
        AppState { qq: Arc::new(qq), ..self }
    }
}

pub(crate) fn mail(st: &AppState) -> Result<&Mail, ApiError> {
    st.mail.as_deref().filter(|m| m.sends()).ok_or_else(|| ApiError::not_found(tr!("服务器未配置发信邮箱")))
}

/// The mailbox kept, with its password.
pub fn kept(c: &Connection) -> rusqlite::Result<Option<Smtp>> {
    let smtp: Option<String> = c.query_row("SELECT smtp FROM server_settings", [], |r| r.get(0))?;
    Ok(smtp.map(|s| serde_json::from_str(&s).expect("written by `put_mailbox`")))
}

/// The administrator's, on a server that can send email: none other may see or change the mailbox.
fn admin(st: &AppState, auth: &Auth) -> Result<Arc<Mail>, ApiError> {
    auth.require_device()?;
    if !auth.is_admin {
        return Err(ApiError::forbidden(tr!("仅管理员可修改服务器的设置")));
    }
    st.mail.clone().ok_or_else(|| ApiError::not_found(tr!("这台服务器无法发送邮件")))
}

/// The mailbox reminders go out from, without its password; none until it is set.
pub async fn get_mailbox(State(st): State<AppState>, auth: Auth) -> Result<Json<Option<Smtp>>, ApiError> {
    admin(&st, &auth)?;
    let smtp = st.db.call(|c| Ok(kept(c)?)).await?;
    Ok(Json(smtp.map(|s| Smtp { password: String::new(), ..s })))
}

/// `smtp` with the password kept, where it gives none.
fn with_password(c: &Connection, smtp: Smtp) -> Result<Smtp, ApiError> {
    if !smtp.password.is_empty() || smtp.username.trim().is_empty() {
        return Ok(smtp);
    }
    let kept = kept(c)?.filter(|k| k.username == smtp.username);
    let password = kept.map(|k| k.password).ok_or_else(|| ApiError::invalid(tr!("请填写密码"), Some("password".into())))?;
    Ok(Smtp { password, ..smtp })
}

/// Sends from `smtp` from now on.
pub async fn put_mailbox(State(st): State<AppState>, auth: Auth, Json(smtp): Json<Smtp>) -> Result<Json<Smtp>, ApiError> {
    let mail = admin(&st, &auth)?;
    // In one turn of the database, so that the password kept is the one saved last, and what sends is
    // what was saved.
    let smtp = st
        .db
        .call(move |c| {
            let smtp = with_password(c, smtp)?;
            let sender = Arc::new(smtp.sender(mail.dir.as_deref())?);
            c.execute("UPDATE server_settings SET smtp = ?1", [serde_json::to_string(&smtp).expect("plain data")])?;
            *mail.sender.write().expect("not poisoned") = Some(sender);
            Ok(smtp)
        })
        .await?;
    Ok(Json(Smtp { password: String::new(), ..smtp }))
}

/// Sends no email from now on: reminders, and codes to verify addresses.
pub async fn delete_mailbox(State(st): State<AppState>, auth: Auth) -> Result<StatusCode, ApiError> {
    let mail = admin(&st, &auth)?;
    st.db
        .call(move |c| {
            c.execute("UPDATE server_settings SET smtp = NULL", [])?;
            *mail.sender.write().expect("not poisoned") = None;
            Ok(())
        })
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Serialize, TS)]
#[ts(export)]
pub struct MailboxTested {
    /// Where the message went: the administrator's address, or else the mailbox's own.
    to: String,
}

/// Sends a message from `smtp`, not kept, to the administrator's verified address, or else to itself;
/// what failed, as the mail server answered it.
pub async fn test_mailbox(State(st): State<AppState>, auth: Auth, Json(smtp): Json<Smtp>) -> Result<Json<MailboxTested>, ApiError> {
    let mail = admin(&st, &auth)?;
    let smtp = st.db.call(move |c| with_password(c, smtp)).await?;
    let sender = smtp.sender(mail.dir.as_deref())?;
    let user = auth.user_id.clone();
    let own: Option<String> = st.db.call(move |c| Ok(c.query_row("SELECT email FROM users WHERE id = ?1", [user], |r| r.get(0))?)).await?;
    let to = own.and_then(|a| a.parse().ok()).unwrap_or_else(|| sender.from.email.clone());
    let body = tr!("这是一封测试邮件。收到此邮件，说明 NextTodo 可从该邮箱发送邮件提醒。");
    send(&sender, to.clone(), &tr!("NextTodo 测试邮件"), body)
        .await
        .map_err(|why| ApiError::upstream(tr!("发送失败：{{why}}", why = why.told)))?;
    Ok(Json(MailboxTested { to: to.to_string() }))
}

#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct EmailAddress {
    address: String,
}

/// Sends a code to verify `address` with (docs/design/push.md#邮箱).
pub async fn send_code(State(st): State<AppState>, auth: Auth, Json(req): Json<EmailAddress>) -> Result<StatusCode, ApiError> {
    auth.require_device()?;
    let mail = mail(&st)?;
    let address: Address = req.address.trim().parse().map_err(|_| ApiError::invalid(tr!("邮箱地址格式错误"), Some("address".into())))?;
    let now = st.clock.now();
    {
        let mut asked = mail.asked.lock().expect("not poisoned");
        let sent = &mut asked.entry(auth.user_id.clone()).or_default().sent;
        sent.retain(|&at| at > now - DAY);
        if sent.last().is_some_and(|&at| at > now - MINUTE) {
            return Err(ApiError::too_many(tr!("发送过于频繁，请 1 分钟后重试")));
        }
        if sent.len() >= CODES_A_DAY {
            return Err(ApiError::too_many(tr!("今天发送验证码的次数已达上限，请明天重试")));
        }
        sent.push(now);
    }
    let digits = format!("{:06}", rand::random_range(0..1_000_000));
    let body = tr!("验证码：{{digits}}\n\n10 分钟内有效。如非本人在 NextTodo 中验证邮箱，请忽略此邮件。", digits = digits);
    if let Err(why) = mail.send(address.clone(), &tr!("NextTodo 验证码"), body).await {
        tracing::warn!(user = auth.user_id, why, "verification code not sent");
        return Err(ApiError::upstream(tr!("无法发送验证码，请检查邮箱地址，或联系管理员检查发信邮箱")));
    }
    let code = Code { address, digits, until: now + CODE_HOLDS, tries: 0 };
    mail.asked.lock().expect("not poisoned").entry(auth.user_id).or_default().code = Some(code);
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct EmailCode {
    code: String,
}

/// Takes the address the code was sent to as the user's, with email reminders on.
pub async fn verify(State(st): State<AppState>, auth: Auth, Json(req): Json<EmailCode>) -> Result<Json<User>, ApiError> {
    auth.require_device()?;
    let mail = mail(&st)?;
    let now = st.clock.now();
    let address = {
        let mut asked = mail.asked.lock().expect("not poisoned");
        let wrong = |message: String| ApiError::invalid(message, Some("code".into()));
        let asked = asked.entry(auth.user_id.clone()).or_default();
        let Some(code) = asked.code.as_mut().filter(|c| c.until > now) else {
            return Err(wrong(tr!("验证码已过期，请重新发送")));
        };
        if code.digits != req.code.trim() {
            code.tries += 1;
            if code.tries < CODE_TRIES {
                return Err(wrong(tr!("验证码错误")));
            }
            asked.code = None;
            return Err(wrong(tr!("验证码错误次数过多，请重新发送")));
        }
        asked.code.take().expect("checked").address
    };
    let user = auth.user_id;
    st.db
        .call(move |c| {
            let tx = c.transaction()?;
            tx.execute("UPDATE users SET email = ?1 WHERE id = ?2", params![address.to_string(), user])?;
            channels::turn_on(&tx, &user, channels::ChannelKind::Email)?;
            let user = auth::load_user(&tx, &user)?;
            tx.commit()?;
            Ok(user)
        })
        .await
        .map(Json)
}

/// Sends a test of the email reminders to the user's address (docs/design/push.md#设置页).
pub async fn test_reminder(st: &AppState, user: &str) -> Result<(), ApiError> {
    let mail = mail(st)?;
    let id = user.to_owned();
    let address: Option<String> =
        st.db.call(move |c| Ok(c.query_row("SELECT email FROM users WHERE id = ?1", [id], |r| r.get(0))?)).await?;
    let Some(address) = address else { return Err(ApiError::invalid(tr!("须先验证邮箱"), None)) };
    let body = tr!("提醒时，邮件将以此形式发送到该邮箱。\n\n可在 NextTodo 的“设置 → 提醒 → 邮件”中关闭。");
    if let Err(why) = mail.send(address.parse().expect("an address verified"), &tr!("NextTodo 测试邮件"), body).await {
        tracing::warn!(user, why, "test email not sent");
        return Err(ApiError::upstream(tr!("无法发送测试邮件，请联系管理员检查发信邮箱")));
    }
    Ok(())
}
