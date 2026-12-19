//! Rules a task and its people are checked against, as an operation leaves them.

use nexttodo_core::model::{Date, Due, DueAfter, DueAt, MAX_REMINDERS, MAX_TAGS, Remind, RemindAt, Tag, Task};
use nexttodo_core::tr;

use crate::error::ApiError;

use super::Space;

/// Reminders by when a task can be done from as given, for that at `time`.
pub(super) fn by_start(time: Option<&nexttodo_core::model::Time>, given: &[Remind]) -> Result<Vec<Remind>, ApiError> {
    nexttodo_core::model::start_reminders(time, given.to_vec()).map_err(|m| ApiError::invalid(m, Some("start_reminders".into())))
}

/// Reminders at times of their own as given, the first first, none twice.
pub(crate) fn at_times(given: &[RemindAt]) -> Vec<RemindAt> {
    let mut at = given.to_vec();
    at.sort();
    at.dedup();
    at
}

pub(crate) fn both_due() -> ApiError {
    ApiError::invalid(tr!("due 和 due_after 只能指定一个：截止日期，或前置完成后几天内"), Some("due_after".into()))
}

pub(crate) fn check_completion_date(date: &Date) -> Result<(), String> {
    if date.as_str() < "1970-01-01" { Err(tr!("完成日期不能早于 1970-01-01")) } else { Ok(()) }
}

/// The due date `t`'s `due_after` gives it, when it has that: none while its prerequisites are not all
/// done, then counting from the day they were, or the day it can be done from if later
/// (docs/design/dates.md#前置完成后的截止).
pub(super) fn due_after(t: &Task) -> Option<Option<Due>> {
    let after = t.due_after.as_ref()?;
    Some(t.unlocked_on.as_ref().map(|on| after.due(t.start.as_ref().filter(|s| *s > on).unwrap_or(on))))
}

/// A repeating task is never done: done, it moves on (docs/design/repeat.md#重复); nor due where it can't repeat
/// from, which `Due` takes care of as given, and an undo may come to; nor are its times out of order
/// (`check_times`).
pub(super) fn check_task(t: &Task) -> Result<(), ApiError> {
    if t.done_at.is_some() && t.due.as_ref().is_some_and(|d| d.repeat.is_some()) {
        let title = t.title.as_str();
        let message = if t.dropped {
            tr!("“{{title}}”已放弃，无法设置重复，请先重新打开", title = title)
        } else {
            tr!("“{{title}}”已完成，无法设置重复，请先重新打开", title = title)
        };
        return Err(ApiError::invalid(message, Some("due".into())));
    }
    if let Some(d) = &t.due
        && let Some(m) = d.repeat.as_ref().and_then(|r| r.misfit(&d.date))
    {
        return Err(ApiError::invalid(tr!("“{{title}}”：{{problem}}", title = t.title.as_str(), problem = m), Some("due".into())));
    }
    if t.tags.len() > MAX_TAGS {
        return Err(ApiError::invalid(
            tr!("“{{title}}”的标签最多 {{max}} 个", title = t.title.as_str(), max = MAX_TAGS),
            Some("tags".into()),
        ));
    }
    if t.reminder_count() > MAX_REMINDERS {
        return Err(ApiError::invalid(
            tr!("“{{title}}”的提醒最多 {{max}} 个", title = t.title.as_str(), max = MAX_REMINDERS),
            Some("remind".into()),
        ));
    }
    if t.start_time.is_none() && t.start_reminders.iter().any(|r| matches!(r, Remind::Before(_))) {
        return Err(ApiError::invalid(tr!("提前多久的提醒需要具体的可做时间"), Some("start_reminders".into())));
    }
    if t.start.is_none() {
        match (&t.start_time, t.start_reminders.is_empty()) {
            (Some(_), _) => return Err(ApiError::invalid(tr!("可做时间要先有日期才能设几点"), Some("start_time".into()))),
            (None, false) => return Err(ApiError::invalid(tr!("按可做时间算的提醒需要先设可做时间"), Some("start_reminders".into()))),
            (None, true) => {}
        }
    }
    check_times(t)
}

/// That `t`'s span starts before it is due, and it has none while due some days after its prerequisites
/// (docs/design/dates.md#时段), and it can be done from no later than it is due, a due date without a time
/// lasting all day (docs/design/dates.md#可做时间).
pub(super) fn check_times(t: &Task) -> Result<(), ApiError> {
    if let Some(d) = &t.due {
        if t.due_after.is_some() && d.from.is_some() {
            return Err(ApiError::invalid(tr!("前置完成后截止的不能设开始"), Some("due".into())));
        }
        d.check_span()
            .map_err(|m| ApiError::invalid(tr!("“{{title}}”：{{problem}}", title = t.title.as_str(), problem = m), Some("due".into())))?;
    }
    let Some(start) = &t.start else { return Ok(()) };
    let late = |field: &str| ApiError::invalid(tr!("“{{title}}”的可做时间不能晚于截止", title = t.title.as_str()), Some(field.into()));
    let later = |at: &DueAt| t.start_time.as_ref().is_some_and(|time| *time > at.time);
    // Due the day they are done, it may come to be due the day it can be done from (docs/design/dates.md#前置完成后的截止).
    if let Some(DueAfter { days: 0, at: Some(at), .. }) = &t.due_after
        && later(at)
    {
        return Err(late("start_time"));
    }
    let Some(due) = &t.due else { return Ok(()) };
    if *start > due.date {
        return Err(late("start"));
    }
    if *start == due.date && due.at.as_ref().is_some_and(later) {
        return Err(late("start_time"));
    }
    Ok(())
}

/// Tags `tags` with `add` after them and `remove` taken off, each once.
pub(super) fn retag(tags: &[Tag], add: &[Tag], remove: &[Tag]) -> Vec<Tag> {
    let mut kept: Vec<Tag> = Vec::new();
    for t in tags.iter().chain(add) {
        if !kept.contains(t) && !remove.contains(t) {
            kept.push(t.clone());
        }
    }
    kept
}

/// The people `users` may be assigned to a task in `space`: some of those it is shared with.
pub(super) fn check_assignees(space: &Space, users: &[String]) -> Result<(), ApiError> {
    if users.is_empty() {
        return Ok(());
    }
    if !space.shared() {
        return Err(ApiError::invalid(tr!("仅共享文件夹中的事项可设负责人"), Some("assignees".into())));
    }
    if !users.iter().all(|u| space.edits(u)) {
        return Err(ApiError::invalid(tr!("负责人须是该文件夹的共享人或可编辑的成员"), Some("assignees".into())));
    }
    Ok(())
}
