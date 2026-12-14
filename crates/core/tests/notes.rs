//! What a reminder shows of a task's description, as `fixtures/notes.json` has it: the web app says the
//! same.

use nexttodo_core::reminders::note_of;
use serde::Deserialize;

#[derive(Deserialize)]
struct Case {
    name: String,
    description: String,
    note: Option<String>,
}

#[test]
fn a_reminder_shows_the_first_line_of_the_description_with_words_on_it_without_its_markdown_marks() {
    let cases: Vec<Case> = serde_json::from_str(include_str!("../../../fixtures/notes.json")).unwrap();
    for c in cases {
        assert_eq!(note_of(&c.description), c.note, "{}", c.name);
    }
}
