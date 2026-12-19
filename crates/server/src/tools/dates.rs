//! Dates, reminders and repeats as tools and models write them, made into a task's (docs/design/dates.md).

use nexttodo_core::board::Now;
use nexttodo_core::holidays::Region;
use nexttodo_core::model::{
    Date, DefaultReminders, Due, DueAfter, DueFrom, Every, Misfit, Monthdays, Period, Remind, RemindAt, RemindBefore, RemindOn, Repeat,
    RepeatFrom, Time, follow,
};
use nexttodo_core::tr;

use super::args::{DueAfterText, DueText, FromText, Monthly, PeriodText, RemindText, RepeatText, WhenText};
use crate::error::ApiError;
use crate::mutate;

/// The date and time `w` stands for `now`, of a task repeating `monthly` if it is; `field` is where it
/// was given.
pub(crate) fn when(w: WhenText, now: &Now, monthly: Option<Monthly>, field: &str) -> Result<(Date, Option<Time>), ApiError> {
    Ok((w.date(now, monthly).map_err(|m| ApiError::invalid(m, Some(field.into())))?, w.time))
}

/// A due date as `d` gives it `now`, and where its span starts, if it has one: each a date and maybe a time.
pub(crate) struct DueWhen {
    pub date: Date,
    pub time: Option<Time>,
    pub from: Option<(Date, Option<Time>)>,
}

/// The due date `d` stands for `now`, as `when` reads it, with its span.
pub(crate) fn when_due(d: DueText, now: &Now, monthly: Option<Monthly>) -> Result<DueWhen, ApiError> {
    let (date, time) = when(d.due, now, monthly, "due")?;
    let from = match d.from {
        None => None,
        Some(FromText::SameDay(time)) => Some((date.clone(), Some(time))),
        Some(FromText::On(w)) => Some(when(w, now, None, "due")?),
    };
    Ok(DueWhen { date, time, from })
}

/// The days of every lunar month a repeat goes on, if that is what it does.
pub(super) fn lunar_days(every: Every, period: Period) -> Option<Monthdays> {
    match period {
        Period::LunarMonth(days) if every.get() == 1 => Some(days),
        _ => None,
    }
}

/// The due date `due` gives with reminders by it, `remind`, and by the start of its span, `by_from`.
pub(super) fn due(
    due: Option<DueWhen>,
    remind: Vec<Remind>,
    by_from: Vec<Remind>,
    repeat: Option<Repeat>,
) -> Result<Option<Due>, ApiError> {
    let Some(DueWhen { date, time, from }) = due else {
        return match repeat {
            _ if !remind.is_empty() => Err(ApiError::invalid(tr!("设置提醒需要截止时间"), Some("remind".into()))),
            _ if !by_from.is_empty() => Err(no_span()),
            None => Ok(None),
            Some(_) => Err(no_due_to_repeat()),
        };
    };
    let from = match from {
        Some((date, time)) => {
            let by_from = on_days(by_from, time.is_some());
            Some(DueFrom::new(date, time, by_from).map_err(|m| ApiError::invalid(m, Some("remind".into())))?)
        }
        None if by_from.is_empty() => None,
        None => return Err(no_span()),
    };
    let remind = on_days(remind, time.is_some());
    Due::new(date, time, remind, repeat, from).map(Some).map_err(|m| ApiError::invalid(m, Some("due".into())))
}

pub(super) fn no_span() -> ApiError {
    ApiError::invalid(tr!("按时段的开始算的提醒（from …）需要时段，时段写在截止里，如 2026-12-21 14:00-15:00"), Some("remind".into()))
}

fn no_due_to_repeat() -> ApiError {
    ApiError::invalid(tr!("设置重复需要截止时间"), Some("repeat".into()))
}

/// When the day is all there is, as long before as whole days, which is how models and people say a
/// reminder for a date (`1d`), at 09:00 so many days before, as the app's custom reminder has it.
pub(super) fn on_days(remind: Vec<Remind>, timed: bool) -> Vec<Remind> {
    if timed {
        return remind;
    }
    let nine = || Time::try_from("09:00".to_owned()).expect("a time of day");
    remind
        .into_iter()
        .map(|r| match r {
            Remind::Before(RemindBefore { before }) if before % 1440 == 0 => Remind::On(RemindOn { days: before / 1440, time: nine() }),
            r => r,
        })
        .collect()
}

/// A repeat as a tool or a model gives it.
pub(crate) struct RepeatGiven {
    pub rule: Option<RepeatText>,
    pub from: Option<RepeatFrom>,
    pub until: Option<Date>,
    /// The account's, for 每个法定工作日.
    pub region: Region,
}

/// A new task's due date as a plan gives it: a date, or some days after its prerequisites are done.
pub(crate) fn new_due(
    due_text: Option<DueText>,
    after: Option<DueAfterText>,
    remind: Vec<Remind>,
    by_from: Vec<Remind>,
    repeat_given: RepeatGiven,
    start: Option<&Date>,
    now: &Now,
) -> Result<(Option<Due>, Option<DueAfter>), ApiError> {
    if due_text.is_none() && !by_from.is_empty() {
        return Err(no_span());
    }
    let said = due_text.as_ref().and_then(|d| d.due.lunar_day());
    let days = repeat_given.rule.and_then(|r| match r.period {
        PeriodText::Is(period) => lunar_days(r.every, period),
        PeriodText::LunarDueDay | PeriodText::LegalWorkdays => None,
    });
    let monthly = days.map(|days| Monthly { days, start });
    let due_at = due_text.map(|d| when_due(d, now, monthly)).transpose()?;
    let repeat = repeat(repeat_given, due_at.as_ref().map(|d| (&d.date, said)))?;
    match (due_at, after) {
        (due_at, None) => Ok((due(due_at, remind, by_from, repeat)?, None)),
        (Some(_), Some(_)) => Err(mutate::both_due()),
        (None, Some(_)) if repeat.is_some() => Err(repeating_after()),
        (None, Some(a)) => Ok((None, Some(due_after(a.days, a.time, remind)?))),
    }
}

/// The reminders a new task gets with none written, by `defaults` (docs/design/dates.md#提醒): for its due
/// date, the start of its span and when it can be done from, each at a time (`true`) or on a date alone,
/// if it has them; none of a kind that with the others would be too many.
pub(crate) fn defaults_for(defaults: Option<&DefaultReminders>, due: Option<bool>, from: Option<bool>, start: Option<bool>) -> RemindText {
    let Some(d) = defaults else { return RemindText::default() };
    let all = [due.map(|timed| d.for_due(timed)), from.map(|timed| d.for_from(timed)), start.map(|timed| d.for_start(timed))];
    let count = |i: usize| all.iter().enumerate().filter(|(j, _)| *j != i).map(|(_, r)| r.as_ref().map_or(0, Vec::len)).sum();
    RemindText {
        due: follow(&[], None, due, |timed| d.for_due(timed), count(0)),
        from: follow(&[], None, from, |timed| d.for_from(timed), count(1)),
        start: follow(&[], None, start, |timed| d.for_start(timed), count(2)),
        at: Vec::new(),
    }
}

/// The reminders by when it can be done from and at times of their own given, for a task that can be done
/// from `start`, at its time if any, as a change keeps them: the times as `now` has them.
pub(crate) fn others(
    by_start: Vec<Remind>,
    at: Vec<WhenText>,
    start: Option<(&Date, Option<&Time>)>,
    now: &Now,
) -> Result<(Vec<Remind>, Vec<RemindAt>), ApiError> {
    let at = at
        .into_iter()
        .map(|w| {
            let (date, time) = when(w, now, None, "remind")?;
            Ok(RemindAt { date, time: time.expect("read with its time") })
        })
        .collect::<Result<Vec<_>, ApiError>>()?;
    let by_start = match start {
        Some((_, time)) => nexttodo_core::model::start_reminders(time, on_days(by_start, time.is_some()))
            .map_err(|m| ApiError::invalid(m, Some("remind".into())))?,
        None if by_start.is_empty() => by_start,
        None => return Err(ApiError::invalid(tr!("按可做时间算的提醒（start …）需要可做时间"), Some("remind".into()))),
    };
    Ok((by_start, mutate::at_times(&at)))
}

pub(super) fn due_after(days: u16, time: Option<Time>, remind: Vec<Remind>) -> Result<DueAfter, ApiError> {
    let remind = on_days(remind, time.is_some());
    DueAfter::new(days, time, remind).map_err(|m| ApiError::invalid(m, Some("due_after".into())))
}

pub(super) fn repeating_after() -> ApiError {
    ApiError::invalid(tr!("前置完成后几天内的截止不能重复：重复须从一个具体的截止日期往后推算"), Some("repeat".into()))
}

/// The repeat given, from the due date and on and on unless said, of a task due on `due`, a date and
/// the day of the lunar month it was given as, if it was: 三十 in a month of 29 days is still 三十.
pub(super) fn repeat(given: RepeatGiven, due: Option<(&Date, Option<u32>)>) -> Result<Option<Repeat>, ApiError> {
    let RepeatGiven { rule, from, until, region } = given;
    let r = match (rule, from, &until) {
        (None, Some(_), _) => return Err(ApiError::invalid(tr!("repeat_from 只能与 repeat 一起指定"), Some("repeat_from".into()))),
        (None, _, Some(_)) => return Err(ApiError::invalid(tr!("repeat_until 只能与 repeat 一起指定"), Some("repeat_until".into()))),
        (None, None, None) => return Ok(None),
        (Some(r), ..) => r,
    };
    let period = match r.period {
        PeriodText::Is(period) => period,
        PeriodText::LegalWorkdays => Period::LegalWorkdays(region),
        PeriodText::LunarDueDay => {
            let (date, said) = due.ok_or_else(no_due_to_repeat)?;
            let off = || ApiError::invalid(Misfit::OffTable.to_string(), Some("repeat".into()));
            let day = match said {
                Some(day) => day,
                None => date.lunar().ok_or_else(off)?.day,
            };
            Period::LunarMonth(Monthdays::lunar(vec![u8::try_from(day).expect("1–30")]).expect("a day of a lunar month"))
        }
    };
    Ok(Some(Repeat { every: r.every, period, from: from.unwrap_or(RepeatFrom::Due), until, moved_from: None }))
}
