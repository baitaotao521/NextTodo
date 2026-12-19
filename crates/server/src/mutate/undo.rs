//! Undoing a change: setting back what it changed, part by part, and leaving what changed since.

use std::collections::{BTreeMap, BTreeSet, HashSet};

use nexttodo_core::model::{
    Access, AiJob, Attachment, AttachmentId, Change, Completion, Completions, Date, Due, Effect, Folder, FolderId, Holder, JobState, Link,
    MutationId, PluginId, Repeat, Role, Share, Tag, Task, TaskId, Updated,
};
use nexttodo_core::tr;
use rusqlite::{Connection, OptionalExtension, params};

use crate::error::ApiError;
use crate::store;

use super::Cx;

/// `cur`'s due date with what changed from `b` to `a` set back to `b`, part by part: the date, the
/// time with the reminders, the start of its span with the reminders by it, and the repeat, the day
/// this time was moved from going with the date under the same repeat. Undoing moving a repeating task
/// on so keeps reminders or a repeat changed since, or cleared since with the due date; without a date
/// to go on, the other parts have nothing to come back to. The parts may not fit together, changed
/// since (`Due::check_span`).
fn restore_due(cur: &Option<Due>, b: &Option<Due>, a: &Option<Due>) -> Option<Due> {
    let (Some(b), Some(a)) = (b, a) else { return if b != a { b.clone() } else { cur.clone() } };
    let cur = cur.as_ref();
    let date = if b.date != a.date { Some(&b.date) } else { cur.map(|c| &c.date) };
    let timed = |d: &Due| (d.at.clone(), d.remind_on.clone());
    let (at, remind_on) = if timed(b) != timed(a) { timed(b) } else { cur.map(timed).unwrap_or_default() };
    let from = if b.from != a.from { b.from.clone() } else { cur.and_then(|c| c.from.clone()) };
    let rule = |d: &Due| d.repeat.clone().map(|r| Repeat { moved_from: None, ..r });
    let moved = |d: &Due| (d.date.clone(), d.repeat.as_ref().and_then(|r| r.moved_from.clone()));
    // The day it was moved from comes back with its date, or alone unless changed since.
    let back = b.date != a.date || moved(b) != moved(a) && cur.map(moved) == Some(moved(a));
    let repeat = if rule(b) != rule(a) || back && cur.map(rule) == Some(rule(b)) {
        b.repeat.clone()
    } else if b.date != a.date {
        cur.and_then(rule)
    } else {
        cur.and_then(|c| c.repeat.clone())
    };
    Some(Due { date: date?.clone(), at, remind_on, repeat, from })
}

/// `cur` with the people added between `b` and `a` taken off again and those taken off put back,
/// leaving those changed since.
fn restore_people(cur: &[String], b: &[String], a: &[String]) -> Vec<String> {
    let mut people: BTreeSet<String> = cur.iter().filter(|u| !a.contains(u) || b.contains(u)).cloned().collect();
    people.extend(b.iter().filter(|u| !a.contains(u)).cloned());
    people.into_iter().collect()
}

/// Tags `cur` with a change from `b` to `a` undone: those it added off, those it took off back, the
/// rest as they are now; all as they were, when none changed since.
fn restore_tags(cur: &[Tag], b: &[Tag], a: &[Tag]) -> Vec<Tag> {
    if cur == a {
        return b.to_vec();
    }
    let mut tags: Vec<Tag> = cur.iter().filter(|t| !a.contains(t) || b.contains(t)).cloned().collect();
    for t in b.iter().filter(|t| !a.contains(t)) {
        if !tags.contains(t) {
            tags.push(t.clone());
        }
    }
    tags
}

/// How often a task was done before a change and after it.
type Counted = (Option<Completions>, Option<Completions>);

/// How `effects`, one change, took how often task `id` was done, in order: before each change of it and after.
fn counted(effects: &[Effect], id: TaskId) -> impl Iterator<Item = Counted> + '_ {
    effects.iter().filter_map(move |e| match e {
        Effect::Task(Change::Updated { before, after }) if after.id == id && before.completions != after.completions => {
            Some((before.completions.clone(), after.completions.clone()))
        }
        _ => None,
    })
}

/// A change as undoing reads it: its number, all it did, what the user was given of that when only some of
/// it, its operations, and the plugin that made it.
type Logged = (i64, String, Option<String>, String, Option<PluginId>, Option<String>);

/// Whether a change that took how often a task was done from `before` to `after` is still the last
/// that counts, as `later`, how changes since took it, have it: each since took back the one before
/// it that still counted, or counted itself (docs/design/history.md).
fn still_last<T: PartialEq>(before: &T, after: &T, later: Vec<(T, T)>) -> bool {
    let changes: Vec<(&T, &T)> = std::iter::once((before, after)).chain(later.iter().map(|(b, a)| (b, a))).collect();
    still_counting(&changes) == [0]
}

/// Which of `changes`, in order, still count: those no change after took back. As `stillCounting` in
/// apps/web/src/domain/apply.ts.
/// Of `seen`, the change that marked task `task` done as it is now, as `doneBy` in apps/web/src/domain/apply.ts finds
/// it.
fn done_by(seen: &[Vec<Effect>], task: TaskId) -> Option<usize> {
    struct Turn {
        at: usize,
        was: Option<i64>,
        now: Option<i64>,
        counted: bool,
    }
    let mut turns: Vec<Turn> = Vec::new();
    for (at, effects) in seen.iter().enumerate() {
        for e in effects {
            let Effect::Task(Change::Updated { before, after }) = e else { continue };
            if after.id != task {
                continue;
            }
            let (was, now, counted) = (before.done_at, after.done_at, before.completions != after.completions);
            if was.is_some() && now.is_some() {
                if let Some(top) = turns.last_mut().filter(|t| t.now == was) {
                    top.now = now;
                }
            } else if was != now {
                if turns.last().is_some_and(|t| t.was == now && t.now == was && t.counted == counted) {
                    turns.pop();
                } else {
                    turns.push(Turn { at, was, now, counted });
                }
            }
        }
    }
    turns.last().filter(|t| t.was.is_none()).map(|t| t.at)
}

fn still_counting<T: PartialEq>(changes: &[(T, T)]) -> Vec<usize> {
    let mut counting: Vec<usize> = Vec::new();
    for (i, (b, a)) in changes.iter().enumerate() {
        match counting.last() {
            Some(&top) if changes[top].0 == *a && changes[top].1 == *b => _ = counting.pop(),
            _ => counting.push(i),
        }
    }
    counting
}

macro_rules! restore {
    ($cur:expr, $before:expr, $after:expr, $($field:ident),*) => {{
        let mut restored = $cur.clone();
        $(if $before.$field != $after.$field {
            restored.$field = $before.$field.clone();
        })*
        restored
    }};
}

/// Job `j` as it was before what is undone: what was being organized, failed, as what came of it was
/// thrown away or is undone now; its suggestions to look at, not to be taken again.
fn was(j: AiJob, now: i64) -> AiJob {
    let j = if j.state == JobState::Running { AiJob { state: JobState::Failed, error: Some(tr!("已撤销")), ..j } } else { j };
    AiJob { apply: false, updated_at: now, ..j }
}

impl Cx<'_> {
    /// Folder `f` as it comes back into `owner`'s data: a plugin's, the plugin removed there since, as theirs,
    /// as the removal left the plugin's others; but a hidden one, which no one else sees
    /// (docs/design/plugins/folders.md).
    pub(super) fn unclaimed(&self, f: Folder, owner: &str) -> Result<Folder, ApiError> {
        let gone = match &f.plugin {
            Some(p) if p.access != Access::Hidden => store::load_plugin(self.c, owner, &p.id)?.is_none_or(|p| p.package.is_none()),
            _ => false,
        };
        if gone { self.disowned(f, owner) } else { Ok(f) }
    }

    /// The change whose undoing takes back the last time task `task` was done, as `lastDone` in
    /// apps/web/src/domain/apply.ts finds it (docs/ui/dialogs.md).
    pub(super) fn completed_at(&self, task: &Task) -> Result<Option<MutationId>, ApiError> {
        if if task.done_at.is_none() { task.due.as_ref().and_then(|d| d.repeat.as_ref()).is_none() } else { task.dropped } {
            return Ok(None);
        }
        let mut rows = self.c.prepare(
            "SELECT m.id, m.effects, d.effects, m.plugin, m.hidden FROM mutations m JOIN deliveries d ON d.seq = m.seq AND d.user_id = ?2
             WHERE m.effects LIKE ?1 ORDER BY m.seq",
        )?;
        let logged = rows
            .query_map(params![format!("%{}%", task.id), self.user], |r| {
                Ok((
                    r.get::<_, MutationId>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, Option<PluginId>>(3)?,
                    r.get(4)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<(MutationId, String, Option<String>, Option<PluginId>, Option<String>)>>>()?;
        let mut seen = Vec::new();
        let mut changes: Vec<(usize, Counted)> = Vec::new();
        for (i, (_, all, own, _, _)) in logged.iter().enumerate() {
            let effects: Vec<Effect> = serde_json::from_str(own.as_ref().unwrap_or(all))?;
            changes.extend(counted(&effects, task.id).map(|c| (i, c)));
            seen.push(effects);
        }
        let pairs: Vec<Counted> = changes.iter().map(|(_, c)| c.clone()).collect();
        let Some(&last) = still_counting(&pairs).last() else { return Ok(None) };
        let (i, (was, now)) = &changes[last];
        let count = |c: &Option<Completions>| c.as_ref().map_or(0, |c| c.count.get());
        let done = count(now) > count(was) && *now == task.completions;
        let (id, all, own, plugin, hidden) = &logged[*i];
        // What undoing it leaves, in a plugin's hidden folders, is no other change.
        // As undoing it leaves them.
        let left = if plugin.is_some() && *plugin != self.plugin {
            super::hidden_seen(&seen[*i], own.as_ref().map(|_| all.clone()), hidden.clone())?
        } else {
            Vec::new()
        };
        let its = |e: &Effect| match e {
            Effect::Task(Change::Updated { after, .. }) => after.id == task.id,
            Effect::Completion(Link::Added(r) | Link::Removed(r)) => r.task_id == task.id,
            Effect::ReminderHandle(Change::Created(h) | Change::Deleted(h) | Change::Updated { before: h, .. }) => h.task == task.id,
            _ => false,
        };
        let alone = seen[*i].iter().enumerate().all(|(n, e)| left.contains(&n) || its(e));
        // The records it left as it left them: else undoing it fails.
        let mut left: BTreeMap<(&Date, u32), Option<&Completion>> = BTreeMap::new();
        for e in &seen[*i] {
            match e {
                Effect::Completion(Link::Added(r)) if r.task_id == task.id => left.insert((&r.due, r.again), Some(r)),
                Effect::Completion(Link::Removed(r)) if r.task_id == task.id => left.insert((&r.due, r.again), None),
                _ => None,
            };
        }
        let mut kept = true;
        for r in left.into_values().flatten() {
            kept &= store::load_completion(self.c, r.task_id, &r.due, r.again)?.as_ref() == Some(r);
        }
        Ok((done && alone && kept && (task.done_at.is_none() || done_by(&seen, task.id) == Some(*i))).then_some(*id))
    }

    /// How often task `id` was done, as each change since changed it, in order, up to this one so far:
    /// `rest`, what came after in the mutation numbered `seq`, then the mutations after it.
    fn completions_since(&self, seq: i64, id: TaskId, rest: &[Effect]) -> Result<Vec<Counted>, ApiError> {
        let mut since = self.c.prepare("SELECT effects FROM mutations WHERE seq > ?1 AND effects LIKE ?2 ORDER BY seq")?;
        let mut changes: Vec<Counted> = counted(rest, id).collect();
        for logged in since.query_map(params![seq, format!("%{id}%")], |r| r.get::<_, String>(0))? {
            let effects: Vec<Effect> = serde_json::from_str(&logged?)?;
            changes.extend(counted(&effects, id));
        }
        let done: Vec<Effect> = self.done.seen.iter().map(|s| s.effect.clone()).collect();
        changes.extend(counted(&done, id));
        Ok(changes)
    }

    /// Restores what a mutation changed, newest change first. Entities that were removed come back
    /// unchanged (same id, and number unless it is taken). Changes whose target is already gone or
    /// back are skipped; bringing something back into a folder or onto a task that is gone fails.
    ///
    /// Only a change the user saw all of can be undone, someone else's in a shared folder too, the
    /// AI jobs in it aside, with their attachments: those are each their owner's, who undoes their
    /// own. An attachment moved from a job to a task is, to everyone else, made there.
    pub(super) fn undo(&mut self, id: MutationId) -> Result<(), ApiError> {
        let row: Option<Logged> = self
            .c
            .query_row(
                "SELECT m.seq, m.effects, d.effects, m.ops, m.plugin, m.hidden FROM mutations m JOIN deliveries d ON d.seq = m.seq AND d.user_id = ?2
                 WHERE m.id = ?1 AND m.effects IS NOT NULL",
                params![id, self.user],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
            )
            .optional()?;
        let Some((seq, all, own, ops, plugin, hidden)) = row else {
            return Err(ApiError::not_found(tr!("待撤销的改动不存在或已过期")));
        };
        // A change not by a plugin went into plugins' view-only and hidden folders only as the rules have it:
        // the deadlines prerequisites give, an import; so does the user undoing it, not a plugin
        // (docs/design/plugins/folders.md).
        let unbarred = std::mem::replace(&mut self.unbarred, plugin.is_none() && self.plugin.is_none());
        // Settings changed as such are not undone (docs/ui/settings.md#跟着账号的设置); what renaming or
        // deleting a tag changed in them is, and so is that undone again.
        let settings_only = serde_json::from_str::<Vec<serde_json::Value>>(&ops)?.iter().all(|o| o["op"] == "prefs.set");
        let seen: Vec<Effect> = serde_json::from_str(own.as_ref().unwrap_or(&all))?;
        // Undone by others than the plugin that made it, what went on in hidden folders stays, as they see none
        // of it (docs/design/plugins/folders.md); so it does when a plugin undoes the user's change.
        let unseen = if plugin != self.plugin { super::hidden_seen(&seen, own.map(|_| all.clone()), hidden)? } else { Vec::new() };
        let all: Vec<Effect> = serde_json::from_str(&all)?;
        let owner = |c: &Change<Share>| match c {
            Change::Created(s) | Change::Deleted(s) | Change::Updated { before: s, .. } => s.owner.clone(),
        };
        if all.iter().any(|e| matches!(e, Effect::Share(c) if owner(c) != self.user)) {
            return Err(ApiError::forbidden(tr!("仅共享人可添加、移除成员或修改权限")));
        }
        // A request is its owner's alone: a change that made one, as handing a task back to AI add does, is
        // theirs to undo.
        let made = |list: &[Effect]| list.iter().filter(|e| matches!(e, Effect::AiJob(Change::Created(_)))).count();
        if made(&all) != made(&seen) {
            return Err(ApiError::forbidden(tr!("该批次中有无权查看的改动，无法撤销")));
        }
        let of_job = |a: &Attachment| matches!(a.holder, Holder::Job(_));
        let jobs: BTreeSet<AttachmentId> = all
            .iter()
            .filter_map(|e| match e {
                Effect::Attachment(Change::Created(a) | Change::Deleted(a)) if of_job(a) => Some(a.id),
                // Taken from a request to the tasks it made. Moved into one, a task's would be gone to the
                // others undoing it, the request keeping it.
                Effect::Attachment(Change::Updated { before, .. }) if of_job(before) => Some(before.id),
                _ => None,
            })
            .collect();
        let shared = |list: &[Effect]| -> Vec<Effect> {
            list.iter()
                .filter(|e| match e {
                    Effect::AiJob(_)
                    | Effect::Person(_)
                    | Effect::Prefs(_)
                    | Effect::Device(_)
                    | Effect::Plugin(_)
                    | Effect::PluginData(_)
                    | Effect::PluginBadge(_)
                    | Effect::PluginMark(_)
                    | Effect::ReminderHandle(_) => false,
                    Effect::Attachment(Change::Created(a) | Change::Deleted(a) | Change::Updated { before: a, .. }) => {
                        !jobs.contains(&a.id)
                    }
                    _ => true,
                })
                .map(|e| match e {
                    // A folder shared from within another has no parent for its members, and is as the
                    // plugin's folder it is in (Side::folder): where it stayed, that is all they don't see
                    // of it.
                    Effect::Folder(Change::Updated { before, after }) if before.parent_id == after.parent_id => {
                        Effect::Folder(Change::Updated {
                            before: Folder { parent_id: None, plugin: None, ..before.clone() },
                            after: Folder { parent_id: None, plugin: None, ..after.clone() },
                        })
                    }
                    e => e.clone(),
                })
                .collect()
        };
        if shared(&all) != shared(&seen) {
            return Err(ApiError::forbidden(tr!("该批次中有无权查看的改动，无法撤销")));
        }
        // For the tasks carried back with a folder, the numbers they had: while undoing this only.
        for e in &seen {
            if let Effect::Task(Change::Updated { before, .. }) = e {
                self.numbers.entry(before.id).or_insert(before.number);
            }
        }
        // A folder it made goes empty, in turn, freeing its name for one it deleted. Holding what was put
        // in it since, it waits for the end: what it made goes in turn before, what else stays, and the
        // folder with that.
        let ours: HashSet<FolderId> = seen
            .iter()
            .filter_map(|e| match e {
                Effect::Folder(Change::Created(f)) => Some(f.id),
                _ => None,
            })
            .collect();
        let mut made = Vec::new();
        // The tasks this brings back, or sets back to how often they were done: only their records come
        // back, one back from elsewhere having those it came back with. A deletion took the records out
        // before the task, so going backwards the task comes back first; a count is known up front, as
        // a time done again before a time kept a record each had its earlier record taken out after
        // the count went up.
        let mut counted: HashSet<TaskId> = seen
            .iter()
            .filter_map(|e| match e {
                Effect::Task(Change::Updated { before, after }) if before.completions != after.completions => Some(before.id),
                _ => None,
            })
            .collect();
        let edited: HashSet<_> = seen.windows(2).filter_map(|e| Effect::completion_edit(&e[0], &e[1]).map(|(r, _)| r.task_id)).collect();
        // Made by it, a task goes with its records: whatever they are now.
        let made_tasks: HashSet<TaskId> = seen
            .iter()
            .filter_map(|e| match e {
                Effect::Task(Change::Created(t)) => Some(t.id),
                _ => None,
            })
            .collect();
        let mut skip = None;
        for (i, effect) in seen.iter().cloned().enumerate().rev() {
            if skip == Some(i) || unseen.contains(&i) {
                continue;
            }
            match effect {
                Effect::Folder(Change::Created(f)) => match self.visible_folder(f.id)? {
                    Some((_, owner)) if only_folders_of(self.c, f.id, &HashSet::from([f.id]))? => self.delete_folder(f.id, &owner)?,
                    Some(_) => made.push(f.id),
                    None => {}
                },
                Effect::Folder(Change::Deleted(f)) => {
                    // Its ID taken again by one it made, which still holds what was put in it since.
                    if made.contains(&f.id) {
                        return Err(ApiError::conflict(tr!(
                            "文件夹“{{name}}”无法恢复：取代它的文件夹中已加入内容，请先移出",
                            name = f.name.as_str()
                        )));
                    }
                    if store::load_folder(self.c, f.id)?.is_none() {
                        let owner = self
                            .owner_in(f.parent_id)
                            .map_err(|_| ApiError::not_found(tr!("文件夹“{{name}}”原所在的文件夹已删除", name = f.name.as_str())))?;
                        let f = self.unclaimed(f, &owner)?;
                        self.create_folder(Folder { updated_at: self.now, ..f }, &owner)?;
                    }
                }
                Effect::Folder(Change::Updated { before: b, after: a }) => {
                    if let Some((cur, owner)) = self.visible_folder(b.id)? {
                        let mut restored = restore!(cur, b, a, parent_id, name, sort_key, sort_by, color, icon, description);
                        // Where it shows, which its plugin set, while it is as that left it: not one made again with
                        // its ID since, nor one whose plugin is gone; a plugin's folder made the user's stays theirs.
                        if b.plugin.is_some() && a.plugin.is_some() && b.plugin != a.plugin && cur.plugin == a.plugin {
                            restored.plugin = b.plugin.clone();
                        }
                        self.update_folder(cur, &owner, restored)?;
                    }
                }
                Effect::Task(Change::Created(t)) => {
                    if self.visible_task(t.id)?.is_some() {
                        self.delete_task(t.id)?;
                    }
                }
                Effect::Task(Change::Deleted(t)) => {
                    if store::load_task(self.c, t.id)?.is_none() {
                        let owner = self
                            .owner_in(t.folder_id)
                            .map_err(|_| ApiError::not_found(tr!("“{{title}}”原所在的文件夹已删除", title = t.title.as_str())))?;
                        let number = self.number(&owner, t.id, Some(t.number))?;
                        let restored =
                            Task { number, updated_at: self.now, updated_by: self.user.to_owned(), updated_via: self.via.clone(), ..*t };
                        counted.insert(t.id);
                        self.create_task(restored, &owner)?;
                    }
                }
                Effect::Task(Change::Updated { before: b, after: a }) => {
                    if let Some((cur, owner)) = self.visible_task(b.id)? {
                        // A date correction may reschedule a repeat even when its summary stays the same.
                        let moved = edited.contains(&b.id) && (b.due != a.due || b.start != a.start || b.done_at != a.done_at);
                        if (moved || b.completions != a.completions)
                            && (cur.completions != a.completions
                                || !still_last(&b.completions, &a.completions, self.completions_since(seq, b.id, &seen[i + 1..])?))
                        {
                            return Err(ApiError::conflict(tr!(
                                "“{{title}}”此后又完成或撤销过，请先撤销之后的那次",
                                title = cur.title.as_str()
                            )));
                        }
                        let mut restored = restore!(
                            cur,
                            b,
                            a,
                            folder_id,
                            title,
                            description,
                            done_at,
                            dropped,
                            paused,
                            start,
                            start_time,
                            start_reminders,
                            remind_at,
                            due_after,
                            unlocked_on,
                            completions,
                            sort_key
                        );
                        if b.done_at.is_some() && a.done_at.is_some() && b.dropped == a.dropped && cur.done_at != a.done_at {
                            restored.done_at = cur.done_at;
                        }
                        // A time without its date, which was cleared since, goes too; so does the day
                        // prerequisites were done, without a due date counting from it, and giving up
                        // one open since.
                        restored.start_time = restored.start_time.filter(|_| restored.start.is_some());
                        restored.fit_start_reminders();
                        restored.unlocked_on = restored.unlocked_on.filter(|_| restored.due_after.is_some());
                        restored.dropped &= restored.done_at.is_some();
                        // A due date `due_after` gave is given again.
                        let set = |t: &Task| t.due.clone().filter(|_| t.due_after.is_none());
                        restored.due = restore_due(&set(&cur), &set(&b), &set(&a));
                        // Set back part by part, the times may no longer fit together (docs/design/history.md).
                        super::check::check_times(&restored).map_err(|_| ApiError::conflict(tr!("之后又改了时间，无法撤销")))?;
                        restored.assignees = restore_people(&cur.assignees, &b.assignees, &a.assignees);
                        restored.tags = restore_tags(&cur.tags, &b.tags, &a.tags);
                        self.update_task(cur, &owner, restored, Some(b.number))?;
                    }
                }
                Effect::Dependency(Link::Added(d)) => {
                    if let Some(d) = store::load_dependency(self.c, d.before, d.after)?
                        && let Some((t, owner)) = self.visible_task(d.before)?
                    {
                        let space = self.space(&owner, t.folder_id)?;
                        self.delete_dependency(d, &space)?;
                    }
                }
                Effect::Dependency(Link::Removed(d)) => {
                    let (Some((b, b_owner)), Some((a, a_owner))) = (self.visible_task(d.before)?, self.visible_task(d.after)?) else {
                        return Err(ApiError::not_found(tr!("待恢复的依赖所关联的事项已删除")));
                    };
                    let space = self.space(&b_owner, b.folder_id)?;
                    // Moved apart since, they can't be linked again.
                    if store::load_dependency(self.c, d.before, d.after)?.is_none() && space == self.space(&a_owner, a.folder_id)? {
                        self.create_dependency(d, &space)?;
                    }
                }
                Effect::Completion(Link::Added(r)) => {
                    let replaced = i.checked_sub(1).and_then(|prev| {
                        let (old, _) = Effect::completion_edit(&seen[prev], &seen[i])?;
                        skip = Some(prev);
                        Some(old)
                    });
                    if let Some(cur) = store::load_completion(self.c, r.task_id, &r.due, r.again)?
                        && let Some((t, owner)) = self.visible_task(r.task_id)?
                    {
                        let space = self.space(&owner, t.folder_id)?;
                        if !made_tasks.contains(&r.task_id) && cur != r {
                            return Err(ApiError::conflict(tr!("该完成记录此后又被修改，请先撤销之后的改动")));
                        }
                        self.delete_completion(cur, &space)?;
                        if let Some(old) = replaced {
                            self.record_completion(old.clone())?;
                        }
                    }
                }
                Effect::Completion(Link::Removed(r)) => {
                    if counted.contains(&r.task_id)
                        && self.visible_task(r.task_id)?.is_some()
                        && store::load_completion(self.c, r.task_id, &r.due, r.again)?.is_none()
                    {
                        self.record_completion(r)?;
                    }
                }
                Effect::Attachment(Change::Created(a)) => {
                    if let Some((cur, side)) = self.visible_attachment(a.id)? {
                        self.delete_attachment(cur, side)?;
                    }
                }
                Effect::Attachment(Change::Deleted(a)) => {
                    if store::load_attachment(self.c, a.id)?.is_none() {
                        // Whoever uploaded it: what it belongs to says who sees it.
                        if store::load_file(self.c, a.file)?.is_none() {
                            return Err(ApiError::not_found(tr!("附件“{{name}}”的文件已不在服务器上", name = a.name.as_str())));
                        }
                        let side = self
                            .holder_side(a.holder)
                            .map_err(|_| ApiError::not_found(tr!("附件“{{name}}”所属的事项已删除", name = a.name.as_str())))?;
                        self.create_attachment(a, side)?;
                    }
                }
                Effect::Attachment(Change::Updated { before: b, after: a }) => {
                    if let Some((cur, side)) = self.visible_attachment(b.id)? {
                        let mut restored = restore!(cur, b, a, name, holder);
                        if b.file != a.file {
                            if store::load_file(self.c, b.file)?.is_none() {
                                return Err(ApiError::not_found(tr!("附件“{{name}}”的旧内容已清理，不能撤销", name = b.name.as_str())));
                            }
                            (restored.file, restored.media_type, restored.size) = (b.file, b.media_type, b.size);
                        }
                        self.update_attachment(cur, side, restored)?;
                    }
                }
                Effect::AiJob(Change::Created(j)) => {
                    if let Some(cur) = store::load_job(self.c, self.user, j.id)? {
                        let user = self.user;
                        self.delete_job(cur, user)?;
                    }
                }
                Effect::AiJob(Change::Deleted(j)) => {
                    if store::load_job(self.c, self.user, j.id)?.is_none() {
                        self.job_back(*j)?;
                    }
                }
                // Left for tidying with the tasks organizing added, or that undone, failed either way (not a
                // retry): as it was, while as it was left, if brought back since; back if gone, deleted or
                // handed to tidying (docs/ai.md#添加).
                Effect::AiJob(Change::Updated { before, after })
                    if after.state == JobState::Failed && (before.to_tidy || after.to_tidy) && before.folder_id == after.folder_id =>
                {
                    match store::load_job(self.c, self.user, after.id)? {
                        Some(cur) if AiJob { updated_at: after.updated_at, ..cur.clone() } == *after => {
                            let user = self.user;
                            self.update_job(cur, was(*before, self.now), user)?;
                        }
                        Some(_) => {}
                        None => self.job_back(*before)?,
                    }
                }
                // What renaming or deleting a tag changed in the user's tag styles and kept filters goes
                // back with it, each as long as it is as it left it (docs/design/tags.md#颜色和日历标记).
                Effect::Prefs(Updated { before: b, after: a }) if !settings_only => {
                    let cur = store::prefs(self.c, self.user)?;
                    let back = cur.put_back(&b, &a).map_err(ApiError::conflict)?;
                    self.set_prefs(cur, back)?;
                }
                // Starting, failing and retrying are the job's own course, not undone; nor are names, the
                // other settings (docs/ui/settings.md#跟着账号的设置) and devices (docs/design.md#远程锁定和解锁).
                Effect::AiJob(Change::Updated { .. })
                | Effect::Person(_)
                | Effect::Prefs(_)
                | Effect::Device(_)
                | Effect::Plugin(_)
                | Effect::PluginData(_)
                | Effect::PluginBadge(_)
                | Effect::PluginMark(_)
                | Effect::ReminderHandle(_) => {}
                Effect::Share(change) => {
                    let unshared = |s: &Share| Share { members: Vec::new(), viewers: Vec::new(), ..s.clone() };
                    let (b, a) = match change {
                        Change::Created(a) => (unshared(&a), a),
                        Change::Updated { before, after } => (before, after),
                        Change::Deleted(b) => (b.clone(), unshared(&b)),
                    };
                    let Some((f, owner)) = self.visible_folder(b.folder_id)? else { continue };
                    // Those it added go, those it took off come back as they were, and those whose role it
                    // changed have it back, as far as nothing has done so since.
                    let (now, viewing) = (store::members(self.c, f.id)?, store::viewers(self.c, f.id)?);
                    let role = |user: &String| if b.viewers.contains(user) { Role::View } else { Role::Edit };
                    for user in a.members.iter().filter(|u| !b.members.contains(u) && now.contains(u)) {
                        self.remove_member(&f, &owner, user)?;
                    }
                    for user in b.members.iter().filter(|u| !a.members.contains(u) && !now.contains(u)) {
                        // Deleted since, they are not back (docs/design.md#账号).
                        let Some(person) = store::person(self.c, user).optional()? else { continue };
                        self.add_member(&f, &owner, person)?;
                        self.set_role(&f, &owner, user, role(user))?;
                    }
                    for user in b.members.iter().filter(|u| a.members.contains(u) && now.contains(u)) {
                        let became = a.viewers.contains(user);
                        if b.viewers.contains(user) != became && viewing.contains(user) == became {
                            self.set_role(&f, &owner, user, role(user))?;
                        }
                    }
                }
            }
        }
        for id in made {
            if let Some((_, owner)) = self.visible_folder(id)?
                && only_folders_of(self.c, id, &ours)?
            {
                self.delete_folder(id, &owner)?;
            }
        }
        self.numbers.clear();
        self.unbarred = unbarred;
        Ok(())
    }

    fn job_back(&mut self, j: AiJob) -> Result<(), ApiError> {
        if let Some(f) = j.folder_id
            && self.visible_folder(f)?.is_none()
        {
            return Err(ApiError::not_found(tr!("AI 整理请求原所在的文件夹已删除")));
        }
        self.create_job(was(j, self.now))
    }

    fn visible_folder(&self, id: FolderId) -> Result<Option<(Folder, String)>, ApiError> {
        match self.folder(id) {
            Ok(found) => Ok(Some(found)),
            Err(e) if e.code() == "not_found" => Ok(None),
            Err(e) => Err(e),
        }
    }

    fn visible_task(&self, id: TaskId) -> Result<Option<(Task, String)>, ApiError> {
        match self.task(id) {
            Ok(found) => Ok(Some(found)),
            Err(e) if e.code() == "not_found" => Ok(None),
            Err(e) => Err(e),
        }
    }
}

/// Whether nothing is in a folder but folders in `only`, and in them the same: no task, no AI job.
fn only_folders_of(c: &Connection, id: FolderId, only: &HashSet<FolderId>) -> rusqlite::Result<bool> {
    Ok(store::subtree_tasks(c, id)?.is_empty()
        && store::subtree_jobs(c, id)?.is_empty()
        && store::subtree_folders(c, id)?.iter().all(|f| only.contains(&f.id)))
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_time_done_is_still_the_last_as_the_fixtures_say() {
        #[derive(serde::Deserialize)]
        struct Case {
            name: String,
            done: (i64, i64),
            later: Vec<(i64, i64)>,
            last: bool,
        }
        let cases: Vec<Case> = serde_json::from_str(include_str!("../../../../fixtures/undo-done.json")).unwrap();
        for c in cases {
            assert_eq!(super::still_last(&c.done.0, &c.done.1, c.later), c.last, "{}", c.name);
        }
    }

    #[test]
    fn undoing_a_time_moved_only_this_time_and_done_keeps_a_repeat_changed_since() {
        let due = |v: serde_json::Value| Some(serde_json::from_value::<super::Due>(v).unwrap());
        let moved = due(
            serde_json::json!({ "date": "2026-12-18", "repeat": { "every": 1, "unit": "month", "from": "due", "moved_from": "2026-12-15" } }),
        );
        let done = due(serde_json::json!({ "date": "2027-01-15", "repeat": { "every": 1, "unit": "month", "from": "due" } }));
        assert_eq!(super::restore_due(&done, &moved, &done), moved);
        let weekly = due(serde_json::json!({ "date": "2027-01-15", "repeat": { "every": 1, "unit": "week", "from": "due" } }));
        let undone = due(serde_json::json!({ "date": "2026-12-18", "repeat": { "every": 1, "unit": "week", "from": "due" } }));
        assert_eq!(super::restore_due(&weekly, &moved, &done), undone);
        let unmoved = due(serde_json::json!({ "date": "2026-12-18", "repeat": { "every": 1, "unit": "month", "from": "due" } }));
        assert_eq!(super::restore_due(&unmoved, &moved, &unmoved), moved);
    }
}
