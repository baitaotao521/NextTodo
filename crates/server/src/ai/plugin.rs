//! Plugins asking the user's model (docs/design/plugins/runtime.md#调用-ai): through the server, as AI
//! organizing does, with the config the user has in use, which the plugin never sees.

use std::sync::{Arc, PoisonError};

use axum::extract::State;
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use nexttodo_core::model::{Permission, PluginId};
use nexttodo_core::tr;
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;

use super::llm::{Config, Picture, Prompt, Role, Said, Thinking};
use super::organize::{unthought, unwrap};
use super::settings::{checked, kept, unopened};
use super::usage::{self, Kind};
use super::{Ai, TIMEOUT, timed, unusable};
use crate::AppState;
use crate::attachments::{IMAGE_TYPES, MAX_IMAGE_SIZE};
use crate::auth::Auth;
use crate::error::{ApiError, Json};
use crate::rt::Instant;
use crate::store;

/// The most images a call takes, and their size together.
const IMAGES: usize = 10;
const IMAGES_SIZE: usize = 20 * 1024 * 1024;
/// The most characters a call takes, of the instructions and messages together.
const CHARS: usize = 200_000;
/// What a call's body may be: its images in base64, and its text.
pub const MAX_BODY: usize = 28 * 1024 * 1024;
/// How many calls a plugin makes at most in an hour, and in a day.
const HOURLY: i64 = 60;
const DAILY: i64 = 300;
const HOUR_MS: i64 = 3_600_000;
const DAY_MS: i64 = 86_400_000;

/// What a plugin asks. The device asking hands over the config it keeps to itself, for this call
/// only; without one, the server's in use is.
#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, rename = "AiAsk")]
pub struct Ask {
    pub plugin: PluginId,
    pub system: String,
    /// The chat so far, the user's last.
    pub messages: Vec<Said>,
    /// Sent with the last message.
    pub images: Vec<Image>,
    pub json: bool,
    /// Instead of the config's.
    pub thinking: Option<Thinking>,
    pub config: Option<Config>,
}

#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, rename = "AiImage")]
pub struct Image {
    #[serde(rename = "type")]
    pub media_type: String,
    /// In base64.
    pub data: String,
}

#[derive(Serialize, TS)]
#[ts(export, rename = "AiAnswer")]
pub struct Answer {
    text: String,
    /// What the text says, when JSON was asked for and the text is that.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "unknown")]
    json: Option<Value>,
    /// The tokens it took, when the API says.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    usage: Option<Tokens>,
}

#[derive(Serialize, TS)]
#[ts(export, rename = "AiTokens")]
pub struct Tokens {
    input: i64,
    output: i64,
}

/// A plugin's call under way, over when dropped: one at a time for each plugin of each user.
struct Asking {
    ai: Arc<Ai>,
    who: (String, PluginId),
}

impl Ai {
    fn ask(self: &Arc<Self>, who: (String, PluginId)) -> Option<Asking> {
        let mut asking = self.asking.lock().unwrap_or_else(PoisonError::into_inner);
        asking.insert(who.clone()).then(|| Asking { ai: self.clone(), who })
    }
}

impl Drop for Asking {
    fn drop(&mut self) {
        self.ai.asking.lock().unwrap_or_else(PoisonError::into_inner).remove(&self.who);
    }
}

impl Ask {
    /// The chat to have, once its text and images are as they may be.
    fn prompt(self) -> Result<Prompt, ApiError> {
        let mut earlier = self.messages;
        let Some(Said { role: Role::User, content: user }) = earlier.pop() else {
            return Err(ApiError::invalid(tr!("messages 的最后一条须是 user 说的"), Some("messages".into())));
        };
        let chars = self.system.chars().count() + user.chars().count() + earlier.iter().map(|s| s.content.chars().count()).sum::<usize>();
        if chars > CHARS {
            return Err(ApiError::invalid(tr!("提示词和消息合起来最多 {{count}} 字", count = CHARS), Some("messages".into())));
        }
        if self.images.len() > IMAGES {
            return Err(ApiError::invalid(tr!("图片最多 {{count}} 张", count = IMAGES), Some("images".into())));
        }
        let mut size = 0;
        let mut pictures = Vec::new();
        for image in self.images {
            let bytes = STANDARD.decode(&image.data).map_err(|_| ApiError::invalid(tr!("图片须是 base64"), Some("images".into())))?.len();
            if !IMAGE_TYPES.contains(&image.media_type.as_str()) || bytes > MAX_IMAGE_SIZE as usize {
                return Err(ApiError::invalid(tr!("图片须是 PNG、JPEG、WebP 或 GIF，单张不超过 5 MB"), Some("images".into())));
            }
            size += bytes;
            pictures.push(Picture { caption: String::new(), url: format!("data:{};base64,{}", image.media_type, image.data) });
        }
        if size > IMAGES_SIZE {
            return Err(ApiError::invalid(tr!("图片合起来不超过 20 MB"), Some("images".into())));
        }
        Ok(Prompt { system: self.system, earlier, user, pictures })
    }
}

/// Whether `owner` installed plugin `id` and agreed to it using AI.
fn allowed(c: &Connection, owner: &str, id: &PluginId) -> Result<(), ApiError> {
    let package = store::load_plugin(c, owner, id)?.and_then(|p| p.package);
    if package.is_some_and(|k| !k.unconfirmed && k.manifest.permissions.contains(&Permission::Ai)) {
        Ok(())
    } else {
        Err(ApiError::forbidden(tr!("插件未获准使用 AI")))
    }
}

/// Refuses a call of `owner`'s plugin `id` over the most it makes in an hour or a day, saying when it
/// may call again.
fn within_limits(c: &Connection, owner: &str, id: &PluginId, now: i64) -> Result<(), ApiError> {
    for (most, span) in [(HOURLY, HOUR_MS), (DAILY, DAY_MS)] {
        let (calls, first): (i64, Option<i64>) = c.query_row(
            "SELECT count(*), min(at) FROM ai_usage WHERE user_id = ?1 AND kind = 'plugin' AND plugin = ?2 AND at > ?3",
            params![owner, id, now - span],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        if let (true, Some(first)) = (calls >= most, first) {
            let minutes = (first + span - now + 59_999) / 60_000;
            return Err(ApiError::too_many(tr!("插件调用 AI 太频繁，请 {{count}} 分钟后再试", count = minutes)));
        }
    }
    Ok(())
}

/// A plugin asks the user's model, from a device signed in: an agent's token can't, to use the model
/// past what plugins may.
pub async fn complete(State(st): State<AppState>, auth: Auth, Json(mut ask): Json<Ask>) -> Result<Json<Answer>, ApiError> {
    auth.require_device()?;
    let (owner, plugin, thinking, json) = (auth.user_id, ask.plugin.clone(), ask.thinking, ask.json);
    // Before the images are read: asking again meanwhile is turned down at once.
    let asking = st.ai.ask((owner.clone(), plugin.clone())).ok_or_else(|| ApiError::too_many(tr!("插件上一次调用 AI 还没有回答")))?;
    let given = ask.config.take().map(checked).transpose()?;
    let prompt = ask.prompt()?;
    let now = st.clock.now();
    let read = {
        let (owner, plugin, server) = (owner.clone(), plugin.clone(), given.is_none());
        st.db
            .call(move |c| {
                allowed(c, &owner, &plugin)?;
                within_limits(c, &owner, &plugin, now)?;
                Ok(if server { kept(c, &owner)? } else { None })
            })
            .await?
    };
    let mut config = match (given, read) {
        (Some(config), _) => config,
        (None, Some(kept)) => {
            let key = kept.key(st.ai.secret.as_ref(), &owner).ok_or_else(|| ApiError::unavailable(unopened()))?;
            kept.config(key)
        }
        (None, None) => return Err(ApiError::unavailable(tr!("还没有配置 AI 模型，请在设置的“AI 整理”中配置"))),
    };
    if !prompt.pictures.is_empty() && !config.vision {
        return Err(ApiError::conflict(tr!("正在用的模型配置没有打开“识别图片”")));
    }
    config.thinking = thinking.unwrap_or(config.thinking);
    // A task of its own, holding the plugin's turn: should the device stop waiting, the call still ends
    // and counts.
    crate::spawn(async move {
        let _asking = asking;
        call(&st, owner, plugin, config, prompt, json).await
    })
    .await
    .expect("the call panicked")
}

/// Calls the model for `owner`'s plugin `plugin`, within `TIMEOUT` of waiting for a slot, and keeps
/// what it took.
async fn call(
    st: &AppState,
    owner: String,
    plugin: PluginId,
    config: Config,
    prompt: Prompt,
    json: bool,
) -> Result<Json<Answer>, ApiError> {
    // Waiting for a slot counts: the device stops waiting for the answer after as long.
    let deadline = Instant::now() + TIMEOUT;
    let Ok(slot) = crate::rt::timeout_at(deadline, st.ai.slots.acquire()).await else {
        return Err(ApiError::unavailable(tr!("服务器正忙，请稍后重试")));
    };
    let _slot = slot.expect("the semaphore stays open");
    if Instant::now() >= deadline {
        return Err(ApiError::unavailable(tr!("服务器正忙，请稍后重试")));
    }
    let (at, model) = (st.clock.now(), config.model.clone());
    let (answer, took) = timed(st.ai.api.chat(config, prompt, json, deadline.saturating_duration_since(Instant::now()))).await;
    let (spent, outcome) = match answer {
        Ok(r) => {
            let parsed = json.then(|| serde_json::from_str(unwrap(&r.text)).ok()).flatten();
            let error = (json && parsed.is_none()).then(unusable);
            let usage = r.spent.usage.map(|u| Tokens { input: u.input, output: u.output });
            (r.spent, Ok((Answer { text: unthought(&r.text).to_owned(), json: parsed, usage }, error)))
        }
        Err(f) => (f.spent, Err((f.status, f.message))),
    };
    let error = match &outcome {
        Ok((_, error)) => error.clone(),
        Err((_, message)) => Some(message.clone()),
    };
    tracing::info!(plugin = plugin.as_str(), failed = error.is_some(), ms = took.as_millis(), "plugin ai");
    let call = usage::Call { at, kind: Kind::Plugin, plugin: Some(plugin), model, spent, took, error };
    // A failure to keep it is logged as it is made: the model has answered.
    let now = st.clock.now();
    let _ = st.db.call(move |c| Ok(usage::record(c, &owner, &call, now)?)).await;
    // What the API said may say where it is, which the plugin is not told: the user reads it in the usage.
    outcome.map(|(answer, _)| Json(answer)).map_err(|(status, _)| {
        ApiError::upstream(match status {
            Some(status) => tr!("模型接口出错（HTTP {{status}}），原因见 AI 整理的调用记录", status = status),
            None => tr!("模型调用失败，原因见 AI 整理的调用记录"),
        })
    })
}
