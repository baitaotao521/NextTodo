//! What a change did, entity by entity, before and after.

use super::{
    AiJob, Attachment, Completion, Dependency, Device, Folder, Person, Plugin, PluginBadge, PluginData, PluginMark, Prefs, ReminderHandle,
    Share, Task,
};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// One entity change made by a mutation. In JSON it is `{kind, before, after}`, where `before` is
/// `null` for a creation and `after` is `null` for a deletion.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[ts(export)]
pub enum Effect {
    Folder(Change<Folder>),
    Task(Change<Box<Task>>),
    Dependency(Link<Dependency>),
    Completion(Link<Completion>),
    Attachment(Change<Attachment>),
    AiJob(Change<Box<AiJob>>),
    Share(Change<Share>),
    /// Someone's name changed: only ever updated.
    Person(Change<Person>),
    /// The user's settings that go with the account changed, seen by the user alone.
    Prefs(Updated<Box<Prefs>>),
    /// One of the user's apps and browsers, seen by the user alone.
    Device(Change<Device>),
    /// Where one of the user's plugins is turned on, seen by the user alone.
    Plugin(Change<Plugin>),
    /// A value one of the user's plugins keeps, seen by the user alone.
    PluginData(Change<PluginData>),
    /// A badge of one of the user's plugins, seen by the user alone.
    PluginBadge(Change<PluginBadge>),
    /// A mark of one of the user's plugins on a day, seen by the user alone.
    PluginMark(Change<PluginMark>),
    /// How the user last handled a task's reminder, seen by the user alone.
    ReminderHandle(Change<ReminderHandle>),
}

impl Effect {
    /// The change that takes this one back: what it made, deleted; what it deleted, made; before and after
    /// the other way round.
    pub fn reversed(self) -> Self {
        match self {
            Self::Folder(c) => Self::Folder(c.reversed()),
            Self::Task(c) => Self::Task(c.reversed()),
            Self::Dependency(l) => Self::Dependency(l.reversed()),
            Self::Completion(l) => Self::Completion(l.reversed()),
            Self::Attachment(c) => Self::Attachment(c.reversed()),
            Self::AiJob(c) => Self::AiJob(c.reversed()),
            Self::Share(c) => Self::Share(c.reversed()),
            Self::Person(c) => Self::Person(c.reversed()),
            Self::Prefs(Updated { before, after }) => Self::Prefs(Updated { before: after, after: before }),
            Self::Device(c) => Self::Device(c.reversed()),
            Self::Plugin(c) => Self::Plugin(c.reversed()),
            Self::PluginData(c) => Self::PluginData(c.reversed()),
            Self::PluginBadge(c) => Self::PluginBadge(c.reversed()),
            Self::PluginMark(c) => Self::PluginMark(c.reversed()),
            Self::ReminderHandle(c) => Self::ReminderHandle(c.reversed()),
        }
    }

    pub fn completion_edit<'a>(before: &'a Self, after: &'a Self) -> Option<(&'a Completion, &'a Completion)> {
        match (before, after) {
            (Self::Completion(Link::Removed(b)), Self::Completion(Link::Added(a)))
                if b.task_id == a.task_id && b.due == a.due && b.again == a.again && (b.done != a.done || b.deleted != a.deleted) =>
            {
                Some((b, a))
            }
            _ => None,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, TS)]
#[serde(try_from = "Sides<T>", into = "Sides<T>")]
#[ts(as = "Sides<T>")]
pub enum Change<T: Clone> {
    Created(T),
    Updated { before: T, after: T },
    Deleted(T),
}

impl<T: Clone> Change<T> {
    fn reversed(self) -> Self {
        match self {
            Self::Created(t) => Self::Deleted(t),
            Self::Updated { before, after } => Self::Updated { before: after, after: before },
            Self::Deleted(t) => Self::Created(t),
        }
    }
}

/// What is only ever changed, never made or deleted.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, TS)]
pub struct Updated<T> {
    pub before: T,
    pub after: T,
}

/// Dependencies and completion records are only ever added or removed, never changed.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, TS)]
#[serde(try_from = "Sides<T>", into = "Sides<T>")]
#[ts(as = "Sides<T>")]
pub enum Link<T: Clone> {
    Added(T),
    Removed(T),
}

impl<T: Clone> Link<T> {
    fn reversed(self) -> Self {
        match self {
            Self::Added(t) => Self::Removed(t),
            Self::Removed(t) => Self::Added(t),
        }
    }
}

/// How `Change` and `Link` look in JSON: `before` is `null` for a creation, `after` for a deletion.
#[derive(Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Sides<T> {
    before: Option<T>,
    after: Option<T>,
}

impl<T: Clone> TryFrom<Sides<T>> for Change<T> {
    type Error = &'static str;

    fn try_from(s: Sides<T>) -> Result<Self, Self::Error> {
        match (s.before, s.after) {
            (None, Some(after)) => Ok(Change::Created(after)),
            (Some(before), Some(after)) => Ok(Change::Updated { before, after }),
            (Some(before), None) => Ok(Change::Deleted(before)),
            (None, None) => Err("before and after are both missing"),
        }
    }
}

impl<T: Clone> From<Change<T>> for Sides<T> {
    fn from(c: Change<T>) -> Self {
        match c {
            Change::Created(after) => Sides { before: None, after: Some(after) },
            Change::Updated { before, after } => Sides { before: Some(before), after: Some(after) },
            Change::Deleted(before) => Sides { before: Some(before), after: None },
        }
    }
}

impl<T: Clone> TryFrom<Sides<T>> for Link<T> {
    type Error = &'static str;

    fn try_from(s: Sides<T>) -> Result<Self, Self::Error> {
        match (s.before, s.after) {
            (None, Some(after)) => Ok(Link::Added(after)),
            (Some(before), None) => Ok(Link::Removed(before)),
            _ => Err("a link is either added or removed"),
        }
    }
}

impl<T: Clone> From<Link<T>> for Sides<T> {
    fn from(l: Link<T>) -> Self {
        match l {
            Link::Added(after) => Sides { before: None, after: Some(after) },
            Link::Removed(before) => Sides { before: Some(before), after: None },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{from_value, json, to_value};

    #[test]
    fn effects_use_before_and_after() {
        let dep =
            json!({ "before": "019a4b2c-0000-7000-8000-000000000001", "after": "019a4b2c-0000-7000-8000-000000000002", "created_at": 1 });
        let added = json!({ "kind": "dependency", "before": null, "after": dep });
        assert_eq!(to_value(from_value::<Effect>(added.clone()).unwrap()).unwrap(), added);
        assert!(from_value::<Effect>(json!({ "kind": "dependency", "before": dep, "after": dep })).is_err());
        assert!(from_value::<Effect>(json!({ "kind": "folder", "before": null, "after": null })).is_err());
    }
}
