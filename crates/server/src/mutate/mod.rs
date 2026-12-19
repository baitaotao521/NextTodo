//! The mutation pipeline: validate and apply operations in one transaction, record the resulting
//! entity changes in the mutation log. Resubmitting a mutation id returns the first result.
//!
//! What a user can see and change is their own and what is in the folders shared with them
//! (docs/design/sharing.md). Everything in a shared folder is its owner's, so the owner of what is made
//! somewhere is the owner of where it is: the folder's, or at the root the user's. Each part of a
//! change goes to whoever sees it, before or after; someone who sees only one side of it sees
//! something made or deleted.

mod check;
mod ops;
mod undo;
mod writes;

use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use nexttodo_core::board::{Now, comes_round, holds_up};
use nexttodo_core::model::{
    Access, AiJob, AiJobId, Attachment, Change, Completion, Dependency, Effect, Enabled, Folder, FolderId, Holder, JobState, Link,
    MARKS_MAX, MutationId, Name, NoteText, PLUGIN_DATA_MAX, Package, Person, Plugin, PluginBadge, PluginData, PluginFolder, PluginId,
    PluginMark, Share, SortKey, Task, TaskId,
};
use nexttodo_core::ops::{MAX_OPS, Mutation, Op};
use nexttodo_core::{i18n, tr};
use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use ts_rs::TS;
use uuid::Uuid;

use crate::error::ApiError;
use crate::store;
use crate::tools::write::copy_name;

pub(crate) use check::{at_times, both_due, check_completion_date};

/// Who is making the change.
pub struct Actor<'a> {
    pub user: &'a str,
    pub token_id: &'a str,
    /// API token name, recorded as the source; `None` for the user's own devices.
    pub via: Option<&'a str>,
    /// The plugin making it on the user's device, which may change its own folders
    /// (docs/design/plugins/folders.md).
    pub plugin: Option<&'a PluginId>,
}

/// A change as its maker sees it.
#[derive(Debug, Serialize, TS)]
#[ts(export)]
pub struct Applied {
    pub seq: i64,
    pub effects: Vec<Effect>,
}

/// A change in the log, and the users it went to, to be told of it once it is committed.
pub struct Recorded {
    pub seq: i64,
    pub to: Vec<String>,
}

/// The agent, if any, whose run of an action of the plugin's mutation `m` was made in: a run not over yet
/// (docs/design/plugins/agent.md).
pub(crate) fn run_agent(c: &Connection, user: &str, m: &Mutation) -> Result<Option<String>, ApiError> {
    match (&m.plugin, m.run) {
        (Some(plugin), Some(run)) => crate::runs::agent_of(c, user, plugin, run),
        _ => Ok(None),
    }
}

/// Who makes mutation `m`: `actor`, for the plugin that says it made it, which only the app runs and only
/// once installed; via `agent`, the run's, made in one.
pub(crate) fn maker<'a>(c: &Connection, actor: &Actor<'a>, m: &'a Mutation, agent: Option<&'a str>) -> Result<Actor<'a>, ApiError> {
    if let Some(p) = &m.plugin {
        if actor.via.is_some() {
            return Err(ApiError::forbidden(tr!("API 令牌不能代插件改动")));
        }
        if store::load_plugin(c, actor.user, p)?.is_none_or(|p| p.package.is_none()) {
            return Err(ApiError::forbidden(tr!("插件“{{plugin}}”没有安装", plugin = p.as_str())));
        }
    }
    Ok(Actor { plugin: m.plugin.as_ref(), via: agent.or(actor.via), ..*actor })
}

pub fn apply(conn: &mut Connection, actor: &Actor, m: &Mutation, now: i64) -> Result<(Applied, Vec<String>), ApiError> {
    let tx = conn.transaction()?;
    if let Some(applied) = earlier(&tx, actor, m.id)? {
        return Ok((applied, Vec::new()));
    }
    let agent = run_agent(&tx, actor.user, m)?;
    let actor = &maker(&tx, actor, m, agent.as_deref())?;
    let done = run(&tx, actor, &m.ops, now, &local(m, now))?;
    let recorded = record(&tx, actor, m.id, &m.ops, &done, now)?;
    tx.commit()?;
    Ok((Applied { seq: recorded.seq, effects: done.view(actor.user) }, recorded.to))
}

/// The result of a mutation that was already applied.
pub fn earlier(c: &Connection, actor: &Actor, id: MutationId) -> Result<Option<Applied>, ApiError> {
    let row: Option<(String, i64, Option<String>)> = c
        .query_row(
            "SELECT m.owner_id, m.seq, coalesce(d.effects, m.effects) FROM mutations m
             LEFT JOIN deliveries d ON d.seq = m.seq AND d.user_id = m.owner_id WHERE m.id = ?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let Some((user, seq, effects)) = row else { return Ok(None) };
    if user != actor.user {
        return Err(ApiError::conflict(tr!("改动 ID 重复")));
    }
    // past the retention period only the receipt is left
    let effects = effects.map(|e| serde_json::from_str(&e)).transpose()?.unwrap_or_default();
    Ok(Some(Applied { seq, effects }))
}

/// The day and time on the device that made `m` (docs/api.md#改动): as given with it, or with a task
/// done in it, or else UTC's.
pub fn local(m: &Mutation, now: i64) -> Now {
    let done_on = m.ops.iter().find_map(|op| match op {
        Op::TaskUpdate { today: Some(today), .. } => Some(today),
        _ => None,
    });
    match (&m.today, done_on) {
        (Some(today), _) => Now { today: today.clone(), time: m.time.clone() },
        (None, Some(today)) => Now { today: today.clone(), time: None },
        (None, None) => Now::utc(now),
    }
}

/// Applies the operations inside the caller's transaction, made on a device at `local`, and returns
/// what changed. At most `MAX_OPS` at once, however they were made: one change is one transaction on
/// the one connection.
pub fn run(c: &Connection, actor: &Actor, ops: &[Op], now: i64, local: &Now) -> Result<Done, ApiError> {
    run_with(c, actor, ops, None, now, local)
}

/// Runs `ops`, then has the job `before` changed to `after`, in one change: the tasks organizing made,
/// and the job left with what it didn't do.
pub fn run_then(
    c: &Connection,
    actor: &Actor,
    ops: &[Op],
    (before, after): (AiJob, AiJob),
    now: i64,
    local: &Now,
) -> Result<Done, ApiError> {
    run_with(c, actor, ops, Some((before, after)), now, local)
}

fn run_with(c: &Connection, actor: &Actor, ops: &[Op], job: Option<(AiJob, AiJob)>, now: i64, local: &Now) -> Result<Done, ApiError> {
    if ops.len() > MAX_OPS {
        return Err(ApiError::invalid(tr!("每次最多 {{max}} 个操作，本次有 {{count}} 个", count = ops.len(), max = MAX_OPS), None));
    }
    let mut cx = Cx::new(c, actor, now);
    for op in ops {
        if let Op::TaskCreate { folder_id, sort_key: None, .. } = op {
            *cx.unplaced.entry(*folder_id).or_default() += 1;
        }
    }
    for op in ops {
        cx.op(op, local)?;
    }
    if let Some((before, after)) = job {
        cx.update_job(before, after, actor.user)?;
    }
    cx.settle(local)?;
    cx.introduce()?;
    Ok(cx.done)
}

/// Where in `seen`, what a user was given of a change, what went on in plugins' hidden folders is: the places
/// `hidden` gives, as `record` wrote them; given only some of it, what is as `all`, all the change did, has
/// there.
pub(crate) fn hidden_seen(seen: &[Effect], all: Option<String>, hidden: Option<String>) -> Result<Vec<usize>, ApiError> {
    let Some(hidden) = hidden else { return Ok(Vec::new()) };
    let hidden: Vec<usize> = serde_json::from_str(&hidden)?;
    let Some(all) = all else { return Ok(hidden) };
    let all: Vec<Effect> = serde_json::from_str(&all)?;
    Ok((0..seen.len()).filter(|&i| hidden.iter().any(|&h| all[h] == seen[i])).collect())
}

/// Where in `effects`, made in `user`'s data, what went on in plugins' hidden folders is, which the history
/// leaves out (docs/design/plugins/folders.md): before and after, in one. What was deleted is known by
/// what the effects say of it, the rest as it is now.
pub(crate) fn hidden(c: &Connection, user: &str, effects: &[Effect]) -> Result<Vec<usize>, ApiError> {
    let gone: HashMap<FolderId, &Folder> = effects
        .iter()
        .filter_map(|e| match e {
            Effect::Folder(Change::Deleted(f)) => Some((f.id, f)),
            _ => None,
        })
        .collect();
    if !gone.values().any(|f| f.plugin.as_ref().is_some_and(|p| p.access == Access::Hidden)) && !store::has_hidden_folders(c, user)? {
        return Ok(Vec::new());
    }
    let tasks: HashMap<TaskId, &Task> = effects
        .iter()
        .filter_map(|e| match e {
            Effect::Task(Change::Created(t) | Change::Deleted(t) | Change::Updated { after: t, .. }) => Some((t.id, &**t)),
            _ => None,
        })
        .collect();
    let folder = |f: Option<FolderId>| -> Result<bool, ApiError> {
        let mut at = f;
        while let Some(id) = at {
            let Some(f) = gone.get(&id) else { return Ok(store::plugin_area(c, id)?.is_some_and(|a| a.access == Access::Hidden)) };
            if f.plugin.as_ref().is_some_and(|p| p.access == Access::Hidden) {
                return Ok(true);
            }
            at = f.parent_id;
        }
        Ok(false)
    };
    let placed = |f: &Folder| -> Result<bool, ApiError> {
        Ok(f.plugin.as_ref().is_some_and(|p| p.access == Access::Hidden) || folder(f.parent_id)?)
    };
    let task = |id: TaskId| -> Result<bool, ApiError> {
        match tasks.get(&id) {
            Some(t) => folder(t.folder_id),
            None => match store::load_task(c, id)? {
                Some((t, _)) => folder(t.folder_id),
                None => Ok(false),
            },
        }
    };
    let mut found = Vec::new();
    for (i, e) in effects.iter().enumerate() {
        let hidden = match e {
            Effect::Folder(Change::Created(f) | Change::Deleted(f)) => placed(f)?,
            Effect::Folder(Change::Updated { before, after }) => placed(before)? && placed(after)?,
            Effect::Task(Change::Created(t) | Change::Deleted(t)) => folder(t.folder_id)?,
            Effect::Task(Change::Updated { before, after }) => folder(before.folder_id)? && folder(after.folder_id)?,
            Effect::Dependency(Link::Added(d) | Link::Removed(d)) => task(d.before)? && task(d.after)?,
            Effect::Completion(Link::Added(r) | Link::Removed(r)) => task(r.task_id)?,
            Effect::Attachment(Change::Created(a) | Change::Deleted(a) | Change::Updated { after: a, .. }) => match a.holder {
                Holder::Task(t) => task(t)?,
                Holder::Job(_) => false,
            },
            Effect::PluginBadge(Change::Created(b) | Change::Deleted(b) | Change::Updated { after: b, .. }) => task(b.task)?,
            Effect::ReminderHandle(Change::Created(h) | Change::Deleted(h) | Change::Updated { after: h, .. }) => task(h.task)?,
            _ => false,
        };
        if hidden {
            found.push(i);
        }
    }
    Ok(found)
}

/// Adds the mutation to the log, made by the actor's plugin if one made it, with what each user it concerns sees of
/// it, and returns its sequence number. Those who joined or left a shared folder download everything again
/// from it on. Its ops go in as they went (`Done::ops`).
pub fn record(c: &Connection, actor: &Actor, id: MutationId, ops: &[Op], done: &Done, now: i64) -> Result<Recorded, ApiError> {
    let ops = done.ops(ops);
    let effects = done.effects();
    let plugin = actor.plugin;
    let hidden = hidden(c, actor.user, &effects)?;
    let hidden = (!hidden.is_empty()).then(|| serde_json::to_string(&hidden)).transpose()?;
    c.execute(
        "INSERT INTO mutations (id, owner_id, token_id, actor, plugin, ops, effects, created_at, hidden) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![id, actor.user, actor.token_id, actor.via, plugin, serde_json::to_string(&ops)?, serde_json::to_string(&effects)?, now, hidden],
    )?;
    let seq = c.last_insert_rowid();
    let mut to = Vec::new();
    for user in done.users(actor.user) {
        let view = done.view(user);
        if view.is_empty() && user != actor.user {
            continue;
        }
        let own = (view != effects).then(|| serde_json::to_string(&view)).transpose()?;
        c.execute("INSERT INTO deliveries (user_id, seq, effects) VALUES (?1, ?2, ?3)", params![user, seq, own])?;
        to.push(user.to_owned());
    }
    for user in &done.resync {
        c.execute("UPDATE users SET pruned_seq = max(pruned_seq, ?2) WHERE id = ?1", params![user, seq])?;
        // Told at once, though they may be given nothing of it.
        if !to.contains(user) {
            to.push(user.to_owned());
        }
    }
    Ok(Recorded { seq, to })
}

/// Moves a job from state `from` to `to`, as the server does when it starts organizing one and when
/// that fails: a change of its own, with no operations, as nobody asked for it. Returns the job as it
/// is now and the change's sequence number; nothing when the job is gone or no longer `from`.
pub fn set_job_state(
    c: &mut Connection,
    actor: &Actor,
    id: AiJobId,
    from: JobState,
    to: JobState,
    error: Option<String>,
    now: i64,
) -> Result<Option<(AiJob, i64)>, ApiError> {
    change_job(c, actor, id, from, |j| AiJob { state: to, error, ..j }, now)
}

fn change_job(
    c: &mut Connection,
    actor: &Actor,
    id: AiJobId,
    from: JobState,
    change: impl FnOnce(AiJob) -> AiJob,
    now: i64,
) -> Result<Option<(AiJob, i64)>, ApiError> {
    let tx = c.transaction()?;
    let Some((after, done)) = job_change(&tx, actor, id, from, change, now)? else { return Ok(None) };
    let seq = record(&tx, actor, MutationId(Uuid::now_v7()), &[], &done, now)?.seq;
    tx.commit()?;
    Ok(Some((after, seq)))
}

/// Moves job `id` on from state `from` in the caller's transaction, as `change` has it: the job after,
/// and what that did. Nothing when the job is gone or no longer `from`.
pub fn job_change(
    c: &Connection,
    actor: &Actor,
    id: AiJobId,
    from: JobState,
    change: impl FnOnce(AiJob) -> AiJob,
    now: i64,
) -> Result<Option<(AiJob, Done)>, ApiError> {
    let Some(before) = store::load_job(c, actor.user, id)? else { return Ok(None) };
    if before.state != from {
        return Ok(None);
    }
    let mut cx = Cx::new(c, actor, now);
    let after = change(before.clone());
    cx.update_job(before, after.clone(), actor.user)?;
    Ok(Some((after, cx.done)))
}

/// Puts the user's plugin `after` in place of `before`, then runs `ops` on it, in the caller's transaction, as
/// the daily check of plugins' updates does: what that did, in one change.
pub fn plugin_checked(c: &Connection, actor: &Actor, before: Plugin, after: Plugin, ops: &[Op], now: i64) -> Result<Done, ApiError> {
    let mut cx = Cx::new(c, actor, now);
    cx.put_plugin(Some(before), after)?;
    for op in ops {
        cx.op(op, &Now::utc(now))?;
    }
    Ok(cx.done)
}

/// Tells everyone who knows a user that the user's name changed, as a change of its own.
pub fn renamed(c: &Connection, actor: &Actor, before: Person, after: Person, now: i64) -> Result<Recorded, ApiError> {
    let mut users = store::known_by(c, actor.user)?;
    users.push(actor.user.to_owned());
    let mut done = Done::default();
    let side = Side { users, root_of: None };
    done.seen.push(Seen { effect: Effect::Person(Change::Updated { before, after }), before: side.clone(), after: side, kept: false });
    record(c, actor, MutationId(Uuid::now_v7()), &[], &done, now)
}

/// What an import adds to a user's data (docs/local/backup.md#导入): all of it new here, with ids of its own,
/// each folder after the one it is in, the tasks in the order to number them, the dependencies in no
/// circle.
pub struct Import {
    pub folders: Vec<Folder>,
    pub tasks: Vec<Task>,
    pub dependencies: Vec<Dependency>,
    pub completions: Vec<Completion>,
    pub jobs: Vec<AiJob>,
    pub attachments: Vec<Attachment>,
    pub notes: Vec<(Option<FolderId>, NoteText)>,
    /// Plugins installed, each with the file its package was uploaded as.
    pub plugins: Vec<Plugin>,
    /// What those keep, and their badges on the tasks.
    pub plugin_data: Vec<PluginData>,
    pub plugin_badges: Vec<PluginBadge>,
    pub plugin_marks: Vec<PluginMark>,
}

/// Adds `import` to the actor's data as change `id`, made and undone as one: the tasks numbered after
/// theirs, a folder at the root whose name is taken called as a copy would be, each attachment taking
/// the file uploaded for it, as the backup has it, or none is. Made already, it is what it did then. The notes are not part of the
/// change, as they never are; a global one already there stays.
pub fn import(conn: &mut Connection, actor: &Actor, id: MutationId, import: Import, now: i64) -> Result<(Applied, Vec<String>), ApiError> {
    let tx = conn.transaction()?;
    if let Some(applied) = earlier(&tx, actor, id)? {
        return Ok((applied, Vec::new()));
    }
    let user = actor.user;
    let mut cx = Cx::new(&tx, actor, now);
    // The user's own data back, in plugins' folders too.
    cx.unbarred = true;
    // Those the account has already, or keeps the data of, stay as they are; the others come off, to be agreed
    // to as they are turned on (docs/design/plugins/data.md). Not undone with the rest, as plugins never
    // are.
    let mut fresh = Vec::new();
    for p in import.plugins {
        if store::load_plugin(&tx, user, &p.id)?.is_none() && !store::has_plugin_data(&tx, user, &p.id)? {
            fresh.push(p);
        }
    }
    // In the order they were installed, after those here, for what they add to be listed as before.
    fresh.sort_by_key(|p| p.package.as_ref().map(|k| k.installed_at));
    let mut roots = store::root_folder_names(&tx, user)?;
    for mut f in import.folders {
        // A plugin's not here nor coming leaves them as removing it does.
        if !f.plugin.as_ref().is_some_and(|p| fresh.iter().any(|n| n.id == p.id && n.package.is_some())) {
            f = cx.unclaimed(f, user)?;
        }
        if f.parent_id.is_none() {
            let names = f.named_among().to_owned();
            f.name =
                Name::try_from(copy_name(f.name.as_str(), |n| roots.contains(&(names.clone(), n.to_owned())))).expect("cut short to fit");
            roots.insert((names, f.name.as_str().to_owned()));
        }
        cx.create_folder(f, user)?;
    }
    for mut t in import.tasks {
        t.number = store::take_task_number(&tx, user)?;
        (t.created_by, t.updated_by) = (user.to_owned(), user.to_owned());
        (t.created_via, t.updated_via) = (cx.via.clone(), cx.via.clone());
        cx.create_task(t, user)?;
    }
    // Between tasks new here, which no one else sees: none closes a circle with those already here, and
    // the caller found none among them.
    let side = cx.space(user, None)?.side();
    for d in import.dependencies {
        store::insert_dependency(&tx, user, &d)?;
        cx.push(Effect::Dependency(Link::Added(d)), Side::default(), side.clone(), false);
    }
    for r in import.completions {
        cx.record_completion(r)?;
    }
    for j in import.jobs {
        cx.create_job(j)?;
    }
    let mut not_uploaded = Vec::new();
    let uploaded = |file, size| -> rusqlite::Result<bool> {
        Ok(store::load_file(&tx, file)?.is_some_and(|f| f.owner == user && f.size == size) && !store::file_taken(&tx, file)?)
    };
    for a in &import.attachments {
        if !uploaded(a.file, a.size)? {
            not_uploaded.push(a.name.as_str().to_owned());
            continue;
        }
        // Uploaded as bytes alone: what they are is what the backup says.
        store::set_file_type(&tx, a.file, &a.media_type)?;
        let side = cx.holder_side(a.holder)?;
        cx.create_attachment(a.clone(), side)?;
    }
    for (i, p) in fresh.into_iter().enumerate() {
        let Some(k) = p.package else { continue };
        if !uploaded(k.file, k.size)? {
            not_uploaded.push(k.manifest.name.of(i18n::speaking()).to_owned());
            continue;
        }
        store::set_file_type(&tx, k.file, &Package::media_type())?;
        // Their files are not in the backup.
        let package = Package {
            installed_at: now + i as i64,
            updated_at: now + i as i64,
            generation: k.file,
            unconfirmed: true,
            previous: None,
            pending: None,
            ..k
        };
        let data: Vec<&PluginData> = import.plugin_data.iter().filter(|d| d.plugin == p.id).collect();
        if data.iter().map(|d| d.size()).sum::<usize>() > PLUGIN_DATA_MAX {
            return Err(ApiError::invalid(tr!("插件的数据不可超过 1 MB"), None));
        }
        for d in data {
            cx.put_plugin_data(None, d.clone())?;
        }
        for b in import.plugin_badges.iter().filter(|b| b.plugin == p.id) {
            cx.put_plugin_badge(None, b.clone())?;
        }
        for m in import.plugin_marks.iter().filter(|m| m.plugin == p.id).take(MARKS_MAX) {
            cx.put_plugin_mark(None, m.clone())?;
        }
        cx.put_plugin(None, Plugin { id: p.id, on: Enabled::OFF, package: Some(package), scope: p.scope, auto_update: p.auto_update })?;
    }
    if !not_uploaded.is_empty() {
        return Err(ApiError::not_uploaded(&not_uploaded));
    }
    let had = store::ai_notes(&tx, user)?;
    for (folder, text) in import.notes.into_iter().filter(|(folder, _)| folder.is_some() || !had.contains_key(&None)) {
        store::set_ai_note(&tx, user, folder, &text, now)?;
    }
    let done = cx.done;
    let recorded = record(&tx, actor, id, &[], &done, now)?;
    tx.commit()?;
    Ok((Applied { seq: recorded.seq, effects: done.view(user) }, recorded.to))
}

/// What a change did, and who sees each part of it.
#[derive(Default)]
pub struct Done {
    seen: Vec<Seen>,
    /// Who is to download everything again: those who joined or left a shared folder.
    resync: Vec<String>,
    /// The changes `completion.undo` undid, in order.
    undid: Vec<MutationId>,
}

/// One part of a change, with who saw it before and who sees it after.
struct Seen {
    effect: Effect,
    before: Side,
    after: Side,
    /// Nothing changed but who sees it: something moved into or out of a shared folder along with
    /// the folder it is in.
    kept: bool,
}

#[derive(Clone, Default)]
struct Side {
    users: Vec<String>,
    /// When this is a shared folder, its owner, the only one who sees where it is, and the plugin's
    /// fenced folder it is in: to the others it is at the top, as that folder is (docs/api.md#共享).
    root_of: Option<(String, Option<PluginFolder>)>,
}

impl Side {
    fn of(users: Vec<String>) -> Side {
        Side { users, root_of: None }
    }

    fn has(&self, user: &str) -> bool {
        self.users.iter().any(|u| u == user)
    }

    /// `user` alone, if on this side.
    fn only(&self, user: &str) -> Side {
        Side::of(if self.has(user) { vec![user.to_owned()] } else { Vec::new() })
    }

    /// The folder as `user` sees it.
    fn folder(&self, f: &Folder, user: &str) -> Folder {
        match &self.root_of {
            Some((owner, area)) if owner != user => {
                Folder { parent_id: None, plugin: f.plugin.clone().or_else(|| area.clone()), ..f.clone() }
            }
            _ => f.clone(),
        }
    }
}

impl Done {
    /// A change read from the drive, as its effects were written here: local mode has one user,
    /// who sees all of it (docs/local/drive.md#读入).
    pub(crate) fn replayed(effects: Vec<Effect>, user: &str) -> Done {
        let side = Side::of(vec![user.to_owned()]);
        let seen = effects.into_iter().map(|effect| Seen { effect, before: side.clone(), after: side.clone(), kept: false }).collect();
        Done { seen, resync: Vec::new(), undid: Vec::new() }
    }

    /// Everything it did.
    /// `ops`, which made it, as they went: each `completion.undo` run here as the `undo` it was, for the history to tell
    /// what it undid. Those replayed from the drive went as they were written there.
    pub(crate) fn ops(&self, ops: &[Op]) -> Vec<Op> {
        let mut undid = self.undid.iter();
        ops.iter()
            .map(|op| match matches!(op, Op::CompletionUndo { .. }).then(|| undid.next()).flatten() {
                Some(&mutation) => Op::Undo { mutation },
                None => op.clone(),
            })
            .collect()
    }

    pub fn effects(&self) -> Vec<Effect> {
        self.seen.iter().filter(|s| !s.kept).map(|s| s.effect.clone()).collect()
    }

    /// Everyone it concerns, `actor` too.
    fn users<'a>(&'a self, actor: &'a str) -> BTreeSet<&'a str> {
        let mut users: BTreeSet<&str> =
            self.seen.iter().flat_map(|s| s.before.users.iter().chain(&s.after.users)).map(String::as_str).collect();
        users.insert(actor);
        users
    }

    /// What `user` sees of it.
    pub fn view(&self, user: &str) -> Vec<Effect> {
        self.seen
            .iter()
            .filter_map(|s| {
                let (b, a) = (s.before.has(user), s.after.has(user));
                match &s.effect {
                    Effect::Folder(change) => {
                        let seen = sided(change, b, a, s.kept)?;
                        let masked = match seen {
                            Change::Created(f) => Change::Created(s.after.folder(&f, user)),
                            Change::Deleted(f) => Change::Deleted(s.before.folder(&f, user)),
                            Change::Updated { before, after } => {
                                let (before, after) = (s.before.folder(&before, user), s.after.folder(&after, user));
                                if before == after {
                                    return None;
                                }
                                Change::Updated { before, after }
                            }
                        };
                        Some(Effect::Folder(masked))
                    }
                    Effect::Task(change) => sided(change, b, a, s.kept).map(Effect::Task),
                    Effect::Attachment(change) => sided(change, b, a, s.kept).map(Effect::Attachment),
                    Effect::AiJob(change) => sided(change, b, a, s.kept).map(Effect::AiJob),
                    Effect::Share(change) => sided(change, b, a, s.kept).map(Effect::Share),
                    Effect::Person(change) => sided(change, b, a, s.kept).map(Effect::Person),
                    Effect::Prefs(u) => (b && a && !s.kept).then(|| Effect::Prefs(u.clone())),
                    Effect::Device(change) => sided(change, b, a, s.kept).map(Effect::Device),
                    Effect::Plugin(change) => sided(change, b, a, s.kept).map(Effect::Plugin),
                    Effect::PluginData(change) => sided(change, b, a, s.kept).map(Effect::PluginData),
                    Effect::PluginBadge(change) => sided(change, b, a, s.kept).map(Effect::PluginBadge),
                    Effect::PluginMark(change) => sided(change, b, a, s.kept).map(Effect::PluginMark),
                    Effect::ReminderHandle(change) => sided(change, b, a, s.kept).map(Effect::ReminderHandle),
                    Effect::Dependency(link) => linked(link, b, a, s.kept).map(Effect::Dependency),
                    Effect::Completion(link) => linked(link, b, a, s.kept).map(Effect::Completion),
                }
            })
            .collect()
    }
}

/// A link as someone sees it who saw it before (`before`) or sees it after (`after`): one `kept`,
/// carried along with its task, comes to whoever sees it now and goes from whoever doesn't.
fn linked<T: Clone>(l: &Link<T>, before: bool, after: bool, kept: bool) -> Option<Link<T>> {
    match (l, kept, before, after) {
        (Link::Added(x), true, false, true) | (Link::Added(x), false, _, true) => Some(Link::Added(x.clone())),
        (Link::Added(x), true, true, false) | (Link::Removed(x), false, true, _) => Some(Link::Removed(x.clone())),
        _ => None,
    }
}

/// A change as someone sees it who saw what it changed (`before`) or sees what it made (`after`).
fn sided<T: Clone>(c: &Change<T>, before: bool, after: bool, kept: bool) -> Option<Change<T>> {
    match (c, before, after) {
        (Change::Updated { .. }, true, true) if kept => None,
        (Change::Updated { before: b, after: a }, true, true) => Some(Change::Updated { before: b.clone(), after: a.clone() }),
        (Change::Updated { before: b, .. }, true, false) => Some(Change::Deleted(b.clone())),
        (Change::Updated { after: a, .. }, false, true) => Some(Change::Created(a.clone())),
        (Change::Created(x), _, true) => Some(Change::Created(x.clone())),
        (Change::Deleted(x), true, _) => Some(Change::Deleted(x.clone())),
        _ => None,
    }
}

/// Where something is, as far as who can see it: its owner's own data, or a folder its owner shares.
#[derive(Clone, PartialEq, Eq)]
struct Space {
    owner: String,
    /// The shared folder.
    root: Option<FolderId>,
    members: Vec<String>,
    /// Those of the members who can only view it.
    viewers: Vec<String>,
    /// The plugin whose hidden folder it is in (docs/design/plugins/folders.md).
    hidden: Option<PluginId>,
    /// What the one making the change can't do there, being another than the plugin whose folder it is:
    /// change it, in a view-only one, or see it, in a hidden one.
    barred: Option<Access>,
}

impl Space {
    fn shared(&self) -> bool {
        self.root.is_some()
    }

    fn sees(&self, user: &str) -> bool {
        self.barred != Some(Access::Hidden) && (self.owner == user || self.members.iter().any(|m| m == user))
    }

    fn edits(&self, user: &str) -> bool {
        self.sees(user) && !self.viewers.iter().any(|v| v == user) && self.barred.is_none()
    }

    fn people(&self) -> Vec<String> {
        std::iter::once(&self.owner).chain(&self.members).cloned().collect()
    }

    fn side(&self) -> Side {
        Side::of(self.people())
    }

    /// As shared, it being folder `id`.
    fn share(&self, id: FolderId) -> Share {
        Share { folder_id: id, owner: self.owner.clone(), members: self.members.clone(), viewers: self.viewers.clone() }
    }
}

struct Cx<'a> {
    c: &'a Connection,
    user: &'a str,
    /// The token the change came with.
    token: &'a str,
    via: Option<String>,
    now: i64,
    done: Done,
    /// The plugin making the change, which may change its own folders.
    plugin: Option<PluginId>,
    /// Writing what the rules give, or what an import brings back, which plugins' folders bar to no one
    /// (docs/design/plugins/folders.md).
    unbarred: bool,
    /// The shared folder each folder looked at is in, known so far in this change.
    roots: RefCell<HashMap<FolderId, Option<FolderId>>>,
    /// The plugin's folder each folder looked at is in, known so far in this change: a hidden one
    /// around it, else the closest.
    areas: RefCell<HashMap<FolderId, Option<PluginFolder>>>,
    /// While undoing a change, the numbers its tasks had before it: those carried back along with a
    /// folder to someone else's get theirs again, when still free there.
    numbers: HashMap<TaskId, i64>,
    /// How many tasks this change makes in each folder with no place given.
    unplaced: HashMap<Option<FolderId>, usize>,
    /// Where those go before the others, the keys left for them once the first is made, the next one
    /// last.
    tops: HashMap<Option<FolderId>, Vec<SortKey>>,
}

impl<'a> Cx<'a> {
    fn new(c: &'a Connection, actor: &Actor<'a>, now: i64) -> Self {
        Cx {
            c,
            user: actor.user,
            token: actor.token_id,
            via: actor.via.map(str::to_owned),
            plugin: actor.plugin.cloned(),
            unbarred: false,
            now,
            done: Done::default(),
            roots: RefCell::default(),
            areas: RefCell::default(),
            numbers: HashMap::new(),
            unplaced: HashMap::new(),
            tops: HashMap::new(),
        }
    }

    fn push(&mut self, effect: Effect, before: Side, after: Side, kept: bool) {
        self.done.seen.push(Seen { effect, before, after, kept });
    }

    /// Of the tasks due some days after their prerequisites are done that this change concerns, gives
    /// those with all of them done the day it was made, `local`'s, and takes that back from those a
    /// prerequisite came to hold up in it (docs/design/dates.md#前置完成后的截止). Only on such changes, and
    /// not for a repeating prerequisite done before: its time come round again, by the clock or by an
    /// undo, it leaves its tasks be.
    fn settle(&mut self, local: &Now) -> Result<(), ApiError> {
        let mut concerned = BTreeSet::new();
        // A prerequisite that came to hold up a task, and the task.
        let mut held = HashSet::new();
        // Tasks that came to hold up those after them, or stopped.
        let mut turned = Vec::new();
        // Not what only came into or out of someone's view with a folder moved.
        for s in self.done.seen.iter().filter(|s| !s.kept) {
            match &s.effect {
                Effect::Task(Change::Created(t)) if t.due_after.is_some() => _ = concerned.insert(t.id),
                Effect::Task(Change::Updated { before, after }) => {
                    if after.due_after.is_some() {
                        concerned.insert(after.id);
                    }
                    let holds = holds_up(after, local);
                    if holds != holds_up(before, local) {
                        turned.push((after.id, holds));
                    }
                }
                Effect::Dependency(Link::Added(d)) => {
                    concerned.insert(d.after);
                    held.insert((d.before, d.after));
                }
                Effect::Dependency(Link::Removed(d)) => _ = concerned.insert(d.after),
                _ => {}
            }
        }
        for (id, holds) in turned {
            for d in store::task_dependencies(self.c, id)?.into_iter().filter(|d| d.before == id) {
                concerned.insert(d.after);
                if holds {
                    held.insert((d.before, d.after));
                }
            }
        }
        for id in concerned {
            let Some((t, owner)) = store::load_task(self.c, id)?.filter(|(t, _)| t.due_after.is_some()) else { continue };
            let mut holding = Vec::new();
            for d in store::task_dependencies(self.c, id)?.into_iter().filter(|d| d.after == id) {
                let (p, _) = store::load_task(self.c, d.before)?.expect("a dependency's tasks are there");
                if holds_up(&p, local) {
                    holding.push(p);
                }
            }
            let unlocked_on = match &t.unlocked_on {
                None if holding.is_empty() => Some(local.today.clone()),
                Some(_) if holding.iter().any(|p| held.contains(&(p.id, id)) && !comes_round(p)) => None,
                _ => continue,
            };
            // As the rules have it, in a plugin's view-only folder too.
            let unbarred = std::mem::replace(&mut self.unbarred, true);
            self.update_task(t.clone(), &owner, Task { unlocked_on, ..t }, None)?;
            self.unbarred = unbarred;
        }
        Ok(())
    }

    /// Those a task comes into view for meet who made it and who changed it last, when those are not
    /// among the people who see it: someone who has left, or who shares another folder it came
    /// from. Everyone who sees a task otherwise knows the others (docs/api.md#共享).
    fn introduce(&mut self) -> Result<(), ApiError> {
        let mut met: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
        for s in &self.done.seen {
            let Effect::Task(Change::Created(t) | Change::Updated { after: t, .. }) = &s.effect else { continue };
            let new = s.after.users.iter().filter(|u| !s.before.has(u));
            for author in [&t.created_by, &t.updated_by].into_iter().filter(|a| !s.after.has(a)) {
                met.entry(author.clone()).or_default().extend(new.clone().cloned());
            }
        }
        for (id, users) in met.into_iter().filter(|(_, users)| !users.is_empty()) {
            // Deleted since, they are no one to meet (docs/design.md#账号).
            let Some(person) = store::person(self.c, &id).optional()? else { continue };
            self.push(Effect::Person(Change::Created(person)), Side::default(), Side::of(users.into_iter().collect()), false);
        }
        Ok(())
    }
}
