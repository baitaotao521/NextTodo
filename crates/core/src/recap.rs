//! What was done over some days and what is overdue of them (docs/ui/recap.md), as `recap` in
//! apps/web/src/domain/recap.ts has it: the fixtures in fixtures/board.json check both.

use std::collections::HashMap;

use crate::board::Board;
use crate::calendar::ending_record;
use crate::model::{Date, FolderId, Show, Task};

/// A task done over the days: `count` times, the last on `last`.
pub struct Recapped<'a> {
    pub task: &'a Task,
    pub count: usize,
    pub last: Date,
}

pub struct Recap<'a> {
    /// By folder, in the order of the folders, then by the day last done.
    pub done: Vec<Recapped<'a>>,
    /// Open, due over the days and past due now, by when.
    pub overdue: Vec<&'a Task>,
}

/// What the user did of the tasks `keep` lets through from `from` to `to`, both in: those not repeating by the
/// day `day_of` puts the time they were done on, those repeating by the times done; not those given up.
pub fn recap<'a>(b: &Board<'a>, from: &Date, to: &Date, day_of: impl Fn(i64) -> Date, keep: impl Fn(&Task) -> bool) -> Recap<'a> {
    let within = |d: &Date| (from..=to).contains(&d);
    let kept = |t: &Task| b.mine(t) && b.shows(t.folder_id, Show::Tree) && keep(t);
    let mut days: HashMap<_, (&'a Task, Vec<Date>)> = HashMap::new();
    for r in b.completions().iter().filter(|r| !r.deleted && within(&r.done)) {
        if let Some(t) = b.task(r.task_id).filter(|t| kept(t)) {
            days.entry(t.id).or_insert((t, Vec::new())).1.push(r.done.clone());
        }
    }
    // Done for good: by its record when it repeated, which is there already.
    for t in b.tasks().filter(|t| !t.dropped && kept(t)) {
        if let Some(d) = t.done_at.map(&day_of).filter(within)
            && ending_record(b, t).is_none()
        {
            days.entry(t.id).or_insert((t, Vec::new())).1.push(d);
        }
    }
    let mut order: Vec<&'a Task> = days.values().map(|(t, _)| *t).collect();
    b.sort(&mut order);
    let rank: HashMap<_, usize> = order.iter().enumerate().map(|(i, t)| (t.id, i)).collect();
    let mut folders: HashMap<Option<FolderId>, usize> = HashMap::new();
    for t in &order {
        let n = folders.len();
        folders.entry(t.folder_id).or_insert(n);
    }
    let mut done: Vec<Recapped> = days
        .into_values()
        .map(|(task, list)| Recapped { task, count: list.len(), last: list.into_iter().max().expect("done once at least") })
        .collect();
    done.sort_by_cached_key(|d| (folders[&d.task.folder_id], d.last.clone(), rank[&d.task.id]));
    let now = b.now();
    let past = |t: &Task| {
        t.due.as_ref().is_some_and(|d| {
            d.date < now.today || (d.date == now.today && d.at.as_ref().zip(now.time.as_ref()).is_some_and(|(at, time)| at.time <= *time))
        })
    };
    let mut overdue: Vec<&'a Task> = b
        .tasks()
        .filter(|t| t.done_at.is_none() && !t.paused && t.due.as_ref().is_some_and(|d| within(&d.date)) && past(t) && kept(t))
        .collect();
    b.by_due(&mut overdue);
    Recap { done, overdue }
}
