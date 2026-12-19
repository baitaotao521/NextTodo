//! Tools that change data. Each one builds its operations from the data inside the transaction that
//! applies them, so paths and numbers resolve against exactly what the change applies to.

use std::cmp::Reverse;
use std::collections::{HashMap, HashSet};

use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64;
use nexttodo_core::board::{Board, Now, Status};
use nexttodo_core::model::{
    AddTo, Attachment, AttachmentId, BuiltIn, Change, Date, DefaultReminders, DefaultRow, Description, Device, DeviceId, DeviceName, Due,
    DueAfter, DueFrom, Effect, Enabled, EnabledKind, FileId, FileName, FileSize, Filter, Filters, FolderId, MAX_NAME, MediaType, Misfit,
    MutationId, Name, Plugin, PluginId, Remind, RemindAt, Repeat, RepeatFrom, Role, SortBy, Tag, TagPlace, Task, TaskId, Time, Title,
    Updated, follow,
};
use nexttodo_core::ops::{MAX_OPS, Op};
use nexttodo_core::sort_key::SortKey;
use nexttodo_core::tr;
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::json;
use uuid::Uuid;

use super::args::{
    AddArgs, ApplyArgs, AttachArgs, AutoUpdateArgs, CopyArgs, DeleteArgs, DepArgs, DescribeArgs, DetachArgs, DeviceArgs, DoneArgs,
    DoneWhen, DropArgs, DueText, EditArgs, EnableArgs, FilterArg, LockArgs, MkdirArgs, Monthly, MoveArgs, OnArg, PeriodText, Plan, PlanRef,
    PlanTask, RemindText, RenameArgs, RepeatText, Replace, RollbackArgs, ScopeArgs, SetPrefsArgs, ShareArgs, SortArgs, StyleArgs, TagArgs,
    TaskRef, TasksArgs, UndoArgs, UninstallArgs, UnshareArgs, task_ref,
};
use super::dates::{
    RepeatGiven, defaults_for, due, due_after, lunar_days, new_due, no_span, on_days, others, repeat, repeating_after, when, when_due,
};
use super::log::{self, Names};
use super::text::{self, task_view};
use super::{Output, WriteFn, find_folder, find_task, person};
use crate::attachments::copy_file;
use crate::auth::Auth;
use crate::error::ApiError;
use crate::files::Files;
use crate::mutate::{self, Actor};
use crate::plugins::CheckedPackage;
use crate::store::{self, StoredFile};

/// What write tools build from.
pub struct WriteCx<'a> {
    pub c: &'a Connection,
    pub user: &'a str,
    /// The API token's name, none for the user's own devices.
    pub via: Option<&'a str>,
    pub board: &'a Board<'a>,
    /// As the user gave it: a repeating task done needs it.
    pub today: Option<Date>,
    pub now: i64,
    pub files: &'a Files,
}

/// The operations a write tool wants applied.
pub struct Write {
    pub ops: Vec<Op>,
    /// Show what would change without saving it.
    pub preview: bool,
}

impl From<Vec<Op>> for Write {
    fn from(ops: Vec<Op>) -> Self {
        Write { ops, preview: false }
    }
}

/// Runs a write tool: its output, and the users its change went to.
pub fn run(
    c: &mut Connection,
    auth: &Auth,
    files: &Files,
    id: MutationId,
    now: i64,
    local: Option<Now>,
    build: &WriteFn,
) -> Result<(Output, Vec<String>), ApiError> {
    let actor = Actor { user: &auth.user_id, token_id: &auth.token_id, via: auth.via(), plugin: None };
    let tx = c.transaction()?;
    if let Some(output) = earlier(&tx, &actor, id)? {
        return Ok((output, Vec::new()));
    }
    let (ops, done) = match attempt(&tx, &actor, files, now, local.clone(), build)? {
        Attempt::Preview(output) => return Ok((output, Vec::new())),
        Attempt::Made { ops, done } => (ops, done),
    };
    let recorded = mutate::record(&tx, &actor, id, &ops, &done, now)?;
    let output = reported(&tx, &auth.user_id, now, local, recorded.seq, &done.view(&auth.user_id))?;
    tx.commit()?;
    Ok((output, recorded.to))
}

/// The answer to tool change `id` made before: a retry gets the first answer again, not one made
/// from what has changed since.
pub(crate) fn earlier(c: &Connection, actor: &Actor, id: MutationId) -> Result<Option<Output>, ApiError> {
    let Some(done) = mutate::earlier(c, actor, id)? else { return Ok(None) };
    let reply: Option<String> = c.query_row("SELECT reply FROM mutations WHERE seq = ?1", [done.seq], |r| r.get(0))?;
    Ok(Some(match reply {
        Some(reply) => serde_json::from_str(&reply)?,
        // Past the retention period, sent by an app rather than through a tool, or made through a
        // drive with this app stopped before it was written here. Only the receipt is given: the old
        // effects cannot be read against today's folders.
        None => {
            Output { text: tr!("批次 {{batch}} 已保存，本次未重复生效", batch = done.seq), data: json!({ "batch": done.seq }) }
        }
    }))
}

/// What a write tool does on `c`.
pub(crate) enum Attempt {
    /// It only shows what it would do.
    Preview(Output),
    Made {
        ops: Vec<Op>,
        done: mutate::Done,
    },
}

/// Builds the tool's operations from the data on `c` and applies them there, the caller to record or
/// roll them back.
pub(crate) fn attempt(
    c: &Connection,
    actor: &Actor,
    files: &Files,
    now: i64,
    local: Option<Now>,
    build: &WriteFn,
) -> Result<Attempt, ApiError> {
    let user = actor.user;
    let snap = store::shown(c, user)?;
    let today = local.as_ref().map(|l| l.today.clone());
    let board = Board::new(&snap, local.clone().unwrap_or_else(|| Now::utc(now)), user);
    let write = build(&WriteCx { c, user, via: actor.via, board: &board, today, now, files })?;
    let done = mutate::run(c, actor, &write.ops, now, board.now())?;
    if write.preview {
        // Rendered before rolling back, so it still sees what it would have made.
        return Ok(Attempt::Preview(rendered(c, user, now, local, None, &done.view(user))?));
    }
    Ok(Attempt::Made { ops: write.ops, done })
}

/// The answer to a tool change recorded as `batch`, read against the data after it, and kept for a
/// retry.
pub(crate) fn reported(
    c: &Connection,
    user: &str,
    now: i64,
    local: Option<Now>,
    batch: i64,
    effects: &[Effect],
) -> Result<Output, ApiError> {
    let output = rendered(c, user, now, local, Some(batch), effects)?;
    c.execute("UPDATE mutations SET reply = ?1 WHERE seq = ?2", params![serde_json::to_string(&output)?, batch])?;
    Ok(output)
}

fn rendered(c: &Connection, user: &str, now: i64, local: Option<Now>, batch: Option<i64>, effects: &[Effect]) -> Result<Output, ApiError> {
    // As the history tells it: without what went on in plugins' hidden folders.
    let hidden = mutate::hidden(c, user, effects)?;
    let effects: Vec<Effect> = effects.iter().enumerate().filter(|(i, _)| !hidden.contains(i)).map(|(_, e)| e.clone()).collect();
    let after = store::shown(c, user)?;
    let b = Board::new(&after, local.unwrap_or_else(|| Now::utc(now)), user);
    let names = Names::new(&after, user, store::people(c, log::strangers(&after, &effects))?);
    Ok(report(&b, names, &after.devices, batch, &effects))
}

/// What a change did, read with the `names` from after it.
fn report(b: &Board, mut names: Names, devices: &[Device], batch: Option<i64>, effects: &[Effect]) -> Output {
    let mut lines = Vec::new();
    if batch.is_none() {
        lines.push(tr!("预览（未保存）："));
    }
    let (said, changes) = log::changes(effects, &mut names, 20);
    lines.extend(said);
    // Settings, which are not undone: as they are now.
    if let [Effect::Prefs(Updated { after, .. })] = effects {
        lines.push(tr!("设置已修改，当前为："));
        lines.extend(text::prefs(after, b).0);
        return Output { text: lines.join("\n"), data: json!({ "batch": batch, "changes": changes }) };
    }
    if let [Effect::Device(Change::Updated { before, after })] = effects
        && let Some(r) = &after.request
        && before.request != after.request
    {
        lines.push(if r.lock {
            tr!("已请求锁定 {{device}}，该设备联网后将锁定", device = after.name.as_str())
        } else {
            tr!("已请求解锁 {{device}}，该设备须在 2 分钟内联网才会解锁，超时作废", device = after.name.as_str())
        });
        return Output { text: lines.join("\n"), data: json!({ "batch": batch, "device": after }) };
    }
    // Named, or a note written: as it is now.
    if let Some(Effect::Device(Change::Updated { after, .. })) = effects.last()
        && effects.iter().all(|e| matches!(e, Effect::Device(_)))
    {
        lines.push(tr!("设备已修改：{{device}}", device = text::device(after)));
        return Output { text: lines.join("\n"), data: json!({ "batch": batch, "device": after }) };
    }
    // Where plugins are on and what they keep, which is not undone either: as it is now. A removal also
    // leaves the user the folders the plugin showed, told above.
    let removal = effects.iter().any(|e| matches!(e, Effect::Plugin(Change::Deleted(_))));
    if removal
        || !effects.is_empty()
            && effects
                .iter()
                .all(|e| matches!(e, Effect::Plugin(_) | Effect::PluginData(_) | Effect::PluginBadge(_) | Effect::PluginMark(_)))
    {
        let now: Vec<&Plugin> = effects
            .iter()
            .filter_map(|e| match e {
                Effect::Plugin(Change::Created(p) | Change::Updated { after: p, .. }) => Some(p),
                _ => None,
            })
            .collect();
        let (mut data_gone, mut badges_gone, mut marks_gone) = (0, 0, 0);
        for e in effects {
            let (before, after) = match e {
                Effect::PluginData(Change::Created(d) | Change::Updated { after: d, .. }) => {
                    lines.push(tr!("已保存插件的数据：{{key}}", key = d.key.as_str()));
                    continue;
                }
                Effect::PluginData(Change::Deleted(_)) => {
                    data_gone += 1;
                    continue;
                }
                Effect::PluginBadge(Change::Deleted(_)) => {
                    badges_gone += 1;
                    continue;
                }
                Effect::PluginMark(Change::Deleted(_)) => {
                    marks_gone += 1;
                    continue;
                }
                Effect::Plugin(Change::Created(p)) => (None, p),
                Effect::Plugin(Change::Updated { before, after }) => (before.package.as_ref(), after),
                Effect::Plugin(Change::Deleted(p)) => {
                    lines.push(tr!("已删除插件：{{name}}（{{id}}）", name = text::plugin_name(p), id = p.id.as_str()));
                    continue;
                }
                _ => continue,
            };
            let mut line = text::plugin(after, devices) + &text::scope(b, after).map_or_else(String::new, |paths| text::scope_said(&paths));
            if !after.auto_update {
                line += &tr!("；不自动更新");
            }
            lines.push(line);
            // Installed, another version, or one imported turned on: what it may do now.
            if let Some(k) = &after.package
                && before.is_none_or(|b| b.file != k.file || b.unconfirmed)
            {
                lines.push(format!("  {}", tr!("权限：{{permissions}}", permissions = text::permissions(&k.manifest))));
            }
        }
        if data_gone > 0 {
            lines.push(tr!("已删除插件的数据 {{count}} 项", count = data_gone));
        }
        if badges_gone > 0 {
            lines.push(tr!("已移除插件的小标签 {{count}} 个", count = badges_gone));
        }
        if marks_gone > 0 {
            lines.push(tr!("已移除插件在日历上的标记 {{count}} 个", count = marks_gone));
        }
        return Output { text: lines.join("\n"), data: json!({ "batch": batch, "plugins": now }) };
    }
    if effects.is_empty() {
        lines.push(tr!("无变化"));
    }
    let mut unlocked: Vec<&Task> = Vec::new();
    for e in effects {
        if let Effect::Task(Change::Updated { before, after }) = e
            && b.holds_up(before)
            && let Some(t) = b.task(after.id)
            && !b.holds_up(t)
        {
            for a in b.after(t) {
                if b.status(a) == Status::Ready && !unlocked.iter().any(|u| u.id == a.id) {
                    unlocked.push(a);
                }
            }
        }
    }
    b.sort(&mut unlocked);
    let mut data = json!({ "batch": batch, "changes": changes });
    match unlocked.as_slice() {
        [] => {}
        [t] => lines.push(tr!("解锁 {{task}}", task = text::item(b, t))),
        list => {
            let tasks = list.iter().map(|t| text::item(b, t)).collect::<Vec<_>>().join(&tr!("、"));
            lines.push(tr!("解锁 {{count}} 项：{{tasks}}", count = list.len(), tasks = tasks));
        }
    }
    if !unlocked.is_empty() {
        data["unlocked"] = unlocked.iter().map(|t| task_view(b, t)).collect();
    }
    // One that changed nothing has nothing to undo.
    if let Some(batch) = batch
        && !effects.is_empty()
    {
        lines.push(tr!("批次 {{batch}}，可撤销", batch = batch));
    }
    Output { text: lines.join("\n"), data }
}

/// Finds folders by path, adding operations to create the ones that are missing.
struct Folders<'a, 'b> {
    board: &'a Board<'b>,
    made: HashMap<String, FolderId>,
}

impl Folders<'_, '_> {
    /// The folder at `path` and its path written out in full. In a folder someone else shares, made
    /// in there: that folder itself has to be there.
    fn ensure(&mut self, ops: &mut Vec<Op>, path: &str) -> Result<(Option<FolderId>, String), ApiError> {
        let (mut cur, mut full) = (None, String::new());
        let mut names = path.split('/').map(str::trim).filter(|s| !s.is_empty());
        if path.trim_start().starts_with('@') {
            full = format!("{}/{}", names.next().unwrap_or_default(), names.next().unwrap_or_default());
            cur = find_folder(self.board, &full)?;
        }
        for name in names {
            full = format!("{full}/{name}");
            let existing =
                self.made.get(&full).copied().or_else(|| self.board.subfolders(cur).iter().find(|f| f.name.as_str() == name).map(|f| f.id));
            cur = Some(match existing {
                Some(id) => id,
                None => {
                    let id = FolderId(Uuid::now_v7());
                    let name = Name::try_from(name.to_owned()).map_err(|m| ApiError::invalid(m, None))?;
                    ops.push(Op::FolderCreate {
                        access: None,
                        show: None,
                        id,
                        name,
                        parent_id: cur,
                        sort_key: None,
                        sort_by: None,
                        color: None,
                        icon: None,
                        description: Default::default(),
                    });
                    self.made.insert(full.clone(), id);
                    id
                }
            });
        }
        Ok((cur, if full.is_empty() { "/".into() } else { full }))
    }
}

pub(crate) struct PlannedTask {
    pub id: TaskId,
    pub fields: PlanTask,
    pub done: bool,
    pub done_at: Option<i64>,
}

impl From<PlanTask> for PlannedTask {
    fn from(fields: PlanTask) -> Self {
        Self { id: TaskId(Uuid::now_v7()), fields, done: false, done_at: None }
    }
}

/// The numbers in an AI plan are those of the tasks the model was shown, which must still be there.
pub(crate) fn plan_into(
    b: &Board,
    folder: Option<FolderId>,
    tasks: Vec<PlannedTask>,
    shown: &HashMap<i64, TaskId>,
) -> Result<Vec<Op>, ApiError> {
    build_plan(b, &b.path(folder), tasks, &|n| shown.get(&n).copied().filter(|&id| b.task(id).is_some()))
}

/// The user's own tasks by number, as tools take them.
fn mine<'a>(b: &'a Board) -> impl Fn(i64) -> Option<TaskId> + 'a {
    |n| b.task_by_number(b.me(), n).map(|t| t.id)
}

/// The user ids of people in shared folders given by username.
fn people(b: &Board, usernames: &[String]) -> Result<Vec<String>, ApiError> {
    usernames.iter().map(|u| Ok(person(b, u)?.id.clone())).collect()
}

/// The operations a plan amounts to; `number` finds the tasks plain numbers in it stand for.
fn plan_ops(b: &Board, plan: Plan, number: &dyn Fn(i64) -> Option<TaskId>) -> Result<Vec<Op>, ApiError> {
    build_plan(b, plan.folder.as_deref().unwrap_or("/"), plan.tasks.into_iter().map(PlannedTask::from).collect(), number)
}

fn build_plan(b: &Board, folder: &str, tasks: Vec<PlannedTask>, number: &dyn Fn(i64) -> Option<TaskId>) -> Result<Vec<Op>, ApiError> {
    let mut ops = Vec::new();
    let mut folders = Folders { board: b, made: HashMap::new() };
    let (base, base_path) = folders.ensure(&mut ops, folder)?;
    let mut refs = HashMap::new();
    for PlannedTask { fields, id, .. } in &tasks {
        let Some(name) = &fields.name else { continue };
        if task_ref(name).is_some() {
            return Err(ApiError::invalid(tr!("ref“{{name}}”将被识别为事项编号，请改用非数字的名称", name = name), None));
        }
        if refs.insert(name.clone(), *id).is_some() {
            return Err(ApiError::invalid(tr!("计划中有多个事项的 ref 均为“{{name}}”", name = name), None));
        }
    }
    let own = |n: i64| number(n).ok_or_else(|| ApiError::not_found(tr!("不存在事项 #{{n}}", n = n)));
    let resolve = |r: &PlanRef| -> Result<TaskId, ApiError> {
        match r {
            PlanRef::Number(n) => own(*n),
            PlanRef::Name(s) => match task_ref(s) {
                Some((None, n)) => own(n),
                Some((Some(user), number)) => Ok(find_task(b, &TaskRef { user: Some(user.to_owned()), number })?.id),
                None => refs.get(s).copied().ok_or_else(|| ApiError::invalid(tr!("计划中无 ref 为“{{s}}”的事项", s = s), None)),
            },
        }
    };
    let mut links = Vec::new();
    for PlannedTask { id, fields, done, done_at } in tasks {
        let PlanTask {
            name: _,
            title,
            description,
            folder,
            start,
            due: due_text,
            due_after,
            remind,
            repeat: repeat_text,
            repeat_from,
            repeat_until,
            assign,
            tags,
            after,
            before,
        } = fields;
        let folder_id = match folder {
            None => base,
            Some(p) if p.trim_start().starts_with(['/', '@']) => folders.ensure(&mut ops, &p)?.0,
            Some(p) => folders.ensure(&mut ops, &format!("{base_path}/{p}"))?.0,
        };
        let (start, start_time) = match start.map(|s| when(s, b.now(), None, "start")).transpose()? {
            Some((date, time)) => (Some(date), time),
            None => (None, None),
        };
        let repeat = RepeatGiven { rule: repeat_text, from: repeat_from, until: repeat_until, region: b.prefs().region() };
        let remind = remind.unwrap_or_else(|| {
            let due = due_text.as_ref().map(DueText::timed).or(due_after.as_ref().map(|a| a.time.is_some()));
            let from = due_text.as_ref().and_then(DueText::span);
            defaults_for(b.prefs().reminders.as_ref(), due, from, start.as_ref().map(|_| start_time.is_some()))
        });
        let (start_reminders, remind_at) = others(remind.start, remind.at, start.as_ref().map(|s| (s, start_time.as_ref())), b.now())?;
        let (due, due_after) = new_due(due_text, due_after, remind.due, remind.from, repeat, start.as_ref(), b.now())?;
        ops.push(Op::TaskCreate {
            id,
            title,
            folder_id,
            description: description.unwrap_or_default(),
            start,
            start_time,
            start_reminders,
            remind_at,
            due,
            due_after,
            sort_key: None,
            done,
            done_at,
            assignees: people(b, &assign)?,
            tags,
        });
        for r in &after {
            links.push((resolve(r)?, id));
        }
        for r in &before {
            links.push((id, resolve(r)?));
        }
    }
    let mut seen = HashSet::new();
    ops.extend(links.into_iter().filter(|l| seen.insert(*l)).map(|(before, after)| Op::DepAdd { before, after }));
    Ok(ops)
}

pub fn add(w: &WriteCx, a: AddArgs) -> Result<Write, ApiError> {
    let b = w.board;
    let task = PlanTask {
        name: None,
        title: a.title,
        description: a.description,
        folder: None,
        start: a.start,
        due: a.due,
        due_after: a.due_after,
        remind: a.remind,
        repeat: a.repeat,
        repeat_from: a.repeat_from,
        repeat_until: a.repeat_until,
        assign: a.assign,
        tags: a.tags,
        after: plan_refs(a.after),
        before: plan_refs(a.before),
    };
    plan_ops(b, Plan { folder: a.folder, tasks: vec![task] }, &mine(b)).map(Write::from)
}

/// Tasks given by number, as a plan has them.
fn plan_refs(refs: Vec<TaskRef>) -> Vec<PlanRef> {
    refs.iter().map(|r| PlanRef::Name(r.to_string())).collect()
}

pub fn apply(w: &WriteCx, a: ApplyArgs) -> Result<Write, ApiError> {
    let b = w.board;
    if a.plan.tasks.is_empty() {
        return Err(ApiError::invalid(tr!("计划至少包含一个事项"), Some("plan.tasks".into())));
    }
    Ok(Write { ops: plan_ops(b, a.plan, &mine(b))?, preview: a.dry_run })
}

pub fn edit(w: &WriteCx, a: EditArgs) -> Result<Write, ApiError> {
    let t = find_task(w.board, &a.task)?;
    let mut completion = None;
    let mut done_at = None;
    if let Some(at) = &a.done_at {
        let invalid = |message| ApiError::invalid(message, Some("done_at".into()));
        if t.due.as_ref().is_some_and(|d| d.repeat.is_some()) {
            let r = w
                .board
                .completions()
                .iter()
                .filter(|r| r.task_id == t.id && !r.deleted)
                .max_by(|a, b| (&a.done, &a.due, a.again).cmp(&(&b.done, &b.due, b.again)))
                .ok_or_else(|| ApiError::not_found(tr!("该事项无完成记录")))?;
            completion = Some(Op::CompletionUpdate { task_id: t.id, due: r.due.clone(), again: r.again, done: at.date.clone() });
        } else if t.done_at.is_some() {
            done_at = Some(at.at(w.board.now(), w.now, t.done_at).map_err(invalid)?);
        } else {
            return Err(invalid(tr!("只能修改已结束事项的完成时间或重复事项的完成记录")));
        }
    }
    let Edit { id, title, description, start, start_reminders, remind_at, due, due_after, assign, unassign, tag, untag } =
        edit_fields(w.board, t, a, w.board.prefs().reminders.as_ref())?;
    // A start date given without a time starts at the start of its day; cleared, its time goes too.
    let (start, start_time) = match start {
        None => (None, None),
        Some(None) => (Some(None), None),
        Some(Some((date, time))) => (Some(Some(date)), Some(time)),
    };
    let op = Op::TaskUpdate {
        id,
        folder_id: None,
        title,
        description,
        start,
        start_time,
        start_reminders,
        remind_at,
        due,
        due_after,
        sort_key: None,
        done: None,
        done_at,
        today: None,
        occurrence: None,
        paused: None,
        assign,
        unassign,
        tag,
        untag,
    };
    Ok(std::iter::once(op).chain(completion).collect::<Vec<_>>().into())
}

/// The fields `edit` sets on a task, the due date in full; `None` where it leaves one as it is; and
/// who is to do it as well or no longer, by user id.
pub(crate) struct Edit {
    pub id: TaskId,
    pub title: Option<Title>,
    pub description: Option<Description>,
    pub start: Option<Option<(Date, Option<Time>)>>,
    pub start_reminders: Option<Vec<Remind>>,
    pub remind_at: Option<Vec<RemindAt>>,
    pub due: Option<Option<Due>>,
    pub due_after: Option<Option<DueAfter>>,
    pub assign: Vec<String>,
    pub unassign: Vec<String>,
    pub tag: Vec<Tag>,
    pub untag: Vec<Tag>,
}

/// What `edit` changes in task `t`: also what AI tidying suggests changing in a task. Reminders not given
/// follow the due date and the start, by `defaults` (docs/design/dates.md#提醒).
pub(crate) fn edit_fields(b: &Board, t: &Task, a: EditArgs, defaults: Option<&DefaultReminders>) -> Result<Edit, ApiError> {
    let revising = !a.replace.is_empty() || a.append.is_some();
    let changes_repeat = a.repeat.is_some() || a.repeat_from.is_some() || a.repeat_until.is_some();
    if a.title.is_none()
        && a.description.is_none()
        && !revising
        && a.start.is_none()
        && a.due.is_none()
        && a.due_after.is_none()
        && a.remind.is_none()
        && !changes_repeat
        && a.assign.is_empty()
        && a.unassign.is_empty()
        && a.tag.is_empty()
        && a.untag.is_empty()
        && a.done_at.is_none()
    {
        return Err(ApiError::invalid(tr!("未指定要修改的内容"), None));
    }
    if a.description.is_some() && revising {
        return Err(ApiError::invalid(tr!("description 是整段替换，不能与 replace、append 同时指定"), Some("description".into())));
    }
    let description = if revising { Some(revise(t.description.as_str(), a.replace, a.append)?) } else { a.description };
    let start = a.start.map(|s| s.map(|s| when(s, b.now(), None, "start")).transpose()).transpose()?;
    let said = a.due.as_ref().and_then(|d| d.as_ref()?.due.lunar_day());
    // One due some days after its prerequisites has the date they gave it as its due date, not its own.
    let current = t.due.as_ref().filter(|_| t.due_after.is_none());
    let days = match a.repeat {
        Some(Some(RepeatText { every, period: PeriodText::Is(period) })) => lunar_days(every, period),
        Some(_) => None,
        None => current.and_then(|c| c.repeat.as_ref()).and_then(|r| lunar_days(r.every, r.period)),
    };
    let (starts, start_time) = match &start {
        Some(start) => (start.as_ref().map(|(date, _)| date), start.as_ref().and_then(|(_, time)| time.as_ref())),
        None => (t.start.as_ref(), t.start_time.as_ref()),
    };
    let monthly = days.map(|days| Monthly { days, start: starts });
    let due_at = a.due.map(|d| d.map(|d| when_due(d, b.now(), monthly)).transpose()).transpose()?;
    let by_due = current.and_then(|c| c.repeat.as_ref()).is_some_and(|r| r.from == RepeatFrom::Due);
    if a.this_time && !(matches!(due_at, Some(Some(_))) && by_due && !changes_repeat) {
        return Err(ApiError::invalid(
            tr!("this_time 仅用于修改按截止日期重复的事项的截止日期，不能同时修改重复"),
            Some("this_time".into()),
        ));
    }
    let current_reminders = t.reminders();
    let current_from = current.and_then(|c| c.from.as_ref());
    // `Some(empty)` clears them, all four kinds; of the due date's and its span's, the next lines.
    let given = a.remind.map(Option::unwrap_or_default);
    let (start_reminders, remind_at) = match given.as_ref() {
        Some(r) => {
            let (by_start, at) = others(r.start.clone(), r.at.clone(), starts.map(|s| (s, start_time)), b.now())?;
            ((by_start != t.start_reminders).then_some(by_start), (at != t.remind_at).then_some(at))
        }
        None => {
            let was = t.start.as_ref().map(|_| t.start_time.is_some());
            let now = starts.map(|_| start_time.is_some());
            let given = |timed| defaults.map_or_else(Vec::new, |d| d.for_start(timed));
            let kept = current_reminders.len() + current_from.map_or(0, |f| f.reminders().len()) + t.remind_at.len();
            let by_start = follow(&t.start_reminders, was, now, given, kept);
            let by_start = others(by_start, Vec::new(), starts.map(|s| (s, start_time)), b.now())?.0;
            ((by_start != t.start_reminders).then_some(by_start), None)
        }
    };
    let others_than_dates = start_reminders.as_ref().unwrap_or(&t.start_reminders).len() + remind_at.as_ref().unwrap_or(&t.remind_at).len();
    // By the start of the span, as given, or following it as `due` gives it.
    let by_from = match (given.as_ref(), &due_at) {
        (Some(r), _) => r.from.clone(),
        (None, due_at) => {
            let span = |f: Option<&Option<Time>>| f.map(Option::is_some);
            let now = match due_at {
                Some(d) => span(d.as_ref().and_then(|d| d.from.as_ref()).map(|(_, time)| time)),
                None => current_from.map(|f| f.at.is_some()),
            };
            let given = |timed| defaults.map_or_else(Vec::new, |d| d.for_from(timed));
            let current = current_from.map_or_else(Vec::new, |f| f.reminders());
            follow(&current, current_from.map(|f| f.at.is_some()), now, given, current_reminders.len() + others_than_dates)
        }
    };
    // By the due date, as it was: also one still to come after the prerequisites.
    let was_due = t.due_after.as_ref().map(|a| a.at.is_some()).or_else(|| current.map(|c| c.at.is_some()));
    let others_than_due = others_than_dates + by_from.len();
    let follow_due = |timed: bool| {
        follow(&current_reminders, was_due, Some(timed), |timed| defaults.map_or_else(Vec::new, |d| d.for_due(timed)), others_than_due)
    };
    let from_given = given.as_ref().is_some_and(|r| !r.from.is_empty());
    let remind = given.map(|r| r.due);
    // `Some(None)` stops it repeating.
    let new_repeat = if changes_repeat {
        let date = match &due_at {
            Some(at) => at.as_ref().map(|d| (&d.date, said)),
            None => current.map(|c| (&c.date, None)),
        };
        let given = RepeatGiven { rule: a.repeat.flatten(), from: a.repeat_from, until: a.repeat_until, region: b.prefs().region() };
        Some(repeat(given, date)?)
    } else {
        None
    };
    // The repeat as it is, given again, is no change: this time stays where it was moved to.
    let rule = current.and_then(|c| c.repeat.clone()).map(|r| Repeat { moved_from: None, ..r });
    let new_repeat = new_repeat.filter(|r| *r != rule);
    // Some days after the prerequisites, as given, or as it is with other reminders.
    let after = match (a.due_after, &t.due_after) {
        (Some(_), _) if due_at.is_some() => return Err(mutate::both_due()),
        (Some(after), _) => Some(after.map(|a| (a.days, a.time))),
        (None, Some(cur)) if due_at.is_none() && (remind.is_some() || changes_repeat) => {
            Some(Some((cur.days, cur.at.as_ref().map(|at| at.time.clone()))))
        }
        _ => None,
    };
    if let Some(after) = after {
        if matches!(new_repeat, Some(Some(_))) {
            return Err(repeating_after());
        }
        if from_given {
            return Err(no_span());
        }
        let due_after = match after {
            None if remind.as_ref().is_some_and(|r| !r.is_empty()) => {
                return Err(ApiError::invalid(tr!("清除截止时间时不能同时设置提醒"), Some("remind".into())));
            }
            None => None,
            Some((days, time)) => {
                let remind = remind.unwrap_or_else(|| follow_due(time.is_some()));
                Some(due_after(days, time, remind)?)
            }
        };
        return Ok(Edit {
            id: t.id,
            title: a.title,
            description,
            start,
            start_reminders,
            remind_at,
            due: None,
            due_after: (due_after != t.due_after).then_some(due_after),
            assign: people(b, &a.assign)?,
            unassign: people(b, &a.unassign)?,
            tag: a.tag,
            untag: a.untag,
        });
    }
    let new_due = match (due_at, remind) {
        (None, None) if new_repeat.is_none() => None,
        (Some(None), remind) => {
            if remind.is_some_and(|r| !r.is_empty()) || !by_from.is_empty() {
                return Err(ApiError::invalid(tr!("清除截止时间时不能同时设置提醒"), Some("remind".into())));
            }
            if matches!(new_repeat, Some(Some(_))) {
                return Err(ApiError::invalid(tr!("清除截止时间时不能同时设置重复"), Some("repeat".into())));
            }
            Some(None)
        }
        (Some(Some(when)), remind) => {
            // Moving the deadline keeps the repeat; the reminders follow it.
            let remind = remind.unwrap_or_else(|| follow_due(when.time.is_some()));
            let date = &when.date;
            // Moved this time only, it keeps the day it was due before; to another day for good, it
            // repeats from that (docs/design/repeat.md#重复).
            let repeat = new_repeat.unwrap_or_else(|| {
                let c = current?;
                let mut r = c.repeat.clone()?;
                if *date != c.date {
                    r.moved_from = Some(c.usual().clone()).filter(|usual| a.this_time && usual != date);
                }
                Some(r)
            });
            Some(due(Some(when), remind, by_from, repeat)?)
        }
        (None, remind) => match current {
            Some(c) => {
                let time = c.at.as_ref().map(|at| at.time.clone());
                // The date as it is, only a new reminder or repeat can be wrong: the one before it
                // repeats no more, one by the lunar calendar can't go from it, or the reminder.
                let field = match new_repeat.as_ref().and_then(|r| r.as_ref()?.misfit(&c.date)) {
                    Some(Misfit::Late) => "repeat_until",
                    Some(Misfit::OffTable) => "repeat",
                    None => "remind",
                };
                let remind = remind.map(|r| on_days(r, time.is_some()));
                let repeat = new_repeat.unwrap_or(c.repeat.clone());
                let from = match &c.from {
                    Some(f) => Some(
                        DueFrom::new(f.date.clone(), f.time().cloned(), on_days(by_from, time.is_some()))
                            .map_err(|m| ApiError::invalid(m, Some("remind".into())))?,
                    ),
                    None if by_from.is_empty() => None,
                    None => return Err(no_span()),
                };
                let new = Due::new(c.date.clone(), time, remind.unwrap_or(current_reminders), repeat, from)
                    .map_err(|m| ApiError::invalid(m, Some(field.into())))?;
                // Clearing a reminder there isn't changes nothing.
                (Some(&new) != current).then_some(Some(new))
            }
            None if remind.as_ref().is_some_and(|r| !r.is_empty()) || !by_from.is_empty() => {
                return Err(ApiError::invalid(tr!("该事项未设截止时间，无法设置提醒"), Some("remind".into())));
            }
            None if matches!(new_repeat, Some(Some(_))) => {
                return Err(ApiError::invalid(tr!("该事项未设截止时间，无法设置重复"), Some("repeat".into())));
            }
            // Without a due date there is no reminder or repeat, so clearing them changes nothing.
            None => None,
        },
    };
    Ok(Edit {
        id: t.id,
        title: a.title,
        description,
        start,
        start_reminders,
        remind_at,
        due: new_due,
        due_after: None,
        assign: people(b, &a.assign)?,
        unassign: people(b, &a.unassign)?,
        tag: a.tag,
        untag: a.untag,
    })
}

/// The description as it is now with each `old` replaced by its `new` in turn, then `append` on a
/// line of its own at the end: only the part an agent changes, so that what someone else changed
/// meanwhile elsewhere in it stays.
fn revise(current: &str, replace: Vec<Replace>, append: Option<String>) -> Result<Description, ApiError> {
    let mut revised = current.to_owned();
    for Replace { old, new } in replace {
        let Some(first) = old.chars().next() else {
            return Err(ApiError::invalid(tr!("replace 的 old 不能为空"), Some("replace".into())));
        };
        let Some(at) = revised.find(&old) else {
            return Err(ApiError::conflict(tr!("描述中不含“{{text}}”，可能已被修改，请先 show 再修改", text = text::excerpt(&old, 30))));
        };
        // Also where it overlaps itself, as "aa" twice in "aaa".
        if revised[at + first.len_utf8()..].contains(&old) {
            return Err(ApiError::invalid(
                tr!("描述中不止一处“{{text}}”，请多带一些上下文，使其仅出现一次", text = text::excerpt(&old, 30)),
                Some("replace".into()),
            ));
        }
        revised.replace_range(at..at + old.len(), &new);
    }
    if let Some(more) = append {
        if more.trim().is_empty() {
            return Err(ApiError::invalid(tr!("append 不能为空"), Some("append".into())));
        }
        if !revised.is_empty() && !revised.ends_with('\n') {
            revised.push('\n');
        }
        revised.push_str(&more);
    }
    Description::try_from(revised).map_err(|m| ApiError::invalid(m, Some("description".into())))
}

/// Marks `tasks` done or open again; a repeating task done is due next time, counted from `today`,
/// unless `end_repeat`, which stops it repeating so that it is done.
fn set_done(w: &WriteCx, tasks: Vec<TaskRef>, done: bool, end_repeat: bool, at: Option<DoneWhen>) -> Result<Write, ApiError> {
    if tasks.is_empty() {
        return Err(ApiError::invalid(tr!("至少需要指定一个事项"), Some("tasks".into())));
    }
    let done_at =
        at.as_ref().map(|at| at.at(w.board.now(), w.now, None)).transpose().map_err(|e| ApiError::invalid(e, Some("at".into())))?;
    let mut seen = HashSet::new();
    let mut ops = Vec::new();
    for r in &tasks {
        let t = find_task(w.board, r)?;
        if !seen.insert(t.id) {
            continue;
        }
        // Reopened, one still repeating has its latest time taken back (docs/agent.md).
        if !done && t.done_at.is_none() && t.due.as_ref().is_some_and(|d| d.repeat.is_some()) {
            ops.push(Op::CompletionUndo { task_id: t.id });
            continue;
        }
        let due = t.due.as_ref().filter(|d| end_repeat && d.repeat.is_some()).map(|d| Some(Due { repeat: None, ..d.clone() }));
        let repeating = !end_repeat && t.due.as_ref().is_some_and(|d| d.repeat.is_some());
        let today = if repeating {
            at.as_ref().map(|at| at.date.clone()).or_else(|| w.today.clone())
        } else if done {
            w.today.clone()
        } else {
            None
        };
        ops.push(Op::TaskUpdate {
            id: t.id,
            folder_id: None,
            title: None,
            description: None,
            start: None,
            start_time: None,
            start_reminders: None,
            remind_at: None,
            due,
            due_after: None,
            sort_key: None,
            done: Some(done),
            done_at: if repeating { None } else { done_at },
            today,
            occurrence: None,
            paused: None,
            assign: Vec::new(),
            unassign: Vec::new(),
            tag: Vec::new(),
            untag: Vec::new(),
        });
    }
    Ok(ops.into())
}

pub fn done(w: &WriteCx, a: DoneArgs) -> Result<Write, ApiError> {
    set_done(w, a.tasks, true, a.end_repeat, a.at)
}

pub fn reopen(w: &WriteCx, a: TasksArgs) -> Result<Write, ApiError> {
    set_done(w, a.tasks, false, false, None)
}

/// Gives up `tasks`, with `with_after` those after them not ended yet, theirs too (docs/design.md#放弃).
pub fn drop_tasks(w: &WriteCx, a: DropArgs) -> Result<Write, ApiError> {
    if a.tasks.is_empty() {
        return Err(ApiError::invalid(tr!("至少需要指定一个事项"), Some("tasks".into())));
    }
    let b = w.board;
    let mut seen = HashSet::new();
    let mut ops = Vec::new();
    for r in &a.tasks {
        let t = find_task(b, r)?;
        if t.done_at.is_some() {
            return Err(ApiError::conflict(if t.dropped {
                tr!("事项 {{task}} 已放弃", task = r)
            } else {
                tr!("事项 {{task}} 已完成", task = r)
            }));
        }
        let after = if a.with_after { b.open_after(t) } else { Vec::new() };
        for t in std::iter::once(t).chain(after) {
            if seen.insert(t.id) {
                ops.push(Op::TaskDrop { id: t.id });
            }
        }
    }
    Ok(ops.into())
}

/// Moves repeating tasks on to their next time without counting them done (docs/design/repeat.md#重复).
pub fn skip(w: &WriteCx, a: TasksArgs) -> Result<Write, ApiError> {
    if a.tasks.is_empty() {
        return Err(ApiError::invalid(tr!("至少需要指定一个事项"), Some("tasks".into())));
    }
    let today = w.today.as_ref().ok_or_else(|| ApiError::invalid(tr!("跳过重复的事项须提供今天的日期"), Some("today".into())))?;
    let mut seen = HashSet::new();
    let mut ops = Vec::new();
    for r in &a.tasks {
        let t = find_task(w.board, r)?;
        if !seen.insert(t.id) {
            continue;
        }
        let (Some(due @ Due { repeat: Some(repeat), .. }), None) = (&t.due, t.done_at) else {
            return Err(ApiError::conflict(tr!("事项 {{r}} 不是待办的重复事项", r = r)));
        };
        if t.paused {
            return Err(ApiError::conflict(tr!("事项 {{r}} 已暂停，请先用 resume 恢复", r = r)));
        }
        // Skipped early, one counted from the day done is counted from its due date: never back.
        let Some(next) = repeat.next(&due.date, today.max(&due.date)) else {
            return Err(ApiError::conflict(tr!("事项 {{r}} 已是最后一次，不能跳过；如不再执行，请用 done 的 end_repeat 结束重复", r = r)));
        };
        ops.push(Op::TaskUpdate {
            id: t.id,
            folder_id: None,
            title: None,
            description: None,
            start: t.start.as_ref().map(|s| Some(due.next_start(s, t.start_time.as_ref(), &next))),
            start_time: None,
            start_reminders: None,
            remind_at: None,
            due: Some(Some({
                let mut due = due.clone();
                due.moved_on(next);
                due
            })),
            due_after: None,
            sort_key: None,
            done: None,
            done_at: None,
            today: None,
            occurrence: None,
            paused: None,
            assign: Vec::new(),
            unassign: Vec::new(),
            tag: Vec::new(),
            untag: Vec::new(),
        });
    }
    Ok(ops.into())
}

pub fn pause(w: &WriteCx, a: TasksArgs) -> Result<Write, ApiError> {
    set_paused(w, a, true)
}

pub fn resume(w: &WriteCx, a: TasksArgs) -> Result<Write, ApiError> {
    set_paused(w, a, false)
}

/// Pauses repeating tasks, those paused already staying so, or takes them up again from today, past due
/// dates moving on (docs/design/repeat.md#暂停).
fn set_paused(w: &WriteCx, a: TasksArgs, paused: bool) -> Result<Write, ApiError> {
    if a.tasks.is_empty() {
        return Err(ApiError::invalid(tr!("至少需要指定一个事项"), Some("tasks".into())));
    }
    let today = match paused {
        true => None,
        false => Some(w.today.as_ref().ok_or_else(|| ApiError::invalid(tr!("恢复暂停的事项须提供今天的日期"), Some("today".into())))?),
    };
    let mut seen = HashSet::new();
    let mut ops = Vec::new();
    for r in &a.tasks {
        let t = find_task(w.board, r)?;
        if !seen.insert(t.id) {
            continue;
        }
        let (Some(due @ Due { repeat: Some(repeat), .. }), None) = (&t.due, t.done_at) else {
            return Err(ApiError::conflict(tr!("事项 {{r}} 不是待办的重复事项", r = r)));
        };
        if t.paused == paused {
            if paused {
                continue;
            }
            return Err(ApiError::conflict(tr!("事项 {{r}} 没有暂停", r = r)));
        }
        let next = today.and_then(|today| repeat.resumed(&due.date, today));
        ops.push(Op::TaskUpdate {
            id: t.id,
            folder_id: None,
            title: None,
            description: None,
            start: next.as_ref().and_then(|next| t.start.as_ref().map(|s| Some(due.next_start(s, t.start_time.as_ref(), next)))),
            start_time: None,
            start_reminders: None,
            remind_at: None,
            due: next.map(|next| {
                let mut due = due.clone();
                due.moved_on(next);
                Some(due)
            }),
            due_after: None,
            sort_key: None,
            done: None,
            done_at: None,
            today: None,
            occurrence: None,
            paused: Some(paused),
            assign: Vec::new(),
            unassign: Vec::new(),
            tag: Vec::new(),
            untag: Vec::new(),
        });
    }
    Ok(ops.into())
}

pub fn mkdir(w: &WriteCx, a: MkdirArgs) -> Result<Write, ApiError> {
    let b = w.board;
    let mut ops = Vec::new();
    let (_, path) = Folders { board: b, made: HashMap::new() }.ensure(&mut ops, &a.path)?;
    if ops.is_empty() {
        return Err(ApiError::conflict(tr!("文件夹 {{path}} 已存在", path = path)));
    }
    // The last made is the folder at the end of the path.
    if let Some(Op::FolderCreate { description, .. }) = ops.last_mut() {
        *description = a.description;
    }
    Ok(ops.into())
}

pub fn describe(w: &WriteCx, a: DescribeArgs) -> Result<Write, ApiError> {
    let id = folder_id(w.board, &a.folder, || tr!("根目录无描述"))?;
    Ok(vec![Op::FolderUpdate {
        id,
        name: None,
        parent_id: None,
        sort_key: None,
        sort_by: None,
        color: None,
        icon: None,
        description: Some(a.description),
        show: None,
    }]
    .into())
}

/// A folder other than the root.
/// The folder at `path`; `root` says why the root won't do.
fn folder_id(b: &Board, path: &str, root: fn() -> String) -> Result<FolderId, ApiError> {
    find_folder(b, path)?.ok_or_else(|| ApiError::invalid(root(), None))
}

pub fn rename(w: &WriteCx, a: RenameArgs) -> Result<Write, ApiError> {
    let invalid = |m: String| ApiError::invalid(m, Some("name".into()));
    let op = match (a.folder, a.attachment) {
        (Some(folder), None) => {
            let id = folder_id(w.board, &folder, || tr!("根目录不能改名"))?;
            Op::FolderUpdate {
                id,
                name: Some(Name::try_from(a.name).map_err(invalid)?),
                parent_id: None,
                sort_key: None,
                sort_by: None,
                color: None,
                icon: None,
                description: None,
                show: None,
            }
        }
        (None, Some(id)) => {
            Op::AttachmentUpdate { id, name: Some(FileName::try_from(a.name).map_err(invalid)?), task_id: None, job_id: None }
        }
        _ => return Err(ApiError::invalid(tr!("folder 和 attachment 须且只能指定一个"), None)),
    };
    Ok(vec![op].into())
}

/// Saves the file, recorded as the user's upload, and attaches it: as `PUT /files/{id}` and
/// `attachment.add` do, in the change's transaction.
pub fn attach(w: &WriteCx, a: AttachArgs) -> Result<Write, ApiError> {
    let t = find_task(w.board, &a.task)?;
    let bytes = BASE64.decode(a.data.as_bytes()).map_err(|_| ApiError::invalid(tr!("data 不是有效的 base64"), Some("data".into())))?;
    let size = u32::try_from(bytes.len()).map_or(Err(tr!("文件不能超过 20 MB")), FileSize::try_from);
    let size = size.map_err(|m| ApiError::invalid(m, Some("data".into())))?;
    let media_type = match a.media_type {
        Some(t) => t,
        None => {
            let guessed = mime_guess::from_path(a.name.as_str()).first_raw().unwrap_or("application/octet-stream");
            MediaType::try_from(guessed.to_owned()).expect("mime_guess gives media types")
        }
    };
    let id = AttachmentId(Uuid::now_v7());
    // Rolled back with the rest when syncing through a drive: the change's commit records it.
    store::insert_file(w.c, id.first_file(), &StoredFile { owner: w.user.to_owned(), media_type: media_type.clone(), size }, w.now, false)?;
    // Left for the daily sweep when the change fails after this.
    w.files.write(id.first_file(), &bytes)?;
    Ok(vec![Op::AttachmentAdd { id, name: a.name, media_type, size, task_id: Some(t.id), job_id: None }].into())
}

pub fn detach(_: &WriteCx, a: DetachArgs) -> Result<Write, ApiError> {
    Ok(a.attachments.into_iter().map(|id| Op::AttachmentDelete { id }).collect::<Vec<_>>().into())
}

pub fn move_to(w: &WriteCx, a: MoveArgs) -> Result<Write, ApiError> {
    let b = w.board;
    if a.tasks.is_empty() && a.folders.is_empty() {
        return Err(ApiError::invalid(tr!("未指定要移动的事项或文件夹"), None));
    }
    let to = find_folder(b, &a.to)?;
    let mut ops = Vec::new();
    for r in &a.tasks {
        let t = find_task(b, r)?;
        ops.push(Op::TaskUpdate {
            id: t.id,
            folder_id: Some(to),
            title: None,
            description: None,
            start: None,
            start_time: None,
            start_reminders: None,
            remind_at: None,
            due: None,
            due_after: None,
            sort_key: None,
            done: None,
            done_at: None,
            today: None,
            occurrence: None,
            paused: None,
            assign: Vec::new(),
            unassign: Vec::new(),
            tag: Vec::new(),
            untag: Vec::new(),
        });
    }
    for path in &a.folders {
        ops.push(Op::FolderUpdate {
            id: folder_id(b, path, || tr!("根目录不能移动"))?,
            name: None,
            parent_id: Some(to),
            sort_key: None,
            sort_by: None,
            color: None,
            icon: None,
            description: None,
            show: None,
        });
    }
    Ok(ops.into())
}

pub fn style(w: &WriteCx, a: StyleArgs) -> Result<Write, ApiError> {
    if a.color.is_none() && a.icon.is_none() {
        return Err(ApiError::invalid(tr!("color 和 icon 至少指定一个"), None));
    }
    let id = folder_id(w.board, &a.folder, || tr!("根目录不能设颜色和图标"))?;
    Ok(vec![Op::FolderUpdate {
        id,
        name: None,
        parent_id: None,
        sort_key: None,
        sort_by: None,
        color: a.color,
        icon: a.icon,
        description: None,
        show: None,
    }]
    .into())
}

/// Sets how a folder lists its tasks (docs/design.md#排序); the root's goes with the account's settings.
pub fn sort(w: &WriteCx, a: SortArgs) -> Result<Write, ApiError> {
    let by: Option<SortBy> = a.by.into();
    let op = match find_folder(w.board, &a.folder)? {
        Some(id) => Op::FolderUpdate {
            id,
            name: None,
            parent_id: None,
            sort_key: None,
            sort_by: Some(by),
            color: None,
            icon: None,
            description: None,
            show: None,
        },
        None => Op::PrefsSet {
            language: None,
            reminders: None,
            accent: None,
            theme: None,
            plugin_theme: None,
            week_start: None,
            time_grid: None,
            holidays: None,
            holiday_region: None,
            lunar: None,
            task_colors: None,
            countdown: None,
            countdown_all: None,
            keep_done: None,
            keep_chains: None,
            add_to: None,
            new_tasks: None,
            root_sort_by: Some(by),
            hidden_from_next: None,
            calendar_only_mine: None,
            tidy_prompts: None,
            ai_pictures: None,
            tag_styles: None,
            filters: None,
            time_zone: None,
            system_language: None,
            if_unset: false,
        },
    };
    Ok(vec![op].into())
}

/// Renames or deletes a tag, or sets its place among the others, its colour, mark and countdown; given only
/// its name, makes it, for it to be there before any task has it (docs/design/tags.md#标签是什么).
pub fn tag(w: &WriteCx, a: TagArgs) -> Result<Write, ApiError> {
    let place = match (a.group, a.before) {
        (Some(_), Some(_)) => return Err(ApiError::invalid(tr!("group 和 before 不能同时指定"), Some("before".into()))),
        (Some(group), None) => Some(TagPlace::Last(group)),
        (None, Some(other)) => Some(TagPlace::Before(other)),
        (None, None) => None,
    };
    if a.delete {
        if a.color.is_some() || a.mark.is_some() || a.countdown.is_some() || a.rename.is_some() || place.is_some() {
            return Err(ApiError::invalid(tr!("delete 不能与其他参数一起指定"), Some("delete".into())));
        }
        return Ok(vec![Op::TagDelete { name: a.name }].into());
    }
    let mut styles = store::prefs(w.c, w.user)?.tag_styles.unwrap_or_default();
    let known = |tag: &Tag| styles.get().iter().any(|s| s.name == *tag) || w.board.tasks().any(|t| t.tags.contains(tag));
    if let Some(TagPlace::Before(other)) = &place
        && !known(other)
    {
        return Err(ApiError::not_found(tr!("标签 #{{name}} 不存在", name = other.as_str())));
    }
    let made = a.color.is_none() && a.mark.is_none() && a.countdown.is_none() && a.rename.is_none() && place.is_none();
    if made && known(&a.name) {
        return Err(ApiError::conflict(tr!("已有标签 #{{name}}", name = a.name.as_str())));
    }
    let styling = made || a.color.is_some() || a.mark.is_some() || a.countdown.is_some();
    let mut ops = Vec::new();
    if let Some(to) = a.rename.clone() {
        styles = styles.renamed(&a.name, Some(&to));
        ops.push(Op::TagRename { from: a.name.clone(), to });
    }
    if styling || place.is_some() {
        let name = a.rename.as_ref().unwrap_or(&a.name);
        let invalid = |e: String| ApiError::invalid(e, None);
        let mut tag_styles = styles;
        if styling {
            tag_styles = tag_styles.styled(name, a.color, a.mark, a.countdown).map_err(invalid)?;
        }
        if let Some(place) = &place {
            tag_styles = tag_styles.placed(name, place).map_err(invalid)?;
        }
        ops.push(Op::PrefsSet {
            language: None,
            reminders: None,
            accent: None,
            theme: None,
            plugin_theme: None,
            week_start: None,
            time_grid: None,
            holidays: None,
            holiday_region: None,
            lunar: None,
            task_colors: None,
            countdown: None,
            countdown_all: None,
            keep_done: None,
            keep_chains: None,
            add_to: None,
            new_tasks: None,
            root_sort_by: None,
            hidden_from_next: None,
            calendar_only_mine: None,
            tidy_prompts: None,
            ai_pictures: None,
            tag_styles: Some(Some(tag_styles)),
            filters: None,
            time_zone: None,
            system_language: None,
            if_unset: false,
        });
    }
    Ok(ops.into())
}

/// Changes the settings that go with the account (docs/ui/settings.md#跟着账号的设置): those given.
pub fn set_prefs(w: &WriteCx, a: SetPrefsArgs) -> Result<Write, ApiError> {
    let invalid = |e: String| ApiError::invalid(e, None);
    let some = [
        a.language.is_some(),
        a.remind_timed.is_some(),
        a.remind_dated.is_some(),
        a.week_start.is_some(),
        a.holiday_region.is_some(),
        a.countdown_all.is_some(),
        a.keep_done.is_some(),
        a.keep_chains.is_some(),
        a.add_to.is_some(),
        a.new_tasks.is_some(),
        a.hidden_from_next.is_some(),
        a.calendar_only_mine.is_some(),
        a.tidy_prompts.is_some(),
        a.filters.is_some(),
        a.ai_pictures.is_some(),
    ];
    if !some.contains(&true) {
        return Err(invalid(tr!("至少指定一项设置")));
    }
    let reminders = if a.remind_timed.is_none() && a.remind_dated.is_none() {
        None
    } else {
        let now = store::prefs(w.c, w.user)?.reminders;
        // By the due date, the start of the span and when it can be done from, as given, or as they are.
        let given = |r: Option<Option<RemindText>>| match r.map(Option::unwrap_or_default) {
            Some(r) if !r.at.is_empty() => Err(invalid(tr!("默认提醒不能在某个时刻"))),
            r => Ok(r),
        };
        let before = |rs: Vec<Remind>| {
            rs.into_iter()
                .map(|r| match r {
                    Remind::Before(b) => Ok(b),
                    Remind::On(_) => Err(()),
                })
                .collect::<Result<Vec<_>, _>>()
                .map_err(|_| invalid(tr!("有具体时间的事项默认只能按提前时长提醒，如 \"30m\"、0")))
        };
        let on = |rs: Vec<Remind>| {
            on_days(rs, false)
                .into_iter()
                .map(|r| match r {
                    Remind::On(o) => Ok(o),
                    Remind::Before(_) => Err(()),
                })
                .collect::<Result<Vec<_>, _>>()
                .map_err(|_| invalid(tr!("仅有日期的事项默认提醒须指定时间，如 \"09:00\"、\"1d 20:00\"，或整天的如 \"1d\"")))
        };
        let timed = match given(a.remind_timed.clone())? {
            None => now.as_ref().map_or_else(DefaultRow::default, |d| DefaultRow {
                due: d.timed().to_vec(),
                from: d.timed_from().to_vec(),
                start: d.timed_start().to_vec(),
            }),
            Some(r) => DefaultRow { due: before(r.due)?, from: before(r.from)?, start: before(r.start)? },
        };
        let dated = match given(a.remind_dated.clone())? {
            None => now.as_ref().map_or_else(DefaultRow::default, |d| DefaultRow {
                due: d.dated().to_vec(),
                from: d.dated_from().to_vec(),
                start: d.dated_start().to_vec(),
            }),
            Some(r) => DefaultRow { due: on(r.due)?, from: on(r.from)?, start: on(r.start)? },
        };
        Some((!timed.is_empty() || !dated.is_empty()).then(|| DefaultReminders::new(timed, dated)).transpose().map_err(invalid)?)
    };
    let add_to = match a.add_to {
        Some(Some(path)) => Some(Some(AddTo { folder: find_folder(w.board, &path)? })),
        Some(None) => Some(None),
        None => None,
    };
    let shared = |path: &String| -> Result<FolderId, ApiError> {
        let f = find_folder(w.board, path)?;
        let root = f.filter(|&id| w.board.share(Some(id)).is_some_and(|s| s.folder_id == id));
        root.ok_or_else(|| invalid(tr!("{{folder}} 不是共享的文件夹", folder = w.board.path(f))))
    };
    // The root is every folder, as none given is.
    let filter = |f: FilterArg| -> Result<Filter, ApiError> {
        let folders: Option<Vec<FolderId>> =
            f.folders.iter().map(|p| find_folder(w.board, p)).collect::<Result<Vec<_>, _>>()?.into_iter().collect();
        Ok(Filter { name: f.name, folders: folders.unwrap_or_default(), tags: f.tags, badges: f.badges })
    };
    let filters = match a.filters {
        Some(Some(list)) => Some(Some(Filters::try_from(list.into_iter().map(filter).collect::<Result<Vec<_>, _>>()?).map_err(invalid)?)),
        Some(None) => Some(None),
        None => None,
    };
    let folder = |path: &String| -> Result<FolderId, ApiError> {
        find_folder(w.board, path)?.ok_or_else(|| invalid(tr!("根目录总在“接下来”中显示")))
    };
    let hidden_from_next =
        a.hidden_from_next.map(|paths| paths.map(|ps| ps.iter().map(folder).collect::<Result<Vec<_>, _>>()).transpose()).transpose()?;
    let calendar_only_mine =
        a.calendar_only_mine.map(|paths| paths.map(|ps| ps.iter().map(shared).collect::<Result<Vec<_>, _>>()).transpose()).transpose()?;
    Ok(vec![Op::PrefsSet {
        language: a.language,
        reminders,
        accent: None,
        theme: None,
        plugin_theme: None,
        week_start: a.week_start.map(Some),
        time_grid: None,
        holidays: None,
        holiday_region: a.holiday_region,
        lunar: None,
        task_colors: None,
        countdown: None,
        countdown_all: a.countdown_all.map(Some),
        keep_done: a.keep_done.map(Some),
        keep_chains: a.keep_chains.map(Some),
        add_to,
        new_tasks: a.new_tasks.map(Some),
        root_sort_by: None,
        hidden_from_next,
        calendar_only_mine,
        tidy_prompts: a.tidy_prompts,
        ai_pictures: a.ai_pictures.map(Some),
        tag_styles: None,
        filters,
        time_zone: None,
        system_language: None,
        if_unset: false,
    }]
    .into())
}

/// What a copy of a folder named `name` is called where `taken` says which names are in use: its
/// own name, else "名字 副本", "名字 副本 2" and on, in the language spoken (docs/design.md#文件夹). As
/// `copyName` in apps/web/src/domain/copy.ts.
pub(crate) fn copy_name(name: &str, taken: impl Fn(&str) -> bool) -> String {
    // A long name is cut short to leave room for what tells the copy apart.
    let copy = |mark: String| name.chars().take(MAX_NAME - mark.chars().count()).chain(mark.chars()).collect::<String>();
    [name.to_owned(), copy(format!(" {}", tr!("副本")))]
        .into_iter()
        .chain((2..).map(|n| copy(format!(" {}", tr!("副本 {{n}}", n = n)))))
        .find(|n| !taken(n))
        .expect("endless")
}

/// Copies a task, or a folder with all in it (docs/design.md#事项, docs/design.md#文件夹).
pub fn copy(w: &WriteCx, a: CopyArgs) -> Result<Write, ApiError> {
    match (a.task, a.folder) {
        (Some(_), None) if a.name.is_some() => {
            Err(ApiError::invalid(tr!("name 仅用于复制文件夹，副本的标题请用 edit 修改"), Some("name".into())))
        }
        (Some(task), None) => copy_task(w, &task, a.to.as_deref()),
        (None, Some(folder)) => copy_folder(w, &folder, a.to.as_deref(), a.name),
        _ => Err(ApiError::invalid(tr!("task 和 folder 须且只能指定一个"), None)),
    }
}

/// Copies a task, open again, with its attachments, whose files it copies, and no dependencies: last in
/// `to`, or in its own folder.
fn copy_task(w: &WriteCx, task: &TaskRef, to: Option<&str>) -> Result<Write, ApiError> {
    let b = w.board;
    let t = find_task(b, task)?;
    let to = match to {
        Some(path) => find_folder(b, path)?,
        None => t.folder_id,
    };
    let id = TaskId(Uuid::now_v7());
    let attachments = attachment_copies(b, [(t, id)]);
    let same_place = b.share(t.folder_id).map(|s| s.folder_id) == b.share(to).map(|s| s.folder_id);
    let last = SortKey::after(b.contents(to).iter().map(|x| &x.sort_key).max());
    let ops = vec![task_copy(t, id, to, Some(last), &attachments, same_place)];
    add_attachment_copies(w, ops, attachments)
}

/// Copies a folder with all in it: subfolders, tasks open again, the dependencies between them, and
/// their attachments, whose files it copies.
fn copy_folder(w: &WriteCx, folder: &str, to: Option<&str>, name: Option<String>) -> Result<Write, ApiError> {
    let b = w.board;
    let from = folder_id(b, folder, || tr!("根目录不能复制"))?;
    let source = b.folder(from).expect("found by path");
    let to = match to {
        Some(path) => find_folder(b, path)?,
        // Beside it, or, shared with the user, at their root.
        None if b.shared_with_me().iter().any(|f| f.id == from) => None,
        None => source.parent_id,
    };
    let name = match name {
        Some(name) => name,
        None => copy_name(source.name.as_str(), |n| b.subfolders(to).iter().any(|f| f.name.as_str() == n)),
    };
    let name = Name::try_from(name).map_err(|m| ApiError::invalid(m, Some("name".into())))?;
    let shared_root = |f: Option<FolderId>| b.share(f).map(|s| s.folder_id);

    let root = FolderId(Uuid::now_v7());
    let mut ops = vec![Op::FolderCreate {
        access: None,
        show: None,
        id: root,
        name,
        parent_id: to,
        sort_key: None,
        sort_by: source.sort_by,
        color: source.color,
        icon: source.icon,
        description: source.description.clone(),
    }];
    // Each task with its copy's id and folder, folder by folder.
    let mut tasks: Vec<(&Task, TaskId, FolderId)> = Vec::new();
    let mut stack = vec![(from, root)];
    while let Some((old, new)) = stack.pop() {
        tasks.extend(b.contents(Some(old)).iter().map(|t| (*t, TaskId(Uuid::now_v7()), new)));
        for f in b.subfolders(Some(old)) {
            let id = FolderId(Uuid::now_v7());
            ops.push(Op::FolderCreate {
                access: None,
                show: None,
                id,
                name: f.name.clone(),
                parent_id: Some(new),
                sort_key: Some(f.sort_key.clone()),
                sort_by: f.sort_by,
                color: f.color,
                icon: f.icon,
                description: f.description.clone(),
            });
            stack.push((f.id, id));
        }
    }
    let copied: HashMap<TaskId, TaskId> = tasks.iter().map(|(t, new, _)| (t.id, *new)).collect();
    let attachments = attachment_copies(b, tasks.iter().map(|(t, new, _)| (*t, *new)));
    let mut deps = Vec::new();
    for (t, new, folder) in &tasks {
        // Still in the shared folder it was in, a task keeps who it is assigned to.
        let same_place = shared_root(t.folder_id) == shared_root(to);
        ops.push(task_copy(t, *new, Some(*folder), Some(t.sort_key.clone()), &attachments, same_place));
        deps.extend(b.after(t).iter().filter_map(|after| Some(Op::DepAdd { before: *new, after: *copied.get(&after.id)? })));
    }
    ops.extend(deps);
    // Counted before copying any file: too many, there would be nothing to copy them for.
    if ops.len() + attachments.len() > MAX_OPS {
        return Err(ApiError::invalid(
            tr!("文件夹内容过多，一次最多复制 {{MAX_OPS}} 项（文件夹、事项、依赖和附件合计）", MAX_OPS = MAX_OPS),
            None,
        ));
    }
    add_attachment_copies(w, ops, attachments)
}

/// The attachments of each task with the ids of their copies and of the task's copy.
fn attachment_copies<'a>(
    b: &Board<'a>,
    tasks: impl IntoIterator<Item = (&'a Task, TaskId)>,
) -> Vec<(&'a Attachment, AttachmentId, TaskId)> {
    tasks.into_iter().flat_map(|(t, new)| b.attachments(t).iter().map(move |a| (*a, AttachmentId(Uuid::now_v7()), new))).collect()
}

/// Task `t` made again, open, as `id` in `folder`, its description referring to the copies of its
/// attachments among `attachments`; `assignees` keeps who it is assigned to.
fn task_copy(
    t: &Task,
    id: TaskId,
    folder: Option<FolderId>,
    sort_key: Option<SortKey>,
    attachments: &[(&Attachment, AttachmentId, TaskId)],
    assignees: bool,
) -> Op {
    let mut description = t.description.as_str().to_owned();
    for (a, copy, _) in attachments.iter().filter(|(_, _, holder)| *holder == id) {
        description = description.replace(&format!("attachment:{}", a.id), &format!("attachment:{copy}"));
    }
    Op::TaskCreate {
        id,
        title: t.title.clone(),
        folder_id: folder,
        description: Description::try_from(description).expect("ids as long as before"),
        start: t.start.clone(),
        start_time: t.start_time.clone(),
        start_reminders: t.start_reminders.clone(),
        remind_at: t.remind_at.clone(),
        // One due after its prerequisites counts anew (docs/design/dates.md#前置完成后的截止).
        due: t.due.clone().filter(|_| t.due_after.is_none()),
        due_after: t.due_after.clone(),
        sort_key,
        done: false,
        done_at: None,
        assignees: if assignees { t.assignees.clone() } else { Vec::new() },
        tags: t.tags.clone(),
    }
}

/// `ops` and then the attachments `copies`, their files copied first.
fn add_attachment_copies(w: &WriteCx, mut ops: Vec<Op>, copies: Vec<(&Attachment, AttachmentId, TaskId)>) -> Result<Write, ApiError> {
    for (a, id, task) in copies {
        // As `attach` does: rolled back with the rest when syncing through a drive, and left for the
        // daily sweep when the change fails after this.
        store::insert_file(
            w.c,
            id.first_file(),
            &StoredFile { owner: w.user.to_owned(), media_type: a.media_type.clone(), size: a.size },
            w.now,
            false,
        )?;
        w.files.publish(copy_file(w.files, a)?, id.first_file())?;
        ops.push(Op::AttachmentAdd {
            id,
            name: a.name.clone(),
            media_type: a.media_type.clone(),
            size: a.size,
            task_id: Some(task),
            job_id: None,
        });
    }
    Ok(ops.into())
}

pub fn delete(w: &WriteCx, a: DeleteArgs) -> Result<Write, ApiError> {
    let b = w.board;
    if a.tasks.is_empty() && a.folders.is_empty() {
        return Err(ApiError::invalid(tr!("未指定要删除的事项或文件夹"), None));
    }
    let mut ops = Vec::new();
    let mut seen = HashSet::new();
    for r in &a.tasks {
        let id = find_task(b, r)?.id;
        if seen.insert(id) {
            ops.push(Op::TaskDelete { id });
        }
    }
    let mut folders = Vec::new();
    for path in &a.folders {
        let id = folder_id(b, path, || tr!("根目录不能删除"))?;
        if !folders.contains(&id) {
            folders.push(id);
        }
    }
    // Deepest first, so that a folder inside another one listed here is still there when its turn comes.
    folders.sort_by_key(|&f| Reverse(std::iter::successors(Some(f), |id| b.folder(*id).and_then(|f| f.parent_id)).count()));
    ops.extend(folders.into_iter().map(|id| Op::FolderDelete { id }));
    Ok(ops.into())
}

pub fn dep_add(w: &WriteCx, a: DepArgs) -> Result<Write, ApiError> {
    let b = w.board;
    Ok(vec![Op::DepAdd { before: find_task(b, &a.before)?.id, after: find_task(b, &a.after)?.id }].into())
}

pub fn dep_remove(w: &WriteCx, a: DepArgs) -> Result<Write, ApiError> {
    let b = w.board;
    Ok(vec![Op::DepRemove { before: find_task(b, &a.before)?.id, after: find_task(b, &a.after)?.id }].into())
}

pub fn share(w: &WriteCx, a: ShareArgs) -> Result<Write, ApiError> {
    let folder_id = folder_id(w.board, &a.folder, || tr!("根目录不能共享"))?;
    if a.users.is_empty() {
        return Err(ApiError::invalid(tr!("至少需要指定一个用户"), Some("users".into())));
    }
    let b = w.board;
    let role = if a.view { Role::View } else { Role::Edit };
    let share = b.share(Some(folder_id)).filter(|s| s.folder_id == folder_id);
    // Those already in it get the role given; new ones come in with it.
    let member = |username: &str| share.and_then(|s| s.members.iter().find(|m| b.person(m).is_some_and(|p| p.username == username)));
    let ops = a.users.into_iter().map(|username| match member(&username) {
        Some(user_id) => Op::ShareRole { folder_id, user_id: user_id.clone(), role },
        None => Op::ShareAdd { folder_id, username, role: Some(role) },
    });
    Ok(ops.collect::<Vec<_>>().into())
}

pub fn unshare(w: &WriteCx, a: UnshareArgs) -> Result<Write, ApiError> {
    let b = w.board;
    let folder_id = folder_id(b, &a.folder, || tr!("根目录不能共享"))?;
    let share = b
        .share(Some(folder_id))
        .filter(|s| s.folder_id == folder_id)
        .ok_or_else(|| ApiError::invalid(tr!("{{folder}} 未共享", folder = b.path(Some(folder_id))), None))?;
    let users = match (a.users.is_empty(), share.owner == w.user) {
        (true, true) => share.members.clone(),
        (true, false) => vec![w.user.to_owned()],
        (false, _) => people(b, &a.users)?,
    };
    Ok(users.into_iter().map(|user_id| Op::ShareRemove { folder_id, user_id }).collect::<Vec<_>>().into())
}

/// Names a device of the user's, or by its own name again, and writes or takes away its note.
pub fn device(w: &WriteCx, a: DeviceArgs) -> Result<Write, ApiError> {
    let id = device_named(&store::devices(w.c, w.user)?, &a.device, "device")?;
    let ops: Vec<_> =
        [a.name.map(|alias| Op::DeviceAlias { id, alias }), a.note.map(|note| Op::DeviceNote { id, note })].into_iter().flatten().collect();
    if ops.is_empty() {
        return Err(ApiError::invalid(tr!("name 和 note 至少指定一个"), None));
    }
    Ok(ops.into())
}

/// Asks a device of the user's to lock or unlock, from the agent by its token's name, or from the
/// command line with the user's own sign-in, as in local mode.
pub fn lock(w: &WriteCx, a: LockArgs) -> Result<Write, ApiError> {
    let id = device_named(&store::devices(w.c, w.user)?, &a.device, "device")?;
    let by = DeviceName::try_from(w.via.map_or_else(|| tr!("命令行"), str::to_owned)).map_err(|e| ApiError::invalid(e, None))?;
    Ok(vec![Op::DeviceRequest { id, lock: !a.unlock, by, at: w.now }].into())
}

/// The one of `devices` named `name`, as the user named it or as it calls itself, or with that ID, said as
/// argument `field`.
fn device_named(devices: &[Device], name: &str, field: &str) -> Result<DeviceId, ApiError> {
    let named: Vec<_> =
        devices.iter().filter(|d| d.id.to_string() == name || d.alias.as_ref().unwrap_or(&d.name).as_str() == name).collect();
    match named.as_slice() {
        [d] => Ok(d.id),
        [] => Err(ApiError::not_found(tr!("不存在名为“{{device}}”的设备，见 devices", device = name))),
        _ => Err(ApiError::invalid(tr!("有多台设备均名为“{{device}}”，请使用 ID，见 devices", device = name), Some(field.into()))),
    }
}

/// Turns a plugin on where the user said: on devices of one kind or all, none, or those named.
pub fn enable(w: &WriteCx, a: EnableArgs) -> Result<Write, ApiError> {
    Ok(vec![Op::PluginEnable { plugin: plugin_named(w.c, w.user, &a.plugin)?, on: enabled(w, a.on)? }].into())
}

/// Has the daily check put newer versions of a plugin from GitHub in place by itself, or leave each to the user.
pub fn auto_update(w: &WriteCx, a: AutoUpdateArgs) -> Result<Write, ApiError> {
    Ok(vec![Op::PluginAutoUpdate { plugin: plugin_named(w.c, w.user, &a.plugin)?, on: a.on }].into())
}

/// Lets a plugin read and change the folders the user named alone, beyond its own; or all.
pub fn scope(w: &WriteCx, a: ScopeArgs) -> Result<Write, ApiError> {
    let folders = a
        .folders
        .map(|paths| {
            paths
                .iter()
                .map(|p| {
                    find_folder(w.board, p)?
                        .ok_or_else(|| ApiError::invalid(tr!("根目录不是文件夹，不给 folders 即为所有事项"), Some("folders".into())))
                })
                .collect::<Result<Vec<_>, _>>()
        })
        .transpose()?;
    Ok(vec![Op::PluginScope { plugin: plugin_named(w.c, w.user, &a.plugin)?, folders }].into())
}

/// Installs the plugin `checked` is a package of, or updates the one installed.
pub fn install(w: &WriteCx, checked: &CheckedPackage, on: Option<OnArg>) -> Result<Write, ApiError> {
    let on = on.map(|on| enabled(w, on)).transpose()?;
    let CheckedPackage { plugin, manifest, file, size, .. } = checked.clone();
    Ok(vec![Op::PluginInstall { plugin, manifest: Box::new(manifest), file, size, on }].into())
}

/// Puts the plugin's version before the last update back, its data started anew.
pub fn rollback(w: &WriteCx, a: RollbackArgs) -> Result<Write, ApiError> {
    Ok(vec![Op::PluginRollback { plugin: plugin_named(w.c, w.user, &a.plugin)?, generation: FileId(Uuid::now_v7()) }].into())
}

pub fn uninstall(w: &WriteCx, a: UninstallArgs) -> Result<Write, ApiError> {
    Ok(vec![Op::PluginRemove { plugin: plugin_or_kept(w.c, w.user, &a.plugin)?, keep_data: a.keep_data.unwrap_or(false) }].into())
}

/// The plugin with ID or name `name`, as `plugin_named` finds it; or by its ID one removed, its data kept.
pub(super) fn plugin_or_kept(c: &Connection, user: &str, name: &str) -> Result<PluginId, ApiError> {
    plugin_named(c, user, name).or_else(|e| match PluginId::try_from(name.to_owned()) {
        Ok(id) if store::has_plugin_data(c, user, &id)? => Ok(id),
        _ => Err(e),
    })
}

/// The plugin with ID or name `name`: a built-in or one installed.
pub(super) fn plugin_named(c: &Connection, user: &str, name: &str) -> Result<PluginId, ApiError> {
    if let Some(&b) = BuiltIn::ALL.iter().find(|b| b.as_str() == name || b.name() == name) {
        return Ok(b.into());
    }
    let installed = store::plugins(c, user)?;
    let named: Vec<_> =
        installed.into_iter().filter(|p| p.id.as_str() == name || p.package.as_ref().is_some_and(|k| k.manifest.name.says(name))).collect();
    match <[_; 1]>::try_from(named) {
        Ok([p]) => Ok(p.id),
        Err(named) if named.is_empty() => Err(ApiError::not_found(tr!("不存在名为“{{plugin}}”的插件，见 plugins", plugin = name))),
        Err(_) => Err(ApiError::invalid(tr!("有多个插件均名为“{{plugin}}”，请使用 ID，见 plugins", plugin = name), Some("plugin".into()))),
    }
}

/// Where the user said to turn a plugin on: on devices of one kind or all, none, or those named.
fn enabled(w: &WriteCx, on: OnArg) -> Result<Enabled, ApiError> {
    let names = match on {
        OnArg::One(s) => match EnabledKind::ALL.iter().find(|k| k.as_str() == s) {
            Some(&k) => return Ok(Enabled::Kind(k)),
            None => vec![s],
        },
        OnArg::Some(names) => names,
    };
    let devices = store::devices(w.c, w.user)?;
    let ids = names.iter().map(|n| device_named(&devices, n, "on")).collect::<Result<Vec<_>, _>>()?;
    Enabled::devices(ids).map_err(|e| ApiError::invalid(e, Some("on".into())))
}

pub fn undo(w: &WriteCx, a: UndoArgs) -> Result<Write, ApiError> {
    let mutation: MutationId =
        w.c.query_row(
            "SELECT m.id FROM deliveries d JOIN mutations m ON m.seq = d.seq WHERE d.seq = ?1 AND d.user_id = ?2 AND m.effects IS NOT NULL",
            params![a.batch, w.user],
            |r| r.get(0),
        )
        .optional()?
        .ok_or_else(|| ApiError::not_found(tr!("批次 {{batch}} 不存在或已过期", batch = a.batch)))?;
    Ok(vec![Op::Undo { mutation }].into())
}
