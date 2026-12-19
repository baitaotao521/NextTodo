//! When a task is due, and its reminders: by the due date, the start of its span, when it can be done
//! from, or a time of their own.

use crate::tr;

use super::{Date, Repeat, TaskId, Time};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// When a task is due: a date, optionally with a time, its reminders, how it repeats, and where its span
/// starts.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(try_from = "DueFields", into = "DueFields")]
#[ts(export, as = "DueFields")]
pub struct Due {
    pub date: Date,
    pub at: Option<DueAt>,
    /// Reminders on the due date or days before it, at a time of day (docs/design/dates.md#提醒). Sorted,
    /// none twice.
    pub remind_on: Vec<RemindOn>,
    pub repeat: Option<Repeat>,
    /// The start of its span (docs/design/dates.md#时段), which it ends: earlier, at a time just when it
    /// is. Not the task's `start`, which is when it can be done from.
    pub from: Option<DueFrom>,
}

/// The start of a task's span and the reminders by it, kept in its due date: there is none without one.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DueFrom {
    pub date: Date,
    pub at: Option<DueAt>,
    pub remind_on: Vec<RemindOn>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DueAt {
    pub time: Time,
    /// Reminders so many minutes before the due time, 0 at it. Sorted, none twice.
    pub remind_before: Vec<u32>,
}

pub const MAX_REMIND_BEFORE: u32 = 30 * 24 * 60;
pub const MAX_REMIND_DAYS: u32 = 30;
/// Only against misuse: the app sets no limit.
pub const MAX_REMINDERS: usize = 100;

/// A reminder so many minutes before the due time, as JSON has it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct RemindBefore {
    pub before: u32,
}

/// A reminder on the due date, `days` 0, or so many days before it, at `time`.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct RemindOn {
    pub days: u32,
    pub time: Time,
}

/// A reminder of either kind, as JSON has it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(untagged)]
#[ts(export)]
pub enum Remind {
    Before(RemindBefore),
    On(RemindOn),
}

/// A reminder at a time of its own, ringing once (docs/design/dates.md#提醒), by the clock of the device.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct RemindAt {
    pub date: Date,
    pub time: Time,
}

/// Reminders by when a task can be done from, `time` its time of day: checked, none twice, those on a
/// day before those so long before, each the first to come first. Not all by when they come, as that
/// moves with its time, a field of its own: moving it would change them too, and undoing it what was set
/// since (docs/design/history.md).
pub fn start_reminders(time: Option<&Time>, reminders: Vec<Remind>) -> Result<Vec<Remind>, String> {
    let (at, mut on) = timing(time.cloned(), reminders, || tr!("提前多久的提醒需要具体的可做时间"))?;
    on.sort_by(|a, b| b.days.cmp(&a.days).then_with(|| a.time.cmp(&b.time)));
    let before = at.into_iter().flat_map(|at| at.remind_before.into_iter().rev()).map(|before| Remind::Before(RemindBefore { before }));
    Ok(on.into_iter().map(Remind::On).chain(before).collect())
}

/// The user's latest handling of a task's reminder at `at` elsewhere too (docs/design/dates.md#提醒): seen, or
/// put off `until` then; in milliseconds since 1970-01-01.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ReminderHandle {
    pub task: TaskId,
    pub at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub until: Option<i64>,
}

/// The reminders a task gets as it is given a due date, the start of a span, or a time it can be done
/// from (docs/design/dates.md#提醒): by one at a time those so many minutes before, by one on a date alone
/// those by the day. Sorted, none twice. Those by when it can be done from keep the old name, `start`,
/// as the task's field does.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(try_from = "DefaultRemindersFields")]
#[ts(export)]
pub struct DefaultReminders {
    timed: Vec<RemindBefore>,
    dated: Vec<RemindOn>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    #[ts(optional, as = "Option<Vec<RemindBefore>>")]
    timed_from: Vec<RemindBefore>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    #[ts(optional, as = "Option<Vec<RemindOn>>")]
    dated_from: Vec<RemindOn>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    #[ts(optional, as = "Option<Vec<RemindBefore>>")]
    timed_start: Vec<RemindBefore>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    #[ts(optional, as = "Option<Vec<RemindOn>>")]
    dated_start: Vec<RemindOn>,
}

/// One row of the default reminders: by a due date, the start of a span, or when it can be done from.
pub struct DefaultRow<T> {
    pub due: Vec<T>,
    pub from: Vec<T>,
    pub start: Vec<T>,
}

impl<T> Default for DefaultRow<T> {
    fn default() -> Self {
        DefaultRow { due: Vec::new(), from: Vec::new(), start: Vec::new() }
    }
}

impl<T> DefaultRow<T> {
    pub fn is_empty(&self) -> bool {
        self.due.is_empty() && self.from.is_empty() && self.start.is_empty()
    }
}

impl DefaultReminders {
    pub fn new(timed: DefaultRow<RemindBefore>, dated: DefaultRow<RemindOn>) -> Result<Self, String> {
        DefaultRemindersFields {
            timed: timed.due,
            dated: dated.due,
            timed_from: timed.from,
            dated_from: dated.from,
            timed_start: timed.start,
            dated_start: dated.start,
        }
        .try_into()
    }

    pub fn timed(&self) -> &[RemindBefore] {
        &self.timed
    }

    pub fn dated(&self) -> &[RemindOn] {
        &self.dated
    }

    pub fn timed_from(&self) -> &[RemindBefore] {
        &self.timed_from
    }

    pub fn dated_from(&self) -> &[RemindOn] {
        &self.dated_from
    }

    pub fn timed_start(&self) -> &[RemindBefore] {
        &self.timed_start
    }

    pub fn dated_start(&self) -> &[RemindOn] {
        &self.dated_start
    }

    /// Those for a due date at a time, or else for one on a date alone.
    pub fn for_due(&self, timed: bool) -> Vec<Remind> {
        both(&self.timed, &self.dated, timed)
    }

    /// Those for the start of a span at a time, or else for one on a date alone.
    pub fn for_from(&self, timed: bool) -> Vec<Remind> {
        both(&self.timed_from, &self.dated_from, timed)
    }

    /// Those for when a task can be done from, at a time, or else on a date alone.
    pub fn for_start(&self, timed: bool) -> Vec<Remind> {
        both(&self.timed_start, &self.dated_start, timed)
    }
}

/// Those of `timed` or of `dated`, the first to come first, as the app lists them.
fn both(timed: &[RemindBefore], dated: &[RemindOn], at_time: bool) -> Vec<Remind> {
    if at_time {
        return timed.iter().rev().cloned().map(Remind::Before).collect();
    }
    let mut on = dated.to_vec();
    on.sort_by(|a, b| b.days.cmp(&a.days).then_with(|| a.time.cmp(&b.time)));
    on.into_iter().map(Remind::On).collect()
}

#[derive(Deserialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
struct DefaultRemindersFields {
    timed: Vec<RemindBefore>,
    dated: Vec<RemindOn>,
    #[serde(default)]
    timed_from: Vec<RemindBefore>,
    #[serde(default)]
    dated_from: Vec<RemindOn>,
    #[serde(default)]
    timed_start: Vec<RemindBefore>,
    #[serde(default)]
    dated_start: Vec<RemindOn>,
}

impl TryFrom<DefaultRemindersFields> for DefaultReminders {
    type Error = String;

    fn try_from(f: DefaultRemindersFields) -> Result<Self, String> {
        let before = |mut b: Vec<RemindBefore>| {
            b.sort_by_key(|r| r.before);
            b.dedup();
            b
        };
        let on = |mut o: Vec<RemindOn>| {
            o.sort();
            o.dedup();
            o
        };
        let d = DefaultReminders {
            timed: before(f.timed),
            dated: on(f.dated),
            timed_from: before(f.timed_from),
            dated_from: on(f.dated_from),
            timed_start: before(f.timed_start),
            dated_start: on(f.dated_start),
        };
        let (timed, dated) = ([&d.timed, &d.timed_from, &d.timed_start], [&d.dated, &d.dated_from, &d.dated_start]);
        if timed.iter().copied().flatten().any(|r| r.before > MAX_REMIND_BEFORE)
            || dated.iter().copied().flatten().any(|r| r.days > MAX_REMIND_DAYS)
        {
            return Err(tr!("提醒最多提前 30 天"));
        }
        // Each row of the settings: a task may have its due date, its span's start and when it can be done
        // from all at a time, or all not.
        if timed.iter().map(|r| r.len()).sum::<usize>() > MAX_REMINDERS || dated.iter().map(|r| r.len()).sum::<usize>() > MAX_REMINDERS {
            return Err(tr!("提醒最多 {{MAX_REMINDERS}} 个", MAX_REMINDERS = MAX_REMINDERS));
        }
        Ok(d)
    }
}

/// The reminders by a due date, or by a start, that it was `was` and is `now`: at a time (`true`), on a
/// date alone, or not there (docs/design/dates.md#提醒). Given one, it gets the defaults for it, `given`;
/// going from a time to none or back, those that were the defaults for how it was become those for how
/// it is, and any others stay, but those some time before when the time goes. None when it goes. The
/// defaults are left out when with the task's `others` reminders, of the other kinds, they would be too
/// many.
pub fn follow(
    reminders: &[Remind],
    was: Option<bool>,
    now: Option<bool>,
    given: impl Fn(bool) -> Vec<Remind>,
    others: usize,
) -> Vec<Remind> {
    let Some(now) = now else { return Vec::new() };
    let fresh = Some(given(now)).filter(|d| d.len() + others <= MAX_REMINDERS);
    match was {
        None => fresh.unwrap_or_default(),
        Some(was) if was == now => reminders.to_vec(),
        Some(was) => {
            let defaults = given(was);
            match fresh {
                Some(fresh) if defaults.len() == reminders.len() && reminders.iter().all(|r| defaults.contains(r)) => fresh,
                _ => reminders.iter().filter(|r| now || matches!(r, Remind::On(_))).cloned().collect(),
            }
        }
    }
}

/// How `Due` looks in JSON.
#[derive(Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(rename = "DueFields")]
pub struct DueFields {
    date: Date,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    time: Option<Time>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(optional, as = "Option<Vec<Remind>>")]
    reminders: Vec<Remind>,
    /// One reminder so many minutes before, as versions before several reminders wrote it: in older
    /// changes, drive commits and apps. Read, never written.
    #[serde(default, skip_serializing)]
    #[ts(skip)]
    remind_before: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    repeat: Option<Repeat>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    from: Option<DueFromFields>,
}

/// The start of a task's span and the reminders by it as JSON has them, `due.from` (docs/design/dates.md#时段).
#[derive(Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct DueFromFields {
    date: Date,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    time: Option<Time>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(optional, as = "Option<Vec<Remind>>")]
    reminders: Vec<Remind>,
}

/// The time of day and the reminders of a due date, or of what else they go by: checked, sorted, none
/// twice. `untimed` says reminders some time before need a time of day.
fn timing(time: Option<Time>, reminders: Vec<Remind>, untimed: fn() -> String) -> Result<(Option<DueAt>, Vec<RemindOn>), String> {
    let (mut before, mut on) = (Vec::new(), Vec::new());
    for r in reminders {
        match r {
            Remind::Before(RemindBefore { before: m }) if m > MAX_REMIND_BEFORE => return Err(tr!("提醒最多提前 30 天")),
            Remind::On(RemindOn { days, .. }) if days > MAX_REMIND_DAYS => return Err(tr!("提醒最多提前 30 天")),
            Remind::Before(RemindBefore { before: m }) => before.push(m),
            Remind::On(o) => on.push(o),
        }
    }
    before.sort_unstable();
    before.dedup();
    on.sort();
    on.dedup();
    if before.len() + on.len() > MAX_REMINDERS {
        return Err(tr!("提醒最多 {{MAX_REMINDERS}} 个", MAX_REMINDERS = MAX_REMINDERS));
    }
    let at = match time {
        Some(time) => Some(DueAt { time, remind_before: before }),
        None if before.is_empty() => None,
        None => return Err(untimed()),
    };
    Ok((at, on))
}

/// The reminders of a due date at `at` with `on`, the first to come first.
fn in_order(at: Option<&DueAt>, on: &[RemindOn]) -> Vec<Remind> {
    let minutes = |t: &Time| {
        let (h, m) = t.as_str().split_once(':').expect("HH:MM");
        i64::from(h.parse::<u16>().expect("hours")) * 60 + i64::from(m.parse::<u16>().expect("minutes"))
    };
    // Minutes from the start of the due date.
    let mut all: Vec<(i64, Remind)> = at
        .iter()
        .flat_map(|at| at.remind_before.iter().map(|&m| (minutes(&at.time) - i64::from(m), Remind::Before(RemindBefore { before: m }))))
        .chain(on.iter().map(|o| (minutes(&o.time) - i64::from(o.days) * 1440, Remind::On(o.clone()))))
        .collect();
    all.sort_by_key(|(at, _)| *at);
    all.into_iter().map(|(_, r)| r).collect()
}

impl DueFrom {
    pub fn new(date: Date, time: Option<Time>, reminders: Vec<Remind>) -> Result<DueFrom, String> {
        let (at, remind_on) = timing(time, reminders, || tr!("提前多久的提醒需要具体的开始时间"))?;
        Ok(DueFrom { date, at, remind_on })
    }

    pub fn time(&self) -> Option<&Time> {
        self.at.as_ref().map(|at| &at.time)
    }

    /// The reminders, the first to come first.
    pub fn reminders(&self) -> Vec<Remind> {
        in_order(self.at.as_ref(), &self.remind_on)
    }
}

impl Due {
    pub fn new(
        date: Date,
        time: Option<Time>,
        reminders: Vec<Remind>,
        repeat: Option<Repeat>,
        from: Option<DueFrom>,
    ) -> Result<Due, String> {
        // Before the reminders, as editing says which is wrong (tools::write::edit_fields).
        if let Some(m) = repeat.as_ref().and_then(|r| r.misfit(&date)) {
            return Err(m.to_string());
        }
        let (at, remind_on) = timing(time, reminders, || tr!("提前多久的提醒需要具体的截止时间"))?;
        let due = Due { date, at, remind_on, repeat, from };
        due.check_span()?;
        Ok(due)
    }

    /// Whether its span, if any, starts before it, both at a time or both on a date alone
    /// (docs/design/dates.md#时段).
    pub fn check_span(&self) -> Result<(), String> {
        let Some(from) = &self.from else { return Ok(()) };
        match (from.time(), self.time()) {
            (Some(_), None) | (None, Some(_)) => Err(tr!("开始和截止要么都有几点，要么都只有日期")),
            (start, end) if (&from.date, start) < (&self.date, end) => Ok(()),
            _ => Err(tr!("开始要早于截止")),
        }
    }

    pub fn time(&self) -> Option<&Time> {
        self.at.as_ref().map(|at| &at.time)
    }

    /// The day this time is in its repeat: the one it was moved from this time only, else its own.
    pub fn usual(&self) -> &Date {
        self.repeat.as_ref().and_then(|r| r.moved_from.as_ref()).unwrap_or(&self.date)
    }

    /// Where `start`, at `start_time`, goes as this is due `next` time: kept as far before it as before
    /// the day this time is in its repeat, or, when after that time once this time was moved, as far
    /// before its due date, which it is not after.
    pub fn next_start(&self, start: &Date, start_time: Option<&Time>, next: &Date) -> Date {
        let usual = self.usual();
        let by_usual = start < usual || start == usual && start_time.zip(self.at.as_ref()).is_none_or(|(s, at)| *s <= at.time);
        start.shifted(if by_usual { usual } else { &self.date }, next)
    }

    /// Due `next` time, no longer moved.
    pub fn moved_on(&mut self, next: Date) {
        self.move_to(next);
        if let Some(r) = &mut self.repeat {
            r.moved_from = None;
        }
    }

    /// Due on `date`, its span starting as long before it.
    pub fn move_to(&mut self, date: Date) {
        if let Some(from) = &mut self.from {
            from.date = from.date.shifted(&self.date, &date);
        }
        self.date = date;
    }

    /// The reminders, the first to come first.
    pub fn reminders(&self) -> Vec<Remind> {
        in_order(self.at.as_ref(), &self.remind_on)
    }

    /// The reminders by the start of its span.
    pub fn from_reminders(&self) -> Vec<Remind> {
        self.from.as_ref().map_or_else(Vec::new, DueFrom::reminders)
    }
}

/// A due date some days after the task's prerequisites are all done (docs/design/dates.md#前置完成后的截止):
/// the time of day and the reminders a due date has, without the date, which comes once they are.
/// Never repeating.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(try_from = "DueAfterFields", into = "DueAfterFields")]
#[ts(export, as = "DueAfterFields")]
pub struct DueAfter {
    /// After the day they are all done, 0 for that day.
    pub days: u16,
    pub at: Option<DueAt>,
    pub remind_on: Vec<RemindOn>,
}

pub const MAX_DUE_AFTER_DAYS: u16 = 365;

/// How `DueAfter` looks in JSON.
#[derive(Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(rename = "DueAfterFields")]
pub struct DueAfterFields {
    days: u16,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    time: Option<Time>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(optional, as = "Option<Vec<Remind>>")]
    reminders: Vec<Remind>,
}

impl DueAfter {
    pub fn new(days: u16, time: Option<Time>, reminders: Vec<Remind>) -> Result<DueAfter, String> {
        if days > MAX_DUE_AFTER_DAYS {
            return Err(tr!("前置完成后最多 {{MAX_DUE_AFTER_DAYS}} 天", MAX_DUE_AFTER_DAYS = MAX_DUE_AFTER_DAYS));
        }
        let (at, remind_on) = timing(time, reminders, || tr!("提前多久的提醒需要具体的截止时间"))?;
        Ok(DueAfter { days, at, remind_on })
    }

    /// The due date it gives counting from `from`.
    pub fn due(&self, from: &Date) -> Due {
        Due { date: from.plus(u32::from(self.days)), at: self.at.clone(), remind_on: self.remind_on.clone(), repeat: None, from: None }
    }

    pub fn reminders(&self) -> Vec<Remind> {
        in_order(self.at.as_ref(), &self.remind_on)
    }
}

impl TryFrom<DueAfterFields> for DueAfter {
    type Error = String;

    fn try_from(f: DueAfterFields) -> Result<Self, String> {
        DueAfter::new(f.days, f.time, f.reminders)
    }
}

impl From<DueAfter> for DueAfterFields {
    fn from(w: DueAfter) -> Self {
        let reminders = w.reminders();
        DueAfterFields { days: w.days, time: w.at.map(|at| at.time), reminders }
    }
}

impl TryFrom<DueFields> for Due {
    type Error = String;

    fn try_from(f: DueFields) -> Result<Self, String> {
        let old = f.remind_before.map(|before| Remind::Before(RemindBefore { before }));
        let from = f.from.map(|f| DueFrom::new(f.date, f.time, f.reminders)).transpose()?;
        Due::new(f.date, f.time, f.reminders.into_iter().chain(old).collect(), f.repeat, from)
    }
}

impl From<Due> for DueFields {
    fn from(d: Due) -> Self {
        let (reminders, from_reminders) = (d.reminders(), d.from_reminders());
        let from = d.from.map(|f| DueFromFields { date: f.date, time: f.at.map(|at| at.time), reminders: from_reminders });
        DueFields { date: d.date, time: d.at.map(|at| at.time), reminders, remind_before: None, repeat: d.repeat, from }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{from_value, json, to_value};

    #[test]
    fn due_round_trips_and_rejects_reminder_without_time() {
        let due = json!({ "date": "2026-11-02", "time": "18:00", "reminders": [{ "before": 60 }] });
        assert_eq!(to_value(from_value::<Due>(due.clone()).unwrap()).unwrap(), due);
        assert_eq!(to_value(from_value::<Due>(json!({ "date": "2026-11-20" })).unwrap()).unwrap(), json!({ "date": "2026-11-20" }));
        // The first to come first, each once; by the day on a date alone too.
        let several = json!({ "date": "2026-11-08", "time": "09:00", "reminders": [
            { "before": 0 }, { "days": 0, "time": "08:00" }, { "before": 1440 }, { "days": 1, "time": "20:00" }, { "before": 0 }
        ] });
        let sorted = [
            json!({ "before": 1440 }),
            json!({ "days": 1, "time": "20:00" }),
            json!({ "days": 0, "time": "08:00" }),
            json!({ "before": 0 }),
        ];
        assert_eq!(to_value(from_value::<Due>(several).unwrap()).unwrap()["reminders"], json!(sorted));
        let by_day = json!({ "date": "2026-11-08", "reminders": [{ "days": 1, "time": "20:00" }] });
        assert_eq!(to_value(from_value::<Due>(by_day.clone()).unwrap()).unwrap(), by_day);
        // As versions before several reminders wrote it.
        let old = from_value::<Due>(json!({ "date": "2026-11-02", "time": "18:00", "remind_before": 60 })).unwrap();
        assert_eq!(to_value(old).unwrap(), due);
        for bad in [
            json!({ "date": "2026-11-20", "reminders": [{ "before": 0 }] }),
            json!({ "date": "2026-11-20", "remind_before": 0 }),
            json!({ "date": "2026-11-20", "time": "08:00", "reminders": [{ "before": 50000 }] }),
            json!({ "date": "2026-11-20", "reminders": [{ "days": 31, "time": "08:00" }] }),
            json!({ "date": "2026-11-20", "reminders": [{ "days": 1 }] }),
            json!({ "date": "2026-11-20", "reminders": [{ "days": 1, "time": "8:00" }] }),
            json!({ "date": "2026-11-20", "reminders": (0..101).map(|d| json!({ "days": d % 31, "time": format!("{:02}:00", d / 31) })).collect::<Vec<_>>() }),
        ] {
            assert!(from_value::<Due>(bad.clone()).is_err(), "{bad}");
        }
        assert!(from_value::<Due>(json!({ "date": "2026-11-20", "when": "soon" })).is_err());
        let repeating = json!({ "date": "2026-11-20", "repeat": { "every": 2, "unit": "week", "from": "done" } });
        assert_eq!(to_value(from_value::<Due>(repeating.clone()).unwrap()).unwrap(), repeating);
        let days = json!({ "date": "2026-11-20", "repeat": { "every": 1, "unit": "week", "from": "due", "days": [5, 1, 3] } });
        assert_eq!(to_value(from_value::<Due>(days).unwrap()).unwrap()["repeat"]["days"], json!([1, 3, 5]));
        let monthdays = json!({ "date": "2026-11-20", "repeat": { "every": 1, "unit": "month", "from": "due", "days": [31, 1, 15] } });
        assert_eq!(to_value(from_value::<Due>(monthdays).unwrap()).unwrap()["repeat"]["days"], json!([1, 15, 31]));
        for bad in [
            json!({ "every": 0, "unit": "day", "from": "due" }),
            json!({ "every": 366, "unit": "day", "from": "due" }),
            json!({ "every": 1, "unit": "year", "from": "due" }),
            json!({ "every": 1, "unit": "week", "from": "due", "days": [] }),
            json!({ "every": 1, "unit": "week", "from": "due", "days": [0, 1] }),
            json!({ "every": 1, "unit": "week", "from": "due", "days": [8] }),
            json!({ "every": 1, "unit": "day", "from": "due", "days": [1] }),
            json!({ "every": 1, "unit": "month", "from": "due", "days": [0] }),
            json!({ "every": 1, "unit": "month", "from": "due", "days": [32] }),
        ] {
            assert!(from_value::<Due>(json!({ "date": "2026-11-20", "repeat": bad })).is_err(), "{bad}");
        }
    }
}
