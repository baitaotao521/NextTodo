//! The ways a user's reminders also go out than to their devices, each with its settings: what is sent, of
//! which tasks, and when (docs/design/push.md#设置页). Only the user's own devices read and change them.

use std::sync::atomic::Ordering;

use axum::extract::{Path, State};
use nexttodo_core::board::Board;
use nexttodo_core::model::{FolderId, Tag, Task, TaskId, Time, nullable};
use nexttodo_core::tr;
use rusqlite::types::{FromSql, FromSqlError, FromSqlResult, ValueRef};
use rusqlite::{Connection, OptionalExtension, params};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::AppState;
use crate::auth::Auth;
use crate::error::{ApiError, Json};
use crate::hooks;

/// A way reminders go out.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum ChannelKind {
    Email,
    Qq,
    Feishu,
    Dingtalk,
    Wecom,
    Webhook,
}

impl ChannelKind {
    /// In the order they are listed.
    const ALL: [Self; 6] = [Self::Email, Self::Qq, Self::Feishu, Self::Dingtalk, Self::Wecom, Self::Webhook];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Email => "email",
            Self::Qq => "qq",
            Self::Feishu => "feishu",
            Self::Dingtalk => "dingtalk",
            Self::Wecom => "wecom",
            Self::Webhook => "webhook",
        }
    }

    /// Whether the server offers it: email where a mailbox is set, QQ where a bot is, the others anywhere.
    fn offered(self, st: &AppState) -> bool {
        match self {
            Self::Email => st.mails(),
            Self::Qq => st.qq.sends(),
            _ => true,
        }
    }
}

impl FromSql for ChannelKind {
    fn column_result(v: ValueRef<'_>) -> FromSqlResult<Self> {
        let kind = v.as_str()?;
        Self::ALL.into_iter().find(|k| k.as_str() == kind).ok_or_else(|| FromSqlError::Other(format!("no way {kind}").into()))
    }
}

/// Which tasks: those in any of `folders` and inside them, all of them when none is given; and of those,
/// the ones with any of `tags`, any when none is.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, rename = "ChannelFilter")]
pub struct Filter {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<FolderId>>", optional)]
    pub folders: Vec<FolderId>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<Tag>>", optional)]
    pub tags: Vec<Tag>,
}

impl Filter {
    /// Whether it lets `t` through: folders deleted, no longer shared or out of the folder tree count no more,
    /// all of them when none is left, as in the filters on devices (docs/design/tags.md#筛选).
    pub fn passes(&self, b: &Board, t: &Task) -> bool {
        let folders: Vec<FolderId> = self.folders.iter().copied().filter(|&f| b.in_tree(f)).collect();
        (folders.is_empty() || folders.iter().any(|&f| b.in_subtree(t.folder_id, Some(f))))
            && (self.tags.is_empty() || self.tags.iter().any(|g| t.tags.contains(g)))
    }
}

/// Hours the reminders wait through, to go out together as they end: from `from` up to `to`, over midnight
/// when `to` is earlier.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields, try_from = "Hours")]
#[ts(export)]
pub struct Quiet {
    pub from: Time,
    pub to: Time,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Hours {
    from: Time,
    to: Time,
}

impl TryFrom<Hours> for Quiet {
    type Error = String;

    fn try_from(Hours { from, to }: Hours) -> Result<Self, String> {
        if from == to { Err(tr!("开始和结束不能相同")) } else { Ok(Self { from, to }) }
    }
}

/// Where a way but email sends to (docs/design/push.md#群机器人和-webhook): a bot's or a Webhook's
/// address; the secret a bot's messages are signed with, a Webhook's own body; and where the devices reach
/// the server, for links to tasks.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, rename = "ChannelTarget")]
pub struct Target {
    pub url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub secret: Option<String>,
    /// JSON with `{{title}}` and the like where what they are goes; the default body when none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub body: Option<String>,
    pub origin: String,
}

impl Target {
    /// It tidied, should it be one for `kind`: a bot's address on its platform, a Webhook's over HTTPS
    /// unless the server may reach its own network (docs/design/push.md#群机器人和-webhook).
    fn checked(self, kind: ChannelKind, public_only: bool) -> Result<Self, ApiError> {
        let invalid = |message: String, field: &str| ApiError::invalid(message, Some(field.into()));
        let (prefixes, wrong): (&[&str], _) = match kind {
            ChannelKind::Email => return Err(invalid(tr!("邮件提醒发到验证过的邮箱"), "target")),
            ChannelKind::Qq => return Err(invalid(tr!("QQ 提醒发到绑定的 QQ"), "target")),
            ChannelKind::Feishu => (
                &["https://open.feishu.cn/open-apis/bot/v2/hook/", "https://open.larksuite.com/open-apis/bot/v2/hook/"],
                tr!("不是飞书机器人的 Webhook 地址"),
            ),
            ChannelKind::Dingtalk => (&["https://oapi.dingtalk.com/robot/send?access_token="], tr!("不是钉钉机器人的 Webhook 地址")),
            ChannelKind::Wecom => (&["https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key="], tr!("不是企业微信机器人的 Webhook 地址")),
            ChannelKind::Webhook if public_only => (&["https://"], tr!("地址须为 https:// 开头的网址")),
            ChannelKind::Webhook => (&["https://", "http://"], tr!("地址须为 http:// 或 https:// 开头的网址")),
        };
        let url = link(&self.url).filter(|url| prefixes.iter().any(|p| url.len() > p.len() && url.starts_with(p)));
        let url = url.ok_or_else(|| invalid(wrong, "url"))?;
        let origin = link(&self.origin).ok_or_else(|| invalid(tr!("网页版地址无效"), "origin"))?.trim_end_matches('/').to_owned();
        let given = |s: Option<String>| s.map(|s| s.trim().to_owned()).filter(|s| !s.is_empty());
        let body = given(self.body).filter(|_| kind == ChannelKind::Webhook);
        if body.as_deref().is_some_and(|b| !hooks::fills_as_json(b)) {
            return Err(invalid(tr!("请求体不是合法的 JSON"), "body"));
        }
        let secret = given(self.secret).filter(|_| matches!(kind, ChannelKind::Feishu | ChannelKind::Dingtalk));
        Ok(Self { url, secret, body, origin })
    }
}

/// `url` as browsers write it, should it be one to send a request to: http or https, a host, no user.
/// Read as they read it, with a name in Chinese as its ASCII form, it is one they read again the same.
pub(crate) fn link(url: &str) -> Option<String> {
    let url = url::Url::parse(url.trim()).ok()?;
    let to = matches!(url.scheme(), "https" | "http") && url.host().is_some() && url.username().is_empty() && url.password().is_none();
    to.then(|| url.into())
}

/// What a message by any way says (docs/design/push.md#发什么): email has the title and body, the others
/// the rest too.
pub(crate) struct Note {
    pub title: String,
    pub body: String,
    /// When the task is due or starts, and its folder: for one task's reminder, what it is of shown.
    pub time: Option<String>,
    pub folder: Option<String>,
    /// The task to link to; the next tasks when none.
    pub task: Option<TaskId>,
}

impl Note {
    /// One of no one task shown.
    pub fn new(title: String, body: String) -> Self {
        Note { title, body, time: None, folder: None, task: None }
    }
}

/// A way's settings; as they are before the user changes any, for one they never did.
#[derive(Clone, Debug, Serialize, TS)]
#[ts(export)]
pub struct Channel {
    pub kind: ChannelKind,
    pub enabled: bool,
    /// Each reminder as it comes.
    pub remind: bool,
    /// When the daily digest goes out; none for no digest.
    pub digest: Option<Time>,
    pub filter: Filter,
    /// Saying how many reminders there are, not what they are of.
    pub hide: bool,
    pub quiet: Option<Quiet>,
    /// Where it sends to, a way but email's, once the user has said.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub target: Option<Target>,
}

impl Channel {
    fn new(kind: ChannelKind) -> Self {
        Self { kind, enabled: false, remind: true, digest: None, filter: Filter::default(), hide: false, quiet: None, target: None }
    }
}

/// Changes to a way's settings, those given; `null` turns the digest or the quiet hours off.
#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct SetChannel {
    #[serde(default)]
    #[ts(optional)]
    enabled: Option<bool>,
    #[serde(default)]
    #[ts(optional)]
    remind: Option<bool>,
    #[serde(default, deserialize_with = "nullable")]
    #[ts(optional)]
    digest: Option<Option<Time>>,
    #[serde(default)]
    #[ts(optional)]
    filter: Option<Filter>,
    #[serde(default)]
    #[ts(optional)]
    hide: Option<bool>,
    #[serde(default, deserialize_with = "nullable")]
    #[ts(optional)]
    quiet: Option<Option<Quiet>>,
    #[serde(default)]
    #[ts(optional)]
    target: Option<Target>,
}

pub(crate) const COLUMNS: &str = "kind, enabled, remind, digest, filter, hide, quiet, target";

pub(crate) fn read(r: &rusqlite::Row) -> rusqlite::Result<Channel> {
    let digest: Option<String> = r.get(3)?;
    Ok(Channel {
        kind: r.get(0)?,
        enabled: r.get(1)?,
        remind: r.get(2)?,
        digest: digest.map(|t| Time::try_from(t).map_err(|e| unreadable(3, e.into()))).transpose()?,
        filter: json(r, 4)?.unwrap_or_default(),
        hide: r.get(5)?,
        quiet: json(r, 6)?,
        target: json(r, 7)?,
    })
}

/// Column `i` of `r`, JSON as `save` writes it.
fn json<T: DeserializeOwned>(r: &rusqlite::Row, i: usize) -> rusqlite::Result<Option<T>> {
    let text: Option<String> = r.get(i)?;
    text.map(|t| serde_json::from_str(&t).map_err(|e| unreadable(i, e.into()))).transpose()
}

fn unreadable(i: usize, e: Box<dyn std::error::Error + Send + Sync>) -> rusqlite::Error {
    rusqlite::Error::FromSqlConversionFailure(i, rusqlite::types::Type::Text, e)
}

/// The user's settings for `kind`.
pub fn load(c: &Connection, user: &str, kind: ChannelKind) -> rusqlite::Result<Channel> {
    let sql = format!("SELECT {COLUMNS} FROM channels WHERE user_id = ?1 AND kind = ?2");
    Ok(c.query_row(&sql, params![user, kind.as_str()], read).optional()?.unwrap_or_else(|| Channel::new(kind)))
}

fn save(c: &Connection, user: &str, ch: &Channel) -> rusqlite::Result<()> {
    let filter = (ch.filter != Filter::default()).then(|| serde_json::to_string(&ch.filter).expect("plain data"));
    let quiet = ch.quiet.as_ref().map(|q| serde_json::to_string(q).expect("plain data"));
    let target = ch.target.as_ref().map(|t| serde_json::to_string(t).expect("plain data"));
    c.execute(
        "INSERT INTO channels (user_id, kind, enabled, remind, digest, filter, hide, quiet, target) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT (user_id, kind) DO UPDATE SET enabled = ?3, remind = ?4, digest = ?5, filter = ?6, hide = ?7, quiet = ?8, target = ?9",
        params![user, ch.kind.as_str(), ch.enabled, ch.remind, ch.digest.as_ref().map(Time::as_str), filter, ch.hide, quiet, target],
    )?;
    Ok(())
}

/// Has the tags of the user's ways follow a rename, `rename` giving each filter's tags anew; undoing it,
/// they stay (docs/design/push.md#设置页).
pub(crate) fn retag(c: &Connection, user: &str, rename: impl Fn(&[Tag]) -> Vec<Tag>) -> rusqlite::Result<()> {
    let sql = format!("SELECT {COLUMNS} FROM channels WHERE user_id = ?1");
    let kept: Vec<Channel> = c.prepare_cached(&sql)?.query_map([user], read)?.collect::<rusqlite::Result<_>>()?;
    for mut ch in kept {
        let tags = rename(&ch.filter.tags);
        if tags != ch.filter.tags {
            ch.filter.tags = tags;
            save(c, user, &ch)?;
        }
    }
    Ok(())
}

/// Turns `kind` on, where it goes just set: an address verified, a QQ bound.
pub(crate) fn turn_on(c: &Connection, user: &str, kind: ChannelKind) -> rusqlite::Result<()> {
    let mut ch = load(c, user, kind)?;
    ch.enabled = true;
    save(c, user, &ch)
}

/// The settings of each way the server offers.
pub async fn list(State(st): State<AppState>, auth: Auth) -> Result<Json<Vec<Channel>>, ApiError> {
    auth.require_device()?;
    let kinds: Vec<ChannelKind> = ChannelKind::ALL.into_iter().filter(|k| k.offered(&st)).collect();
    st.db.call(move |c| Ok(kinds.into_iter().map(|k| load(c, &auth.user_id, k)).collect::<rusqlite::Result<_>>()?)).await.map(Json)
}

/// Changes the settings of `kind`: on only where the reminders have somewhere to go, an address verified
/// for email, a target given for the others.
pub async fn set(
    State(st): State<AppState>,
    auth: Auth,
    Path(kind): Path<ChannelKind>,
    Json(req): Json<SetChannel>,
) -> Result<Json<Channel>, ApiError> {
    auth.require_device()?;
    offered(&st, kind)?;
    let target = req.target.map(|t| t.checked(kind, st.public_only.load(Ordering::Relaxed))).transpose()?;
    st.db
        .call(move |c| {
            let tx = c.transaction()?;
            let mut ch = load(&tx, &auth.user_id, kind)?;
            ch.target = target.or(ch.target);
            if req.enabled == Some(true) && !ch.enabled {
                match kind {
                    ChannelKind::Email | ChannelKind::Qq => {
                        let sql = format!("SELECT {} IS NOT NULL FROM users WHERE id = ?1", kind.as_str());
                        if !tx.query_row(&sql, [&auth.user_id], |r| r.get::<_, bool>(0))? {
                            let first = if kind == ChannelKind::Email { tr!("须先验证邮箱") } else { tr!("须先绑定 QQ") };
                            return Err(ApiError::invalid(first, Some("enabled".into())));
                        }
                    }
                    _ if ch.target.is_none() => return Err(ApiError::invalid(tr!("须先填写地址"), Some("enabled".into()))),
                    _ => {}
                }
            }
            ch.enabled = req.enabled.unwrap_or(ch.enabled);
            ch.remind = req.remind.unwrap_or(ch.remind);
            ch.digest = req.digest.unwrap_or(ch.digest);
            ch.filter = req.filter.unwrap_or(ch.filter);
            ch.hide = req.hide.unwrap_or(ch.hide);
            ch.quiet = req.quiet.unwrap_or(ch.quiet);
            save(&tx, &auth.user_id, &ch)?;
            tx.commit()?;
            Ok(ch)
        })
        .await
        .map(Json)
}

/// Whether the server offers `kind`: 404 when not.
pub(crate) fn offered(st: &AppState, kind: ChannelKind) -> Result<(), ApiError> {
    match kind {
        _ if kind.offered(st) => Ok(()),
        ChannelKind::Qq => Err(crate::qq::not_set()),
        _ => Err(ApiError::not_found(tr!("服务器未配置发信邮箱"))),
    }
}
