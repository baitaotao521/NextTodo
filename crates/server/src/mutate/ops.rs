//! Each operation, as the writes it is made of.

use std::collections::BTreeSet;
use std::num::NonZeroU32;

use nexttodo_core::board::Now;
use nexttodo_core::model::{
    Access, AiJob, Attachment, Badge, BuiltIn, Completion, Completions, Dependency, Device, DeviceApp, DeviceKind, Effect, Enabled,
    EnabledKind, FileId, Filter, Folder, Holder, JobKind, JobState, JobText, LockRequest, MARKS_MAX, Mark, PLUGIN_DATA_MAX, Package,
    Plugin, PluginBadge, PluginData, PluginFolder, PluginId, PluginMark, Prefs, Previous, ReminderHandle, RepeatFrom, Role, Show, SortKey,
    Tag, Task, Updated,
};
use nexttodo_core::ops::Op;
use nexttodo_core::tr;

use crate::error::ApiError;
use crate::store;

use super::check::{at_times, both_due, by_start, check_assignees, retag};
use super::{Cx, Side};

impl Cx<'_> {
    fn check_done_at(&self, at: i64) -> Result<(), ApiError> {
        if at < 0 {
            return Err(done_at_error(tr!("完成时间不能早于 1970-01-01")));
        }
        if at > self.now {
            return Err(done_at_error(tr!("完成时间不能晚于当前时间")));
        }
        Ok(())
    }

    pub(super) fn op(&mut self, op: &Op, local: &Now) -> Result<(), ApiError> {
        match op {
            Op::FolderCreate { id, name, parent_id, sort_key, sort_by, color, icon, description, access, show } => {
                if store::folder_id_taken(self.c, *id)? {
                    return Err(ApiError::conflict(tr!("文件夹 ID 已存在")));
                }
                let plugin = match (access, &self.plugin) {
                    (Some(access), Some(id)) => Some(PluginFolder { id: id.clone(), access: *access, show: show.clone() }),
                    (Some(_), None) => return Err(ApiError::forbidden(tr!("只有插件能有自己的文件夹"))),
                    (None, _) if show.is_some() => return Err(unowned_show()),
                    (None, _) => None,
                };
                check_show(plugin.as_ref())?;
                let owner = self.owner_in(*parent_id)?;
                let sort_key = match sort_key {
                    Some(k) => k.clone(),
                    None => SortKey::after(store::last_folder_key(self.c, &owner, *parent_id)?.as_ref()),
                };
                let f = Folder {
                    id: *id,
                    parent_id: *parent_id,
                    name: name.clone(),
                    sort_key,
                    sort_by: *sort_by,
                    color: *color,
                    icon: *icon,
                    description: description.clone(),
                    created_at: self.now,
                    updated_at: self.now,
                    plugin,
                };
                self.create_folder(f, &owner)
            }
            Op::FolderUpdate { id, name, parent_id, sort_key, sort_by, color, icon, description, show } => {
                let (before, owner) = self.folder(*id)?;
                let mut f = before.clone();
                if let Some(show) = show {
                    // A plugin's folder is of the account it is installed in: another's, shared, is not
                    // this one's to show elsewhere, nor one shared from within it (Side::folder).
                    let Some(p) = f.plugin.as_mut().filter(|p| owner == self.user && self.plugin.as_ref() == Some(&p.id)) else {
                        return Err(unowned_show());
                    };
                    p.show = show.clone();
                    check_show(f.plugin.as_ref())?;
                    // In the folder tree or out of it as it was made, as its access is: never out of it once
                    // the user could pick it somewhere (docs/design/plugins/folders.md).
                    let listed = |f: &Folder| f.plugin.as_ref().is_some_and(|p| p.shows(Show::Tree));
                    if listed(&f) != listed(&before) {
                        return Err(ApiError::invalid(tr!("插件的文件夹在不在文件夹树里显示，建好就不能改"), Some("show".into())));
                    }
                }
                if let Some(name) = name {
                    f.name = name.clone();
                }
                if let Some(sort_by) = sort_by {
                    f.sort_by = *sort_by;
                }
                if let Some(color) = color {
                    f.color = *color;
                }
                if let Some(icon) = icon {
                    f.icon = *icon;
                }
                if let Some(description) = description {
                    f.description = description.clone();
                }
                if let Some(parent_id) = parent_id {
                    f.parent_id = *parent_id;
                }
                if let Some(k) = sort_key {
                    f.sort_key = k.clone();
                }
                self.update_folder(before, &owner, f)
            }
            Op::FolderDelete { id } => {
                let (_, owner) = self.folder(*id)?;
                self.delete_folder(*id, &owner)
            }
            Op::TaskCreate {
                id,
                title,
                folder_id,
                description,
                start,
                start_time,
                start_reminders,
                remind_at,
                due,
                due_after,
                sort_key,
                done,
                done_at,
                assignees,
                tags,
            } => {
                if store::task_id_taken(self.c, *id)? {
                    return Err(ApiError::conflict(tr!("事项 ID 已存在")));
                }
                if due.is_some() && due_after.is_some() {
                    return Err(both_due());
                }
                if let Some(at) = done_at {
                    self.check_done_at(*at)?;
                    if !done {
                        return Err(done_at_error(tr!("新建事项时，仅标为完成的事项可指定完成时间")));
                    }
                    if due.as_ref().is_some_and(|d| d.repeat.is_some()) {
                        return Err(done_at_error(tr!("重复的事项须修改完成记录中的日期")));
                    }
                }
                let owner = self.owner_in(*folder_id)?;
                let mut assignees = assignees.clone();
                assignees.sort();
                assignees.dedup();
                check_assignees(&self.space(&owner, *folder_id)?, &assignees)?;
                let sort_key = match sort_key {
                    Some(k) => k.clone(),
                    None => self.new_task_key(&owner, *folder_id)?,
                };
                let task = Task {
                    id: *id,
                    number: store::take_task_number(self.c, &owner)?,
                    folder_id: *folder_id,
                    title: title.clone(),
                    description: description.clone(),
                    done_at: done.then_some(done_at.unwrap_or(self.now)),
                    dropped: false,
                    paused: false,
                    start: start.clone(),
                    start_time: start_time.clone(),
                    start_reminders: by_start(start_time.as_ref(), start_reminders)?,
                    remind_at: at_times(remind_at),
                    due_after: due_after.clone(),
                    unlocked_on: None,
                    due: due.clone(),
                    completions: None,
                    sort_key,
                    assignees,
                    tags: retag(&[], tags, &[]),
                    created_at: self.now,
                    updated_at: self.now,
                    created_by: self.user.to_owned(),
                    updated_by: self.user.to_owned(),
                    created_via: self.via.clone(),
                    updated_via: self.via.clone(),
                };
                self.create_task(task, &owner)
            }
            Op::TaskUpdate {
                id,
                folder_id,
                title,
                description,
                start,
                start_time,
                start_reminders,
                remind_at,
                due,
                due_after,
                sort_key,
                done,
                done_at,
                today,
                occurrence,
                paused,
                assign,
                unassign,
                tag,
                untag,
            } => {
                let (before, owner) = self.task(*id)?;
                let mut t = before.clone();
                if let Some(folder_id) = folder_id {
                    t.folder_id = *folder_id;
                }
                if let Some(title) = title {
                    t.title = title.clone();
                }
                if let Some(description) = description {
                    t.description = description.clone();
                }
                if let Some(start) = start {
                    // The time goes with the date; a new date keeps it.
                    t.start_time = t.start_time.take().filter(|_| start.is_some());
                    t.start = start.clone();
                }
                if let Some(time) = start_time {
                    t.start_time = time.clone();
                }
                match start_reminders {
                    Some(given) => t.start_reminders = by_start(t.start_time.as_ref(), given)?,
                    None => t.fit_start_reminders(),
                }
                if let Some(at) = remind_at {
                    t.remind_at = at_times(at);
                }
                match (due, due_after) {
                    (Some(_), Some(_)) => return Err(both_due()),
                    (Some(due), None) => {
                        t.due = due.clone();
                        t.due_after = None;
                        t.unlocked_on = None;
                    }
                    (None, Some(due_after)) => {
                        // Turned to or from counting after the prerequisites, the due date goes: given
                        // again when they are done, or now if they are. A due date of its own stays when
                        // there was no `due_after` to clear.
                        if t.due_after.is_some() != due_after.is_some() {
                            t.unlocked_on = None;
                            t.due = None;
                        }
                        t.due_after = due_after.clone();
                    }
                    (None, None) => {}
                }
                // Paused only while it repeats, the repeat taken off with the due date or before it
                // ends (docs/design/repeat.md#暂停).
                t.paused &= t.repeats();
                if let Some(paused) = paused {
                    if *paused && (!t.repeats() || t.done_at.is_some()) {
                        return Err(ApiError::invalid(tr!("只有待办的重复事项能暂停"), Some("paused".into())));
                    }
                    t.paused = *paused;
                }
                if let Some(k) = sort_key {
                    t.sort_key = k.clone();
                }
                if !assign.is_empty() || !unassign.is_empty() {
                    let target = if t.folder_id == before.folder_id { owner.clone() } else { self.owner_in(t.folder_id)? };
                    check_assignees(&self.space(&target, t.folder_id)?, assign)?;
                    let mut people: BTreeSet<String> = t.assignees.iter().chain(assign).cloned().collect();
                    people.retain(|u| !unassign.contains(u));
                    t.assignees = people.into_iter().collect();
                }
                if !tag.is_empty() || !untag.is_empty() {
                    t.tags = retag(&t.tags, tag, untag);
                }
                if let Some(at) = done_at {
                    self.check_done_at(*at)?;
                    if t.due.as_ref().is_some_and(|d| d.repeat.is_some()) {
                        return Err(done_at_error(tr!("重复的事项须修改完成记录中的日期")));
                    }
                    if *done == Some(false) || (*done != Some(true) && t.done_at.is_none()) {
                        return Err(done_at_error(tr!("仅已结束或标为完成的事项可指定完成时间")));
                    }
                }
                let mut record = None;
                // Done from a list behind the task: that time of a repeating one is done already, or
                // gone (docs/api.md#改动).
                let behind = occurrence.as_ref().is_some_and(|o| t.paused || before.occurrence().is_some_and(|was| was != *o));
                if *done == Some(true) && t.paused && occurrence.is_none() {
                    return Err(ApiError::invalid(tr!("“{{title}}”已暂停，请先恢复", title = t.title.as_str()), Some("done".into())));
                }
                // Done once given up, it was done after all, ending when it did; not a time of a
                // repeating one a list behind showed, which giving it up ended (docs/api.md#改动).
                if *done == Some(true) && t.dropped && occurrence.is_none() {
                    t.dropped = false;
                } else if let Some(done) = done
                    && *done != t.done_at.is_some()
                    && !(*done && behind)
                {
                    t.dropped = false;
                    match t.due.as_mut().map(|d| (d.repeat.clone(), d)) {
                        // Done, a repeating task stays open, due next time; done the last time, it is
                        // done (docs/design/repeat.md#重复).
                        Some((Some(r), d)) if *done => {
                            let today = today
                                .as_ref()
                                .ok_or_else(|| ApiError::invalid(tr!("完成重复的事项须提供今天的日期"), Some("today".into())))?;
                            let again = store::next_again(self.c, t.id, &d.date)?;
                            record = Some(Completion { task_id: t.id, due: d.date.clone(), done: today.clone(), again, deleted: false });
                            match r.next(&d.date, today) {
                                Some(next) => {
                                    // When it can be done from keeps as far before it, at the same time
                                    // (docs/design/dates.md#可做时间); the span moves with it.
                                    t.start = t.start.as_ref().map(|s| d.next_start(s, t.start_time.as_ref(), &next));
                                    d.moved_on(next);
                                }
                                None => {
                                    d.repeat = None;
                                    t.done_at = Some(self.now);
                                }
                            }
                            let count = t.completions.as_ref().map_or(NonZeroU32::MIN, |c| c.count.saturating_add(1));
                            t.completions = Some(Completions { count, last: today.clone() });
                        }
                        _ => t.done_at = done.then_some(self.now),
                    }
                }
                if let Some(at) = done_at {
                    t.done_at = Some(*at);
                }
                self.update_task(before, &owner, t, None)?;
                match record {
                    Some(r) => self.record_completion(r),
                    None => Ok(()),
                }
            }
            Op::TaskDrop { id } => {
                let (before, owner) = self.task(*id)?;
                let mut t = before.clone();
                // Done already, it ends given up as it did.
                t.done_at = t.done_at.or(Some(self.now));
                t.dropped = true;
                // Given up for good, it has no next time (docs/design.md#放弃).
                if let Some(d) = &mut t.due {
                    d.repeat = None;
                }
                self.update_task(before, &owner, t, None)
            }
            Op::TaskDelete { id } => {
                self.task(*id)?;
                self.delete_task(*id)
            }
            Op::CompletionUpdate { task_id, due, again, done } => {
                let (before, owner) = self.task(*task_id)?;
                let old = store::load_completion(self.c, *task_id, due, *again)?
                    .filter(|r| !r.deleted)
                    .ok_or_else(|| ApiError::not_found(tr!("该完成记录不存在")))?;
                super::check_completion_date(done).map_err(|e| ApiError::invalid(e, Some("done".into())))?;
                if done > &local.today {
                    return Err(ApiError::invalid(tr!("完成日期不能晚于今天"), Some("done".into())));
                }
                if *done == old.done {
                    return Ok(());
                }
                let latest = store::latest_completion(self.c, *task_id)?.as_ref() == Some(&old);
                let space = self.space(&owner, before.folder_id)?;
                let new = Completion { done: done.clone(), ..old.clone() };
                self.delete_completion(old, &space)?;
                self.record_completion(new)?;
                let mut t = before.clone();
                if let Some(c) = &mut t.completions {
                    c.last = store::latest_completion(self.c, *task_id)?.expect("just recorded").done;
                }
                if latest
                    && let Some(d) = &mut t.due
                    && let Some(r) = &d.repeat
                    && r.from == RepeatFrom::Done
                {
                    let date = if let Some(next) = r.next(due, done) {
                        next
                    } else {
                        d.repeat = None;
                        t.done_at = Some(self.now);
                        due.clone()
                    };
                    t.start = t.start.as_ref().map(|s| s.shifted(&d.date, &date));
                    d.move_to(date);
                }
                self.update_task(before, &owner, t, None)
            }
            Op::CompletionDelete { task_id, due, again } | Op::CompletionRestore { task_id, due, again } => {
                let deleted = matches!(op, Op::CompletionDelete { .. });
                let (before, owner) = self.task(*task_id)?;
                let old =
                    store::load_completion(self.c, *task_id, due, *again)?.ok_or_else(|| ApiError::not_found(tr!("该完成记录不存在")))?;
                if old.deleted == deleted {
                    return Ok(());
                }
                // The record alone: how often the task was done stays as doing it and undoing that left it, which
                // undoing goes by; what is shown leaves deleted records out (`Board::completions_of`).
                let space = self.space(&owner, before.folder_id)?;
                self.delete_completion(old.clone(), &space)?;
                self.record_completion(Completion { deleted, ..old })
            }
            Op::CompletionUndo { task_id } => {
                let (t, _) = self.task(*task_id)?;
                let id = self
                    .completed_at(&t)?
                    .ok_or_else(|| ApiError::conflict(tr!("“{{title}}”没有能撤销的那次完成", title = t.title.as_str())))?;
                self.done.undid.push(id);
                self.undo(id)
            }
            Op::DepAdd { before, after } => {
                if before == after {
                    return Err(ApiError::invalid(tr!("事项不能依赖自己"), None));
                }
                let (b, b_owner) = self.task(*before)?;
                let (a, a_owner) = self.task(*after)?;
                let space = self.space(&b_owner, b.folder_id)?;
                let there = self.space(&a_owner, a.folder_id)?;
                if space.hidden != there.hidden {
                    return Err(ApiError::invalid(tr!("插件 hidden 的文件夹里的事项只能和这个插件 hidden 的文件夹里的事项相连"), None));
                }
                if space != there {
                    return Err(ApiError::invalid(tr!("只能连接同一处的事项：私人事项之间，或同一个共享文件夹中的事项之间"), None));
                }
                if store::load_dependency(self.c, *before, *after)?.is_some() {
                    return Err(ApiError::conflict(tr!("该依赖已存在")));
                }
                self.create_dependency(Dependency { before: *before, after: *after, created_at: self.now }, &space)
            }
            Op::DepRemove { before, after } => {
                let (b, owner) = self.task(*before)?;
                let d = store::load_dependency(self.c, *before, *after)?.ok_or_else(|| ApiError::not_found(tr!("该依赖不存在")))?;
                let space = self.space(&owner, b.folder_id)?;
                self.delete_dependency(d, &space)
            }
            Op::AttachmentAdd { id, name, media_type, size, task_id, job_id } => {
                let holder = match (task_id, job_id) {
                    (Some(t), None) => Holder::Task(*t),
                    (None, Some(j)) => Holder::Job(*j),
                    _ => {
                        return Err(ApiError::invalid(
                            tr!("附件须属于一个事项或一条 AI 整理请求：task_id 和 job_id 须且只能指定一个"),
                            None,
                        ));
                    }
                };
                let side = self.holder_side(holder)?;
                self.uploaded(id.first_file(), media_type, *size)?;
                let a = Attachment {
                    id: *id,
                    holder,
                    name: name.clone(),
                    media_type: media_type.clone(),
                    size: *size,
                    created_at: self.now,
                    file: id.first_file(),
                };
                self.create_attachment(a, side)
            }
            Op::AttachmentUpdate { id, name, task_id, job_id } => {
                let (before, side) = self.attachment(*id)?;
                let mut a = before.clone();
                if let Some(name) = name {
                    a.name = name.clone();
                }
                match (task_id, job_id) {
                    (Some(t), None) => a.holder = Holder::Task(*t),
                    (None, Some(j)) => {
                        // What it is made of is read as it starts.
                        if self.job(*j)?.state == JobState::Running {
                            return Err(ApiError::conflict(tr!("正在整理，请稍后再修改")));
                        }
                        a.holder = Holder::Job(*j)
                    }
                    (None, None) => {}
                    (Some(_), Some(_)) => {
                        return Err(ApiError::invalid(tr!("附件只能改属一个事项或一条 AI 整理请求：task_id 和 job_id 只能指定一个"), None));
                    }
                }
                self.update_attachment(before, side, a)
            }
            Op::AttachmentSave { file, was, media_type, size, task_id, name } => {
                self.uploaded(*file, media_type, *size)?;
                let held = match store::file_attachment(self.c, *was)? {
                    Some(a) => self.visible_attachment(a.id)?,
                    None => None,
                };
                match held {
                    Some((before, side)) => {
                        let after = Attachment { file: *file, media_type: media_type.clone(), size: *size, ..before.clone() };
                        self.update_attachment(before, side, after)
                    }
                    _ => {
                        let holder = Holder::Task(*task_id);
                        let side = self.holder_side(holder)?;
                        let a = Attachment {
                            id: file.first_attachment(),
                            holder,
                            name: name.clone(),
                            media_type: media_type.clone(),
                            size: *size,
                            created_at: self.now,
                            file: *file,
                        };
                        self.create_attachment(a, side)
                    }
                }
            }
            Op::AttachmentDelete { id } => {
                let (a, side) = self.attachment(*id)?;
                self.delete_attachment(a, side)
            }
            Op::AiJobCreate { id, kind, text, local_time, folder_id, reminders, day, time, apply, chat } => {
                if store::job_id_taken(self.c, *id)? {
                    return Err(ApiError::conflict(tr!("请求 ID 已存在")));
                }
                let kind = kind.unwrap_or_default();
                if day.is_some() && kind != JobKind::Organize {
                    return Err(ApiError::invalid(tr!("仅整理成事项的请求可指定日历日期"), Some("day".into())));
                }
                if time.is_some() && day.is_none() {
                    return Err(ApiError::invalid(tr!("指定日历钟点时也须指定日期"), Some("time".into())));
                }
                if *apply && kind != JobKind::Tidy {
                    return Err(ApiError::invalid(tr!("仅整理文件夹的请求可直接应用"), Some("apply".into())));
                }
                asks(kind, text)?;
                if let Some(f) = folder_id {
                    self.folder(*f)?;
                }
                self.create_job(AiJob {
                    id: *id,
                    folder_id: *folder_id,
                    kind,
                    text: text.clone(),
                    local_time: local_time.clone(),
                    day: day.clone(),
                    time: time.clone(),
                    apply: *apply,
                    to_tidy: false,
                    chat: chat.unwrap_or(false),
                    reminders: reminders.clone(),
                    state: JobState::Waiting,
                    error: None,
                    suggestions: None,
                    created_at: self.now,
                    updated_at: self.now,
                })
            }
            Op::AiJobRetry { id, text, folder_id, reminders } => {
                let before = self.job(*id)?;
                match before.state {
                    JobState::Failed | JobState::Ready => {}
                    JobState::Running => return Err(ApiError::conflict(tr!("正在整理，请稍后再修改"))),
                    JobState::Waiting => return Err(ApiError::conflict(tr!("这条请求已在等待整理"))),
                }
                let mut j = AiJob {
                    state: JobState::Waiting,
                    error: None,
                    suggestions: None,
                    to_tidy: false,
                    reminders: reminders.clone(),
                    ..before.clone()
                };
                if let Some(text) = text {
                    asks(j.kind, text)?;
                    j.text = text.clone();
                }
                if let Some(folder_id) = folder_id {
                    if let Some(f) = folder_id {
                        self.folder(*f)?;
                    }
                    j.folder_id = *folder_id;
                }
                let user = self.user;
                self.update_job(before, j, user)
            }
            Op::AiJobDelete { id, if_updated_at } => {
                let j = self.job(*id)?;
                if if_updated_at.is_some_and(|t| t != j.updated_at) {
                    return Err(ApiError::conflict(tr!("整理结果已更新")));
                }
                let user = self.user;
                self.delete_job(j, user)
            }
            Op::ShareAdd { folder_id, username, role } => {
                let (f, owner) = self.folder(*folder_id)?;
                if owner != self.user {
                    return Err(ApiError::forbidden(tr!("仅共享人可添加成员")));
                }
                let person = store::person_named(self.c, username)?
                    .ok_or_else(|| ApiError::not_found(tr!("用户“{{username}}”不存在", username = username.trim())))?;
                if person.id == owner {
                    return Err(ApiError::invalid(tr!("不能共享给自己"), Some("username".into())));
                }
                let id = person.id.clone();
                self.add_member(&f, &owner, person)?;
                match role {
                    Some(Role::View) => self.set_role(&f, &owner, &id, Role::View),
                    Some(Role::Edit) | None => Ok(()),
                }
            }
            Op::ShareRemove { folder_id, user_id } => {
                let (f, owner) = self.seen_folder(*folder_id)?;
                if self.user != owner && self.user != user_id {
                    return Err(ApiError::forbidden(tr!("仅共享人可移除成员")));
                }
                self.remove_member(&f, &owner, user_id)
            }
            Op::ShareRole { folder_id, user_id, role } => {
                let (f, owner) = self.folder(*folder_id)?;
                if owner != self.user {
                    return Err(ApiError::forbidden(tr!("仅共享人可修改成员的权限")));
                }
                self.set_role(&f, &owner, user_id, *role)
            }
            Op::TagRename { from, to } => self.retag_all(from, Some(to)),
            Op::TagDelete { name } => self.retag_all(name, None),
            Op::PrefsSet {
                language,
                reminders,
                accent,
                theme,
                plugin_theme,
                week_start,
                time_grid,
                holidays,
                holiday_region,
                lunar,
                task_colors,
                countdown,
                countdown_all,
                keep_done,
                keep_chains,
                add_to,
                new_tasks,
                root_sort_by,
                hidden_from_next,
                calendar_only_mine,
                tidy_prompts,
                ai_pictures,
                tag_styles,
                filters,
                time_zone,
                system_language,
                if_unset,
            } => {
                let before = store::prefs(self.c, self.user)?;
                let mut p = before.clone();
                set(&mut p.language, language, *if_unset);
                set(&mut p.reminders, reminders, *if_unset);
                set(&mut p.accent, accent, *if_unset);
                set(&mut p.theme, theme, *if_unset);
                set(&mut p.plugin_theme, plugin_theme, *if_unset);
                // One of NextTodo's own themes picked.
                if theme.is_some() && plugin_theme.is_none() && !*if_unset {
                    p.plugin_theme = None;
                }
                set(&mut p.week_start, week_start, *if_unset);
                set(&mut p.time_grid, time_grid, *if_unset);
                set(&mut p.holiday_region, holiday_region, *if_unset);
                set(&mut p.task_colors, task_colors, *if_unset);
                set(&mut p.countdown_all, countdown, *if_unset);
                set(&mut p.countdown_all, countdown_all, *if_unset);
                set(&mut p.keep_done, keep_done, *if_unset);
                set(&mut p.keep_chains, keep_chains, *if_unset);
                set(&mut p.add_to, add_to, *if_unset);
                set(&mut p.new_tasks, new_tasks, *if_unset);
                set(&mut p.root_sort_by, root_sort_by, *if_unset);
                set(&mut p.hidden_from_next, hidden_from_next, *if_unset);
                set(&mut p.calendar_only_mine, calendar_only_mine, *if_unset);
                set(&mut p.tidy_prompts, tidy_prompts, *if_unset);
                set(&mut p.ai_pictures, ai_pictures, *if_unset);
                set(&mut p.tag_styles, tag_styles, *if_unset);
                set(&mut p.filters, filters, *if_unset);
                set(&mut p.time_zone, time_zone, *if_unset);
                set(&mut p.system_language, system_language, *if_unset);
                self.set_prefs(before, p)?;
                // Older apps' switches, now the built-in plugins' (docs/design/plugins.md#内置插件).
                let all = |on: bool| if on { Enabled::Kind(EnabledKind::All) } else { Enabled::OFF };
                let older = [
                    (BuiltIn::Lunar, lunar.map(|on| all(on != Some(false)))),
                    (BuiltIn::Holidays, holidays.map(|on| all(on != Some(false)))),
                    (BuiltIn::Countdown, (*countdown == Some(Some(true))).then(|| all(true))),
                ];
                for (b, on) in older {
                    if let Some(on) = on
                        && !(*if_unset && store::load_plugin(self.c, self.user, &b.into())?.is_some())
                    {
                        self.set_plugin(b, on)?;
                    }
                }
                Ok(())
            }
            Op::DeviceSet { id, name, app, kind, desktop, pin, locked, answered } => {
                let before = self.device(*id)?;
                let request = before.as_ref().and_then(|d| d.request.clone()).filter(|r| Some(r.at) != *answered);
                // As named by the user, which the device does not know: as the session it registers through
                // is named, kept while that is the session it was registered through.
                let alias = match &before {
                    Some(d) if store::device_session(self.c, *id)?.as_deref() == Some(self.token) => d.alias.clone(),
                    _ => store::session_name(self.c, self.token)?,
                };
                let note = before.as_ref().and_then(|d| d.note.clone());
                self.set_device(
                    before,
                    Device {
                        id: *id,
                        name: name.clone(),
                        app: DeviceApp::said(*app, *desktop),
                        kind: DeviceKind::said(*kind),
                        pin: *pin,
                        alias,
                        note,
                        locked: *locked,
                        request,
                    },
                )?;
                Ok(store::link_device(self.c, *id, self.token)?)
            }
            Op::DeviceAlias { id, alias } => {
                let before = self.device(*id)?.ok_or_else(|| ApiError::not_found(tr!("这台设备已不在列表中")))?;
                // Named the same in the devices signed in, as the session it registered through.
                if let Some(session) = store::device_session(self.c, *id)? {
                    store::rename_session(self.c, &session, alias.as_ref())?;
                }
                self.set_device(Some(before.clone()), Device { alias: alias.clone(), ..before })
            }
            Op::DeviceNote { id, note } => {
                let before = self.device(*id)?.ok_or_else(|| ApiError::not_found(tr!("这台设备已不在列表中")))?;
                self.set_device(Some(before.clone()), Device { note: note.clone(), ..before })
            }
            Op::DeviceRequest { id, lock, by, at } => {
                let before = self.device(*id)?.ok_or_else(|| ApiError::not_found(tr!("这台设备已不在列表中")))?;
                if !before.app.locks() {
                    return Err(ApiError::invalid(tr!("仅可远程锁定网页和桌面 App"), None));
                }
                if *lock && !before.pin && !store::has_password(self.c, self.user)? {
                    return Err(ApiError::invalid(tr!("这台设备未开启隐私锁，账号也未设密码，锁定后只能远程解锁"), None));
                }
                let request = LockRequest { lock: *lock, by: by.clone(), at: *at };
                self.set_device(Some(before.clone()), Device { request: Some(request), ..before })
            }
            Op::DeviceRemove { id } => match self.device(*id)? {
                Some(d) => self.delete_device(d),
                None => Ok(()),
            },
            Op::PluginEnable { plugin, on } => {
                let before = store::load_plugin(self.c, self.user, plugin)?;
                match plugin.built_in() {
                    Some(b) if b.on_server() && !matches!(on, Enabled::Kind(EnabledKind::All | EnabledKind::None)) => {
                        return Err(ApiError::invalid(tr!("该插件由服务端运行，仅可在所有设备上启用（all）或停用（none）"), None));
                    }
                    None if before.is_none() => return Err(ApiError::not_found(tr!("未安装该插件"))),
                    _ => {}
                }
                if *on != Enabled::OFF {
                    self.not_blocked(before.as_ref())?;
                }
                self.on_devices(on)?;
                let mut after = match &before {
                    Some(p) => Plugin { on: on.clone(), ..p.clone() },
                    None => Plugin { id: plugin.clone(), on: on.clone(), package: None, scope: None, auto_update: true },
                };
                // Turned on, what it may do is agreed to.
                if let Some(k) = after.package.as_mut().filter(|_| *on != Enabled::OFF) {
                    k.unconfirmed = false;
                }
                self.put_plugin(before, after)
            }
            Op::PluginScope { plugin, folders } => {
                if plugin.built_in().is_some() {
                    return Err(ApiError::invalid(tr!("内置插件没有可读写的范围"), Some("plugin".into())));
                }
                let before = store::load_plugin(self.c, self.user, plugin)?.ok_or_else(|| ApiError::not_found(tr!("未安装该插件")))?;
                let after = Plugin { scope: folders.clone(), ..before.clone() };
                self.put_plugin(Some(before), after)
            }
            Op::PluginAutoUpdate { plugin, on } => {
                if !plugin.github() {
                    return Err(ApiError::invalid(tr!("只有从 GitHub 安装的插件会自动更新"), Some("plugin".into())));
                }
                let before = store::load_plugin(self.c, self.user, plugin)?.ok_or_else(|| ApiError::not_found(tr!("未安装该插件")))?;
                let after = Plugin { auto_update: *on, ..before.clone() };
                self.put_plugin(Some(before), after)
            }
            Op::PluginInstall { plugin, manifest, file, size, on } => {
                if plugin.built_in().is_some() {
                    return Err(ApiError::invalid(tr!("内置插件无需安装"), Some("plugin".into())));
                }
                if !plugin.github() && *plugin != manifest.file_plugin() {
                    return Err(ApiError::invalid(
                        tr!("从文件安装的插件 ID 应为 {{id}}", id = manifest.file_plugin().as_str()),
                        Some("plugin".into()),
                    ));
                }
                let before = store::load_plugin(self.c, self.user, plugin)?;
                let had = before.as_ref().and_then(|p| p.package.as_ref());
                let pending = had.and_then(|p| p.pending.as_ref()).filter(|n| n.file == *file);
                let mut release = match had {
                    Some(p) if p.file == *file => p.release.clone(),
                    // Checked as it was offered: installing it is agreeing to it.
                    _ => pending.map(|n| n.release.clone()),
                };
                if had.is_none_or(|p| p.file != *file) && pending.is_none() {
                    let missing = || ApiError::not_found(tr!("插件包不存在，请重新上传"));
                    let f = store::load_file(self.c, *file)?.filter(|f| f.owner == self.user).ok_or_else(missing)?;
                    if store::file_taken(self.c, *file)? {
                        return Err(ApiError::conflict(tr!("该文件已被使用")));
                    }
                    if f.media_type != Package::media_type() || f.size != *size {
                        return Err(ApiError::invalid(tr!("插件包的类型或大小与上传的文件不一致"), Some("file".into())));
                    }
                    release = match store::fetched(self.c, *file)? {
                        Some(f) if f.plugin == *plugin => Some(f.release),
                        _ if plugin.github() => {
                            return Err(ApiError::invalid(
                                tr!("该插件包不是从 GitHub 的 {{plugin}} 下载的", plugin = plugin.as_str()),
                                Some("file".into()),
                            ));
                        }
                        _ => None,
                    };
                }
                if let Some(on) = on {
                    self.on_devices(on)?;
                }
                let on = on.clone().or_else(|| before.as_ref().map(|p| p.on.clone())).unwrap_or_else(|| manifest.default_on());
                // Turned on, what it may do is agreed to; left off, one imported is still to be.
                let unconfirmed = had.is_some_and(|p| p.unconfirmed) && on == Enabled::OFF;
                let package = match had {
                    Some(p) if p.file == *file => Package { manifest: manifest.clone(), size: *size, unconfirmed, ..p.clone() },
                    _ => Package {
                        manifest: manifest.clone(),
                        file: *file,
                        size: *size,
                        installed_at: had.map_or(self.now, |p| p.installed_at),
                        updated_at: self.now,
                        generation: had.map_or(*file, |p| p.generation),
                        release,
                        unconfirmed,
                        // Not one the blocklist has, which going back would turn on again.
                        previous: had.filter(|p| p.blocked.is_none()).map(|p| self.previous(plugin, p)).transpose()?.map(Box::new),
                        pending: None,
                        declined: None,
                        blocked: None,
                    },
                };
                let after = Plugin {
                    id: plugin.clone(),
                    on,
                    package: Some(package),
                    scope: before.as_ref().and_then(|p| p.scope.clone()),
                    auto_update: before.as_ref().is_none_or(|p| p.auto_update),
                };
                if after.on != Enabled::OFF {
                    self.not_blocked(Some(&after))?;
                }
                self.put_plugin(before, after)
            }
            Op::PluginRollback { plugin, generation } => {
                let before = store::load_plugin(self.c, self.user, plugin)?;
                let Some((before, had)) = before.and_then(|p| Some((p.clone(), p.package?))) else {
                    return Err(ApiError::not_found(tr!("未安装该插件")));
                };
                let Some(previous) = had.previous else { return Err(ApiError::conflict(tr!("该插件无可退回的版本"))) };
                if *generation == had.generation {
                    return Err(ApiError::invalid(tr!("generation 须为新生成的 ID"), Some("generation".into())));
                }
                for d in store::data_of(self.c, self.user, plugin)? {
                    if !previous.data.contains_key(&d.key) {
                        self.delete_plugin_data(d)?;
                    }
                }
                for (key, value) in previous.data {
                    let was = store::load_plugin_data(self.c, self.user, plugin, &key)?;
                    self.put_plugin_data(was, PluginData { plugin: plugin.clone(), key, value })?;
                }
                for b in store::badges_of(self.c, self.user, plugin)? {
                    if !previous.badges.contains_key(&b.task) {
                        self.delete_plugin_badge(b)?;
                    }
                }
                for (task, Badge { text, color, place, rank }) in previous.badges {
                    // On the tasks still there.
                    if store::sees_task(self.c, self.user, task)? {
                        let was = store::load_plugin_badge(self.c, self.user, plugin, task)?;
                        self.put_plugin_badge(was, PluginBadge { plugin: plugin.clone(), task, text, color, place, rank })?;
                    }
                }
                for m in store::marks_of(self.c, self.user, plugin)? {
                    if !previous.marks.contains_key(&m.day) {
                        self.delete_plugin_mark(m)?;
                    }
                }
                for (day, Mark { text, color }) in previous.marks {
                    let was = store::load_plugin_mark(self.c, self.user, plugin, &day)?;
                    self.put_plugin_mark(was, PluginMark { plugin: plugin.clone(), day, text, color })?;
                }
                let package = Package {
                    manifest: Box::new(previous.manifest),
                    file: previous.file,
                    size: previous.size,
                    updated_at: self.now,
                    generation: *generation,
                    release: previous.release,
                    previous: None,
                    declined: Some(had.manifest.version.clone()),
                    ..had
                };
                self.put_plugin(Some(before.clone()), Plugin { package: Some(package), ..before })
            }
            Op::PluginRemove { plugin, keep_data } => {
                if plugin.built_in().is_some() {
                    return Err(ApiError::invalid(tr!("内置插件不可删除，可停用"), Some("plugin".into())));
                }
                for b in store::badges_of(self.c, self.user, plugin)? {
                    self.delete_plugin_badge(b)?;
                }
                for m in store::marks_of(self.c, self.user, plugin)? {
                    self.delete_plugin_mark(m)?;
                }
                // Kept from a removal before, the data goes now unless kept again.
                if !keep_data {
                    for d in store::data_of(self.c, self.user, plugin)? {
                        self.delete_plugin_data(d)?;
                    }
                }
                // Its hidden folders go with its data, the others stay as the user's own: as the rules have
                // it, which plugins' folders bar nothing to (docs/design/plugins/folders.md).
                let unbarred = std::mem::replace(&mut self.unbarred, true);
                for id in store::plugin_folders(self.c, self.user, plugin)? {
                    let Some((before, owner)) = store::load_folder(self.c, id)? else { continue };
                    match before.plugin.as_ref().map(|p| p.access) {
                        Some(Access::Hidden) if !keep_data => self.delete_folder(id, &owner)?,
                        Some(Access::Edit | Access::View) => {
                            let after = self.disowned(before.clone(), &owner)?;
                            self.update_folder(before, &owner, after)?;
                        }
                        _ => {}
                    }
                }
                self.unbarred = unbarred;
                match store::load_plugin(self.c, self.user, plugin)? {
                    Some(p) => self.delete_plugin(p),
                    None => Ok(()),
                }
            }
            Op::PluginSet { plugin, generation, key, value } => {
                self.installed(plugin, *generation)?;
                let before = store::load_plugin_data(self.c, self.user, plugin, key)?;
                if value.is_null() {
                    return before.map_or(Ok(()), |d| self.delete_plugin_data(d));
                }
                let after = PluginData { plugin: plugin.clone(), key: key.clone(), value: value.clone() };
                if store::data_size(self.c, self.user, plugin, key)? + after.size() > PLUGIN_DATA_MAX {
                    return Err(ApiError::invalid(tr!("插件的数据不可超过 1 MB"), Some("value".into())));
                }
                self.put_plugin_data(before, after)
            }
            Op::PluginBadge { plugin, generation, task, badge } => {
                self.installed(plugin, *generation)?;
                // Their own, as seeing the task is enough.
                self.seen_task(*task)?;
                let before = store::load_plugin_badge(self.c, self.user, plugin, *task)?;
                match badge {
                    Some(Badge { text, color, place, rank }) => {
                        let after = PluginBadge {
                            plugin: plugin.clone(),
                            task: *task,
                            text: text.clone(),
                            color: *color,
                            place: *place,
                            rank: *rank,
                        };
                        self.put_plugin_badge(before, after)
                    }
                    None => before.map_or(Ok(()), |b| self.delete_plugin_badge(b)),
                }
            }
            Op::PluginMark { plugin, generation, day, mark } => {
                self.installed(plugin, *generation)?;
                let before = store::load_plugin_mark(self.c, self.user, plugin, day)?;
                let Some(Mark { text, color }) = mark else { return before.map_or(Ok(()), |m| self.delete_plugin_mark(m)) };
                if before.is_none() && store::count_marks(self.c, self.user, plugin)? >= MARKS_MAX {
                    return Err(ApiError::invalid(tr!("每个插件最多标记 2000 天"), Some("day".into())));
                }
                let after = PluginMark { plugin: plugin.clone(), day: day.clone(), text: text.clone(), color: *color };
                self.put_plugin_mark(before, after)
            }
            Op::ReminderHandle { task, at, until } => {
                if until.is_some_and(|until| until <= *at) {
                    return Err(ApiError::invalid(tr!("推迟到的时刻要晚于提醒的时刻"), Some("until".into())));
                }
                // Ended, it has none to handle, nor once reopened.
                if self.seen_task(*task)?.done_at.is_some() {
                    return Ok(());
                }
                let before = store::load_reminder_handle(self.c, self.user, *task)?;
                self.put_reminder_handle(before, ReminderHandle { task: *task, at: *at, until: *until })
            }
            Op::Undo { mutation } => self.undo(*mutation),
        }
    }
}

/// Sets `field` to what `to` gives, if anything; with `if_unset`, only if it is not set yet.
impl Cx<'_> {
    /// Checks that plugin `id` is installed, its data that of `generation`.
    fn installed(&self, id: &PluginId, generation: FileId) -> Result<(), ApiError> {
        match store::load_plugin(self.c, self.user, id)?.and_then(|p| p.package) {
            None => Err(ApiError::not_found(tr!("未安装该插件"))),
            Some(k) if k.generation != generation => Err(ApiError::conflict(tr!("插件的数据已被替换，本次改动未保存"))),
            Some(_) => Ok(()),
        }
    }

    /// Plugin `id`'s version `k` as it is now, with its data and badges, to go back to.
    fn previous(&self, id: &PluginId, k: &Package) -> Result<Previous, ApiError> {
        Ok(Previous {
            manifest: (*k.manifest).clone(),
            file: k.file,
            size: k.size,
            release: k.release.clone(),
            data: store::data_of(self.c, self.user, id)?.into_iter().map(|d| (d.key, d.value)).collect(),
            badges: store::badges_of(self.c, self.user, id)?
                .into_iter()
                .map(|b| (b.task, Badge { text: b.text, color: b.color, place: b.place, rank: b.rank }))
                .collect(),
            marks: store::marks_of(self.c, self.user, id)?.into_iter().map(|m| (m.day, Mark { text: m.text, color: m.color })).collect(),
        })
    }

    /// Checks that plugin `p` may be turned on: the blocklist has not its version.
    fn not_blocked(&self, p: Option<&Plugin>) -> Result<(), ApiError> {
        if p.and_then(|p| p.package.as_ref()).is_some_and(|k| k.blocked.is_some()) {
            return Err(ApiError::invalid(tr!("该插件在停用名单上，无法启用"), Some("on".into())));
        }
        Ok(())
    }

    /// Checks that the devices `on` lists are the user's.
    fn on_devices(&self, on: &Enabled) -> Result<(), ApiError> {
        if let Enabled::Devices(ids) = on {
            for &id in ids {
                if store::load_device(self.c, self.user, id)?.is_none() {
                    return Err(ApiError::not_found(tr!("设备 {{id}} 不在设备列表中", id = id)));
                }
            }
        }
        Ok(())
    }

    pub(super) fn set_prefs(&mut self, before: Prefs, after: Prefs) -> Result<(), ApiError> {
        if after == before {
            return Ok(());
        }
        store::set_prefs(self.c, self.user, &after)?;
        let me = Side::of(vec![self.user.to_owned()]);
        self.push(Effect::Prefs(Updated { before: Box::new(before), after: Box::new(after) }), me.clone(), me, false);
        Ok(())
    }

    /// Puts tag `to` in place of `tag` on the tasks the user sees, or with none takes it off: those
    /// where they can only view them keep it. The user's style for it follows, and so do their kept
    /// filters and the filters of the ways their reminders go out by when it is renamed: deleted, a
    /// filter keeps it, rather than show more than it did (docs/design/tags.md#颜色和日历标记).
    fn retag_all(&mut self, tag: &Tag, to: Option<&Tag>) -> Result<(), ApiError> {
        if to == Some(tag) {
            return Ok(());
        }
        for (before, owner) in store::tagged_tasks(self.c, self.user, tag)? {
            if self.place(&owner, before.folder_id)?.edits(self.user) {
                let after = Task { tags: renamed(&before.tags, tag, to), ..before.clone() };
                self.update_task(before, &owner, after, None)?;
            }
        }
        let before = store::prefs(self.c, self.user)?;
        let mut p = before.clone();
        p.tag_styles = p.tag_styles.map(|s| s.renamed(tag, to));
        if let (Some(filters), Some(_)) = (&p.filters, to) {
            let kept: Vec<Filter> = filters.get().iter().map(|f| Filter { tags: renamed(&f.tags, tag, to), ..f.clone() }).collect();
            p.filters = Some(kept.try_into().expect("as many, each named once still"));
        }
        #[cfg(feature = "mail")]
        if to.is_some() {
            crate::channels::retag(self.c, self.user, |tags| renamed(tags, tag, to))?;
        }
        self.set_prefs(before, p)
    }
}

/// `tags` with `to` in place of `tag`, or without it, each once.
fn renamed(tags: &[Tag], tag: &Tag, to: Option<&Tag>) -> Vec<Tag> {
    let mut kept: Vec<Tag> = Vec::new();
    for t in tags.iter().filter_map(|t| if t == tag { to } else { Some(t) }) {
        if !kept.contains(t) {
            kept.push(t.clone());
        }
    }
    kept
}

fn set<T: Clone>(field: &mut Option<T>, to: &Option<Option<T>>, if_unset: bool) {
    if let Some(to) = to
        && !(if_unset && field.is_some())
    {
        field.clone_from(to);
    }
}

/// Whether a job of `kind` says what to do with `text`: a tidying has to, an organizing may leave it
/// to its pictures, which only running it can tell the model sees.
fn asks(kind: JobKind, text: &JobText) -> Result<(), ApiError> {
    if kind == JobKind::Tidy && text.as_str().trim().is_empty() {
        return Err(ApiError::invalid(tr!("要求不能为空"), Some("text".into())));
    }
    Ok(())
}

fn done_at_error(message: String) -> ApiError {
    ApiError::invalid(message, Some("done_at".into()))
}

/// Why `show` is turned down on a folder other than the plugin's own.
fn unowned_show() -> ApiError {
    ApiError::invalid(tr!("只有插件自己的文件夹能设置 show，且只有这个插件能改"), Some("show".into()))
}

/// Turns down `show` on a hidden folder, which shows nowhere.
fn check_show(p: Option<&PluginFolder>) -> Result<(), ApiError> {
    match p {
        Some(p) if p.access == Access::Hidden && p.show.is_some() => {
            Err(ApiError::invalid(tr!("hidden 的文件夹不显示在任何地方，不能设置 show"), Some("show".into())))
        }
        _ => Ok(()),
    }
}
