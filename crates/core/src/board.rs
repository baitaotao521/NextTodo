//! What follows from a user's data: task status, the order tasks are listed in, the steps along
//! dependencies and folder paths.
//! The web app has a TypeScript twin of this module; both are checked against `fixtures/board.json`.

use std::cmp::{Ordering, Reverse};
use std::collections::{BTreeSet, BinaryHeap, HashMap, HashSet};
use std::num::NonZeroU32;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::model::{
    Access, AiJob, Attachment, BuiltIn, Completion, Completions, Date, Dependency, Device, Due, Enabled, Folder, FolderId, Holder, Person,
    Plugin, PluginBadge, PluginData, PluginId, PluginMark, Prefs, ReminderHandle, Share, Show, SortBy, SortKey, Task, TaskId, Time,
};
use crate::tr;

/// All a user can see: their own data and the folders shared with them, where a folder someone else
/// shares has no parent (docs/design/sharing.md).
#[derive(Clone, Debug, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Snapshot {
    pub folders: Vec<Folder>,
    pub tasks: Vec<Task>,
    pub dependencies: Vec<Dependency>,
    /// Of the repeating tasks, by task and the day due.
    #[serde(default)]
    pub completions: Vec<Completion>,
    /// Of the tasks and of the user's AI jobs, by id.
    #[serde(default)]
    pub attachments: Vec<Attachment>,
    pub ai_jobs: Vec<AiJob>,
    /// The folders shared by the user or with them.
    pub shares: Vec<Share>,
    /// The user, everyone in those folders, and whoever made or last changed a task the user sees.
    pub people: Vec<Person>,
    /// The user's settings that go with the account.
    #[serde(default)]
    pub prefs: Prefs,
    /// The user's apps and browsers: to turn plugins on for, and the web and desktop apps to lock and unlock.
    #[serde(default)]
    pub devices: Vec<Device>,
    /// The user's plugins whose being on is set: a built-in one not here is where it is by default.
    #[serde(default)]
    pub plugins: Vec<Plugin>,
    /// What the user's plugins keep, installed or removed with it kept.
    #[serde(default)]
    pub plugin_data: Vec<PluginData>,
    /// The user's plugins' badges on the tasks the user sees.
    #[serde(default)]
    pub plugin_badges: Vec<PluginBadge>,
    /// The user's plugins' marks on days in the calendar.
    #[serde(default)]
    pub plugin_marks: Vec<PluginMark>,
    /// How the user last handled each task's reminders, of the tasks the user sees; none from a server
    /// before it kept them.
    #[serde(default)]
    pub reminder_handles: Vec<ReminderHandle>,
}

impl Snapshot {
    /// What the user and their agents see of it: without plugins' hidden folders and all in them
    /// (docs/design/plugins/folders.md).
    pub fn shown(mut self) -> Self {
        let mut hidden: HashSet<FolderId> = HashSet::new();
        let mut found: Vec<FolderId> =
            self.folders.iter().filter(|f| f.plugin.as_ref().is_some_and(|p| p.access == Access::Hidden)).map(|f| f.id).collect();
        while let Some(id) = found.pop() {
            if hidden.insert(id) {
                found.extend(self.folders.iter().filter(|f| f.parent_id == Some(id)).map(|f| f.id));
            }
        }
        if hidden.is_empty() {
            return self;
        }
        self.folders.retain(|f| !hidden.contains(&f.id));
        let gone: HashSet<TaskId> = self.tasks.iter().filter(|t| t.folder_id.is_some_and(|f| hidden.contains(&f))).map(|t| t.id).collect();
        self.tasks.retain(|t| !gone.contains(&t.id));
        self.dependencies.retain(|d| !gone.contains(&d.before) && !gone.contains(&d.after));
        self.completions.retain(|c| !gone.contains(&c.task_id));
        self.attachments.retain(|a| !matches!(a.holder, Holder::Task(t) if gone.contains(&t)));
        self.plugin_badges.retain(|b| !gone.contains(&b.task));
        self.reminder_handles.retain(|h| !gone.contains(&h.task));
        self
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Status {
    /// Not done, every prerequisite done, and the time it can be done from come.
    Ready,
    /// Not done: the prerequisites not done yet, and whether the time it can be done from is still to come.
    Waiting {
        on: usize,
        not_started: bool,
    },
    /// A repeating task left alone for a while (docs/design/repeat.md#暂停).
    Paused,
    Done,
    /// Given up (docs/design.md#放弃): ended as done is.
    Dropped,
}

/// When a board is as of: the user's today, and the time of day there when known. Without the time,
/// all of today has come: times that day it can be done from count as come (docs/design/dates.md#可做时间).
#[derive(Clone, Debug)]
pub struct Now {
    pub today: Date,
    pub time: Option<Time>,
}

impl Now {
    /// The day and time in UTC at `ms` milliseconds since 1970-01-01: now for those who don't say where
    /// they are.
    pub fn utc(ms: i64) -> Now {
        let minutes = ms.rem_euclid(86_400_000) / 60_000;
        let time = Time::try_from(format!("{:02}:{:02}", minutes / 60, minutes % 60)).expect("a time of day");
        Now { today: Date::utc(ms), time: Some(time) }
    }

    /// Whether a moment on `date`, at `time` or else at the start of the day, is still to come.
    pub fn before(&self, date: &Date, time: Option<&Time>) -> bool {
        match date.cmp(&self.today) {
            Ordering::Greater => true,
            Ordering::Less => false,
            Ordering::Equal => time.zip(self.time.as_ref()).is_some_and(|(at, now)| at > now),
        }
    }
}

/// When `t` is due, to sort by: a date without a time counts as the end of that day.
fn deadline(t: &Task) -> Option<(&str, &str)> {
    t.due.as_ref().map(|d| (d.date.as_str(), d.time().map_or("24:00", Time::as_str)))
}

/// When the tasks before `t` are to be done by: as its span starts, a date without a time counting as the
/// start of that day, or else as it is due (docs/design/dates.md#后续的截止).
fn to_make(t: &Task) -> Option<(&str, &str)> {
    match t.due.as_ref()?.from.as_ref() {
        Some(f) => Some((f.date.as_str(), f.time().map_or("00:00", Time::as_str))),
        None => deadline(t),
    }
}

/// When a repeating task done before holds up the tasks after it again: as its current occurrence
/// begins, when it can be done from, or else as its span starts, or on its due date (docs/design/repeat.md#重复).
fn again(t: &Task) -> Option<(&Date, Option<&Time>)> {
    let due = t.due.as_ref().filter(|d| d.repeat.is_some() && t.done_at.is_none() && t.completions.is_some())?;
    Some(match (&t.start, &due.from) {
        (Some(start), _) => (start, t.start_time.as_ref()),
        (None, Some(from)) => (&from.date, from.time()),
        (None, None) => (&due.date, None),
    })
}

/// When `t` is to be done by, by `due_by`: as the task after it it is to make is, or else as it is due.
pub fn making<'a>(due_by: &HashMap<TaskId, (&'a Task, &'a Due)>, t: &'a Task) -> Option<(&'a str, &'a str)> {
    due_by.get(&t.id).map_or_else(|| deadline(t), |&(s, _)| to_make(s))
}

/// Whether `t` repeats and has been done before: when it holds up the tasks after it, it is that its
/// time has come round again, which takes back no due date it gave them (docs/design/dates.md#前置完成后的截止).
pub fn comes_round(t: &Task) -> bool {
    again(t).is_some()
}

/// Whether the tasks after `t` wait for it as of `now`: it is not done nor paused, and if it repeats, it
/// has not been done yet or its current occurrence has begun (docs/design/repeat.md#重复).
pub fn holds_up(t: &Task, now: &Now) -> bool {
    t.done_at.is_none() && !t.paused && again(t).is_none_or(|(date, time)| !now.before(date, time))
}

/// A snapshot indexed for lookups, as of `now`, for the user `me`. `None` as a folder means the root,
/// the user's own.
pub struct Board<'a> {
    now: Now,
    me: &'a str,
    tasks: HashMap<TaskId, &'a Task>,
    /// By owner and number.
    numbers: HashMap<(&'a str, i64), &'a Task>,
    folders: HashMap<FolderId, &'a Folder>,
    people: HashMap<&'a str, &'a Person>,
    /// The share each folder in a shared folder is in, the shared folder itself too.
    shared: HashMap<FolderId, &'a Share>,
    /// The plugin each folder in a plugin's view-only folder is that of, that folder itself too.
    viewed: HashMap<FolderId, &'a PluginId>,
    /// Where what is in each folder in a plugin's folder shows: where all the plugin folders it is in let
    /// it, as each one's `show` has it; nowhere in a hidden one.
    places: HashMap<FolderId, BTreeSet<Show>>,
    /// The folders others share with the user, by who shares them and name.
    foreign: Vec<&'a Folder>,
    before: HashMap<TaskId, Vec<TaskId>>,
    after: HashMap<TaskId, Vec<TaskId>>,
    /// Each task's attachments, in the order they were added.
    attached: HashMap<TaskId, Vec<&'a Attachment>>,
    /// Subfolders in manual order.
    children: HashMap<Option<FolderId>, Vec<&'a Folder>>,
    contents: HashMap<Option<FolderId>, Vec<&'a Task>>,
    /// Position of each folder when the tree is listed top to bottom, root first.
    rank: HashMap<Option<FolderId>, usize>,
    completions: &'a [Completion],
    /// The shared folders whose others' tasks the user keeps off their calendars.
    prefs: &'a Prefs,
    plugins: &'a [Plugin],
    only_mine: &'a [FolderId],
    handles: HashMap<TaskId, &'a ReminderHandle>,
}

impl<'a> Board<'a> {
    pub fn new(s: &'a Snapshot, now: Now, me: &'a str) -> Self {
        let people: HashMap<&str, &Person> = s.people.iter().map(|p| (p.id.as_str(), p)).collect();
        let shares: HashMap<FolderId, &Share> = s.shares.iter().map(|sh| (sh.folder_id, sh)).collect();
        let mut children: HashMap<Option<FolderId>, Vec<&Folder>> = HashMap::new();
        let mut foreign = Vec::new();
        for f in &s.folders {
            if shares.get(&f.id).is_some_and(|sh| sh.owner != me) {
                foreign.push(f);
            } else {
                children.entry(f.parent_id).or_default().push(f);
            }
        }
        for list in children.values_mut() {
            list.sort_by(|a, b| (&a.sort_key, a.id).cmp(&(&b.sort_key, b.id)));
        }
        let username = |f: &Folder| people.get(shares[&f.id].owner.as_str()).map(|p| p.username.as_str());
        foreign.sort_by(|a, b| (username(a), &a.name, a.id).cmp(&(username(b), &b.name, b.id)));
        let mut rank = HashMap::new();
        let mut shared = HashMap::new();
        let mut viewed = HashMap::new();
        let mut places = HashMap::new();
        let folder: HashMap<FolderId, &Folder> = s.folders.iter().map(|f| (f.id, f)).collect();
        let mut stack: Vec<(Option<FolderId>, _, _, Option<BTreeSet<Show>>)> =
            foreign.iter().rev().map(|f| (Some(f.id), None, None, None)).collect();
        stack.push((None, None, None, None));
        while let Some((f, within, plugin, shown)) = stack.pop() {
            rank.insert(f, rank.len());
            let within = f.and_then(|id| shares.get(&id).copied()).or(within);
            let own = f.and_then(|id| folder[&id].plugin.as_ref());
            let plugin = own.or(plugin);
            let shown = match (shown, own.and_then(|p| if p.access == Access::Hidden { Some(BTreeSet::new()) } else { p.show.clone() })) {
                (Some(around), Some(own)) => Some(around.intersection(&own).copied().collect()),
                (around, own) => around.or(own),
            };
            if let (Some(id), Some(sh)) = (f, within) {
                shared.insert(id, sh);
            }
            if let (Some(id), Some(p)) = (f, plugin)
                && p.access == Access::View
            {
                viewed.insert(id, &p.id);
            }
            if let (Some(id), Some(s)) = (f, &shown) {
                places.insert(id, s.clone());
            }
            stack.extend(children.get(&f).into_iter().flatten().rev().map(|c| (Some(c.id), within, plugin, shown.clone())));
        }
        let mut contents: HashMap<Option<FolderId>, Vec<&Task>> = HashMap::new();
        for t in &s.tasks {
            contents.entry(t.folder_id).or_default().push(t);
        }
        let mut before: HashMap<TaskId, Vec<TaskId>> = HashMap::new();
        let mut after: HashMap<TaskId, Vec<TaskId>> = HashMap::new();
        for d in &s.dependencies {
            before.entry(d.after).or_default().push(d.before);
            after.entry(d.before).or_default().push(d.after);
        }
        let mut attached: HashMap<TaskId, Vec<&Attachment>> = HashMap::new();
        for a in &s.attachments {
            if let Holder::Task(t) = a.holder {
                attached.entry(t).or_default().push(a);
            }
        }
        // Ids are UUIDv7: in the order they were made.
        for list in attached.values_mut() {
            list.sort_by_key(|a| a.id);
        }
        let owner = |t: &Task| t.folder_id.and_then(|f| shared.get(&f)).map_or(me, |sh: &&Share| sh.owner.as_str());
        let numbers = s.tasks.iter().map(|t| ((owner(t), t.number), t)).collect();
        Board {
            now,
            me,
            tasks: s.tasks.iter().map(|t| (t.id, t)).collect(),
            numbers,
            folders: folder,
            people,
            shared,
            viewed,
            places,
            foreign,
            before,
            after,
            attached,
            children,
            contents,
            rank,
            completions: &s.completions,
            prefs: &s.prefs,
            plugins: &s.plugins,
            only_mine: s.prefs.calendar_only_mine.as_deref().unwrap_or_default(),
            handles: s.reminder_handles.iter().map(|h| (h.task, h)).collect(),
        }
    }

    /// How the user last handled the reminder of `task` at `at`, elsewhere too.
    pub fn handle(&self, task: TaskId, at: i64) -> Option<&'a ReminderHandle> {
        self.handles.get(&task).copied().filter(|h| h.at == at)
    }

    /// The times repeating tasks were done.
    pub fn completions(&self) -> &'a [Completion] {
        self.completions
    }

    /// How often repeating task `t` was done and when last, as shown: its deleted records left out, which
    /// `completions` counts, as doing it and undoing that left it (docs/design/repeat.md#重复). As `completionsOf` in
    /// apps/web/src/domain/board.ts.
    pub fn completions_of(&self, t: &Task) -> Option<Completions> {
        let c = t.completions.as_ref()?;
        let records = self.completions.iter().filter(|r| r.task_id == t.id);
        let deleted: u32 = records.clone().filter(|r| r.deleted).map(|_| 1).sum();
        let count = NonZeroU32::new(c.count.get().saturating_sub(deleted))?;
        // The latest kept; none kept, those done before records were kept, on days not known.
        let latest = records.filter(|r| !r.deleted).max_by(|a, b| (&a.done, &a.due, a.again).cmp(&(&b.done, &b.due, b.again)));
        Some(Completions { count, last: latest.map_or_else(|| c.last.clone(), |r| r.done.clone()) })
    }

    /// The user's settings that go with the account.
    pub fn prefs(&self) -> &'a Prefs {
        self.prefs
    }

    /// Where built-in plugin `b` is turned on.
    pub fn built_in(&self, b: BuiltIn) -> Enabled {
        b.on(self.plugins)
    }

    pub fn now(&self) -> &Now {
        &self.now
    }

    pub fn task(&self, id: TaskId) -> Option<&'a Task> {
        self.tasks.get(&id).copied()
    }

    /// Every task the user sees, in no particular order.
    pub fn tasks(&self) -> impl Iterator<Item = &'a Task> + '_ {
        self.tasks.values().copied()
    }

    /// A task's attachments, in the order they were added.
    pub fn attachments(&self, t: &Task) -> &[&'a Attachment] {
        self.attached.get(&t.id).map_or(&[], Vec::as_slice)
    }

    /// The task with `number` among those of `owner`, a user id.
    pub fn task_by_number(&self, owner: &str, number: i64) -> Option<&'a Task> {
        self.numbers.get(&(owner, number)).copied()
    }

    pub fn me(&self) -> &'a str {
        self.me
    }

    pub fn person(&self, id: &str) -> Option<&'a Person> {
        self.people.get(id).copied()
    }

    /// Someone in the user's shared folders, the user too, by the username they sign in with, which
    /// is the same whatever the case.
    pub fn person_named(&self, username: &str) -> Option<&'a Person> {
        self.people.values().copied().find(|p| p.username.eq_ignore_ascii_case(username))
    }

    /// The share a folder is in: its own, or that of the shared folder it is in.
    pub fn share(&self, f: Option<FolderId>) -> Option<&'a Share> {
        self.shared.get(&f?).copied()
    }

    /// Whose what is in folder `f` is: the owner of the shared folder it is in, or the user's.
    pub fn owner_of(&self, f: Option<FolderId>) -> &'a str {
        self.share(f).map_or(self.me, |sh| sh.owner.as_str())
    }

    /// Whose a task is.
    pub fn owner(&self, t: &Task) -> &'a str {
        self.owner_of(t.folder_id)
    }

    /// `#42`, or `@alice#42` for a task in a folder someone else shares.
    pub fn label(&self, t: &Task) -> String {
        match self.owner(t) {
            o if o == self.me => format!("#{}", t.number),
            o => format!("@{}#{}", self.person(o).map_or(o, |p| p.username.as_str()), t.number),
        }
    }

    /// Whether the user is to do it: in a shared folder they can change, if it is assigned to them or to
    /// nobody.
    pub fn mine(&self, t: &Task) -> bool {
        self.viewed(t.folder_id).is_none()
            && self
                .share(t.folder_id)
                .is_none_or(|s| s.edits(self.me) && (t.assignees.is_empty() || t.assignees.iter().any(|a| a == self.me)))
    }

    /// Whether it is on the user's calendars: theirs to do, in a shared folder whose others' tasks they
    /// have not taken off them (docs/design/sharing.md), or in a plugin's view-only folder; not in a plugin's
    /// folder that leaves it off them.
    pub fn on_calendar(&self, t: &Task) -> bool {
        (self.mine(t)
            || self.share(t.folder_id).is_some_and(|s| !self.only_mine.contains(&s.folder_id))
            || self.viewed(t.folder_id).is_some())
            && self.shows(t.folder_id, Show::Calendar)
    }

    /// The plugin whose view-only folder `f` is, or is in: the user can't change what is in it
    /// (docs/design/plugins/folders.md).
    pub fn viewed(&self, f: Option<FolderId>) -> Option<&'a PluginId> {
        self.viewed.get(&f?).copied()
    }

    /// Whether what is in folder `f` shows in `place`: anywhere but in a plugin's folder that leaves it out
    /// (docs/design/plugins/folders.md).
    pub fn shows(&self, f: Option<FolderId>, place: Show) -> bool {
        f.and_then(|f| self.places.get(&f)).is_none_or(|s| s.contains(&place))
    }

    /// The folders others share with the user.
    pub fn shared_with_me(&self) -> &[&'a Folder] {
        &self.foreign
    }

    pub fn folder(&self, id: FolderId) -> Option<&'a Folder> {
        self.folders.get(&id).copied()
    }

    /// Whether folder `f`, as kept in a setting or a filter, is still one to pick: there, and in the folder
    /// tree, which a plugin's folder out of it, from an older device or an older backup, is not.
    pub fn in_tree(&self, f: FolderId) -> bool {
        self.folder(f).is_some() && self.shows(Some(f), Show::Tree)
    }

    /// Prerequisites of a task.
    pub fn before(&self, t: &Task) -> Vec<&'a Task> {
        self.linked(&self.before, t)
    }

    /// Tasks that wait for this one.
    pub fn after(&self, t: &Task) -> Vec<&'a Task> {
        self.linked(&self.after, t)
    }

    fn linked(&self, edges: &HashMap<TaskId, Vec<TaskId>>, t: &Task) -> Vec<&'a Task> {
        let mut list: Vec<&Task> = edges.get(&t.id).into_iter().flatten().map(|id| self.tasks[id]).collect();
        self.sort(&mut list);
        list
    }

    pub fn status(&self, t: &Task) -> Status {
        if t.done_at.is_some() {
            return if t.dropped { Status::Dropped } else { Status::Done };
        }
        if t.paused {
            return Status::Paused;
        }
        let on = self.waiting_on(t, &self.now);
        let not_started = t.start.as_ref().is_some_and(|s| self.now.before(s, t.start_time.as_ref()));
        if on == 0 && !not_started { Status::Ready } else { Status::Waiting { on, not_started } }
    }

    pub fn holds_up(&self, t: &Task) -> bool {
        holds_up(t, &self.now)
    }

    /// How many prerequisites `t` waits for as of `at`.
    pub fn waiting_on(&self, t: &Task, at: &Now) -> usize {
        self.before.get(&t.id).into_iter().flatten().filter(|id| holds_up(self.tasks[*id], at)).count()
    }

    /// Whether a repeating task done now would still hold up the tasks after it: its next time has
    /// begun by now too, as one caught up on is due today again.
    fn held_again(&self, t: &Task) -> bool {
        let Some(due @ Due { date, repeat: Some(r), .. }) = &t.due else { return false };
        let Some(next) = r.next(date, &self.now.today) else { return false };
        match (&t.start, &due.from) {
            (Some(start), _) => !self.now.before(&due.next_start(start, t.start_time.as_ref(), &next), t.start_time.as_ref()),
            (None, Some(from)) => !self.now.before(&from.date.shifted(date, &next), from.time()),
            (None, None) => !self.now.before(&next, None),
        }
    }

    /// Tasks that become ready once this one is done.
    /// The tasks after `t` still open and theirs, not past one ended: those giving it up can give up
    /// with it (docs/design.md#放弃).
    pub fn open_after(&self, t: &Task) -> Vec<&'a Task> {
        let mut found = Vec::new();
        let mut seen = HashSet::from([t.id]);
        let mut todo = self.after(t);
        while let Some(a) = todo.pop() {
            if a.done_at.is_none() && seen.insert(a.id) {
                found.push(a);
                todo.extend(self.after(a));
            }
        }
        self.sort(&mut found);
        found
    }

    pub fn unlocks(&self, t: &Task) -> Vec<&'a Task> {
        if !self.holds_up(t) || self.held_again(t) {
            return Vec::new();
        }
        self.after(t).into_iter().filter(|a| self.status(a) == Status::Waiting { on: 1, not_started: false }).collect()
    }

    /// For each task linked to others, which step it is along its dependencies and how many there are
    /// on the longest chain through it (docs/design.md#关联进度). Done tasks are steps too.
    pub fn steps(&self) -> HashMap<TaskId, (usize, usize)> {
        let order = self.in_order();
        let longest = |edges: &HashMap<TaskId, Vec<TaskId>>, counted: &HashMap<TaskId, usize>, id| {
            1 + edges.get(id).into_iter().flatten().map(|other| counted[other]).max().unwrap_or(0)
        };
        let mut depth = HashMap::new();
        for id in &order {
            depth.insert(*id, longest(&self.before, &depth, id));
        }
        let mut height = HashMap::new();
        for id in order.iter().rev() {
            height.insert(*id, longest(&self.after, &height, id));
        }
        order.iter().map(|id| (*id, (depth[id], depth[id] + height[id] - 1))).collect()
    }

    /// The tasks linked to others, each after its prerequisites (Kahn's algorithm).
    fn in_order(&self) -> Vec<TaskId> {
        let mut waiting: HashMap<TaskId, usize> = self.before.iter().map(|(id, b)| (*id, b.len())).collect();
        let mut order: Vec<TaskId> = self.after.keys().filter(|id| !waiting.contains_key(id)).copied().collect();
        let mut i = 0;
        while let Some(&id) = order.get(i) {
            for next in self.after.get(&id).into_iter().flatten() {
                let n = waiting.get_mut(next).expect("a task with prerequisites");
                *n -= 1;
                if *n == 0 {
                    order.push(*next);
                }
            }
            i += 1;
        }
        order
    }

    /// The folders in `f` the folder tree shows.
    pub fn subfolders(&self, f: Option<FolderId>) -> Vec<&'a Folder> {
        self.children.get(&f).into_iter().flatten().copied().filter(|c| self.shows(Some(c.id), Show::Tree)).collect()
    }

    /// Every folder the folder tree shows, root first, each followed by its subfolders, then those shared
    /// with the user.
    pub fn folder_tree(&self) -> Vec<Option<FolderId>> {
        let mut list: Vec<_> = self.rank.keys().copied().filter(|&f| self.shows(f, Show::Tree)).collect();
        list.sort_by_key(|f| self.rank[f]);
        list
    }

    /// Whether `f` is `root` or inside it.
    pub fn in_subtree(&self, mut f: Option<FolderId>, root: Option<FolderId>) -> bool {
        loop {
            if f == root {
                return true;
            }
            match f {
                Some(id) => f = self.folders[&id].parent_id,
                None => return false,
            }
        }
    }

    /// Whether task `t` is in “接下来” picked from folder `from`: inside it, with no folder hidden from
    /// “接下来” on the way, `from` itself aside (docs/design.md#接下来).
    pub fn in_next(&self, t: &Task, from: Option<FolderId>) -> bool {
        let hidden = self.prefs.hidden_from_next.as_deref().unwrap_or_default();
        let mut f = t.folder_id;
        loop {
            if f == from {
                return true;
            }
            match f {
                Some(id) if !hidden.contains(&id) => f = self.folders[&id].parent_id,
                _ => return false,
            }
        }
    }

    /// `/` for the root, otherwise `/工作/网站改版`; `@alice/装修/水电` in a folder Alice shares.
    pub fn path(&self, f: Option<FolderId>) -> String {
        let names = self.names(f);
        match self.share(f).filter(|sh| sh.owner != self.me) {
            Some(sh) => format!("@{}/{}", self.person(&sh.owner).map_or(sh.owner.as_str(), |p| p.username.as_str()), names.join("/")),
            None => format!("/{}", names.join("/")),
        }
    }

    /// Where a folder is, as people read it: `学习 / 毕业论文`, or `Alice 的装修 / 水电` in a folder Alice
    /// shares, as the web app has it (`place` in apps/web/src/domain/board.ts).
    pub fn place(&self, f: FolderId) -> String {
        let names = self.names(Some(f)).join(" / ");
        match self.share(Some(f)).filter(|sh| sh.owner != self.me) {
            Some(sh) => {
                let owner = self.person(&sh.owner).map_or(sh.owner.as_str(), |p| p.display_name.as_str());
                format!("{}{names}", tr!("{{v1}} 的", v1 = owner))
            }
            None => names,
        }
    }

    /// The names of the folders down to `f`, from the top.
    fn names(&self, f: Option<FolderId>) -> Vec<&'a str> {
        let mut names = Vec::new();
        let mut cur = f;
        while let Some(id) = cur {
            let folder = self.folders[&id];
            names.push(folder.name.as_str());
            cur = folder.parent_id;
        }
        names.reverse();
        names
    }

    /// The folder at a path such as `/工作/网站改版` (the leading `/` is optional) or `@alice/装修`.
    pub fn find_folder(&self, path: &str) -> Option<Option<FolderId>> {
        let mut names = path.split('/').map(str::trim).filter(|s| !s.is_empty());
        let mut cur = None;
        if let Some(user) = path.trim_start().strip_prefix('@') {
            let user = user.split('/').next().unwrap_or_default().trim();
            names.next();
            let name = names.next()?;
            let owner = self.person_named(user)?;
            cur = Some(self.foreign.iter().find(|f| f.name.as_str() == name && self.shared[&f.id].owner == owner.id)?.id);
        }
        for name in names {
            cur = Some(self.subfolders(cur).iter().find(|f| f.name.as_str() == name)?.id);
        }
        Some(cur)
    }

    /// Tasks directly in a folder: unfinished ones in dependency order, then finished ones, most
    /// recently finished first.
    pub fn tasks_in(&self, f: Option<FolderId>) -> Vec<&'a Task> {
        let (mut done, pending): (Vec<&Task>, Vec<&Task>) = self.contents(f).iter().partition(|t| t.done_at.is_some());
        let mut list = self.order(pending, |t| t.done_at.is_none(), self.sort_by(f));
        done.sort_by_key(|t| (Reverse(t.done_at), t.id));
        list.extend(done);
        list
    }

    /// The user's ready tasks but those in a plugin's folder that leaves them out of 接下来, as `by_due`
    /// sorts them, but by the deadline each is to make: that of a task after it, should it be due first
    /// (`due_by`).
    pub fn next(&self) -> Vec<&'a Task> {
        let mut list: Vec<&Task> =
            self.tasks().filter(|t| self.mine(t) && self.status(t) == Status::Ready && self.shows(t.folder_id, Show::Next)).collect();
        let by = self.due_by();
        self.sort_by_deadline(&mut list, |t| making(&by, t));
        list
    }

    /// Sorts tasks with a due date first, earliest first (a date without a time counts as the end of
    /// that day), then the rest in folder order and manual order.
    pub fn by_due(&self, list: &mut [&'a Task]) {
        self.sort_by_deadline(list, deadline);
    }

    /// As `by_due`, each by the deadline `of` gives for it.
    fn sort_by_deadline(&self, list: &mut [&'a Task], of: impl Fn(&'a Task) -> Option<(&'a str, &'a str)>) {
        list.sort_by_key(|&t| {
            let due = of(t);
            (due.is_none(), due, self.key(t))
        });
    }

    /// For each task holding up open tasks after it, directly or through others holding them up, the
    /// one of them it is to be done by first (`to_make`: as its span starts, if it has one), where that is
    /// before the task itself is due, or the task has no deadline; of those at once, the first by ID
    /// (docs/design/dates.md#后续的截止).
    pub fn due_by(&self) -> HashMap<TaskId, (&'a Task, &'a Due)> {
        let mut first: HashMap<TaskId, (&'a Task, &'a Due)> = HashMap::new();
        // Those after a task before it.
        for id in self.in_order().iter().rev().filter(|id| self.holds_up(self.tasks[*id])) {
            let after = self.after.get(id).into_iter().flatten().map(|a| self.tasks[a]).filter(|a| a.done_at.is_none() && !a.paused);
            let soonest = after
                .flat_map(|a| [a.due.as_ref().map(|d| (a, d)), first.get(&a.id).copied()])
                .flatten()
                .min_by_key(|&(a, _)| (to_make(a), a.id));
            if let Some(s) = soonest {
                first.insert(*id, s);
            }
        }
        first.retain(|id, (s, _)| deadline(self.tasks[id]).is_none_or(|own| to_make(s) < Some(own)));
        first
    }

    /// When the first open task of the user's or on their calendars still to start does, or a repeating task holds up the
    /// open tasks after it again, which may change what is ready and the deadlines those before it
    /// are to make (`due_by`): the date, and the time if it has one. Shown with what is ready, so that
    /// what shows it can be fetched again then.
    pub fn next_start(&self) -> Option<(&'a Date, Option<&'a Time>)> {
        let starts = self
            .tasks
            .values()
            .copied()
            .filter(|t| t.done_at.is_none() && !t.paused && (self.mine(t) || self.on_calendar(t)))
            .filter_map(|t| Some((t.start.as_ref()?, t.start_time.as_ref())));
        let again = self
            .after
            .iter()
            .filter(|(id, after)| !self.tasks[*id].paused && after.iter().any(|a| self.tasks[a].done_at.is_none() && !self.tasks[a].paused))
            .filter_map(|(id, _)| again(self.tasks[id]));
        starts.chain(again).filter(|(date, time)| self.now.before(date, *time)).min()
    }

    /// Sorts tasks in folder order and manual order, ignoring dependencies.
    pub fn sort(&self, list: &mut [&'a Task]) {
        list.sort_by_key(|&t| self.key(t));
    }

    /// How folder `f` lists its tasks: by its own `sort_by`, the root's by the user's settings.
    pub fn sort_by(&self, f: Option<FolderId>) -> Option<SortBy> {
        match f {
            Some(id) => self.folders[&id].sort_by,
            None => self.prefs.root_sort_by,
        }
    }

    /// Orders tasks so that every task comes after the tasks it depends on, directly or through
    /// other tasks for which `through` holds, right after the last of them, with its own after it in
    /// turn (docs/design.md#排序); otherwise in folder order and manual order. Among the tasks freed by
    /// the same one, the one first `by` goes first, then the one earliest in manual order.
    pub fn order(&self, tasks: Vec<&'a Task>, through: impl Fn(&Task) -> bool, by: Option<SortBy>) -> Vec<&'a Task> {
        let members: HashMap<TaskId, &'a Task> = tasks.iter().map(|t| (t.id, *t)).collect();
        // The members and the tasks through which they depend on each other.
        let mut relevant = HashSet::new();
        let mut stack: Vec<TaskId> = members.keys().copied().collect();
        while let Some(id) = stack.pop() {
            if relevant.insert(id) {
                stack.extend(self.before.get(&id).into_iter().flatten().filter(|p| members.contains_key(p) || through(self.tasks[*p])));
            }
        }
        // Kahn's algorithm. The other tasks go as soon as nothing holds them back; members wait in
        // heaps for their turn in manual order, those freed by the member listed last in a heap of
        // their own, which goes before the ones below it.
        let mut waiting: HashMap<TaskId, usize> =
            relevant.iter().map(|id| (*id, self.before.get(id).into_iter().flatten().filter(|p| relevant.contains(*p)).count())).collect();
        let mut free: Vec<TaskId> = waiting.iter().filter(|(_, n)| **n == 0).map(|(id, _)| *id).collect();
        let mut release = |id: TaskId, free: &mut Vec<TaskId>| {
            for next in self.after.get(&id).into_iter().flatten() {
                if let Some(n) = waiting.get_mut(next) {
                    *n -= 1;
                    if *n == 0 {
                        free.push(*next);
                    }
                }
            }
        };
        let due_by = if by == Some(SortBy::Due) { self.due_by() } else { HashMap::new() };
        // What it goes by before its manual order: the deadline it is to make, its start, or when it was
        // made, latest first; one without a deadline or start after those with one.
        let lead = |t: &'a Task| match by {
            None => (false, None, Reverse(0)),
            Some(SortBy::Due) => {
                let due = making(&due_by, t);
                (due.is_none(), due, Reverse(0))
            }
            Some(SortBy::Start) => {
                let start = t.start.as_ref().map(|d| (d.as_str(), t.start_time.as_ref().map_or("", Time::as_str)));
                (start.is_none(), start, Reverse(0))
            }
            Some(SortBy::Created) => (false, None, Reverse(t.created_at)),
        };
        let mut heaps = vec![BinaryHeap::new()];
        let mut list = Vec::with_capacity(tasks.len());
        loop {
            while let Some(id) = free.pop() {
                if let Some(t) = members.get(&id) {
                    heaps.last_mut().expect("one at least").push(Reverse((lead(t), self.key(t))));
                } else {
                    release(id, &mut free);
                }
            }
            while heaps.len() > 1 && heaps.last().is_some_and(BinaryHeap::is_empty) {
                heaps.pop();
            }
            let Some(Reverse((_, (_, _, id)))) = heaps.last_mut().and_then(BinaryHeap::pop) else { break };
            list.push(members[&id]);
            heaps.push(BinaryHeap::new());
            release(id, &mut free);
        }
        list
    }

    /// Tasks directly in a folder, in no particular order.
    pub fn contents(&self, f: Option<FolderId>) -> &[&'a Task] {
        self.contents.get(&f).map_or(&[], Vec::as_slice)
    }

    /// Tasks in a folder and in its subfolders, in no particular order.
    pub fn within(&self, f: Option<FolderId>) -> Vec<&'a Task> {
        let mut tasks = self.contents(f).to_vec();
        for sub in self.subfolders(f) {
            tasks.extend(self.within(Some(sub.id)));
        }
        tasks
    }

    fn key(&self, t: &'a Task) -> (usize, &'a SortKey, TaskId) {
        (self.rank[&t.folder_id], &t.sort_key, t.id)
    }
}
