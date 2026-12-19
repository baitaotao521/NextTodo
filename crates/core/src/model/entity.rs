//! Folders, tasks, the people folders are shared with, and dependencies.

use super::{
    Completions, Date, Description, Due, DueAfter, FolderColor, FolderIcon, FolderId, Name, Occurrence, PluginId, Remind, RemindAt, SortBy,
    SortKey, Tag, TaskId, Time, Title,
};
use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Folder {
    pub id: FolderId,
    pub parent_id: Option<FolderId>,
    pub name: Name,
    pub sort_key: SortKey,
    /// None is the default; absent from what was written before folders had them.
    #[serde(default)]
    pub color: Option<FolderColor>,
    #[serde(default)]
    pub icon: Option<FolderIcon>,
    /// What it holds, in Markdown (docs/design.md#文件夹); empty for none, and in what was written before
    /// folders had one.
    #[serde(default)]
    pub description: Description,
    pub created_at: i64,
    pub updated_at: i64,
    /// None is manual order; absent from what was written before folders had one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub sort_by: Option<SortBy>,
    /// On the folder a plugin made its own; what is in it is that plugin's too.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub plugin: Option<PluginFolder>,
}

impl Folder {
    /// The plugin among whose folders its name is to be unique, "" for the user's: a plugin's folder the user
    /// can't find in the folder tree takes none of their names (docs/design/plugins/folders.md).
    pub fn named_among(&self) -> &str {
        self.plugin.as_ref().filter(|p| !p.shows(Show::Tree)).map_or("", |p| p.id.as_str())
    }
}

/// A plugin's own folder (docs/design/plugins/folders.md).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PluginFolder {
    pub id: PluginId,
    pub access: Access,
    /// Where in the app what is in an `edit` or `view` one shows, as the plugin chose; everywhere without.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub show: Option<BTreeSet<Show>>,
}

impl PluginFolder {
    /// Whether what is in it shows in `place`: in a hidden one, nowhere.
    pub fn shows(&self, place: Show) -> bool {
        self.access != Access::Hidden && self.show.as_ref().is_none_or(|s| s.contains(&place))
    }

    /// Whether it stays at the root, with nothing moved in or out and no plugin's folder in it: one the user
    /// can't change, or can't find in the folder tree.
    pub fn fenced(&self) -> bool {
        self.access != Access::Edit || !self.shows(Show::Tree)
    }
}

text_enum!(
    /// What others than the plugin can do in its folder: users, agents, other plugins; nothing in a
    /// hidden one, which is as if it were not there.
    Access { Edit = "edit", View = "view", Hidden = "hidden" }
);

text_enum!(
    /// Where in the app the tasks of a plugin's folder may show (docs/design/plugins/folders.md): the folder
    /// tree, search and filters; 接下来; the calendar; reminders.
    Show { Tree = "tree", Next = "next", Calendar = "calendar", Reminders = "reminders" }
);

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Task {
    pub id: TaskId,
    pub number: i64,
    pub folder_id: Option<FolderId>,
    pub title: Title,
    pub description: Description,
    /// When it ended: done, or given up if `dropped`.
    pub done_at: Option<i64>,
    /// Given up rather than done (docs/design.md#放弃); only once it has ended.
    #[serde(default)]
    pub dropped: bool,
    /// A repeating task left alone for a while (docs/design/repeat.md#暂停); only while it repeats and is
    /// to do.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(as = "Option<bool>", optional)]
    pub paused: bool,
    /// The day it can be done from, its 可做时间: it waits until then (docs/design/dates.md#可做时间). Not
    /// after the due date. Not the start of its span, `due.from`: it keeps the name it had before there
    /// were spans, as renaming it would change what a field old apps, plugins and scripts write means.
    #[serde(default)]
    pub start: Option<Date>,
    /// The time on that day it can be done from; without one, the start of the day. Only with a `start`,
    /// and not after the due time on the same day.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub start_time: Option<Time>,
    /// Due some days after its prerequisites are all done, as `due` then says; it has no other due
    /// date (docs/design/dates.md#前置完成后的截止).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub due_after: Option<DueAfter>,
    /// The day its prerequisites were all done, from which `due_after` counts, on the device that did
    /// the last of them: its due date is that, or its start if later, and `due_after.days` on. Only
    /// with `due_after`; none while they are not.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub unlocked_on: Option<Date>,
    pub due: Option<Due>,
    /// Reminders by `start`, in the order `start_reminders` gives: only with a `start`, those so long
    /// before with its time.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<Remind>>", optional)]
    pub start_reminders: Vec<Remind>,
    /// Reminders at times of their own, the first first, none twice.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<RemindAt>>", optional)]
    pub remind_at: Vec<RemindAt>,
    /// None until a repeating task is first done.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub completions: Option<Completions>,
    pub sort_key: SortKey,
    /// Who is to do it, by user id in order: in a shared folder, some of the people it is shared
    /// with; none means any of them. Elsewhere none.
    pub assignees: Vec<String>,
    /// In the order they were given, none twice, at most `MAX_TAGS`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<Tag>>", optional)]
    pub tags: Vec<Tag>,
    pub created_at: i64,
    pub updated_at: i64,
    /// The user who added it and who changed it last.
    pub created_by: String,
    pub updated_by: String,
    /// Name of the API token that created the task; `None` when created by the user on a device.
    pub created_via: Option<String>,
    pub updated_via: Option<String>,
}

impl Task {
    /// Whether it has a due date that repeats.
    pub fn repeats(&self) -> bool {
        self.due.as_ref().is_some_and(|d| d.repeat.is_some())
    }

    /// The time it is due now, should it repeat.
    pub fn occurrence(&self) -> Option<Occurrence> {
        let due = self.due.as_ref().filter(|d| d.repeat.is_some())?;
        Some(Occurrence { due: due.date.clone(), completions: self.completions.as_ref().map_or(0, |c| c.count.get()) })
    }

    /// Keeps the reminders by `start` that have something left to go by: none without it, those so long
    /// before only with its time (docs/design/dates.md#提醒).
    pub fn fit_start_reminders(&mut self) {
        let (start, timed) = (self.start.is_some(), self.start_time.is_some());
        self.start_reminders.retain(|r| start && (timed || matches!(r, Remind::On(_))));
    }

    /// How many reminders it has, of all kinds.
    pub fn reminder_count(&self) -> usize {
        let from = self.due.as_ref().and_then(|d| d.from.as_ref()).map_or(0, |f| f.reminders().len());
        self.reminders().len() + from + self.start_reminders.len() + self.remind_at.len()
    }

    /// The reminders of its due date, also while that is still to come after its prerequisites.
    pub fn reminders(&self) -> Vec<Remind> {
        match (&self.due_after, &self.due) {
            (Some(a), _) => a.reminders(),
            (None, Some(d)) => d.reminders(),
            (None, None) => Vec::new(),
        }
    }
}

/// Someone the user shares folders with, or the user.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Person {
    pub id: String,
    pub username: String,
    pub display_name: String,
}

/// A folder its owner shares with others, who see everything in it, and but for its viewers change
/// it as the owner does (docs/design/sharing.md). One with no members is not shared.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Share {
    pub folder_id: FolderId,
    pub owner: String,
    /// User ids in order.
    pub members: Vec<String>,
    /// Those of the members who can only view it, in order.
    pub viewers: Vec<String>,
}

impl Share {
    /// Whether `user` can change what is in it.
    pub fn edits(&self, user: &str) -> bool {
        self.owner == user || self.members.iter().any(|m| m == user) && !self.viewers.iter().any(|v| v == user)
    }
}

/// What a member can do in a shared folder (docs/design/sharing.md).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum Role {
    Edit,
    View,
}

/// `before` must be done before `after` can start.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Dependency {
    pub before: TaskId,
    pub after: TaskId,
    pub created_at: i64,
}
