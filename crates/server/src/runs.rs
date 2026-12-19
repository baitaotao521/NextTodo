//! Agents running the actions plugins give them, on a device of the user's with NextTodo open
//! (docs/design/plugins/agent.md). A device says over its sync connection which plugins' actions it
//! runs; a run goes to one of those, which runs them one at a time and answers each the same way. A run is
//! in `plugin_runs` while it waits for a device and from when it is handed over until it is answered, so the
//! changes made in it are told apart.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use nexttodo_core::model::{Action, PluginId, RunId};
use nexttodo_core::ops::Mutation;
use nexttodo_core::tr;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::sync::{mpsc, oneshot};
use ts_rs::TS;
use uuid::Uuid;

use crate::AppState;
use crate::drive::Maker;
use crate::error::ApiError;
use crate::mutate;
use crate::rt;
use crate::ws::ServerMessage;

/// How long an agent waits for a run's answer; a device gives a run as long.
pub const WAIT: Duration = Duration::from_secs(30);
/// How long a run waits for a device, or for its answer: one the device went with is forgotten then.
const KEPT_FOR: i64 = 7 * 24 * 60 * 60 * 1000;
/// The most a run's result may be, as JSON.
const MAX_RESULT: usize = 100 << 10;

/// Why a device did not run an action.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum RanCode {
    /// Its arguments are not as the action's `params` say.
    Invalid,
    /// The plugin threw.
    Failed,
    /// The plugin does not run here now.
    Unavailable,
}

#[derive(Clone, Debug, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct RanError {
    pub code: RanCode,
    pub message: String,
}

/// What became of a run.
pub enum Ran {
    Answered(Value),
    Queued,
}

type Say = mpsc::UnboundedSender<Result<ServerMessage, ApiError>>;
type Tell = oneshot::Sender<Result<Value, RanError>>;

/// The sync connections that run plugins' actions, and the agents waiting for runs' answers.
#[derive(Default)]
pub struct Runners {
    next: AtomicU64,
    seats: Mutex<Vec<Seated>>,
    waiting: Mutex<HashMap<RunId, Tell>>,
}

struct Seated {
    id: u64,
    user: String,
    plugins: BTreeSet<PluginId>,
    /// The runs handed to it and not answered yet, which only it answers.
    handed: HashSet<RunId>,
    say: Say,
}

/// A sync connection of a device of the user's, which may run plugins' actions; forgotten as it goes.
pub struct Seat {
    runners: Arc<Runners>,
    id: u64,
    user: String,
}

impl Drop for Seat {
    /// The runs it was handed are answered no more: their agents stop waiting.
    fn drop(&mut self) {
        let mut seats = self.runners.seats();
        let Some(at) = seats.iter().position(|s| s.id == self.id) else { return };
        let gone = seats.swap_remove(at);
        drop(seats);
        let mut waiting = self.runners.waiting();
        for id in gone.handed {
            waiting.remove(&id);
        }
    }
}

impl Runners {
    fn seats(&self) -> std::sync::MutexGuard<'_, Vec<Seated>> {
        self.seats.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn waiting(&self) -> std::sync::MutexGuard<'_, HashMap<RunId, Tell>> {
        self.waiting.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Seats a connection of `user`'s, which runs are said to through `say`.
    pub(crate) fn seat(self: &Arc<Self>, user: &str, say: Say) -> Seat {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        self.seats().push(Seated { id, user: user.to_owned(), plugins: BTreeSet::new(), handed: HashSet::new(), say });
        Seat { runners: self.clone(), id, user: user.to_owned() }
    }

    /// One of `user`'s connections that runs `plugin`'s actions: its seat, and how to tell it.
    fn pick(&self, user: &str, plugin: &PluginId) -> Option<(u64, Say)> {
        self.seats().iter().find(|s| s.user == user && s.plugins.contains(plugin)).map(|s| (s.id, s.say.clone()))
    }

    /// Runs `runs` are handed to seat `seat`: a seat gone meanwhile went with them, and their agents stop
    /// waiting.
    fn hand(&self, seat: u64, runs: &[RunId]) {
        match self.seats().iter_mut().find(|s| s.id == seat) {
            Some(s) => s.handed.extend(runs),
            None => self.waiting().retain(|id, _| !runs.contains(id)),
        }
    }
}

/// Seat `seat` now runs the actions of `plugins`: it gets the runs waiting for them.
pub(crate) async fn offered(st: &AppState, seat: &Seat, plugins: BTreeSet<PluginId>) -> Result<(), ApiError> {
    let Some(say) = st.runners.seats().iter_mut().find(|s| s.id == seat.id).map(|s| {
        s.plugins = plugins.clone();
        s.say.clone()
    }) else {
        return Ok(());
    };
    give(st, seat.id, say, &seat.user, plugins).await
}

/// What the device seated as `seat` answered run `id` with: the run is over, and its agent, if still waiting,
/// told.
pub(crate) async fn answered(st: &AppState, seat: &Seat, id: RunId, result: Value, error: Option<RanError>) -> Result<(), ApiError> {
    if !st.runners.seats().iter_mut().find(|s| s.id == seat.id).is_some_and(|s| s.handed.remove(&id)) {
        return Ok(());
    }
    st.db
        .call(move |c| {
            c.execute("DELETE FROM plugin_runs WHERE id = ?1", [id])?;
            Ok(())
        })
        .await?;
    let Some(tell) = st.runners.waiting().remove(&id) else { return Ok(()) };
    let answer = match error {
        Some(e) => Err(e),
        None if result.to_string().len() > MAX_RESULT => Err(RanError {
            code: RanCode::Failed,
            message: tr!("动作的结果超过 100 KB，它的改动可能已经生效：看改动记录确认后再试"),
        }),
        None => Ok(result),
    };
    // The agent may have stopped waiting.
    let _ = tell.send(answer);
    Ok(())
}

/// Hands seat `seat` `user`'s runs of `plugins` waiting for a device, telling it through `say`.
async fn give(st: &AppState, seat: u64, say: Say, user: &str, plugins: BTreeSet<PluginId>) -> Result<(), ApiError> {
    let (user, now) = (user.to_owned(), st.clock.now());
    let runs = st.db.call(move |c| Ok(take(c, &user, &plugins, now)?)).await?;
    st.runners.hand(seat, &runs.iter().map(|(id, _)| *id).collect::<Vec<_>>());
    for (_, run) in runs {
        // The connection may have closed meanwhile, its runs gone with it.
        let _ = say.send(Ok(run));
    }
    Ok(())
}

/// The runs of `user`'s `plugins` waiting for a device, handed out now.
fn take(c: &Connection, user: &str, plugins: &BTreeSet<PluginId>, now: i64) -> rusqlite::Result<Vec<(RunId, ServerMessage)>> {
    clean(c, now)?;
    let mut runs = Vec::new();
    for plugin in plugins {
        let mut stmt = c.prepare_cached(
            "UPDATE plugin_runs SET sent_at = ?3 WHERE owner_id = ?1 AND plugin_id = ?2 AND sent_at IS NULL
             RETURNING id, action, args, agent",
        )?;
        let handed = stmt.query_map(params![user, plugin, now], |r| {
            let (id, args): (RunId, String) = (r.get(0)?, r.get(2)?);
            let args = serde_json::from_str(&args).expect("kept as JSON");
            Ok((id, ServerMessage::Run { id, plugin: plugin.clone(), action: r.get(1)?, args, agent: r.get(3)? }))
        })?;
        runs.extend(handed.collect::<Result<Vec<_>, _>>()?);
    }
    runs.sort_by_key(|(id, _)| *id);
    Ok(runs)
}

/// Forgets the runs that waited too long for a device or for their answer.
fn clean(c: &Connection, now: i64) -> rusqlite::Result<()> {
    c.execute("DELETE FROM plugin_runs WHERE coalesce(sent_at, created_at) < ?1", [now - KEPT_FOR])?;
    Ok(())
}

/// Runs `action` of `plugin`'s with `args` for `user`, as `agent` asks: on a device that runs it, waiting
/// `WAIT` for its answer; queued, should none run it now and the action wait.
pub(crate) async fn run(
    st: &AppState,
    user: &str,
    plugin: &PluginId,
    action: &Action,
    args: Value,
    agent: Option<String>,
) -> Result<Ran, ApiError> {
    let (id, now) = (RunId(Uuid::now_v7()), st.clock.now());
    // A device picked and the run kept in one go: one saying meanwhile what it runs takes it after, as it does
    // those waiting for a device. One that can't wait is kept only as it goes to a device.
    let (runners, queue) = (st.runners.clone(), action.queue);
    let row = (id, user.to_owned(), plugin.clone(), action.id.clone(), args.to_string(), agent.clone());
    let picked = st
        .db
        .call(move |c| {
            clean(c, now)?;
            let (id, user, plugin, action, args, agent) = row;
            let picked = runners.pick(&user, &plugin);
            if picked.is_some() || queue {
                c.execute(
                    "INSERT INTO plugin_runs (id, owner_id, plugin_id, action, args, agent, created_at, sent_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                    params![id, user, plugin, action, args, agent, now, picked.is_some().then_some(now)],
                )?;
            }
            Ok(picked)
        })
        .await?;
    let Some((seat, say)) = picked else {
        return match action.queue {
            true => Ok(Ran::Queued),
            false => Err(ApiError::unavailable(tr!("没有能运行这个插件的设备：请在一台启用着它的设备上打开 NextTodo，解锁后再试"))),
        };
    };
    let (tell, answer) = oneshot::channel();
    st.runners.waiting().insert(id, tell);
    st.runners.hand(seat, &[id]);
    // The connection may have closed meanwhile, the run gone with it.
    let _ = say.send(Ok(ServerMessage::Run { id, plugin: plugin.clone(), action: action.id.clone(), args, agent }));
    let answer = rt::timeout(WAIT, answer).await;
    st.runners.waiting().remove(&id);
    match answer {
        Ok(Ok(Ok(result))) => Ok(Ran::Answered(result)),
        Ok(Ok(Err(e))) => Err(match e.code {
            RanCode::Invalid => ApiError::invalid(e.message, Some("args".into())),
            RanCode::Failed => ApiError::upstream(tr!("插件出错：{{message}}", message = e.message)),
            RanCode::Unavailable => ApiError::unavailable(e.message),
        }),
        Ok(Err(_)) => Err(ApiError::unavailable(tr!("运行动作的设备断开了连接，动作可能已做了一部分：看改动记录确认后再试"))),
        Err(_) => Err(ApiError::upstream(tr!("插件没有在 30 秒内回答，动作可能已经或稍后生效：看改动记录确认后再试"))),
    }
}

/// The agent of the run mutation `m` of `maker`'s was made in, found as it comes: through a drive it is
/// made later, when the run may be over. One made before is answered as it was, by the sync task.
pub(crate) async fn agent_for(st: &AppState, maker: &Maker, m: &Mutation) -> Result<Option<String>, ApiError> {
    let (Some(plugin), Some(run)) = (m.plugin.clone(), m.run) else { return Ok(None) };
    let (maker, id) = (maker.clone(), m.id);
    st.db
        .call(move |c| match mutate::earlier(c, &maker.actor(), id)? {
            Some(_) => Ok(None),
            None => agent_of(c, &maker.user, &plugin, run),
        })
        .await
}

/// The agent whose run `run` of `plugin`'s changes made in it are for: a run of `user`'s handed to a device
/// and not answered yet.
pub(crate) fn agent_of(c: &Connection, user: &str, plugin: &PluginId, run: RunId) -> Result<Option<String>, ApiError> {
    let found: Option<Option<String>> = c
        .query_row(
            "SELECT agent FROM plugin_runs WHERE id = ?1 AND owner_id = ?2 AND plugin_id = ?3 AND sent_at IS NOT NULL",
            params![run, user, plugin],
            |r| r.get(0),
        )
        .optional()?;
    found.ok_or_else(|| ApiError::conflict(tr!("这次动作的运行已经结束")))
}
