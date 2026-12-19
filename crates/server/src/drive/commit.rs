//! A commit as it is kept in the drive: `<generation>/log/<number>.json` (docs/local/drive.md#网盘里的文件).

use nexttodo_core::model::{
    BuiltIn, Change, Effect, Enabled, EnabledKind, FileId, FileSize, FolderId, MediaType, MutationId, NoteText, PluginId,
};
use nexttodo_core::ops::Op;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

use crate::ai::settings::Synced;

/// How this version of the app writes commits, and the newest it reads: one more each time what an
/// older version would not read changes, the operations and what they did included
/// (docs/local.md#格式版本). Every format before it is still read. 2: a repeat may end or go by the lunar
/// calendar, a folder has a colour and an icon, and each time a repeating task is done is recorded. 3:
/// several reminders. 4: a time of a repeating task done again keeps a record of each. 5: a folder's
/// colour may be one of the user's own, and there are more presets. 6: an AI job has the asking device's
/// default reminders, and a task may be due some days after its prerequisites are done. 7: a task may be
/// given up. 8: a tidying may suggest a folder's colour and icon. 9: a repeat may be every statutory
/// working day. 10: a task may be reminded by its start and at times of its own.
/// 11: completion times and dates can be edited, and AI can suggest a completion date.
/// 12: an organizing job may have a calendar date and time, and the settings that go with the account
/// and AI settings are synced.
/// 13: a tidying may be applied as it comes, and its suggestions may set a task's start; the accent
/// may be gray, tasks' marks may go without their folder's colour, the AI settings synced say which API
/// they take, and the account keeps quick instructions for tidying.
/// 14: a tidying sees the tasks in the folders inside, and may move one back up, into the root too;
/// tasks have tags; the devices with the privacy lock on are on a list.
/// 15: the settings that go with the account say where new tasks go.
/// 16: and which folders are not in “接下来”.
/// 17: a tag's style may count down to its tasks' due dates.
/// 18: a tag's style may put it in a group.
/// 19: a device may be on the list without the privacy lock on.
/// 20: the settings that go with the account may keep a chain's finished tasks in place.
/// 21: the default reminders may go by the start too.
/// 22: an attachment may have a file other than its first, saved back from a computer; every app and
/// browser is on the list of devices, saying which it is and whether a phone or a computer; some
/// switches of the settings are built-in plugins, turned on by device; a folder may have a description.
/// 23: a device may have a note; a folder may sort its tasks otherwise than by hand, the root by the
/// settings that go with the account; a repeating task may be paused; how a reminder was handled goes
/// to the user's other devices; a completion may be deleted and restored, and the latest one undone; a
/// plugin may be let into some folders alone, mark days in the calendar, and have a theme with a sound.
/// 24: a due date may have the start of a span, `from`, and the default reminders those by it.
pub(crate) const FORMAT: i64 = 24;

#[derive(Debug, Serialize, Deserialize)]
pub(crate) struct Commit {
    /// Tells this commit from another written at the same number: whose it is when the answer to
    /// writing it was lost.
    pub id: Uuid,
    pub format: i64,
    pub items: Vec<Item>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Item {
    Mutation(Made),
    Note(Note),
    /// None as they are cleared.
    AiSettings(Option<Synced>),
    Purge(Vec<Cleared>),
}

impl Item {
    /// The files it gives attachments and plugins' packages, which go into the drive before it.
    pub(crate) fn attached(&self) -> impl Iterator<Item = FileId> + '_ {
        let effects = match self {
            Item::Mutation(m) => m.effects.as_slice(),
            Item::Note(_) | Item::AiSettings(_) | Item::Purge(_) => &[],
        };
        effects.iter().flat_map(|e| match e {
            Effect::Attachment(Change::Created(a)) => vec![a.file],
            Effect::Attachment(Change::Updated { before, after }) if after.file != before.file => vec![after.file],
            Effect::Plugin(Change::Created(p)) => p.files().map(|(f, _)| f).collect(),
            Effect::Plugin(Change::Updated { before, after }) => {
                after.files().map(|(f, _)| f).filter(|&f| !before.files().any(|(b, _)| b == f)).collect()
            }
            _ => Vec::new(),
        })
    }
}

/// A file cleared, as it was recorded: every device keeps the same record of it, and so knows not to
/// use its id again (docs/local/drive.md#附件).
#[derive(Debug, Serialize, Deserialize)]
pub(crate) struct Cleared {
    pub id: FileId,
    #[serde(rename = "type")]
    pub media_type: MediaType,
    pub size: FileSize,
    pub created_at: i64,
    pub unused_at: i64,
}

/// A mutation as it was made: what it did, not to be done again.
#[derive(Debug, Serialize, Deserialize)]
pub(crate) struct Made {
    pub id: MutationId,
    /// When, on the device that made it.
    pub at: i64,
    /// The API token's name, for one made with one.
    pub via: Option<String>,
    /// The plugin that made it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plugin: Option<PluginId>,
    pub ops: Vec<Op>,
    pub effects: Vec<Effect>,
    /// What it did to the switches built-in plugins are now, made by a version before them: the settings
    /// it changed kept them (`older_switches`).
    #[serde(skip)]
    pub older: Vec<(BuiltIn, Enabled)>,
}

/// The first format whose changes to the settings leave out the switches that built-in plugins are now.
pub(crate) const PLUGINS: i64 = 22;

/// What a change made before format `PLUGINS` did to those switches, from its `effects` as written: the
/// lunar days and the days off turned on or off, and counting down, for every task or by a tag, turned on;
/// as migration 059 has them (docs/design/plugins.md#内置插件).
pub(crate) fn older_switches(effects: &[Value]) -> Vec<(BuiltIn, Enabled)> {
    let all = Enabled::Kind(EnabledKind::All);
    let counting =
        |p: &Value| p["countdown"] == true || p["tag_styles"].as_array().is_some_and(|s| s.iter().any(|t| t["countdown"] == true));
    let mut switches = Vec::new();
    for e in effects.iter().filter(|e| e["kind"] == "prefs") {
        let (before, after) = (&e["before"], &e["after"]);
        for (b, key) in [(BuiltIn::Lunar, "lunar"), (BuiltIn::Holidays, "holidays")] {
            if before.get(key) != after.get(key) {
                switches.push((b, if after[key] == false { Enabled::OFF } else { all.clone() }));
            }
        }
        if counting(after) && !counting(before) {
            switches.push((BuiltIn::Countdown, all.clone()));
        }
    }
    switches
}

/// A note for AI organizing, put in place of the one for its folder (docs/ai.md#说明).
#[derive(Debug, Serialize, Deserialize)]
pub(crate) struct Note {
    pub folder_id: Option<FolderId>,
    pub text: NoteText,
    pub at: i64,
}

/// Just the id and format, read first: items of a newer format may not parse.
#[derive(Deserialize)]
pub(crate) struct Head {
    pub id: Uuid,
    pub format: i64,
}

pub(crate) fn path(generation: &str, number: i64) -> String {
    format!("{generation}/log/{number}.json")
}

/// Where file `id` is kept.
pub(crate) fn file_path(generation: &str, id: FileId) -> String {
    format!("{generation}/files/{id}")
}
