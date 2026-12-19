//! AI organizing: jobs turned into tasks in the background, or into suggestions for a folder's
//! tasks, with each user's own model. See `docs/ai.md`.

pub mod chat;
pub mod llm;
pub mod notes;
pub mod organize;
pub mod plugin;
pub mod secret;
pub mod settings;
pub mod tidy;
pub mod usage;

use std::collections::{BTreeSet, HashSet};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use axum::body::Body;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use nexttodo_core::board::{Board, Now};
use nexttodo_core::i18n;
use nexttodo_core::model::{
    AiChatId, AiJob, AiJobId, Attachment, CompletionMark, Date, FolderId, Holder, JobKind, JobState, JobText, LocalTime, MutationId,
    PluginId, Suggestion, Tag, Time,
};
use nexttodo_core::ops::Op;
use nexttodo_core::tags;
use nexttodo_core::tr;
use rusqlite::{Connection, OptionalExtension, params};
use serde::Deserialize;
use serde_json::{Value, json};
use tokio::sync::broadcast::error::RecvError;
use tokio::sync::{Notify, Semaphore, oneshot};
use ts_rs::TS;
use uuid::Uuid;

use crate::auth::Auth;
use crate::drive::{self, Drive, Maker, Route, StepFn};
use crate::error::{ApiError, Json};
use crate::mutate::{self, Actor, Done};
use crate::rt::Instant;
use crate::store;
use crate::{AppState, Hub};
use llm::{Api, Config};
use notes::notes_along;
use secret::SecretKey;
use settings::{checked, kept, unopened};

/// Who the changes made for jobs are by.
pub const ACTOR: &str = "AI 整理";

/// How long a job's model may take to answer.
const TIMEOUT: Duration = Duration::from_secs(300);
/// How many jobs are organized and plugins' calls made at once, of all users together.
const SLOTS: usize = 4;

fn check_completion_mark(done: &Option<CompletionMark>) -> Result<(), ApiError> {
    if let Some(CompletionMark::Date(date)) = done {
        mutate::check_completion_date(date).map_err(|e| ApiError::invalid(e, Some("done".into())))?;
    }
    Ok(())
}

/// Who the changes made for jobs are by.
fn actor(owner: &str) -> Actor<'_> {
    Actor { user: owner, token_id: "", via: Some(ACTOR), plugin: None }
}

fn maker(owner: &str) -> Maker {
    Maker { user: owner.to_owned(), token_id: String::new(), via: Some(ACTOR.to_owned()) }
}

pub struct Ai {
    /// Opens the API keys kept on the server; without it they can only be kept on devices.
    secret: Option<SecretKey>,
    api: Arc<dyn Api>,
    /// Users with a job being organized: one at a time each, as some providers take one request at
    /// a time.
    busy: Mutex<HashSet<String>>,
    /// The plugins of users with a call under way: one at a time each (docs/design/plugins/runtime.md#调用-ai).
    asking: Mutex<BTreeSet<(String, PluginId)>>,
    slots: Semaphore,
    /// A job has ended, and its user may have another waiting.
    freed: Notify,
}

impl Ai {
    pub fn new(secret: Option<SecretKey>, api: Arc<dyn Api>) -> Self {
        Ai { secret, api, busy: Mutex::default(), asking: Mutex::default(), slots: Semaphore::new(SLOTS), freed: Notify::new() }
    }

    /// `owner`'s turn to have a job organized; none while they have one being organized.
    fn claim(self: &Arc<Self>, owner: &str) -> Option<Turn> {
        let mut busy = self.busy.lock().unwrap_or_else(PoisonError::into_inner);
        busy.insert(owner.to_owned()).then(|| Turn { ai: self.clone(), owner: owner.to_owned() })
    }
}

/// A user's turn to have a job organized, over when dropped.
struct Turn {
    ai: Arc<Ai>,
    owner: String,
}

impl Drop for Turn {
    fn drop(&mut self) {
        self.ai.busy.lock().unwrap_or_else(PoisonError::into_inner).remove(&self.owner);
        self.ai.freed.notify_one();
    }
}

// The queue.

/// Organizes the jobs of users whose settings are on the server, until the server stops: each change
/// to a user's data, and each job that ends, has it look for a job to start.
pub async fn run_queue(st: AppState) {
    let mut changes = st.hub.subscribe();
    let mut owner = None;
    loop {
        let _ = start_waiting(&st, owner.take()).await;
        owner = tokio::select! {
            note = changes.recv() => match note {
                Ok(o) => Some(o.to_string()),
                Err(RecvError::Lagged(_)) => None,
                Err(RecvError::Closed) => return,
            },
            () = st.ai.freed.notified() => None,
        };
    }
}

/// Fails the jobs that were being organized when the server stopped. Syncing through a drive, those of
/// the rounds this device started (docs/local/drive.md#运行): queued before any request, and not waited for,
/// as the drive may be out of reach.
pub async fn interrupted(st: &AppState) -> Result<(), ApiError> {
    let _direct = match st.drive.route().await {
        Route::Drive(drive) => {
            let rounds = own_rounds(st).await?;
            // No request to answer: in the language of the one they are of, as without a drive.
            if let Some((_, _, owner)) = rounds.first() {
                let owner = owner.clone();
                let language = st.db.call(move |c| Ok(store::language(c, &owner)?)).await?;
                i18n::answering(language, async { cut_rounds(st, &drive, rounds, &cut()) }).await;
            }
            return Ok(());
        }
        Route::Direct(held) => held,
    };
    let (now, hub) = (st.clock.now(), st.hub.clone());
    st.db.call(move |c| fail_running(c, &hub, cut, now)).await
}

/// Fails the jobs being organized, with `error` in their owners' languages, directly: as the server
/// starts without a drive, and as syncing through one is turned on, before its first snapshot
/// (docs/local/drive.md#运行).
pub(crate) fn fail_running(c: &mut Connection, hub: &Hub, error: fn() -> String, now: i64) -> Result<(), ApiError> {
    let running: Vec<(String, AiJobId)> = c
        .prepare("SELECT owner_id, id FROM ai_jobs WHERE state = 'running'")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    for (owner, id) in running {
        let error = i18n::answering_blocking(store::language(c, &owner)?, error);
        mutate::set_job_state(c, &actor(&owner), id, JobState::Running, JobState::Failed, Some(error), now)?;
        hub.changed(&owner);
    }
    Ok(())
}

/// Starts the oldest waiting job of each user with settings on the server, `owner` alone if given,
/// unless they have one being organized.
async fn start_waiting(st: &AppState, owner: Option<String>) -> Result<(), ApiError> {
    let waiting = st
        .db
        .call(move |c| {
            let rows = c
                .prepare_cached(
                    "SELECT j.owner_id, j.id FROM ai_jobs j JOIN ai_configs s ON s.user_id = j.owner_id AND s.active
                     WHERE j.state = 'waiting' AND (?1 IS NULL OR j.owner_id = ?1) ORDER BY j.id",
                )?
                .query_map([owner], |r| Ok((r.get::<_, String>(0)?, r.get::<_, AiJobId>(1)?)))?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(rows)
        })
        .await?;
    let mut seen = HashSet::new();
    for (owner, job) in waiting {
        if !seen.insert(owner.clone()) {
            continue;
        }
        let Some(turn) = st.ai.claim(&owner) else { continue };
        let ai = st.ai.clone();
        let (kept, language) = st.db.call(move |c| Ok((kept(c, &owner)?, store::language(c, &owner)?))).await?;
        // Gone meanwhile, to be kept on the user's devices: the job waits for one of them.
        let Some(kept) = kept else { continue };
        // In its owner's language: what it fails with, and the job, which goes on with no request of theirs.
        i18n::answering(language, async {
            match kept.key(ai.secret.as_ref(), &turn.owner) {
                Some(key) => {
                    start(st, turn, job, kept.config(key)).await?;
                }
                None => {
                    let (owner, now, hub) = (turn.owner.clone(), st.clock.now(), st.hub.clone());
                    st.db
                        .call(move |c| {
                            mutate::set_job_state(c, &actor(&owner), job, JobState::Waiting, JobState::Failed, Some(unopened()), now)?;
                            hub.changed(&owner);
                            Ok(())
                        })
                        .await?;
                }
            }
            Ok::<_, ApiError>(())
        })
        .await?;
    }
    Ok(())
}

/// A round this device started, as `sync_runs` keeps it: the change that began it, its job, and the
/// job's owner.
pub(crate) type OwnRound = (MutationId, AiJobId, String);

/// The rounds this device started that may still be on.
pub(crate) async fn own_rounds(st: &AppState) -> Result<Vec<OwnRound>, ApiError> {
    st.db
        .call(|c| {
            let mut rows = c.prepare("SELECT run, job_id, (SELECT id FROM users) FROM sync_runs")?;
            Ok(rows.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect::<Result<_, _>>()?)
        })
        .await
}

/// Fails, with `error`, the jobs of `rounds` still in them, through `drive`: rounds whose organizing
/// has ended, as the server stopped, or as syncing did and resumed after stopping failed.
pub(crate) fn cut_rounds(st: &AppState, drive: &Drive, rounds: Vec<OwnRound>, error: &str) {
    for (run, failed) in fail_rounds(drive, rounds, error) {
        let st = st.clone();
        crate::spawn(async move {
            if failed.await.is_ok() {
                forget(&st, run).await;
            }
        });
    }
}

/// Fails the jobs this device is organizing, as syncing through `drive` stops (docs/local/drive.md#运行),
/// waiting a while only: those whose failure isn't written by then stay as they are on the other
/// devices, to be deleted there.
pub(crate) async fn end_rounds(st: &AppState, drive: &Drive) {
    // A failure to read them is logged as it is made; syncing stops all the same.
    let Ok(rounds) = own_rounds(st).await else { return };
    let failing = fail_rounds(drive, rounds, &stopped());
    let _ = crate::rt::timeout(drive::WAIT, async {
        for (_, failed) in failing {
            let _ = failed.await;
        }
    })
    .await;
}

/// Queues failing, with `error`, the jobs of `rounds` still in them: each round, and its failure's
/// answer.
fn fail_rounds(
    drive: &Drive,
    rounds: Vec<OwnRound>,
    error: &str,
) -> Vec<(MutationId, impl Future<Output = Result<bool, ApiError>> + use<>)> {
    rounds
        .into_iter()
        .map(|(run, job, owner)| {
            let cut = moved(job, JobState::Running, JobState::Failed, Some(error.to_owned()));
            (run, drive.step(maker(&owner), MutationId(Uuid::now_v7()), within(job, run, cut)))
        })
        .collect()
}

fn cut() -> String {
    tr!("服务器重启，整理中断")
}

pub(crate) fn stopped() -> String {
    tr!("停止同步，整理中断")
}

/// Starts organizing `job` in `turn`; whether it was still waiting to be. Syncing through a drive, it
/// starts once that is in the drive, however long it takes, and the request waits a while only.
async fn start(st: &AppState, turn: Turn, job: AiJobId, config: Config) -> Result<bool, ApiError> {
    let _direct = match st.drive.route().await {
        Route::Drive(drive) => return start_synced(st, drive, turn, job, config).await,
        Route::Direct(held) => held,
    };
    let (owner, now, hub) = (turn.owner.clone(), st.clock.now(), st.hub.clone());
    let started = st
        .db
        .call(move |c| {
            let started = mutate::set_job_state(c, &actor(&owner), job, JobState::Waiting, JobState::Running, None, now)?.is_some();
            if started {
                hub.changed(&owner);
            }
            Ok(started)
        })
        .await?;
    if started {
        crate::spawn(organize(st.clone(), turn, job, config, Round::Here { since: st.drive.turned_on() }));
    }
    Ok(started)
}

/// Starts organizing `job` through `drive`: once that is in the drive, however long it takes. The
/// request waits a while only.
async fn start_synced(st: &AppState, drive: Arc<Drive>, turn: Turn, job: AiJobId, config: Config) -> Result<bool, ApiError> {
    // Kept before the start is written: should the app stop before the start is in here, the next
    // start of the app knows to end the round.
    let run = MutationId(Uuid::now_v7());
    st.db.call(move |c| Ok(c.execute("INSERT INTO sync_runs (run, job_id) VALUES (?1, ?2)", params![run, job])?)).await?;
    let started = drive.step(maker(&turn.owner), run, moved(job, JobState::Waiting, JobState::Running, None));
    let (tell, told) = oneshot::channel();
    let st = st.clone();
    crate::spawn(async move {
        let started = started.await;
        let go = matches!(started, Ok(true));
        // The request may have stopped waiting.
        let _ = tell.send(started);
        if go {
            organize(st, turn, job, config, Round::Synced { drive, run }).await;
        } else {
            forget(&st, run).await;
        }
    });
    match crate::rt::timeout(drive::WAIT, told).await {
        Ok(started) => started.expect("the task tells"),
        Err(_) => Err(ApiError::unavailable(tr!("暂时无法连接网盘，连接后开始整理"))),
    }
}

/// Where the changes of one round of organizing a job go: made here at once; or, syncing through a
/// drive, through it, and only while the job is still in the round, which change `run` started
/// (docs/local/drive.md#运行).
enum Round {
    /// Begun without a drive, as syncing had been turned on `since` times: over once it is again,
    /// as the job is failed then.
    Here {
        since: u64,
    },
    Synced {
        drive: Arc<Drive>,
        run: MutationId,
    },
}

/// Makes the change to `owner`'s job `job` that `make` works out, in `round`: whether it applied.
async fn change(st: &AppState, owner: &str, job: AiJobId, round: &Round, make: StepFn) -> Result<bool, ApiError> {
    let since = match round {
        Round::Synced { drive, run } => return drive.step(maker(owner), MutationId(Uuid::now_v7()), within(job, *run, make)).await,
        Round::Here { since } => *since,
    };
    let _direct = match st.drive.route().await {
        Route::Drive(_) => return Ok(false),
        Route::Direct(held) => held,
    };
    // Syncing was turned on since the round began, and the job may be in another device's round now.
    if st.drive.turned_on() != since {
        return Ok(false);
    }
    let (owner, now, hub) = (owner.to_owned(), st.clock.now(), st.hub.clone());
    st.db
        .call(move |c| {
            let tx = c.transaction()?;
            let actor = actor(&owner);
            let Some((ops, done)) = make(&tx, &actor, now)? else { return Ok(false) };
            let recorded = mutate::record(&tx, &actor, MutationId(Uuid::now_v7()), &ops, &done, now)?;
            tx.commit()?;
            hub.notify(&recorded.to);
            Ok(true)
        })
        .await
}

/// `make`, while job `job` is in round `run`: so that a round's late answer does not count in one
/// started since, after the job was deleted and that undone, say.
fn within(job: AiJobId, run: MutationId, make: StepFn) -> StepFn {
    Box::new(move |c, actor, now| {
        let current: Option<MutationId> = c.query_row("SELECT run FROM ai_jobs WHERE id = ?1", [job], |r| r.get(0)).optional()?.flatten();
        if current == Some(run) { make(c, actor, now) } else { Ok(None) }
    })
}

/// Moves job `job` on from state `from` to `to`, with `error`.
fn moved(job: AiJobId, from: JobState, to: JobState, error: Option<String>) -> StepFn {
    Box::new(move |c, actor, now| {
        let moved = |j| AiJob { state: to, error: error.clone(), ..j };
        Ok(mutate::job_change(c, actor, job, from, moved, now)?.map(|(_, done)| (Vec::new(), done)))
    })
}

/// Forgets round `run`, over. Should that fail, the next start of the app ends it again, to no effect.
async fn forget(st: &AppState, run: MutationId) {
    // The error is logged as it is made.
    let _ = st.db.call(move |c| Ok(c.execute("DELETE FROM sync_runs WHERE run = ?1", [run])?)).await;
}

/// What `f` gives, and how long it took.
async fn timed<T>(f: impl Future<Output = T>) -> (T, Duration) {
    let began = Instant::now();
    (f.await, began.elapsed())
}

/// How a job ended.
#[derive(Debug)]
enum Ended {
    Done,
    Failed,
    /// It was deleted, or is no longer being organized for some other reason: what was organized
    /// for it is thrown away.
    Dropped,
}

/// What a job's model was shown, to read its answer by.
enum Shown {
    Organize(organize::Shown),
    Tidy(Box<tidy::Shown>),
}

/// What a job's model answered: tasks, with the refs of the attachments each lists; or suggestions.
enum Answer {
    Tasks(organize::Organized, organize::Shown),
    Suggestions(Vec<Suggestion>),
}

/// Asks the model and adds what it answers, or keeps its suggestions, or fails the job.
async fn organize(st: AppState, turn: Turn, job: AiJobId, config: Config, round: Round) {
    let _slot = st.ai.slots.acquire().await.expect("the semaphore stays open");
    let began = Instant::now();
    let (owner, vision) = (turn.owner.clone(), config.vision);
    let read = st
        .db
        .call(move |c| {
            let Some(j) = store::load_job(c, &owner, job)?.filter(|j| j.state == JobState::Running) else { return Ok(None) };
            let snap = store::shown(c, &owner)?;
            // Organizing reads no task's status, for which the board needs the user's day.
            let board = Board::new(&snap, Now::utc(j.created_at), &owner);
            let notes = notes_along(&board, &store::ai_notes(c, &owner)?, j.folder_id);
            Ok(Some(match j.kind {
                JobKind::Organize => {
                    let mut attached: Vec<&Attachment> = snap.attachments.iter().filter(|a| a.holder == Holder::Job(j.id)).collect();
                    // Ids are UUIDv7, made as the files were added.
                    attached.sort_by_key(|a| a.id);
                    let styles = snap.prefs.tag_styles.as_ref().map_or(&[][..], |s| s.get());
                    let tags: Vec<&Tag> = tags::used(&snap.tasks, styles).into_iter().map(|(name, _)| name).collect();
                    let kept = snap.prefs.ai_pictures.unwrap_or_default();
                    let (prompt, shown, pictures) = organize::prompt(&j, &board, &tags, notes, &attached, vision, kept);
                    // With no text, the pictures are what there is to organize; a model not shown one
                    // has nothing (docs/ai.md#附件).
                    if j.text.as_str().trim().is_empty() && pictures.is_empty() {
                        return Ok(Some(Err(tr!("无原文，且模型无法识别图片"))));
                    }
                    Ok((prompt, Shown::Organize(shown), pictures))
                }
                JobKind::Tidy => {
                    // Cloned: the attachments are handed over with `snap`, which they would borrow.
                    let mut attached: Vec<Attachment> =
                        snap.attachments.iter().filter(|a| a.holder == Holder::Job(j.id)).cloned().collect();
                    attached.sort_by_key(|a| a.id);
                    let refs: Vec<&Attachment> = attached.iter().collect();
                    let (prompt, shown, pictures) = tidy::prompt(&j, snap, &owner, notes, &refs, vision);
                    Ok((prompt, Shown::Tidy(Box::new(shown)), pictures))
                }
            }))
        })
        .await;
    let (mut status, outcome, call) = match read {
        Ok(None) => return,
        Ok(Some(Err(message))) => (None, Err(message), None),
        Ok(Some(Ok((mut prompt, shown, pictures)))) => {
            let (files, model) = (st.files.clone(), config.model.clone());
            let at = st.clock.now();
            let read = crate::spawn_blocking(move || pictures.into_iter().map(|p| p.read(&files)).collect::<std::io::Result<_>>())
                .await
                .expect("reading pictures panicked");
            let asked = match read {
                Ok(pictures) => {
                    prompt.pictures = pictures;
                    Ok(timed(st.ai.api.chat(config, prompt, true, TIMEOUT)).await)
                }
                Err(e) => {
                    tracing::error!(job = %job, error = %e, "reading a picture for the model");
                    Err(tr!("读取附件中的图片失败"))
                }
            };
            match asked {
                Ok((answer, took)) => {
                    let kind = match shown {
                        Shown::Organize(_) => usage::Kind::Organize,
                        Shown::Tidy(_) => usage::Kind::Tidy,
                    };
                    let (spent, status, error) = match &answer {
                        Ok(r) => (r.spent, None, None),
                        Err(f) => (f.spent, f.status, Some(f.message.clone())),
                    };
                    let outcome = match (answer, shown) {
                        (Err(f), _) => Err(f.message),
                        (Ok(r), Shown::Organize(shown)) => {
                            organize::parse(&r.text, &shown).map(|organized| Answer::Tasks(organized, shown))
                        }
                        (Ok(r), Shown::Tidy(shown)) => tidy::parse(&r.text, &shown).map(Answer::Suggestions),
                    };
                    (status, outcome, Some(usage::Call { at, kind, plugin: None, model, spent, took, error }))
                }
                Err(message) => (None, Err(message), None),
            }
        }
        Err(e) => (None, Err(e.describe()), None),
    };
    if outcome.is_ok() {
        status = Some(200);
    }
    let ended = finish(&st, &turn.owner, job, outcome, &round).await;
    if let (Ok(_), Round::Synced { run, .. }) = (&ended, &round) {
        forget(&st, *run).await;
    }
    if let Some(mut call) = call {
        // Answered, the job failed for the answer: unreadable, or not to be added, its plan making a cycle
        // say. Not with the job's reason, which may name the tasks in it.
        if call.error.is_none() && matches!(ended, Ok(Ended::Failed)) {
            call.error = Some(unusable());
        }
        // A failure to keep it is logged as it is made: the job has ended.
        let (owner, now) = (turn.owner.clone(), st.clock.now());
        let _ = st.db.call(move |c| Ok(usage::record(c, &owner, &call, now)?)).await;
    }
    tracing::info!(job = %job, ended = ?ended.ok(), status, ms = began.elapsed().as_millis(), "ai job");
}

/// Why a call is said to have failed when the model's answer could not be used (docs/ai.md#用量).
fn unusable() -> String {
    tr!("模型的回复不符合要求")
}

/// Ends a job being organized in `round`: its tasks added and the job deleted, in one change, or left
/// with what it asks of tasks there are; a tidying ready, with its suggestions; or the job failed.
async fn finish(st: &AppState, owner: &str, job: AiJobId, outcome: Result<Answer, String>, round: &Round) -> Result<Ended, ApiError> {
    let failure = match outcome {
        Err(message) => message,
        Ok(Answer::Suggestions(suggestions)) => {
            let ready: StepFn = Box::new(move |c, actor, now| {
                let ready = |j| AiJob { state: JobState::Ready, suggestions: Some(suggestions.clone()), ..j };
                Ok(mutate::job_change(c, actor, job, JobState::Running, ready, now)?.map(|(_, done)| (Vec::new(), done)))
            });
            return Ok(if change(st, owner, job, round, ready).await? { Ended::Done } else { Ended::Dropped });
        }
        Ok(Answer::Tasks(organized, shown)) => {
            let add: StepFn = Box::new(move |c, actor, now| added(c, actor, job, &organized, &shown, now));
            match change(st, owner, job, round, add).await {
                Ok(added) => return Ok(if added { Ended::Done } else { Ended::Dropped }),
                Err(e) if e.code() == "internal" => return Err(e),
                // Nothing of the plan is kept.
                Err(e) => e.describe(),
            }
        }
    };
    let failed = change(st, owner, job, round, moved(job, JobState::Running, JobState::Failed, Some(failure))).await?;
    Ok(if failed { Ended::Failed } else { Ended::Dropped })
}

/// What job `job`'s text asks of tasks there are, left to it: organizing only adds tasks.
fn to_tidy() -> String {
    tr!("此处只能新建事项，修改已有事项请用 AI 整理事项")
}

/// The tasks job `job`'s model answered added, the job's attachments put under them, and the job
/// deleted; or, when the answer left what the text asks of tasks there are, the job failed with that as
/// its text, for tidying the folder. Nothing when it is gone or no longer being organized.
fn added(
    c: &Connection,
    actor: &Actor,
    job: AiJobId,
    answer: &organize::Organized,
    shown: &organize::Shown,
    now: i64,
) -> Result<Option<(Vec<Op>, Done)>, ApiError> {
    let owner = actor.user;
    let Some(j) = store::load_job(c, owner, job)?.filter(|j| j.state == JobState::Running) else { return Ok(None) };
    let snap = store::shown(c, owner)?;
    let local = asked(&j);
    let mut ops = Vec::new();
    if !answer.tasks.is_empty() {
        let board = Board::new(&snap, local.clone(), owner);
        let plan = organize::plan(&board, j.folder_id, &answer.tasks, shown, j.created_at, j.reminders.as_ref())?;
        let holders: Vec<Op> = snap
            .attachments
            .iter()
            .filter(|a| a.holder == Holder::Job(job))
            .map(|a| match plan.holder(a.id, shown) {
                Some(task) => Op::AttachmentUpdate { id: a.id, name: None, task_id: Some(task), job_id: None },
                None => Op::AttachmentDelete { id: a.id },
            })
            .collect();
        ops = plan.ops;
        ops.extend(holders);
    }
    if answer.edits.is_empty() {
        ops.push(Op::AiJobDelete { id: job, if_updated_at: None });
        let done = mutate::run(c, actor, &ops, now, &local)?;
        return Ok(Some((ops, done)));
    }
    let text =
        JobText::try_from(answer.edits.join("\n")).map_err(|e| ApiError::invalid(tr!("模型摘出的待修改部分：{{e}}", e = e), None))?;
    let left = AiJob { text, state: JobState::Failed, error: Some(to_tidy()), to_tidy: true, updated_at: now, ..j.clone() };
    let done = mutate::run_then(c, actor, &ops, (j, left), now, &local)?;
    Ok(Some((ops, done)))
}

/// The day and time job `j` was asked on its device, as its `local_time` has them first,
/// `2026-11-04 16:30 星期三`; UTC's when it was made when it doesn't.
pub(super) fn asked(j: &AiJob) -> Now {
    local_now(&j.local_time, j.created_at)
}

// The API.

/// A device keeping its settings to itself hands them over for one job, which starts at once. They
/// stay in memory only for as long as it takes.
pub async fn run(
    State(st): State<AppState>,
    auth: Auth,
    Path(id): Path<String>,
    Json(config): Json<Config>,
) -> Result<StatusCode, ApiError> {
    auth.require_device()?;
    let id =
        Uuid::parse_str(&id).ok().and_then(|u| AiJobId::try_from(u).ok()).ok_or_else(|| ApiError::not_found(tr!("AI 整理请求不存在")))?;
    let config = checked(config)?;
    let turn = st.ai.claim(&auth.user_id).ok_or_else(|| ApiError::conflict(tr!("正在整理另一条请求，请稍后重试")))?;
    if start(&st, turn, id, config).await? {
        Ok(StatusCode::ACCEPTED)
    } else {
        Err(ApiError::conflict(tr!("这条请求不在等待整理")))
    }
}

// The chat.

#[derive(Deserialize)]
pub struct ChatQuery {
    chat_id: Option<AiChatId>,
    folder_id: Option<FolderId>,
}

/// Checks that `folder` is one the user sees, `None` being the root.
fn seen(c: &Connection, owner: &str, folder: Option<FolderId>) -> Result<(), ApiError> {
    if let Some(f) = folder
        && !store::snapshot(c, owner)?.folders.iter().any(|seen| seen.id == f)
    {
        return Err(ApiError::not_found("文件夹不存在"));
    }
    Ok(())
}

/// The user's conversations, for the page that manages them: one row per conversation, newest
/// first.
pub async fn get_chats(State(st): State<AppState>, auth: Auth) -> Result<Json<Vec<chat::Summary>>, ApiError> {
    auth.require_device()?;
    let owner = auth.user_id;
    st.db
        .call(move |c| {
            let visible = store::snapshot(c, &owner)?.folders;
            Ok(chat::summaries(c, &owner)?
                .into_iter()
                .filter(|s| s.folder_id.is_none() || visible.iter().any(|f| f.id == s.folder_id.unwrap()))
                .collect())
        })
        .await
        .map(Json)
}

/// The conversation `chat_id`, or the newest one in `folder` for an older client, oldest first.
pub async fn get_chat(State(st): State<AppState>, auth: Auth, Query(q): Query<ChatQuery>) -> Result<Json<Vec<chat::Message>>, ApiError> {
    auth.require_device()?;
    st.db
        .call(move |c| {
            let chat = match q.chat_id {
                Some(id) => chat::get(c, &auth.user_id, id)?,
                None => {
                    seen(c, &auth.user_id, q.folder_id)?;
                    chat::latest(c, &auth.user_id, q.folder_id)?
                }
            };
            let Some(chat) = chat else {
                return Ok(Vec::new());
            };
            seen(c, &auth.user_id, chat.folder_id)?;
            if let Some(folder) = q.folder_id
                && chat.folder_id != Some(folder)
            {
                return Err(ApiError::not_found("对话不存在"));
            }
            Ok(chat::load(c, &auth.user_id, chat.id)?)
        })
        .await
        .map(Json)
}

/// Forgets the conversation, and the changes it was still to confirm: neither is listed anywhere
/// else, so they would be left with no way to reach them.
pub async fn clear_chat(State(st): State<AppState>, auth: Auth, Query(q): Query<ChatQuery>) -> Result<StatusCode, ApiError> {
    auth.require_device()?;
    let owner = auth.user_id;
    let now = st.clock.now();
    let to = st
        .db
        .call(move |c| {
            let chat = match q.chat_id {
                Some(id) => chat::get(c, &owner, id)?,
                None => {
                    seen(c, &owner, q.folder_id)?;
                    chat::latest(c, &owner, q.folder_id)?
                }
            };
            let Some(chat) = chat else {
                return Ok(Vec::new());
            };
            seen(c, &owner, chat.folder_id)?;
            if let Some(folder) = q.folder_id
                && chat.folder_id != Some(folder)
            {
                return Err(ApiError::not_found("对话不存在"));
            }
            let ids = chat::job_ids(c, &owner, chat.id.clone())?;
            let mut to = Vec::new();
            if !ids.is_empty() {
                let ops: Vec<Op> = ids.into_iter().map(|id| Op::AiJobDelete { id, if_updated_at: None }).collect();
                let actor = actor(&owner);
                let ran = mutate::run(c, &actor, &ops, now, &Now::utc(now))?;
                let recorded = mutate::record(c, &actor, MutationId(Uuid::now_v7()), &ops, &ran, now)?;
                to = recorded.to;
            }
            chat::delete(c, &owner, chat.id)?;
            Ok(to)
        })
        .await?;
    st.hub.notify(&to);
    Ok(StatusCode::NO_CONTENT)
}

/// What the user says in a chat, with the settings kept on the device when they are not on the
/// server, as a job's are handed over.
#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, rename = "AiChatInput")]
pub struct ChatInput {
    /// The conversation to add to; without one, an older client gets the newest in `folder`, and
    /// `new_chat` starts another.
    #[ts(optional)]
    chat_id: Option<AiChatId>,
    #[ts(optional)]
    folder_id: Option<FolderId>,
    /// Start a new conversation in `folder`, for a client that offers more than one.
    #[ts(optional)]
    new_chat: Option<bool>,
    text: JobText,
    local_time: LocalTime,
    /// What the user attached to this message.
    #[ts(optional)]
    attachments: Option<Vec<chat::MessageAttachment>>,
    #[ts(optional)]
    config: Option<Config>,
}

/// One server-sent event carrying `value`.
fn event(value: Value) -> String {
    format!("data: {value}\n\n")
}

/// The day and time `local_time` has first, as a job's asks: UTC's `created_at` when it doesn't.
fn local_now(local_time: &LocalTime, created_at: i64) -> Now {
    let mut parts = local_time.as_str().split_whitespace();
    let today = parts.next().and_then(|d| Date::try_from(d.to_owned()).ok());
    let time = parts.next().and_then(|t| Time::try_from(t.to_owned()).ok());
    today.map_or_else(|| Now::utc(created_at), |today| Now { today, time })
}

/// Says `text` in the conversation of `folder`, and answers with the model's reply as it is
/// written: server-sent events with `{"delta": "…"}` each, then `{"done": true, "message_id": "…"}`
/// with `job_id` when the turn changes things, or `{"error": "…"}`. The conversation is kept on the
/// server, so another device carries it on.
pub async fn chat_send(State(st): State<AppState>, auth: Auth, Json(input): Json<ChatInput>) -> Result<Response, ApiError> {
    auth.require_device()?;
    let config = match input.config {
        Some(config) => checked(config)?,
        None => {
            let (owner, ai) = (auth.user_id.clone(), st.ai.clone());
            let Some(k) = st.db.call(move |c| Ok(kept(c, &owner)?)).await? else {
                return Err(ApiError::conflict("还没有配置 AI 整理用的模型"));
            };
            let key = k.key(ai.secret.as_ref(), &auth.user_id).ok_or_else(|| ApiError::conflict(unopened()))?;
            k.config(key)
        }
    };
    let (now, owner, text, attachments) =
        (st.clock.now(), auth.user_id.clone(), input.text.as_str().to_owned(), input.attachments.unwrap_or_default());
    // What this turn carries: the tidying it may create takes these, not files from earlier turns.
    let turn_attachments = attachments.clone();
    let local_time = input.local_time;
    let local_time_text = local_time.as_str().to_owned();
    let vision = config.vision;
    let (prompt, pictures, chat) = st
        .db
        .call(move |c| {
            // Each attachment's file has to be the user's, with the type and size they said.
            for a in &attachments {
                let file = store::load_file(c, a.id.first_file())?.ok_or_else(ApiError::file_missing)?;
                if file.owner != owner {
                    return Err(ApiError::file_missing());
                }
                if file.media_type != a.media_type || file.size != a.size {
                    return Err(ApiError::invalid("附件与文件不符", None));
                }
            }
            let chat = match input.chat_id {
                Some(id) => {
                    let chat = chat::get(c, &owner, id)?.ok_or_else(|| ApiError::not_found("对话不存在"))?;
                    if let Some(folder) = input.folder_id
                        && chat.folder_id != Some(folder)
                    {
                        return Err(ApiError::not_found("对话不存在"));
                    }
                    chat
                }
                None => {
                    if let Some(folder) = input.folder_id {
                        seen(c, &owner, Some(folder))?;
                    }
                    if input.new_chat.unwrap_or(false) {
                        chat::create(c, &owner, input.folder_id, chat::title_from(&text), now)?
                    } else {
                        match chat::latest(c, &owner, input.folder_id)? {
                            Some(chat) => chat,
                            None => chat::create(c, &owner, input.folder_id, chat::title_from(&text), now)?,
                        }
                    }
                }
            };
            seen(c, &owner, chat.folder_id)?;
            let mut history = chat::load(c, &owner, chat.id.clone())?;
            let said = chat::add(c, &owner, &chat, chat::Role::User, &text, now, &attachments)?;
            history.push(said);
            let snap = store::snapshot(c, &owner)?;
            let board = Board::new(&snap, Now::utc(now), &owner);
            let notes = notes_along(&board, &store::ai_notes(c, &owner)?, chat.folder_id);
            let (prompt, pictures) = chat::prompt(&board, chat.folder_id, &notes, &local_time_text, &history, vision);
            Ok((prompt, pictures, chat))
        })
        .await?;
    let (tx, rx) = tokio::sync::mpsc::channel::<String>(64);
    {
        let (api, st, owner, tx, chat, mut prompt, pictures, turn_attachments) =
            (st.ai.api.clone(), st.clone(), auth.user_id, tx, chat, prompt, pictures, turn_attachments);
        let chat_id = chat.id.clone();
        crate::spawn(async move {
            let began = Instant::now();
            // The conversation is known before the answer: a client that started it can keep it,
            // even when the model fails before its `done`.
            let _ = tx.send(event(json!({ "chat_id": chat_id.clone() }))).await;
            // The pictures in the user's message, read before the model is asked.
            let files = st.files.clone();
            prompt.pictures = match pictures.into_iter().map(|p| p.read(&files)).collect::<std::io::Result<Vec<_>>>() {
                Ok(pictures) => pictures,
                Err(e) => {
                    tracing::error!(error = %e, "reading a picture for the model");
                    let _ = tx.send(event(json!({ "error": "读取附件里的图片失败" }))).await;
                    return;
                }
            };
            // The answer streams through `pieces`, read as it is written, for the page to show it.
            let (pieces, mut read) = tokio::sync::mpsc::unbounded_channel::<String>();
            let call = api.chat_stream(config, prompt, false, TIMEOUT, pieces);
            let shown = async {
                let mut hidden = chat::Hidden::default();
                while let Some(piece) = read.recv().await {
                    let out = hidden.push(&piece);
                    if !out.is_empty() && tx.send(event(json!({ "delta": out }))).await.is_err() {
                        break;
                    }
                }
                let tail = hidden.finish();
                if !tail.is_empty() {
                    let _ = tx.send(event(json!({ "delta": tail }))).await;
                }
                hidden
            };
            let (answer, hidden) = tokio::join!(call, shown);
            let (last, ok) = match answer {
                Ok(_) => {
                    let text = hidden.shown().to_owned();
                    let ask = hidden.ask();
                    let changes = hidden.changes() && ask.is_none();
                    let row_ask = ask.clone();
                    let now = st.clock.now();
                    let done = st
                        .db
                        .call(move |c| {
                            let message = chat::add(c, &owner, &chat, chat::Role::Assistant, &text, now, &[])?;
                            let job = if changes {
                                let messages = chat::load(c, &owner, chat.id.clone())?;
                                let id = AiJobId(Uuid::now_v7());
                                let local = local_now(&local_time, now);
                                let mut ops = vec![Op::AiJobCreate {
                                    id,
                                    kind: Some(JobKind::Tidy),
                                    text: chat::request(&messages),
                                    local_time,
                                    folder_id: chat.folder_id,
                                    chat: Some(true),
                                    reminders: None,
                                    day: None,
                                    time: None,
                                    apply: false,
                                }];
                                // This turn's files go with the tidying it creates, so the model
                                // sees the pictures again when it turns them into suggestions.
                                for a in &turn_attachments {
                                    ops.push(Op::AttachmentAdd {
                                        id: a.id,
                                        name: a.name.clone(),
                                        media_type: a.media_type.clone(),
                                        size: a.size,
                                        task_id: None,
                                        job_id: Some(id),
                                    });
                                }
                                let actor = actor(&owner);
                                let ran = mutate::run(c, &actor, &ops, now, &local)?;
                                let recorded = mutate::record(c, &actor, MutationId(Uuid::now_v7()), &ops, &ran, now)?;
                                Some((id, recorded.to))
                            } else {
                                None
                            };
                            chat::attach(c, &message.id, job.as_ref().map(|(id, _)| *id), row_ask.as_ref())?;
                            Ok((message, job))
                        })
                        .await;
                    match done {
                        Ok((message, job)) => {
                            if let Some((_, to)) = &job {
                                st.hub.notify(to);
                            }
                            let mut answer = json!({ "done": true, "message_id": message.id, "chat_id": chat_id.clone() });
                            if let Some(ask) = &ask {
                                answer["ask"] = json!(ask);
                            }
                            if let Some((id, _)) = job {
                                answer["job_id"] = json!(id);
                            }
                            (answer, true)
                        }
                        Err(e) => (json!({ "error": e.describe() }), false),
                    }
                }
                Err(f) => (json!({ "error": f.message }), false),
            };
            tracing::info!(ms = began.elapsed().as_millis(), ok, "ai chat");
            let _ = tx.send(event(last)).await;
        });
    }
    let stream =
        futures_util::stream::unfold(rx, |mut rx| async move { rx.recv().await.map(|chunk| (Ok::<_, std::io::Error>(chunk), rx)) });
    let mut response = Response::new(Body::from_stream(stream));
    response.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("text/event-stream"));
    response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    // Sent whole by a proxy, the chat would be over before any of it showed.
    response.headers_mut().insert(header::HeaderName::from_static("x-accel-buffering"), HeaderValue::from_static("no"));
    Ok(response.into_response())
}
