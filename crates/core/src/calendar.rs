//! What the user is to do each day, and in shared folders others too (docs/design/sharing.md): the
//! agenda the `agenda` tool and the Android widget give. The web app has a TypeScript twin, `apps/web/src/domain/calendar.ts`; both are checked
//! against `fixtures/board.json`.

use std::collections::BTreeMap;

use crate::board::Board;
use crate::model::{Completion, Date, Due, Task};

/// A task due on a day, or with its span over the day (docs/design/dates.md#时段): when it is due now, or,
/// `later`, a time a repeating one will be due after that; that time due on `due`.
pub struct DueOn<'a> {
    pub task: &'a Task,
    pub later: bool,
    pub due: Date,
}

/// The days from `from` to `to`, both in, that `due` is on: the day it is due and those its span is over.
fn days_of(due: &Due, from: &Date, to: &Date) -> impl Iterator<Item = Date> {
    let first = due.from.as_ref().map_or(&due.date, |f| &f.date).max(from).clone();
    let last = due.date.clone().min(to.clone());
    (0..=last.days_after(&first)).map(move |i| first.plus(u32::try_from(i).expect("not before the first")))
}

/// Where a task due on `on` comes in the list of `day` (docs/ui/calendar.md): spans over all the day
/// first, then by the time it starts that day or else is due, those on a date alone last. The times are
/// those of `due`, its due date now, which a later time of a repeating one keeps.
fn in_day<'t>(due: Option<&'t Due>, on: &Date, day: &Date) -> (u8, &'t str) {
    let Some(due) = due else { return (2, "") };
    match (&due.from, due.time()) {
        (None, Some(time)) => (1, time.as_str()),
        (None, None) => (2, ""),
        (Some(f), _) => match f.time() {
            Some(time) if f.date.shifted(&due.date, on) == *day => (1, time.as_str()),
            Some(_) if on == day => (1, "00:00"),
            _ => (0, ""),
        },
    }
}

/// The tasks on the user's calendar due from `from` to `to`, both in, or with their span over those days, by
/// day, in the order of the calendar's list of the day (`in_day`), else in folder order and manual order.
/// A repeating one is due again each time on from its due date, as if done on the day, up to the day it
/// repeats until.
pub fn due_between<'a>(b: &Board<'a>, from: &Date, to: &Date) -> BTreeMap<Date, Vec<DueOn<'a>>> {
    let mut tasks: Vec<&Task> = b.tasks().filter(|t| t.done_at.is_none() && !t.paused && b.on_calendar(t)).collect();
    b.sort(&mut tasks);
    let mut days: BTreeMap<Date, Vec<DueOn>> = BTreeMap::new();
    for task in tasks {
        let Some(due) = &task.due else { continue };
        // As it goes on when done each time, till a time begins after the days.
        let mut at = due.clone();
        let mut later = false;
        loop {
            for day in days_of(&at, from, to) {
                days.entry(day).or_default().push(DueOn { task, later, due: at.date.clone() });
            }
            let Some(next) = at.repeat.as_ref().and_then(|r| r.next(&at.date, &at.date)) else { break };
            at.moved_on(next);
            if at.from.as_ref().map_or(&at.date, |f| &f.date) > to {
                break;
            }
            later = true;
        }
    }
    for (day, list) in &mut days {
        // Stable: in folder order and manual order at the same time.
        list.sort_by_key(|d| in_day(d.task.due.as_ref(), &d.due, day));
    }
    days
}

/// Something due on a day that has ended: a task done or given up, or, with its `record`, a time a
/// repeating one was done.
pub struct DoneOn<'a> {
    pub task: &'a Task,
    pub record: Option<&'a Completion>,
}

/// The record of the time that ended `task`, done for good the last time it repeated: its due date stays
/// that time's, and that time done more than once, the record is the latest. None for a task given up,
/// which was not done; the times it was done before were. None too once that record is deleted: an
/// earlier one of that day is its own time, not the end.
pub fn ending_record<'a>(b: &Board<'a>, task: &Task) -> Option<&'a Completion> {
    if task.done_at.is_none() || task.dropped {
        return None;
    }
    let due = &task.due.as_ref()?.date;
    b.completions().iter().filter(|r| r.task_id == task.id && r.due == *due).max_by_key(|r| r.again).filter(|r| !r.deleted)
}

/// What was due from `from` to `to`, both in, and has ended, by the day it was due, as the calendar's
/// month with titles shows it: the tasks on the user's calendar done or given up, also on the days their
/// span was over, and the times repeating ones were done, but for the one that ended a task, which is there
/// as the task. In the order of the calendar's list of the day (`in_day`), then the tasks in folder order
/// and manual order, then the times.
pub fn ended_between<'a>(b: &Board<'a>, from: &Date, to: &Date) -> BTreeMap<Date, Vec<DoneOn<'a>>> {
    let within = |d: &Date| (from..=to).contains(&d);
    let mut ended: Vec<&Task> = b.tasks().filter(|t| t.done_at.is_some() && b.on_calendar(t) && t.due.is_some()).collect();
    b.sort(&mut ended);
    let mut days: BTreeMap<Date, Vec<DoneOn>> = BTreeMap::new();
    let mut ending = Vec::new();
    for task in ended {
        for day in days_of(task.due.as_ref().expect("filtered"), from, to) {
            days.entry(day).or_default().push(DoneOn { task, record: None });
        }
        ending.extend(ending_record(b, task));
    }
    for record in b.completions().iter().filter(|r| !r.deleted) {
        let Some(task) = b.task(record.task_id).filter(|t| b.on_calendar(t)) else { continue };
        if within(&record.due) && !ending.iter().any(|e| std::ptr::eq(*e, record)) {
            days.entry(record.due.clone()).or_default().push(DoneOn { task, record: Some(record) });
        }
    }
    for (day, list) in &mut days {
        let on = |d: &DoneOn| d.record.map_or_else(|| d.task.due.as_ref().map_or(day, |due| &due.date), |r| &r.due).clone();
        list.sort_by_key(|d| in_day(d.task.due.as_ref(), &on(d), day));
    }
    days
}

/// What is due over some days, and what is overdue before them.
pub struct Agenda<'a> {
    /// The open tasks on the user's calendar due before today and before the days, in the order of `Board::by_due`.
    pub overdue: Vec<&'a Task>,
    /// The days with something due.
    pub days: BTreeMap<Date, Vec<DueOn<'a>>>,
}

/// The agenda for `days` days, 1 or more, from `from`, which may be before the board's today: the days
/// before it have what is overdue from then on.
pub fn agenda<'a>(b: &Board<'a>, from: &Date, days: u32) -> Agenda<'a> {
    let before = from.min(&b.now().today);
    let mut overdue: Vec<&Task> = b
        .tasks()
        .filter(|t| t.done_at.is_none() && !t.paused && b.on_calendar(t) && t.due.as_ref().is_some_and(|d| d.date < *before))
        .collect();
    b.by_due(&mut overdue);
    Agenda { overdue, days: due_between(b, from, &from.plus(days - 1)) }
}
