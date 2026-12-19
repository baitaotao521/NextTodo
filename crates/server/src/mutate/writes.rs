//! Where things are and who sees them, and each write to the store with the effect it makes.

use std::collections::BTreeSet;
use std::iter::successors;

use nexttodo_core::dag::find_path;
use nexttodo_core::model::{
    Access, AiJob, AiJobId, Attachment, AttachmentId, BuiltIn, Change, Completion, Dependency, Device, DeviceId, Effect, Enabled, FileId,
    FileSize, Folder, FolderId, Holder, JobKind, Link, MediaType, Name, NewTasks, Person, Plugin, PluginBadge, PluginData, PluginFolder,
    PluginId, PluginMark, ReminderHandle, Role, Share, Show, SortKey, Task, TaskId,
};
use nexttodo_core::tr;

use crate::error::ApiError;
use crate::store;
use crate::tools::write::copy_name;

use super::check::{check_task, due_after};
use super::{Cx, Side, Space};

/// Who sees a share: its owner and members.
fn share_side(s: &Share) -> Side {
    Side::of(std::iter::once(&s.owner).chain(&s.members).cloned().collect())
}

impl Cx<'_> {
    /// The shared folder `id` is in, or is.
    pub(super) fn root(&self, id: FolderId) -> Result<Option<FolderId>, ApiError> {
        if let Some(root) = self.roots.borrow().get(&id) {
            return Ok(*root);
        }
        let root = store::shared_root(self.c, id)?;
        self.roots.borrow_mut().insert(id, root);
        Ok(root)
    }

    /// The plugin's fenced folder `id` is, or is in: one at the root.
    pub(super) fn area(&self, id: FolderId) -> Result<Option<PluginFolder>, ApiError> {
        if let Some(area) = self.areas.borrow().get(&id) {
            return Ok(area.clone());
        }
        let area = store::plugin_area(self.c, id)?;
        self.areas.borrow_mut().insert(id, area.clone());
        Ok(area)
    }

    /// Where something of `owner`'s in `folder` is, to be changed: not where the user can only view it,
    /// which every change of anything finds out by (docs/design/sharing.md), nor in a plugin's view-only
    /// folder but by that plugin (docs/design/plugins/folders.md).
    pub(super) fn space(&self, owner: &str, folder: Option<FolderId>) -> Result<Space, ApiError> {
        let space = self.place(owner, folder)?;
        if space.viewers.iter().any(|v| v == self.user) {
            return Err(ApiError::forbidden(tr!("只能查看该共享文件夹，不能修改")));
        }
        if space.barred == Some(Access::View) {
            return Err(ApiError::forbidden(tr!("只能查看插件的文件夹，不能修改")));
        }
        Ok(space)
    }

    /// Where something of `owner`'s in `folder` is.
    pub(super) fn place(&self, owner: &str, folder: Option<FolderId>) -> Result<Space, ApiError> {
        let (root, area) = match folder {
            Some(f) => (self.root(f)?, self.area(f)?),
            None => (None, None),
        };
        let (members, viewers) = match root {
            Some(r) => (store::members(self.c, r)?, store::viewers(self.c, r)?),
            None => Default::default(),
        };
        let hidden = area.as_ref().filter(|a| a.access == Access::Hidden).map(|a| a.id.clone());
        let barred = area.filter(|a| !self.unbarred && a.access != Access::Edit && self.plugin.as_ref() != Some(&a.id)).map(|a| a.access);
        Ok(Space { owner: owner.to_owned(), root, members, viewers, hidden, barred })
    }

    /// A folder the user can see, and its owner.
    pub(super) fn folder(&self, id: FolderId) -> Result<(Folder, String), ApiError> {
        let found = store::load_folder(self.c, id)?;
        match found {
            Some((f, owner)) if self.space(&owner, Some(id))?.sees(self.user) => Ok((f, owner)),
            _ => Err(ApiError::not_found(tr!("文件夹不存在"))),
        }
    }

    /// A folder the user can see, and its owner, be it where they can only view it.
    pub(super) fn seen_folder(&self, id: FolderId) -> Result<(Folder, String), ApiError> {
        match store::load_folder(self.c, id)? {
            Some((f, owner)) if self.place(&owner, Some(id))?.sees(self.user) => Ok((f, owner)),
            _ => Err(ApiError::not_found(tr!("文件夹不存在"))),
        }
    }

    /// A task the user can see, and its owner.
    pub(super) fn task(&self, id: TaskId) -> Result<(Task, String), ApiError> {
        let found = store::load_task(self.c, id)?;
        match found {
            Some((t, owner)) if self.space(&owner, t.folder_id)?.sees(self.user) => Ok((t, owner)),
            _ => Err(ApiError::not_found(tr!("事项不存在"))),
        }
    }

    /// A task the user sees, even where they can only view it.
    pub(super) fn seen_task(&self, id: TaskId) -> Result<Task, ApiError> {
        match store::load_task(self.c, id)? {
            Some((t, owner)) if self.place(&owner, t.folder_id)?.sees(self.user) => Ok(t),
            _ => Err(ApiError::not_found(tr!("事项不存在"))),
        }
    }

    pub(super) fn job(&self, id: AiJobId) -> Result<AiJob, ApiError> {
        store::load_job(self.c, self.user, id)?.ok_or_else(|| ApiError::not_found(tr!("AI 整理请求不存在")))
    }

    /// Who sees what an attachment belongs to, which the user has to see: a task, or their own job.
    pub(super) fn holder_side(&self, holder: Holder) -> Result<Side, ApiError> {
        match holder {
            Holder::Task(t) => {
                let (t, owner) = self.task(t)?;
                Ok(self.space(&owner, t.folder_id)?.side())
            }
            Holder::Job(j) => {
                self.job(j)?;
                Ok(Side::of(vec![self.user.to_owned()]))
            }
        }
    }

    /// An attachment the user can see, and who sees it.
    pub(super) fn attachment(&self, id: AttachmentId) -> Result<(Attachment, Side), ApiError> {
        self.visible_attachment(id)?.ok_or_else(|| ApiError::not_found(tr!("附件不存在")))
    }

    /// Checks that file `id` is one the user uploaded, as `media_type` and `size`, and attached to nothing
    /// yet.
    pub(super) fn uploaded(&self, id: FileId, media_type: &MediaType, size: FileSize) -> Result<(), ApiError> {
        let Some(f) = store::load_file(self.c, id)?.filter(|f| f.owner == self.user) else { return Err(ApiError::file_missing()) };
        if store::file_taken(self.c, id)? {
            return Err(ApiError::conflict(tr!("附件 ID 已存在")));
        }
        if f.media_type != *media_type || f.size != size {
            return Err(ApiError::invalid(tr!("附件的类型或大小与上传的文件不一致"), None));
        }
        Ok(())
    }

    pub(super) fn visible_attachment(&self, id: AttachmentId) -> Result<Option<(Attachment, Side)>, ApiError> {
        let Some(a) = store::load_attachment(self.c, id)? else { return Ok(None) };
        match self.holder_side(a.holder) {
            Ok(side) => Ok(Some((a, side))),
            Err(e) if e.code() == "not_found" => Ok(None),
            Err(e) => Err(e),
        }
    }

    /// Whose what is put in `folder` is: the folder's owner's, or at the root the user's.
    pub(super) fn owner_in(&self, folder: Option<FolderId>) -> Result<String, ApiError> {
        match folder {
            Some(f) => Ok(self.folder(f)?.1),
            None => Ok(self.user.to_owned()),
        }
    }

    /// Where a task made in `folder`, `owner`'s, with no place given goes: before the others as the
    /// user has new tasks, or after them, those made together in the order they are made.
    pub(super) fn new_task_key(&mut self, owner: &str, folder: Option<FolderId>) -> Result<SortKey, ApiError> {
        if store::prefs(self.c, self.user)?.new_tasks.unwrap_or_default() == NewTasks::Bottom {
            return Ok(SortKey::after(store::last_task_key(self.c, owner, folder)?.as_ref()));
        }
        if !self.tops.contains_key(&folder) {
            // As fractional-indexing's generateNKeysBetween(null, first, n) has them, the next one last.
            let n = self.unplaced[&folder];
            let keys = match store::first_task_key(self.c, owner, folder)? {
                Some(first) => successors(Some(SortKey::before(Some(&first))), |k| Some(SortKey::before(Some(k)))).take(n).collect(),
                None => {
                    let mut keys: Vec<_> = successors(Some(SortKey::after(None)), |k| Some(SortKey::after(Some(k)))).take(n).collect();
                    keys.reverse();
                    keys
                }
            };
            self.tops.insert(folder, keys);
        }
        Ok(self.tops.get_mut(&folder).and_then(Vec::pop).expect("one for each counted"))
    }

    /// Who sees a folder, it being in `space`, and how.
    fn folder_side(&self, f: &Folder, space: &Space) -> Result<Side, ApiError> {
        let root_of = if space.root == Some(f.id) { Some((space.owner.clone(), self.area(f.id)?)) } else { None };
        Ok(Side { users: space.people(), root_of })
    }

    fn check_name(&self, owner: &str, f: &Folder) -> Result<(), ApiError> {
        if store::folder_name_taken(self.c, owner, f)? {
            return Err(ApiError::conflict(tr!("同一层级已有名为“{{name}}”的文件夹", name = f.name.as_str())));
        }
        Ok(())
    }

    /// The plugin's fenced folder what is in folder `f`, as it is to be, is in.
    fn area_of(&self, f: &Folder) -> Result<Option<PluginFolder>, ApiError> {
        match f.parent_id {
            Some(p) => self.area(p),
            None => Ok(f.plugin.clone().filter(PluginFolder::fenced)),
        }
    }

    /// What is in a plugin's fenced folder stays in it, and nothing comes in from outside: where something is
    /// tells for good whom it is for and where it shows (docs/design/plugins/folders.md).
    fn stays(was: Option<PluginFolder>, is: Option<PluginFolder>, field: &str) -> Result<(), ApiError> {
        if was != is {
            return Err(ApiError::invalid(tr!("不能移进或移出插件 view、hidden 或不在文件夹树里显示的文件夹"), Some(field.into())));
        }
        Ok(())
    }

    /// Checks that folder `f`, a plugin's, is where it may be: a fenced one at the root, and none in one
    /// (docs/design/plugins/folders.md).
    fn placed(&self, f: &Folder) -> Result<(), ApiError> {
        let (Some(p), Some(parent)) = (&f.plugin, f.parent_id) else { return Ok(()) };
        if p.fenced() {
            return Err(at_root());
        }
        if self.area(parent)?.is_some() {
            return Err(nested());
        }
        Ok(())
    }

    /// Plugin folder `f` as `owner`'s own, its plugin gone: one out of the folder tree, at the root with a name
    /// apart from the user's there, takes one free among them, as an import does.
    pub(super) fn disowned(&self, f: Folder, owner: &str) -> Result<Folder, ApiError> {
        let name = if f.named_among().is_empty() {
            f.name.clone()
        } else {
            let roots = store::root_folder_names(self.c, owner)?;
            Name::try_from(copy_name(f.name.as_str(), |n| roots.contains(&(String::new(), n.to_owned())))).expect("cut short to fit")
        };
        Ok(Folder { plugin: None, name, ..f })
    }

    pub(super) fn create_folder(&mut self, f: Folder, owner: &str) -> Result<(), ApiError> {
        self.placed(&f)?;
        self.check_name(owner, &f)?;
        let space = self.space(owner, f.parent_id)?;
        store::insert_folder(self.c, owner, &f)?;
        self.roots.borrow_mut().insert(f.id, space.root);
        self.areas.borrow_mut().clear();
        self.push(Effect::Folder(Change::Created(f)), Side::default(), space.side(), false);
        Ok(())
    }

    /// Changes a folder. One moved into or out of a shared folder takes along everything in it; its
    /// tasks lose the dependencies on what stays behind, and the assignees who can't see them now.
    pub(super) fn update_folder(&mut self, before: Folder, owner: &str, mut after: Folder) -> Result<(), ApiError> {
        if after == before {
            return Ok(());
        }
        let from = self.space(owner, Some(before.id))?;
        let shared = from.root == Some(before.id);
        // Its description and how it lists its tasks are of what is in it, which the members who can edit
        // change too.
        if shared
            && owner != self.user
            && (Folder { description: before.description.clone(), sort_by: before.sort_by, ..after.clone() }) != before
        {
            return Err(ApiError::forbidden(tr!("仅共享人可改名、移动或删除共享的文件夹")));
        }
        let (new_owner, to) = if after.parent_id == before.parent_id {
            (owner.to_owned(), from.clone())
        } else {
            let new_owner = self.owner_in(after.parent_id)?;
            if let Some(p) = after.parent_id
                && store::in_subtree(self.c, after.id, p)?
            {
                return Err(ApiError::folder_cycle());
            }
            let there = self.space(&new_owner, after.parent_id)?;
            if there.shared() && !store::shared_within(self.c, before.id)?.is_empty() {
                return Err(ApiError::invalid(tr!("共享的文件夹不能移入另一个共享的文件夹"), None));
            }
            self.placed(&after)?;
            Self::stays(self.area_of(&before)?, self.area_of(&after)?, "parent_id")?;
            (new_owner, if shared { from.clone() } else { there })
        };
        if after.parent_id != before.parent_id || after.name != before.name {
            self.check_name(&new_owner, &after)?;
        }
        if shared && after.name != before.name && store::shared_name_taken(self.c, owner, after.name.as_str(), after.id)? {
            return Err(ApiError::conflict(tr!("已共享过名为“{{name}}”的文件夹", name = after.name.as_str())));
        }
        let before_side = self.folder_side(&before, &from)?;
        // A folder shared from within this one is, to its members, as the plugin's folder it is in
        // (Side::folder): that changing, they are told anew.
        let area = (after.plugin != before.plugin).then(|| self.area(before.id)).transpose()?;
        let across = to != from;
        if across {
            self.cut_off(before.id, &from)?;
        }
        after.updated_at = self.now;
        store::update_folder(self.c, &after)?;
        if new_owner != owner {
            store::give_subtree(self.c, after.id, &new_owner)?;
        }
        self.roots.borrow_mut().clear();
        self.areas.borrow_mut().clear();
        if across {
            self.carry(after.id, &from, &to)?;
        }
        if let Some(area) = area
            && self.area(after.id)? != area
        {
            for shared in store::shared_within(self.c, after.id)?.into_iter().filter(|&s| s != after.id) {
                self.done.resync.extend(store::members(self.c, shared)?);
            }
        }
        let after_side = self.folder_side(&after, &to)?;
        self.push(Effect::Folder(Change::Updated { before, after }), before_side, after_side, false);
        Ok(())
    }

    /// Removes the dependencies between the tasks in the subtree rooted at `id` and those outside it.
    fn cut_off(&mut self, id: FolderId, space: &Space) -> Result<(), ApiError> {
        let inside: BTreeSet<TaskId> = store::subtree_tasks(self.c, id)?.into_iter().map(|t| t.id).collect();
        for d in store::subtree_dependencies(self.c, id)? {
            if !(inside.contains(&d.before) && inside.contains(&d.after)) {
                self.delete_dependency(d, space)?;
            }
        }
        Ok(())
    }

    /// Makes what is in the subtree rooted at `id`, moved from `from` to `to`, belong there: its
    /// tasks to `to`'s owner, numbered anew if that is someone else, assigned only to people there;
    /// AI jobs of people who no longer see their folder go to their root, or go, if tidying it. The
    /// folders and the dependencies inside stay as they are, for those who now see them or don't.
    fn carry(&mut self, id: FolderId, from: &Space, to: &Space) -> Result<(), ApiError> {
        for t in store::subtree_tasks(self.c, id)? {
            let mut after = t.clone();
            after.assignees.retain(|u| to.shared() && to.edits(u));
            // Its new number may be the one it had: it is someone else's still.
            let kept = after == t && to.owner == from.owner;
            if to.owner != from.owner {
                after.number = self.number(&to.owner, t.id, self.numbers.get(&t.id).copied())?;
            }
            if !kept {
                store::update_task(self.c, &to.owner, &after)?;
            }
            self.push(Effect::Task(Change::Updated { before: Box::new(t), after: Box::new(after) }), from.side(), to.side(), kept);
        }
        for a in store::subtree_attachments(self.c, id)? {
            self.push(Effect::Attachment(Change::Updated { before: a.clone(), after: a }), from.side(), to.side(), true);
        }
        for (j, owner) in store::subtree_jobs(self.c, id)? {
            if !to.edits(&owner) {
                self.drop_job(j, &owner)?;
            }
        }
        for f in store::subtree_folders(self.c, id)? {
            if f.id != id {
                self.push(Effect::Folder(Change::Updated { before: f.clone(), after: f }), from.side(), to.side(), true);
            }
        }
        for d in store::subtree_dependencies(self.c, id)? {
            self.push(Effect::Dependency(Link::Added(d)), from.side(), to.side(), true);
        }
        for r in store::subtree_completions(self.c, id)? {
            self.push(Effect::Completion(Link::Added(r)), from.side(), to.side(), true);
        }
        for (owner, b) in store::subtree_badges(self.c, id)? {
            self.carry_badge(&owner, b, &from.side(), &to.side());
        }
        for (owner, h) in store::subtree_handles(self.c, id)? {
            self.carry_handle(&owner, h, &from.side(), &to.side());
        }
        Ok(())
    }

    /// Takes `owner`'s badge `b` along with its task from `from` to `to`: to them if they see it now, from
    /// them if they don't.
    fn carry_badge(&mut self, owner: &str, b: PluginBadge, from: &Side, to: &Side) {
        self.push(Effect::PluginBadge(Change::Updated { before: b.clone(), after: b }), from.only(owner), to.only(owner), true);
    }

    /// Takes `owner`'s handling `h` of a reminder along with its task, as `carry_badge` does.
    fn carry_handle(&mut self, owner: &str, h: ReminderHandle, from: &Side, to: &Side) {
        self.push(Effect::ReminderHandle(Change::Updated { before: h.clone(), after: h }), from.only(owner), to.only(owner), true);
    }

    /// Takes a job of `owner`'s out of a folder they can no longer change: organizing goes on at their root,
    /// tidying it is over.
    fn drop_job(&mut self, j: AiJob, owner: &str) -> Result<(), ApiError> {
        match j.kind {
            JobKind::Organize => self.update_job(j.clone(), AiJob { folder_id: None, ..j }, owner),
            JobKind::Tidy => self.delete_job(j, owner),
        }
    }

    /// Records the removal of everything in the subtree (dependencies, attachments, completion records,
    /// tasks, AI jobs, folders deepest first)
    /// so that undo can bring it all back in reverse order. Folders are deleted one by one, deepest
    /// first, because a single cascade through a deep tree would hit SQLite's trigger depth limit.
    /// Shared folders inside go first, as their members see them. A shared folder stops being
    /// shared first, its tasks assigned to nobody before, so that bringing it back shares it again
    /// and then assigns them again.
    pub(super) fn delete_folder(&mut self, id: FolderId, owner: &str) -> Result<(), ApiError> {
        let space = self.space(owner, Some(id))?;
        if space.root == Some(id) {
            if owner != self.user {
                return Err(ApiError::forbidden(tr!("仅共享人可改名、移动或删除共享的文件夹")));
            }
            for t in store::subtree_tasks(self.c, id)?.into_iter().filter(|t| !t.assignees.is_empty()) {
                let after = Task { assignees: Vec::new(), ..t.clone() };
                store::update_task(self.c, owner, &after)?;
                self.push(Effect::Task(Change::Updated { before: Box::new(t), after: Box::new(after) }), space.side(), space.side(), false);
            }
            self.push(Effect::Share(Change::Deleted(space.share(id))), space.side(), Side::default(), false);
        } else if space.root.is_none() {
            for shared in store::shared_within(self.c, id)? {
                self.delete_folder(shared, owner)?;
            }
        }
        for d in store::subtree_dependencies(self.c, id)? {
            self.push(Effect::Dependency(Link::Removed(d)), space.side(), Side::default(), false);
        }
        for a in store::subtree_attachments(self.c, id)? {
            self.delete_attachment(a, space.side())?;
        }
        for r in store::subtree_completions(self.c, id)? {
            self.push(Effect::Completion(Link::Removed(r)), space.side(), Side::default(), false);
        }
        // Gone with their tasks.
        for (owner, b) in store::subtree_badges(self.c, id)? {
            self.push(Effect::PluginBadge(Change::Deleted(b)), space.side().only(&owner), Side::default(), false);
        }
        for (owner, h) in store::subtree_handles(self.c, id)? {
            self.push(Effect::ReminderHandle(Change::Deleted(h)), space.side().only(&owner), Side::default(), false);
        }
        for t in store::subtree_tasks(self.c, id)? {
            self.push(Effect::Task(Change::Deleted(Box::new(t))), space.side(), Side::default(), false);
        }
        for (j, owner) in store::subtree_jobs(self.c, id)? {
            self.delete_job(j, &owner)?;
        }
        for f in store::subtree_folders(self.c, id)? {
            let side = self.folder_side(&f, &space)?;
            store::delete_folder(self.c, f.id)?;
            self.push(Effect::Folder(Change::Deleted(f)), side, Side::default(), false);
        }
        self.roots.borrow_mut().clear();
        Ok(())
    }

    pub(super) fn create_task(&mut self, mut t: Task, owner: &str) -> Result<(), ApiError> {
        t.due = due_after(&t).unwrap_or(t.due);
        check_task(&t)?;
        let space = self.space(owner, t.folder_id)?;
        t.assignees.retain(|u| space.shared() && space.edits(u));
        store::insert_task(self.c, owner, &t)?;
        self.push(Effect::Task(Change::Created(Box::new(t))), Side::default(), space.side(), false);
        Ok(())
    }

    /// Changes a task. One moved into or out of a shared folder loses its dependencies, which were
    /// all on what stays behind, and the assignees who can't see it now, takes its attachments along
    /// for who sees it now, and belongs to the owner of
    /// where it is: numbered anew if that is someone else, or with the number it had there, when that
    /// is `had`, undoing such a move, and still free.
    pub(super) fn update_task(&mut self, before: Task, owner: &str, mut after: Task, had: Option<i64>) -> Result<(), ApiError> {
        after.due = due_after(&after).unwrap_or(after.due);
        // Paused only while it repeats and is to do (docs/design/repeat.md#暂停), however it came to end.
        after.paused &= after.done_at.is_none() && after.repeats();
        if after == before {
            return Ok(());
        }
        check_task(&after)?;
        let from = self.space(owner, before.folder_id)?;
        let (new_owner, to) = if after.folder_id == before.folder_id {
            (owner.to_owned(), from.clone())
        } else {
            let new_owner = self.owner_in(after.folder_id)?;
            let to = self.space(&new_owner, after.folder_id)?;
            let area = |f: Option<FolderId>| f.map_or(Ok(None), |f| self.area(f));
            Self::stays(area(before.folder_id)?, area(after.folder_id)?, "folder_id")?;
            (new_owner, to)
        };
        if to != from {
            for d in store::task_dependencies(self.c, before.id)? {
                self.delete_dependency(d, &from)?;
            }
        }
        after.assignees.retain(|u| to.shared() && to.edits(u));
        if new_owner != owner {
            after.number = self.number(&new_owner, after.id, had)?;
        }
        after.updated_at = self.now;
        after.updated_by = self.user.to_owned();
        after.updated_via = self.via.clone();
        store::update_task(self.c, &new_owner, &after)?;
        let id = after.id;
        let moved_on = before.done_at.is_none() && after.done_at.is_some() || before.occurrence() != after.occurrence();
        self.push(Effect::Task(Change::Updated { before: Box::new(before), after: Box::new(after) }), from.side(), to.side(), false);
        // Done, or a time of it done or moved, its reminders seen or put off count no more, nor once it is reopened,
        // nor as the next time's at the same moment (docs/design/dates.md#提醒).
        if moved_on {
            for (owner, h) in store::task_handles(self.c, id)? {
                store::delete_reminder_handle(self.c, &owner, id)?;
                self.push(Effect::ReminderHandle(Change::Deleted(h)), from.side().only(&owner), Side::default(), false);
            }
        }
        if to != from {
            for a in store::task_attachments(self.c, id)? {
                self.push(Effect::Attachment(Change::Updated { before: a.clone(), after: a }), from.side(), to.side(), true);
            }
            for r in store::task_completions(self.c, id)? {
                self.push(Effect::Completion(Link::Added(r)), from.side(), to.side(), true);
            }
            for (owner, b) in store::task_badges(self.c, id)? {
                self.carry_badge(&owner, b, &from.side(), &to.side());
            }
            for (owner, h) in store::task_handles(self.c, id)? {
                self.carry_handle(&owner, h, &from.side(), &to.side());
            }
        }
        Ok(())
    }

    /// The number task `id` gets as it goes to `owner`: `had`, the one it had there, undoing the
    /// change that took it away, when `owner` still has it free; otherwise the next one.
    pub(super) fn number(&self, owner: &str, id: TaskId, had: Option<i64>) -> Result<i64, ApiError> {
        match had {
            Some(n) if store::number_free(self.c, owner, n, id)? => Ok(n),
            _ => Ok(store::take_task_number(self.c, owner)?),
        }
    }

    pub(super) fn delete_task(&mut self, id: TaskId) -> Result<(), ApiError> {
        let (t, owner) = self.task(id)?;
        let space = self.space(&owner, t.folder_id)?;
        for d in store::task_dependencies(self.c, id)? {
            self.push(Effect::Dependency(Link::Removed(d)), space.side(), Side::default(), false);
        }
        for a in store::task_attachments(self.c, id)? {
            self.delete_attachment(a, space.side())?;
        }
        for r in store::task_completions(self.c, id)? {
            self.push(Effect::Completion(Link::Removed(r)), space.side(), Side::default(), false);
        }
        // Gone with it.
        for (owner, b) in store::task_badges(self.c, id)? {
            self.push(Effect::PluginBadge(Change::Deleted(b)), space.side().only(&owner), Side::default(), false);
        }
        for (owner, h) in store::task_handles(self.c, id)? {
            self.push(Effect::ReminderHandle(Change::Deleted(h)), space.side().only(&owner), Side::default(), false);
        }
        store::delete_task(self.c, id)?;
        self.push(Effect::Task(Change::Deleted(Box::new(t))), space.side(), Side::default(), false);
        Ok(())
    }

    pub(super) fn create_job(&mut self, j: AiJob) -> Result<(), ApiError> {
        self.job_target(j.folder_id)?;
        store::insert_job(self.c, self.user, &j)?;
        let side = Side::of(vec![self.user.to_owned()]);
        self.push(Effect::AiJob(Change::Created(Box::new(j))), Side::default(), side, false);
        Ok(())
    }

    /// Changes a job of `owner`'s.
    pub(super) fn update_job(&mut self, before: AiJob, mut after: AiJob, owner: &str) -> Result<(), ApiError> {
        if after == before {
            return Ok(());
        }
        if after.folder_id != before.folder_id {
            self.job_target(after.folder_id)?;
        }
        after.updated_at = self.now;
        store::update_job(self.c, &after)?;
        let side = Side::of(vec![owner.to_owned()]);
        self.push(Effect::AiJob(Change::Updated { before: Box::new(before), after: Box::new(after) }), side.clone(), side, false);
        Ok(())
    }

    /// Where a job's results go: not in a plugin's hidden folder, whose request the change log and other plugins would
    /// see (docs/design/plugins/folders.md). Checked as jobs are made or moved, however: an op, an undo, an import.
    fn job_target(&self, folder: Option<FolderId>) -> Result<(), ApiError> {
        if let Some(f) = folder
            && self.area(f)?.is_some_and(|a| a.access == Access::Hidden)
        {
            return Err(ApiError::invalid(tr!("AI 整理不能用在插件隐藏的文件夹里"), Some("folder_id".into())));
        }
        Ok(())
    }

    pub(super) fn delete_job(&mut self, j: AiJob, owner: &str) -> Result<(), ApiError> {
        for a in store::job_attachments(self.c, j.id)? {
            self.delete_attachment(a, Side::of(vec![owner.to_owned()]))?;
        }
        store::delete_job(self.c, j.id)?;
        self.push(Effect::AiJob(Change::Deleted(Box::new(j))), Side::of(vec![owner.to_owned()]), Side::default(), false);
        Ok(())
    }

    /// The user's device `id`, none when it is not on their list.
    pub(super) fn device(&self, id: DeviceId) -> Result<Option<Device>, ApiError> {
        match store::load_device(self.c, self.user, id)? {
            None if store::device_id_taken(self.c, id)? => Err(ApiError::conflict(tr!("设备 ID 已存在"))),
            d => Ok(d),
        }
    }

    pub(super) fn set_device(&mut self, before: Option<Device>, after: Device) -> Result<(), ApiError> {
        if before.as_ref() == Some(&after) {
            return Ok(());
        }
        store::put_device(self.c, self.user, &after)?;
        let me = Side::of(vec![self.user.to_owned()]);
        let (change, was) = match before {
            Some(before) => (Change::Updated { before, after }, me.clone()),
            None => (Change::Created(after), Side::default()),
        };
        self.push(Effect::Device(change), was, me, false);
        Ok(())
    }

    pub(super) fn delete_device(&mut self, d: Device) -> Result<(), ApiError> {
        store::delete_device(self.c, d.id)?;
        self.push(Effect::Device(Change::Deleted(d)), Side::of(vec![self.user.to_owned()]), Side::default(), false);
        Ok(())
    }

    /// Turns built-in plugin `b` on where `on` says.
    pub(super) fn set_plugin(&mut self, b: BuiltIn, on: Enabled) -> Result<(), ApiError> {
        let id = PluginId::from(b);
        let before = store::load_plugin(self.c, self.user, &id)?;
        self.put_plugin(before, Plugin { id, on, package: None, scope: None, auto_update: true })
    }

    /// Puts plugin `after` in place of `before`, the user's: installed, turned on elsewhere, updated.
    pub(super) fn put_plugin(&mut self, before: Option<Plugin>, after: Plugin) -> Result<(), ApiError> {
        if before.as_ref() == Some(&after) {
            return Ok(());
        }
        store::put_plugin(self.c, self.user, before.as_ref(), &after, self.now)?;
        self.push_own(Effect::Plugin, before, after);
        Ok(())
    }

    pub(super) fn delete_plugin(&mut self, p: Plugin) -> Result<(), ApiError> {
        store::delete_plugin(self.c, self.user, &p, self.now)?;
        self.push(Effect::Plugin(Change::Deleted(p)), Side::of(vec![self.user.to_owned()]), Side::default(), false);
        Ok(())
    }

    /// Keeps `after` in place of `before`, a value of one of the user's plugins, as it is read back.
    pub(super) fn put_plugin_data(&mut self, before: Option<PluginData>, after: PluginData) -> Result<(), ApiError> {
        let after = after.kept();
        if before.as_ref() == Some(&after) {
            return Ok(());
        }
        store::put_plugin_data(self.c, self.user, &after)?;
        self.push_own(Effect::PluginData, before, after);
        Ok(())
    }

    pub(super) fn delete_plugin_data(&mut self, d: PluginData) -> Result<(), ApiError> {
        store::delete_plugin_data(self.c, self.user, &d)?;
        self.push(Effect::PluginData(Change::Deleted(d)), Side::of(vec![self.user.to_owned()]), Side::default(), false);
        Ok(())
    }

    /// Puts `after` in place of `before`, a badge of one of the user's plugins.
    pub(super) fn put_plugin_badge(&mut self, before: Option<PluginBadge>, after: PluginBadge) -> Result<(), ApiError> {
        if before.as_ref() == Some(&after) {
            return Ok(());
        }
        store::put_plugin_badge(self.c, self.user, &after)?;
        self.push_own(Effect::PluginBadge, before, after);
        Ok(())
    }

    /// Takes badge `b` off, the user's.
    pub(super) fn delete_plugin_badge(&mut self, b: PluginBadge) -> Result<(), ApiError> {
        store::delete_plugin_badge(self.c, self.user, &b)?;
        self.push(Effect::PluginBadge(Change::Deleted(b)), Side::of(vec![self.user.to_owned()]), Side::default(), false);
        Ok(())
    }

    /// Puts `after` in place of `before`, a mark of one of the user's plugins.
    pub(super) fn put_plugin_mark(&mut self, before: Option<PluginMark>, after: PluginMark) -> Result<(), ApiError> {
        if before.as_ref() == Some(&after) {
            return Ok(());
        }
        store::put_plugin_mark(self.c, self.user, &after)?;
        self.push_own(Effect::PluginMark, before, after);
        Ok(())
    }

    /// Takes mark `m` off, the user's.
    pub(super) fn delete_plugin_mark(&mut self, m: PluginMark) -> Result<(), ApiError> {
        store::delete_plugin_mark(self.c, self.user, &m)?;
        self.push(Effect::PluginMark(Change::Deleted(m)), Side::of(vec![self.user.to_owned()]), Side::default(), false);
        Ok(())
    }

    /// Puts `after` in place of `before`, how the user handled a reminder of its task.
    pub(super) fn put_reminder_handle(&mut self, before: Option<ReminderHandle>, after: ReminderHandle) -> Result<(), ApiError> {
        if before.as_ref() == Some(&after) {
            return Ok(());
        }
        store::put_reminder_handle(self.c, self.user, &after)?;
        self.push_own(Effect::ReminderHandle, before, after);
        Ok(())
    }

    /// Notes `after` taking the place of `before`, the user's and seen by them alone.
    fn push_own<T: Clone>(&mut self, effect: fn(Change<T>) -> Effect, before: Option<T>, after: T) {
        let me = Side::of(vec![self.user.to_owned()]);
        let (change, was) = match before {
            Some(before) => (Change::Updated { before, after }, me.clone()),
            None => (Change::Created(after), Side::default()),
        };
        self.push(effect(change), was, me, false);
    }

    pub(super) fn create_attachment(&mut self, a: Attachment, side: Side) -> Result<(), ApiError> {
        store::insert_attachment(self.c, &a)?;
        self.push(Effect::Attachment(Change::Created(a)), Side::default(), side, false);
        Ok(())
    }

    /// Renames an attachment, moves it to what the user sees too, or gives it another file.
    pub(super) fn update_attachment(&mut self, before: Attachment, side: Side, after: Attachment) -> Result<(), ApiError> {
        if after == before {
            return Ok(());
        }
        let after_side = if after.holder == before.holder { side.clone() } else { self.holder_side(after.holder)? };
        store::update_attachment(self.c, &before, &after, self.now)?;
        self.push(Effect::Attachment(Change::Updated { before, after }), side, after_side, false);
        Ok(())
    }

    pub(super) fn delete_attachment(&mut self, a: Attachment, side: Side) -> Result<(), ApiError> {
        store::delete_attachment(self.c, &a, self.now)?;
        self.push(Effect::Attachment(Change::Deleted(a)), side, Side::default(), false);
        Ok(())
    }

    pub(super) fn create_dependency(&mut self, d: Dependency, space: &Space) -> Result<(), ApiError> {
        let edges = store::dependency_edges(self.c, &space.owner)?;
        if let Some(path) = find_path(&edges, d.after, d.before) {
            let path: Vec<TaskId> = [d.before].into_iter().chain(path).collect();
            let titles =
                path.iter().map(|&id| Ok(format!("“{}”", self.task(id)?.0.title.as_str()))).collect::<Result<Vec<_>, ApiError>>()?;
            return Err(ApiError::cycle(path, &titles.join(" → ")));
        }
        store::insert_dependency(self.c, &space.owner, &d)?;
        self.push(Effect::Dependency(Link::Added(d)), Side::default(), space.side(), false);
        Ok(())
    }

    pub(super) fn delete_dependency(&mut self, d: Dependency, space: &Space) -> Result<(), ApiError> {
        store::delete_dependency(self.c, &d)?;
        self.push(Effect::Dependency(Link::Removed(d)), space.side(), Side::default(), false);
        Ok(())
    }

    /// Records a time its task was done.
    pub(super) fn record_completion(&mut self, r: Completion) -> Result<(), ApiError> {
        let (t, owner) = self.task(r.task_id)?;
        let space = self.space(&owner, t.folder_id)?;
        store::insert_completion(self.c, &r)?;
        self.push(Effect::Completion(Link::Added(r)), Side::default(), space.side(), false);
        Ok(())
    }

    pub(super) fn delete_completion(&mut self, r: Completion, space: &Space) -> Result<(), ApiError> {
        store::delete_completion(self.c, &r)?;
        self.push(Effect::Completion(Link::Removed(r)), space.side(), Side::default(), false);
        Ok(())
    }

    /// Shares folder `f` of `owner`'s with `person`. The first time, its tasks lose their
    /// dependencies on those outside it, as only what is in it is shared.
    pub(super) fn add_member(&mut self, f: &Folder, owner: &str, person: Person) -> Result<(), ApiError> {
        let space = self.space(owner, Some(f.id))?;
        // Members would find it nowhere either (docs/design/plugins/folders.md).
        if self.area(f.id)?.is_some_and(|a| !a.shows(Show::Tree)) {
            return Err(ApiError::invalid(tr!("插件隐藏或不在文件夹树里显示的文件夹不能共享"), None));
        }
        if space.root.is_some_and(|r| r != f.id) {
            return Err(ApiError::invalid(tr!("共享的文件夹中的文件夹不能再共享"), None));
        }
        if !space.shared() && !store::shared_within(self.c, f.id)?.is_empty() {
            return Err(ApiError::invalid(tr!("“{{name}}”中已有共享的文件夹，不能再共享", name = f.name.as_str()), None));
        }
        if space.members.contains(&person.id) {
            return Err(ApiError::conflict(tr!("{{name}} 已是成员", name = person.display_name)));
        }
        if !space.shared() {
            if store::shared_name_taken(self.c, owner, f.name.as_str(), f.id)? {
                return Err(ApiError::conflict(tr!("已共享过名为“{{name}}”的文件夹，请先改名", name = f.name.as_str())));
            }
            self.cut_off(f.id, &space)?;
        }
        store::insert_member(self.c, f.id, &person.id)?;
        self.roots.borrow_mut().clear();
        let mut members = space.members.clone();
        members.push(person.id.clone());
        members.sort();
        let before = space.share(f.id);
        let after = Share { members, ..before.clone() };
        let side = share_side(&after);
        self.done.resync.push(person.id.clone());
        self.push(Effect::Person(Change::Created(person)), Side::default(), side.clone(), false);
        let change = if space.shared() { Change::Updated { before, after } } else { Change::Created(after) };
        self.push(Effect::Share(change), space.side(), side, false);
        Ok(())
    }

    /// The space of folder `f`, shared by `owner`, with `user` in it.
    fn with_member(&self, f: &Folder, owner: &str, user: &str) -> Result<Space, ApiError> {
        // Not `space`: one who can only view it can leave it.
        let space = self.place(owner, Some(f.id))?;
        if space.root != Some(f.id) || !space.members.iter().any(|m| m == user) {
            return Err(ApiError::not_found(tr!("不是该文件夹的成员")));
        }
        Ok(space)
    }

    /// Takes `user` of folder `f`, which `space` it is, off the tasks they were to do, everyone off them
    /// when `everyone`, and their AI jobs out of it.
    fn step_out(&mut self, f: &Folder, space: &Space, user: &str, everyone: bool) -> Result<(), ApiError> {
        for t in store::subtree_tasks(self.c, f.id)? {
            let mut after = t.clone();
            after.assignees.retain(|u| !everyone && u != user);
            if after != t {
                store::update_task(self.c, &space.owner, &after)?;
                self.push(Effect::Task(Change::Updated { before: Box::new(t), after: Box::new(after) }), space.side(), space.side(), false);
            }
        }
        for (j, by) in store::subtree_jobs(self.c, f.id)? {
            if by == user {
                self.drop_job(j, &by)?;
            }
        }
        Ok(())
    }

    /// Lets `user` change what is in folder `f`, shared by `owner`, or only view it, then off the tasks
    /// they were to do and their AI jobs out of it, as when they leave.
    pub(super) fn set_role(&mut self, f: &Folder, owner: &str, user: &str, role: Role) -> Result<(), ApiError> {
        let space = self.with_member(f, owner, user)?;
        let before = space.share(f.id);
        let mut after = before.clone();
        after.viewers.retain(|v| v != user);
        if role == Role::View {
            after.viewers.push(user.to_owned());
            after.viewers.sort();
            self.step_out(f, &space, user, false)?;
        }
        if after != before {
            store::set_role(self.c, f.id, user, role)?;
            self.push(Effect::Share(Change::Updated { before, after }), space.side(), space.side(), false);
        }
        Ok(())
    }

    /// Takes `user` off folder `f`, shared by `owner`: off the tasks they were to do, and their AI
    /// jobs out of it. Once nobody is left, it is no longer shared, and nobody is assigned anything.
    pub(super) fn remove_member(&mut self, f: &Folder, owner: &str, user: &str) -> Result<(), ApiError> {
        let space = self.with_member(f, owner, user)?;
        let last = space.members.len() == 1;
        self.step_out(f, &space, user, last)?;
        store::delete_member(self.c, f.id, user)?;
        self.roots.borrow_mut().clear();
        let before = space.share(f.id);
        let after = Share {
            members: before.members.iter().filter(|m| *m != user).cloned().collect(),
            viewers: before.viewers.iter().filter(|m| *m != user).cloned().collect(),
            ..before.clone()
        };
        self.done.resync.push(user.to_owned());
        let change = if last { Change::Deleted(before) } else { Change::Updated { before, after: after.clone() } };
        self.push(Effect::Share(change), space.side(), share_side(&after), false);
        Ok(())
    }
}

fn at_root() -> ApiError {
    ApiError::invalid(tr!("插件 view、hidden 或不在文件夹树里显示的文件夹只能在根目录"), Some("parent_id".into()))
}

fn nested() -> ApiError {
    ApiError::invalid(tr!("插件 view、hidden 或不在文件夹树里显示的文件夹里不能再有插件的文件夹"), Some("parent_id".into()))
}
