//! How the reminders by a due date or a start follow it as it is given, timed, untimed or removed, as
//! `fixtures/follow-reminders.json` has it: the web app does the same.

use nexttodo_core::model::{Remind, follow};
use serde::Deserialize;

#[derive(Deserialize)]
struct Case {
    why: String,
    was: Option<bool>,
    now: Option<bool>,
    reminders: Vec<Remind>,
    #[serde(default)]
    defaults: Option<Defaults>,
    #[serde(default)]
    others: usize,
    expect: Vec<Remind>,
}

#[derive(Deserialize)]
struct Defaults {
    timed: Vec<Remind>,
    dated: Vec<Remind>,
}

#[test]
fn reminders_follow_their_due_date_or_start() {
    let cases: Vec<Case> = serde_json::from_str(include_str!("../../../fixtures/follow-reminders.json")).unwrap();
    let usual = || Defaults {
        timed: serde_json::from_str(r#"[{"before": 15}]"#).unwrap(),
        dated: serde_json::from_str(r#"[{"days": 0, "time": "09:00"}]"#).unwrap(),
    };
    for c in cases {
        let d = c.defaults.unwrap_or_else(usual);
        let given = |timed: bool| if timed { d.timed.clone() } else { d.dated.clone() };
        assert_eq!(follow(&c.reminders, c.was, c.now, given, c.others), c.expect, "{}", c.why);
    }
}
