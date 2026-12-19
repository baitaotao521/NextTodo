//! The due dates repeating tasks move on to, as `fixtures/repeat.json` has them; the web app checks
//! the same cases.

use nexttodo_core::model::{Date, Due, DueAt, Repeat, Time};
use serde::Deserialize;

#[derive(Deserialize)]
struct Case {
    name: String,
    repeat: Repeat,
    due: Date,
    today: Date,
    /// `null` when that was the last time: past `until`, the year 9999, or the lunar calendar's table.
    next: Option<Date>,
    /// A start date, and where it moves with the due date.
    #[serde(default)]
    start: Option<Date>,
    #[serde(default)]
    next_start: Option<Date>,
    /// The times of the due date and the start, should they have one.
    #[serde(default)]
    time: Option<Time>,
    #[serde(default)]
    start_time: Option<Time>,
}

#[derive(Deserialize)]
struct Resume {
    name: String,
    repeat: Repeat,
    due: Date,
    today: Date,
    /// `null` when the due date stays as it is.
    resumed: Option<Date>,
}

#[test]
fn takes_up_paused_tasks_as_the_fixtures_say() {
    let cases: Vec<Resume> = serde_json::from_str(include_str!("../../../fixtures/resume.json")).unwrap();
    for c in cases {
        assert_eq!(c.repeat.resumed(&c.due, &c.today), c.resumed, "{}", c.name);
    }
}

#[test]
fn repeats_as_the_fixtures_say() {
    let cases: Vec<Case> = serde_json::from_str(include_str!("../../../fixtures/repeat.json")).unwrap();
    for c in cases {
        assert_eq!(c.repeat.next(&c.due, &c.today), c.next, "{}", c.name);
        if let (Some(start), Some(next)) = (&c.start, &c.next) {
            let at = c.time.clone().map(|time| DueAt { time, remind_before: vec![] });
            let due = Due { date: c.due.clone(), at, remind_on: vec![], repeat: Some(c.repeat.clone()), from: None };
            assert_eq!(Some(due.next_start(start, c.start_time.as_ref(), next)), c.next_start, "{}", c.name);
        }
    }
}
