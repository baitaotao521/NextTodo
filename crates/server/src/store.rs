//! Reading and writing entities. Lookups by id find whatever has it; who can see it is for the caller
//! to decide, by its owner and the folder it is in (docs/design/sharing.md). Lists are those of a user.

use std::collections::{HashMap, HashSet};

use nexttodo_core::board::Snapshot;
use nexttodo_core::holidays::Region;
use nexttodo_core::model::{
    AiJob, AiJobId, Attachment, AttachmentId, BuiltIn, Change, Completion, Completions, DataKey, Date, Dependency, Device, DeviceId,
    DeviceName, Due, DueFrom, Enabled, Every, FileId, FileSize, Folder, FolderId, Holder, Language, MediaType, Monthdays, NoteText, Period,
    Person, Plugin, PluginBadge, PluginData, PluginFolder, PluginId, PluginMark, Prefs, Release, Remind, ReminderHandle, Repeat,
    RepeatFrom, RepeatUnit, Role, Share, SortKey, Tag, Task, TaskId, Time, Weekdays,
};
use rusqlite::{Connection, OptionalExtension, Params, Row, params};
use serde::{Deserialize, Serialize};

const FOLDER_COLUMNS: &str =
    "id, parent_id, name, sort_key, created_at, updated_at, color, icon, description, sort_by, plugin, access, show";
const JOB_COLUMNS: &str =
    "id, folder_id, kind, text, local_time, state, error, suggestions, created_at, updated_at, reminders, day, time, apply, to_tidy, chat";
/// Attachments, with what their files are.
const ATTACHMENTS: &str =
    "SELECT a.id, a.task_id, a.job_id, a.name, f.type, f.size, a.created_at, a.file_id FROM attachments a JOIN files f ON f.id = a.file_id";
macro_rules! task_columns {
    () => {
        "id, number, folder_id, title, description, done_at, due_date, due_time, reminders, sort_key, created_at, updated_at, created_via, updated_via, repeat_every, repeat_unit, repeat_from, repeat_days, completion_count, last_completed, repeat_monthdays, start_date, created_by, updated_by, start_time, repeat_until, repeat_lunar, due_after, unlocked_on, dropped, repeat_legal, start_reminders, remind_at, repeat_moved_from, tags, repeat_region, paused, due_from_date, due_from_time, due_from_reminders"
    };
}
const TASK_COLUMNS: &str = task_columns!();
/// A task's columns and its assignees, from `tasks`.
const TASK_SELECT: &str = concat!(
    task_columns!(),
    ", (SELECT json_group_array(user_id) FROM (SELECT user_id FROM assignees WHERE task_id = tasks.id ORDER BY user_id)) AS assignees"
);

/// Folder ids in the subtree rooted at `?1`, including the root.
const SUBTREE: &str = "WITH RECURSIVE sub(id, depth) AS (
    SELECT ?1, 0 UNION ALL SELECT f.id, sub.depth + 1 FROM folders f JOIN sub ON f.parent_id = sub.id)";

/// The folders shared with user `?1` and everything in them.
const SHARED: &str = "WITH RECURSIVE shared(id) AS (
    SELECT folder_id FROM members WHERE user_id = ?1 UNION ALL SELECT f.id FROM folders f JOIN shared ON f.parent_id = shared.id)";

fn folder_row(r: &Row) -> rusqlite::Result<Folder> {
    Ok(Folder {
        id: r.get(0)?,
        parent_id: r.get(1)?,
        name: r.get(2)?,
        sort_key: r.get(3)?,
        color: r.get(6)?,
        icon: r.get(7)?,
        description: r.get(8)?,
        sort_by: r.get(9)?,
        created_at: r.get(4)?,
        updated_at: r.get(5)?,
        plugin: match (r.get(10)?, r.get(11)?) {
            (Some(id), Some(access)) => {
                let show: Option<String> = r.get(12)?;
                Some(PluginFolder { id, access, show: show.map(|s| json(12, &s)).transpose()? })
            }
            _ => None,
        },
    })
}

fn task_row(r: &Row) -> rusqlite::Result<Task> {
    let date: Option<Date> = r.get(6)?;
    let time: Option<Time> = r.get(7)?;
    let reminders: Option<String> = r.get(8)?;
    let reminders: Vec<Remind> = match reminders {
        Some(json) => serde_json::from_str(&json)
            .map_err(|e| rusqlite::Error::FromSqlConversionFailure(8, rusqlite::types::Type::Text, Box::new(e)))?,
        None => Vec::new(),
    };
    // Set together or not at all, as the table checks.
    let repeat = match (r.get(14)?, r.get(15)?, r.get(16)?) {
        (Some(every), Some(unit), Some(from)) => {
            let period = match unit {
                RepeatUnit::Day => Period::Day,
                RepeatUnit::Week if r.get(30)? => Period::LegalWorkdays(r.get::<_, Option<Region>>(35)?.unwrap_or(Region::CHINA)),
                RepeatUnit::Week => Period::Week(r.get(17)?),
                RepeatUnit::Month if r.get(26)? => Period::LunarMonth(r.get(20)?),
                RepeatUnit::Month => Period::Month(r.get(20)?),
            };
            Some(Repeat { every, period, from, until: r.get(25)?, moved_from: r.get(33)? })
        }
        _ => None,
    };
    let completions = match (r.get(18)?, r.get(19)?) {
        (Some(count), Some(last)) => Some(Completions { count, last }),
        _ => None,
    };
    let from = match r.get::<_, Option<Date>>(37)? {
        Some(d) => Some(
            DueFrom::new(d, r.get(38)?, json_list(r, 39)?)
                .map_err(|e| rusqlite::Error::FromSqlConversionFailure(39, rusqlite::types::Type::Text, e.into()))?,
        ),
        None => None,
    };
    let due_after: Option<String> = r.get(27)?;
    let assignees: String = r.get("assignees")?;
    Ok(Task {
        id: r.get(0)?,
        number: r.get(1)?,
        folder_id: r.get(2)?,
        title: r.get(3)?,
        description: r.get(4)?,
        done_at: r.get(5)?,
        dropped: r.get(29)?,
        paused: r.get(36)?,
        start: r.get(21)?,
        start_time: r.get(24)?,
        due_after: due_after
            .map(|w| serde_json::from_str(&w))
            .transpose()
            .map_err(|e| rusqlite::Error::FromSqlConversionFailure(27, rusqlite::types::Type::Text, Box::new(e)))?,
        unlocked_on: r.get(28)?,
        start_reminders: json_list(r, 31)?,
        remind_at: json_list(r, 32)?,
        tags: json_list(r, 34)?,
        due: date
            .map(|date| Due::new(date, time, reminders, repeat, from))
            .transpose()
            .map_err(|e| rusqlite::Error::FromSqlConversionFailure(8, rusqlite::types::Type::Text, e.into()))?,
        completions,
        sort_key: r.get(9)?,
        assignees: serde_json::from_str(&assignees)
            .map_err(|e| rusqlite::Error::FromSqlConversionFailure(33, rusqlite::types::Type::Text, Box::new(e)))?,
        created_at: r.get(10)?,
        updated_at: r.get(11)?,
        created_by: r.get(22)?,
        updated_by: r.get(23)?,
        created_via: r.get(12)?,
        updated_via: r.get(13)?,
    })
}

/// A list kept as JSON in column `i`, none when empty.
fn json_list<T: serde::de::DeserializeOwned>(r: &Row, i: usize) -> rusqlite::Result<Vec<T>> {
    let json: Option<String> = r.get(i)?;
    json.map_or(Ok(Vec::new()), |j| {
        serde_json::from_str(&j).map_err(|e| rusqlite::Error::FromSqlConversionFailure(i, rusqlite::types::Type::Text, Box::new(e)))
    })
}

/// A list as JSON for a column, none when empty.
fn json<T: serde::de::DeserializeOwned>(i: usize, s: &str) -> rusqlite::Result<T> {
    serde_json::from_str(s).map_err(|e| rusqlite::Error::FromSqlConversionFailure(i, rusqlite::types::Type::Text, Box::new(e)))
}

fn json_column<T: serde::Serialize>(list: &[T]) -> Option<String> {
    (!list.is_empty()).then(|| serde_json::to_string(list).expect("a list serializes"))
}

fn job_row(r: &Row) -> rusqlite::Result<AiJob> {
    let suggestions: Option<String> = r.get(7)?;
    let reminders: Option<String> = r.get(10)?;
    Ok(AiJob {
        id: r.get(0)?,
        folder_id: r.get(1)?,
        kind: r.get(2)?,
        text: r.get(3)?,
        local_time: r.get(4)?,
        day: r.get(11)?,
        time: r.get(12)?,
        apply: r.get(13)?,
        to_tidy: r.get(14)?,
        chat: r.get(15)?,
        state: r.get(5)?,
        error: r.get(6)?,
        suggestions: suggestions
            .map(|s| serde_json::from_str(&s))
            .transpose()
            .map_err(|e| rusqlite::Error::FromSqlConversionFailure(7, rusqlite::types::Type::Text, Box::new(e)))?,
        reminders: reminders
            .map(|s| serde_json::from_str(&s))
            .transpose()
            .map_err(|e| rusqlite::Error::FromSqlConversionFailure(10, rusqlite::types::Type::Text, Box::new(e)))?,
        created_at: r.get(8)?,
        updated_at: r.get(9)?,
    })
}

fn suggestions(j: &AiJob) -> Option<String> {
    j.suggestions.as_ref().map(|s| serde_json::to_string(s).expect("suggestions serialize"))
}

fn reminders(j: &AiJob) -> Option<String> {
    j.reminders.as_ref().map(|r| serde_json::to_string(r).expect("reminders serialize"))
}

fn dep_row(r: &Row) -> rusqlite::Result<Dependency> {
    Ok(Dependency { before: r.get(0)?, after: r.get(1)?, created_at: r.get(2)? })
}

fn completion_row(r: &Row) -> rusqlite::Result<Completion> {
    Ok(Completion { task_id: r.get(0)?, due: r.get(1)?, done: r.get(2)?, again: r.get(3)?, deleted: r.get(4)? })
}

fn attachment_row(r: &Row) -> rusqlite::Result<Attachment> {
    // One of the two, as the table checks.
    let holder = match r.get::<_, Option<TaskId>>(1)? {
        Some(t) => Holder::Task(t),
        None => Holder::Job(r.get(2)?),
    };
    Ok(Attachment {
        id: r.get(0)?,
        holder,
        name: r.get(3)?,
        media_type: r.get(4)?,
        size: r.get(5)?,
        created_at: r.get(6)?,
        file: r.get(7)?,
    })
}

fn holder_columns(h: Holder) -> (Option<TaskId>, Option<AiJobId>) {
    match h {
        Holder::Task(t) => (Some(t), None),
        Holder::Job(j) => (None, Some(j)),
    }
}

fn all<T>(c: &Connection, sql: &str, p: impl Params, f: fn(&Row) -> rusqlite::Result<T>) -> rusqlite::Result<Vec<T>> {
    c.prepare_cached(sql)?.query_map(p, f)?.collect()
}

/// The due date's columns: date, time, reminders as JSON, and the repeat's every, unit, from, days of the week,
/// days of the month, last day, whether it goes by the lunar calendar and whether by statutory working days.
type DueColumns<'a> = (
    Option<&'a Date>,
    Option<&'a Time>,
    Option<String>,
    Option<Every>,
    Option<RepeatUnit>,
    Option<RepeatFrom>,
    Option<Weekdays>,
    Option<Monthdays>,
    Option<&'a Date>,
    bool,
    Option<Region>,
    Option<&'a Date>,
);

fn due_columns(due: &Option<Due>) -> DueColumns<'_> {
    let Some(d) = due else { return (None, None, None, None, None, None, None, None, None, false, None, None) };
    let at = d.at.as_ref();
    let r = d.repeat.as_ref();
    let (days, monthdays) = match r.map(|r| r.period) {
        Some(Period::Week(days)) => (days, None),
        Some(Period::LegalWorkdays(_)) => (Some(Weekdays::WORKDAYS), None),
        Some(Period::Month(days)) => (None, days),
        Some(Period::LunarMonth(days)) => (None, Some(days)),
        _ => (None, None),
    };
    let (every, unit, from) = (r.map(|r| r.every), r.map(|r| r.period.unit()), r.map(|r| r.from));
    let until = r.and_then(|r| r.until.as_ref());
    let lunar = r.is_some_and(|r| matches!(r.period, Period::LunarMonth(_)));
    let legal = r.and_then(|r| match r.period {
        Period::LegalWorkdays(region) => Some(region),
        _ => None,
    });
    let reminders = d.reminders();
    let reminders = (!reminders.is_empty()).then(|| serde_json::to_string(&reminders).expect("reminders are JSON"));
    let moved_from = r.and_then(|r| r.moved_from.as_ref());
    (Some(&d.date), at.map(|at| &at.time), reminders, every, unit, from, days, monthdays, until, lunar, legal, moved_from)
}

/// The columns of the start of a due date's span: its date, time and reminders.
fn from_columns(due: &Option<Due>) -> (Option<&Date>, Option<&Time>, Option<String>) {
    let Some(f) = due.as_ref().and_then(|d| d.from.as_ref()) else { return (None, None, None) };
    let reminders = f.reminders();
    (Some(&f.date), f.time(), (!reminders.is_empty()).then(|| serde_json::to_string(&reminders).expect("reminders are JSON")))
}

/// A folder and its owner.
pub fn load_folder(c: &Connection, id: FolderId) -> rusqlite::Result<Option<(Folder, String)>> {
    c.query_row(&format!("SELECT {FOLDER_COLUMNS}, owner_id FROM folders WHERE id = ?1"), [id], |r| Ok((folder_row(r)?, r.get(13)?)))
        .optional()
}

/// As `Folder::named_among`, and the index `folders_name` (migration 078).
const NAMED_AMONG: &str = "CASE WHEN access = 'hidden' OR instr(show, '\"tree\"') = 0 THEN plugin ELSE '' END";

/// Whether another folder next to `f` already has its name.
pub fn folder_name_taken(c: &Connection, owner: &str, f: &Folder) -> rusqlite::Result<bool> {
    c.query_row(
        &format!(
            "SELECT EXISTS (SELECT 1 FROM folders WHERE owner_id = ?1 AND parent_id IS ?2 AND name = ?3 AND id <> ?4
             AND {NAMED_AMONG} = ?5)"
        ),
        params![owner, f.parent_id, f.name, f.id, f.named_among()],
        |r| r.get(0),
    )
}

/// The names of `owner`'s folders at the root.
pub fn root_folder_names(c: &Connection, owner: &str) -> rusqlite::Result<HashSet<(String, String)>> {
    c.prepare(&format!("SELECT {NAMED_AMONG}, name FROM folders WHERE owner_id = ?1 AND parent_id IS NULL"))?
        .query_map([owner], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect()
}

/// Whether `owner` has a plugin's hidden folder (docs/design/plugins/folders.md).
pub fn has_hidden_folders(c: &Connection, owner: &str) -> rusqlite::Result<bool> {
    c.query_row("SELECT EXISTS (SELECT 1 FROM folders WHERE owner_id = ?1 AND access = 'hidden')", [owner], |r| r.get(0))
}

/// The plugin's fenced folder `id` is, or is in: view-only, hidden, or not in the folder tree, at the root
/// (docs/design/plugins/folders.md).
pub fn plugin_area(c: &Connection, id: FolderId) -> rusqlite::Result<Option<PluginFolder>> {
    c.query_row(
        "WITH RECURSIVE up(id, parent_id, plugin, access, show) AS (
             SELECT id, parent_id, plugin, access, show FROM folders WHERE id = ?1
             UNION ALL SELECT f.id, f.parent_id, f.plugin, f.access, f.show FROM folders f JOIN up ON f.id = up.parent_id)
         SELECT plugin, access, show FROM up
         WHERE parent_id IS NULL
           AND (access IN ('view', 'hidden') OR (access = 'edit' AND instr(show, '\"tree\"') = 0))",
        [id],
        |r| {
            let show: Option<String> = r.get(2)?;
            Ok(PluginFolder { id: r.get(0)?, access: r.get(1)?, show: show.map(|s| json(2, &s)).transpose()? })
        },
    )
    .optional()
}

/// The folders plugin `plugin` made its own among `owner`'s.
pub fn plugin_folders(c: &Connection, owner: &str, plugin: &PluginId) -> rusqlite::Result<Vec<FolderId>> {
    c.prepare("SELECT id FROM folders WHERE owner_id = ?1 AND plugin = ?2 ORDER BY id")?
        .query_map(params![owner, plugin], |r| r.get(0))?
        .collect()
}

pub fn folder_id_taken(c: &Connection, id: FolderId) -> rusqlite::Result<bool> {
    c.query_row("SELECT EXISTS (SELECT 1 FROM folders WHERE id = ?1)", [id], |r| r.get(0))
}

pub fn insert_folder(c: &Connection, owner: &str, f: &Folder) -> rusqlite::Result<()> {
    // Its owner's, as is everything in it: one shared with others too.
    c.execute(
        "INSERT INTO folders (owner_id, id, parent_id, name, sort_key, created_at, updated_at, color, icon, description, sort_by, plugin, access, show)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
        params![
            owner,
            f.id,
            f.parent_id,
            f.name,
            f.sort_key,
            f.created_at,
            f.updated_at,
            f.color,
            f.icon,
            f.description,
            f.sort_by,
            f.plugin.as_ref().map(|p| &p.id),
            f.plugin.as_ref().map(|p| p.access),
            shown_in(f)
        ],
    )?;
    Ok(())
}

/// Where what is in folder `f` shows, as kept: everywhere when null.
fn shown_in(f: &Folder) -> Option<String> {
    f.plugin.as_ref()?.show.as_ref().map(|s| serde_json::to_string(s).expect("plain data"))
}

pub fn update_folder(c: &Connection, f: &Folder) -> rusqlite::Result<()> {
    c.execute(
        "UPDATE folders SET parent_id = ?2, name = ?3, sort_key = ?4, updated_at = ?5, color = ?6, icon = ?7, description = ?8, sort_by = ?9,
             plugin = ?10, access = ?11, show = ?12
         WHERE id = ?1",
        params![
            f.id,
            f.parent_id,
            f.name,
            f.sort_key,
            f.updated_at,
            f.color,
            f.icon,
            f.description,
            f.sort_by,
            f.plugin.as_ref().map(|p| &p.id),
            f.plugin.as_ref().map(|p| p.access),
            shown_in(f)
        ],
    )?;
    Ok(())
}

/// Deletes the folder; its tasks, with their dependencies and completion records, go with it (foreign
/// key cascade).
pub fn delete_folder(c: &Connection, id: FolderId) -> rusqlite::Result<()> {
    c.execute("DELETE FROM folders WHERE id = ?1", [id])?;
    Ok(())
}

/// Folders in the subtree rooted at `id`, the deepest first.
pub fn subtree_folders(c: &Connection, id: FolderId) -> rusqlite::Result<Vec<Folder>> {
    all(
        c,
        &format!(
            "{SUBTREE} SELECT f.id, f.parent_id, f.name, f.sort_key, f.created_at, f.updated_at, f.color, f.icon, f.description, f.sort_by,
                 f.plugin, f.access, f.show
             FROM folders f JOIN sub ON f.id = sub.id ORDER BY sub.depth DESC"
        ),
        [id],
        folder_row,
    )
}

pub fn subtree_tasks(c: &Connection, id: FolderId) -> rusqlite::Result<Vec<Task>> {
    all(c, &format!("{SUBTREE} SELECT {TASK_SELECT} FROM tasks WHERE folder_id IN (SELECT id FROM sub)"), [id], task_row)
}

pub fn subtree_dependencies(c: &Connection, id: FolderId) -> rusqlite::Result<Vec<Dependency>> {
    all(
        c,
        &format!(
            "{SUBTREE}, t AS (SELECT id FROM tasks WHERE folder_id IN (SELECT id FROM sub))
             SELECT before_id, after_id, created_at FROM dependencies WHERE before_id IN t OR after_id IN t"
        ),
        [id],
        dep_row,
    )
}

/// Gives everything in the subtree rooted at `id` to `owner`: the folders, and the dependencies
/// between the tasks there. The tasks go one by one, as their numbers change.
pub fn give_subtree(c: &Connection, id: FolderId, owner: &str) -> rusqlite::Result<()> {
    c.execute(&format!("{SUBTREE} UPDATE folders SET owner_id = ?2 WHERE id IN (SELECT id FROM sub)"), params![id, owner])?;
    c.execute(
        &format!(
            "{SUBTREE}, t AS (SELECT id FROM tasks WHERE folder_id IN (SELECT id FROM sub))
             UPDATE dependencies SET owner_id = ?2 WHERE before_id IN t AND after_id IN t"
        ),
        params![id, owner],
    )?;
    Ok(())
}

pub fn in_subtree(c: &Connection, root: FolderId, id: FolderId) -> rusqlite::Result<bool> {
    c.query_row(&format!("{SUBTREE} SELECT EXISTS (SELECT 1 FROM sub WHERE id = ?2)"), params![root, id], |r| r.get(0))
}

pub fn last_folder_key(c: &Connection, owner: &str, parent: Option<FolderId>) -> rusqlite::Result<Option<SortKey>> {
    c.query_row("SELECT max(sort_key) FROM folders WHERE owner_id = ?1 AND parent_id IS ?2", params![owner, parent], |r| r.get(0))
}

/// A task and its owner.
pub fn load_task(c: &Connection, id: TaskId) -> rusqlite::Result<Option<(Task, String)>> {
    c.query_row(&format!("SELECT {TASK_SELECT}, owner_id FROM tasks WHERE id = ?1"), [id], |r| Ok((task_row(r)?, r.get("owner_id")?)))
        .optional()
}

/// Whether `owner` has another task than `id` numbered `number`.
/// Whether `owner` has given out `number` before and no task of theirs but `id` has it now.
pub fn number_free(c: &Connection, owner: &str, number: i64, id: TaskId) -> rusqlite::Result<bool> {
    c.query_row(
        "SELECT ?2 < next_task_number AND NOT EXISTS (SELECT 1 FROM tasks WHERE owner_id = ?1 AND number = ?2 AND id <> ?3) FROM users WHERE id = ?1",
        params![owner, number, id],
        |r| r.get(0),
    )
}

pub fn task_id_taken(c: &Connection, id: TaskId) -> rusqlite::Result<bool> {
    c.query_row("SELECT EXISTS (SELECT 1 FROM tasks WHERE id = ?1)", [id], |r| r.get(0))
}

pub fn insert_task(c: &Connection, owner: &str, t: &Task) -> rusqlite::Result<()> {
    let (date, time, remind, every, unit, from, days, monthdays, until, lunar, legal, moved_from) = due_columns(&t.due);
    let (from_date, from_time, from_remind) = from_columns(&t.due);
    c.execute(
        &format!(
            "INSERT INTO tasks (owner_id, {TASK_COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27, ?28, ?29, ?30, ?31, ?32, ?33, ?34, ?35, ?36, ?37, ?38, ?39, ?40, ?41)"
        ),
        params![
            owner,
            t.id,
            t.number,
            t.folder_id,
            t.title,
            t.description,
            t.done_at,
            date,
            time,
            remind,
            t.sort_key,
            t.created_at,
            t.updated_at,
            t.created_via,
            t.updated_via,
            every,
            unit,
            from,
            days,
            t.completions.as_ref().map(|c| c.count),
            t.completions.as_ref().map(|c| &c.last),
            monthdays,
            t.start,
            t.created_by,
            t.updated_by,
            t.start_time,
            until,
            lunar,
            due_after(t),
            t.unlocked_on,
            t.dropped,
            legal.is_some(),
            json_column(&t.start_reminders),
            json_column(&t.remind_at),
            moved_from,
            json_column(&t.tags),
            legal.filter(|&r| r != Region::CHINA),
            t.paused,
            from_date,
            from_time,
            from_remind
        ],
    )?;
    set_assignees(c, t)
}

pub fn update_task(c: &Connection, owner: &str, t: &Task) -> rusqlite::Result<()> {
    let (date, time, remind, every, unit, from, days, monthdays, until, lunar, legal, moved_from) = due_columns(&t.due);
    let (from_date, from_time, from_remind) = from_columns(&t.due);
    c.execute(
        "UPDATE tasks SET folder_id = ?2, title = ?3, description = ?4, done_at = ?5, due_date = ?6, due_time = ?7,
         reminders = ?8, sort_key = ?9, updated_at = ?10, updated_via = ?11, repeat_every = ?12, repeat_unit = ?13,
         repeat_from = ?14, repeat_days = ?15, completion_count = ?16, last_completed = ?17, repeat_monthdays = ?18,
         start_date = ?19, updated_by = ?20, owner_id = ?21, number = ?22, start_time = ?23, repeat_until = ?24, repeat_lunar = ?25,
         due_after = ?26, unlocked_on = ?27, dropped = ?28, repeat_legal = ?29, start_reminders = ?30, remind_at = ?31,
         repeat_moved_from = ?32, tags = ?33, repeat_region = ?34, paused = ?35, due_from_date = ?36, due_from_time = ?37,
         due_from_reminders = ?38 WHERE id = ?1",
        params![
            t.id,
            t.folder_id,
            t.title,
            t.description,
            t.done_at,
            date,
            time,
            remind,
            t.sort_key,
            t.updated_at,
            t.updated_via,
            every,
            unit,
            from,
            days,
            t.completions.as_ref().map(|c| c.count),
            t.completions.as_ref().map(|c| &c.last),
            monthdays,
            t.start,
            t.updated_by,
            owner,
            t.number,
            t.start_time,
            until,
            lunar,
            due_after(t),
            t.unlocked_on,
            t.dropped,
            legal.is_some(),
            json_column(&t.start_reminders),
            json_column(&t.remind_at),
            moved_from,
            json_column(&t.tags),
            legal.filter(|&r| r != Region::CHINA),
            t.paused,
            from_date,
            from_time,
            from_remind
        ],
    )?;
    set_assignees(c, t)
}

/// The tasks `user` sees that have tag `tag`, each with its owner.
pub fn tagged_tasks(c: &Connection, user: &str, tag: &Tag) -> rusqlite::Result<Vec<(Task, String)>> {
    all(
        c,
        &format!(
            "{SHARED} SELECT {TASK_SELECT}, owner_id FROM tasks
             WHERE (owner_id = ?1 OR folder_id IN shared) AND EXISTS (SELECT 1 FROM json_each(tasks.tags) WHERE value = ?2) ORDER BY id"
        ),
        params![user, tag],
        |r| Ok((task_row(r)?, r.get("owner_id")?)),
    )
}

fn due_after(t: &Task) -> Option<String> {
    t.due_after.as_ref().map(|a| serde_json::to_string(a).expect("due_after serializes"))
}

fn set_assignees(c: &Connection, t: &Task) -> rusqlite::Result<()> {
    c.execute("DELETE FROM assignees WHERE task_id = ?1", [t.id])?;
    for user in &t.assignees {
        c.execute("INSERT INTO assignees (task_id, user_id) VALUES (?1, ?2)", params![t.id, user])?;
    }
    Ok(())
}

/// Deletes the task; its dependencies and completion records go with it (foreign key cascade).
pub fn delete_task(c: &Connection, id: TaskId) -> rusqlite::Result<()> {
    c.execute("DELETE FROM tasks WHERE id = ?1", [id])?;
    Ok(())
}

pub fn first_task_key(c: &Connection, owner: &str, folder: Option<FolderId>) -> rusqlite::Result<Option<SortKey>> {
    c.query_row("SELECT min(sort_key) FROM tasks WHERE owner_id = ?1 AND folder_id IS ?2", params![owner, folder], |r| r.get(0))
}

pub fn last_task_key(c: &Connection, owner: &str, folder: Option<FolderId>) -> rusqlite::Result<Option<SortKey>> {
    c.query_row("SELECT max(sort_key) FROM tasks WHERE owner_id = ?1 AND folder_id IS ?2", params![owner, folder], |r| r.get(0))
}

pub fn take_task_number(c: &Connection, owner: &str) -> rusqlite::Result<i64> {
    c.query_row("UPDATE users SET next_task_number = next_task_number + 1 WHERE id = ?1 RETURNING next_task_number - 1", [owner], |r| {
        r.get(0)
    })
}

pub fn load_dependency(c: &Connection, before: TaskId, after: TaskId) -> rusqlite::Result<Option<Dependency>> {
    c.query_row(
        "SELECT before_id, after_id, created_at FROM dependencies WHERE before_id = ?1 AND after_id = ?2",
        params![before, after],
        dep_row,
    )
    .optional()
}

pub fn task_dependencies(c: &Connection, id: TaskId) -> rusqlite::Result<Vec<Dependency>> {
    all(c, "SELECT before_id, after_id, created_at FROM dependencies WHERE before_id = ?1 OR after_id = ?1", [id], dep_row)
}

pub fn dependency_edges(c: &Connection, owner: &str) -> rusqlite::Result<Vec<(TaskId, TaskId)>> {
    c.prepare_cached("SELECT before_id, after_id FROM dependencies WHERE owner_id = ?1")?
        .query_map([owner], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect()
}

pub fn insert_dependency(c: &Connection, owner: &str, d: &Dependency) -> rusqlite::Result<()> {
    c.execute(
        "INSERT INTO dependencies (before_id, after_id, owner_id, created_at) VALUES (?1, ?2, ?3, ?4)",
        params![d.before, d.after, owner, d.created_at],
    )?;
    Ok(())
}

pub fn delete_dependency(c: &Connection, d: &Dependency) -> rusqlite::Result<()> {
    c.execute("DELETE FROM dependencies WHERE before_id = ?1 AND after_id = ?2", params![d.before, d.after])?;
    Ok(())
}

/// The record of the time task `task` was due on `due`, done that time for the `again`th time over.
pub fn load_completion(c: &Connection, task: TaskId, due: &Date, again: u32) -> rusqlite::Result<Option<Completion>> {
    c.query_row(
        "SELECT task_id, due_date, done_on, again, deleted FROM completions WHERE task_id = ?1 AND due_date = ?2 AND again = ?3",
        params![task, due, again],
        completion_row,
    )
    .optional()
}

/// The `again` of a new record of the time task `task` was due on `due`: after those it has.
pub fn next_again(c: &Connection, task: TaskId, due: &Date) -> rusqlite::Result<u32> {
    c.query_row("SELECT coalesce(max(again) + 1, 0) FROM completions WHERE task_id = ?1 AND due_date = ?2", params![task, due], |r| {
        r.get(0)
    })
}

/// The record of the latest time task `task` was done, deleted or not: what its `completions` goes by.
pub fn latest_completion(c: &Connection, task: TaskId) -> rusqlite::Result<Option<Completion>> {
    c.query_row(
        "SELECT task_id, due_date, done_on, again, deleted FROM completions WHERE task_id = ?1
         ORDER BY done_on DESC, due_date DESC, again DESC LIMIT 1",
        [task],
        completion_row,
    )
    .optional()
}

pub fn task_completions(c: &Connection, task: TaskId) -> rusqlite::Result<Vec<Completion>> {
    all(
        c,
        "SELECT task_id, due_date, done_on, again, deleted FROM completions WHERE task_id = ?1 ORDER BY due_date, again",
        [task],
        completion_row,
    )
}

/// The records of the tasks in the subtree rooted at `id`.
pub fn subtree_completions(c: &Connection, id: FolderId) -> rusqlite::Result<Vec<Completion>> {
    all(
        c,
        &format!(
            "{SUBTREE} SELECT task_id, due_date, done_on, again, deleted FROM completions
             WHERE task_id IN (SELECT id FROM tasks WHERE folder_id IN (SELECT id FROM sub)) ORDER BY task_id, due_date, again"
        ),
        [id],
        completion_row,
    )
}

pub fn insert_completion(c: &Connection, r: &Completion) -> rusqlite::Result<()> {
    c.execute(
        "INSERT INTO completions (task_id, due_date, again, done_on, deleted) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![r.task_id, r.due, r.again, r.done, r.deleted],
    )?;
    Ok(())
}

pub fn delete_completion(c: &Connection, r: &Completion) -> rusqlite::Result<()> {
    c.execute("DELETE FROM completions WHERE task_id = ?1 AND due_date = ?2 AND again = ?3", params![r.task_id, r.due, r.again])?;
    Ok(())
}

/// The AI jobs in the subtree rooted at `id`, with whose they are.
pub fn subtree_jobs(c: &Connection, id: FolderId) -> rusqlite::Result<Vec<(AiJob, String)>> {
    c.prepare_cached(&format!("{SUBTREE} SELECT {JOB_COLUMNS}, owner_id FROM ai_jobs WHERE folder_id IN (SELECT id FROM sub)"))?
        .query_map([id], |r| Ok((job_row(r)?, r.get("owner_id")?)))?
        .collect()
}

/// The user's notes for AI organizing, by folder, the root's `None` (docs/ai.md#说明); those of folders
/// they no longer see too.
pub fn ai_notes(c: &Connection, user: &str) -> rusqlite::Result<HashMap<Option<FolderId>, NoteText>> {
    c.prepare("SELECT folder_id, text FROM ai_notes WHERE user_id = ?1")?.query_map([user], |r| Ok((r.get(0)?, r.get(1)?)))?.collect()
}

/// Puts `text` in place of the user's note for `folder`; an empty one clears it.
pub fn set_ai_note(c: &Connection, user: &str, folder: Option<FolderId>, text: &NoteText, now: i64) -> rusqlite::Result<()> {
    if text.as_str().is_empty() {
        c.execute("DELETE FROM ai_notes WHERE user_id = ?1 AND folder_id IS ?2", params![user, folder])?;
    } else {
        c.execute(
            "INSERT INTO ai_notes (user_id, folder_id, text, updated_at) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT (user_id, ifnull(folder_id, '')) DO UPDATE SET text = ?3, updated_at = ?4",
            params![user, folder, text, now],
        )?;
    }
    Ok(())
}

pub fn load_job(c: &Connection, owner: &str, id: AiJobId) -> rusqlite::Result<Option<AiJob>> {
    c.query_row(&format!("SELECT {JOB_COLUMNS} FROM ai_jobs WHERE id = ?1 AND owner_id = ?2"), params![id, owner], job_row).optional()
}

pub fn job_id_taken(c: &Connection, id: AiJobId) -> rusqlite::Result<bool> {
    c.query_row("SELECT EXISTS (SELECT 1 FROM ai_jobs WHERE id = ?1)", [id], |r| r.get(0))
}

pub fn insert_job(c: &Connection, owner: &str, j: &AiJob) -> rusqlite::Result<()> {
    c.execute(
        &format!(
            "INSERT INTO ai_jobs (owner_id, {JOB_COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)"
        ),
        params![
            owner,
            j.id,
            j.folder_id,
            j.kind,
            j.text,
            j.local_time,
            j.state,
            j.error,
            suggestions(j),
            j.created_at,
            j.updated_at,
            reminders(j),
            j.day,
            j.time,
            j.apply,
            j.to_tidy,
            j.chat
        ],
    )?;
    Ok(())
}

pub fn update_job(c: &Connection, j: &AiJob) -> rusqlite::Result<()> {
    c.execute(
        "UPDATE ai_jobs SET folder_id = ?2, text = ?3, state = ?4, error = ?5, suggestions = ?6, updated_at = ?7, reminders = ?8, to_tidy = ?9 WHERE id = ?1",
        params![j.id, j.folder_id, j.text, j.state, j.error, suggestions(j), j.updated_at, reminders(j), j.to_tidy],
    )?;
    Ok(())
}

pub fn delete_job(c: &Connection, id: AiJobId) -> rusqlite::Result<()> {
    c.execute("DELETE FROM ai_jobs WHERE id = ?1", [id])?;
    Ok(())
}

const DEVICE_COLUMNS: &str = "id, name, app, kind, pin, alias, note, locked, request";

fn device_row(r: &Row) -> rusqlite::Result<Device> {
    let request: Option<String> = r.get(8)?;
    Ok(Device {
        id: r.get(0)?,
        name: r.get(1)?,
        app: r.get(2)?,
        kind: r.get(3)?,
        pin: r.get(4)?,
        alias: r.get(5)?,
        note: r.get(6)?,
        locked: r.get(7)?,
        request: request
            .map(|j| serde_json::from_str(&j))
            .transpose()
            .map_err(|e| rusqlite::Error::FromSqlConversionFailure(8, rusqlite::types::Type::Text, Box::new(e)))?,
    })
}

pub fn devices(c: &Connection, owner: &str) -> rusqlite::Result<Vec<Device>> {
    all(c, &format!("SELECT {DEVICE_COLUMNS} FROM devices WHERE owner_id = ?1 ORDER BY id"), [owner], device_row)
}

pub fn load_device(c: &Connection, owner: &str, id: DeviceId) -> rusqlite::Result<Option<Device>> {
    c.query_row(&format!("SELECT {DEVICE_COLUMNS} FROM devices WHERE id = ?1 AND owner_id = ?2"), params![id, owner], device_row).optional()
}

pub fn device_id_taken(c: &Connection, id: DeviceId) -> rusqlite::Result<bool> {
    c.query_row("SELECT EXISTS (SELECT 1 FROM devices WHERE id = ?1)", [id], |r| r.get(0))
}

pub fn put_device(c: &Connection, owner: &str, d: &Device) -> rusqlite::Result<()> {
    c.execute(
        &format!(
            "INSERT INTO devices (owner_id, {DEVICE_COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
             ON CONFLICT (id) DO UPDATE SET name = ?3, app = ?4, kind = ?5, pin = ?6, alias = ?7, note = ?8, locked = ?9, request = ?10"
        ),
        params![
            owner,
            d.id,
            d.name,
            d.app,
            d.kind,
            d.pin,
            d.alias,
            d.note,
            d.locked,
            d.request.as_ref().map(|r| serde_json::to_string(r).expect("plain data"))
        ],
    )?;
    Ok(())
}

/// Notes that device `id` is registered through `token`, when that is a session: the name given it
/// goes to the device. Kept on this computer only, as its sessions are, not in a drive.
pub fn link_device(c: &Connection, id: DeviceId, token: &str) -> rusqlite::Result<()> {
    c.execute(
        "UPDATE devices SET session_id = ?2 WHERE id = ?1 AND EXISTS (SELECT 1 FROM tokens WHERE id = ?2 AND kind = 'session')",
        params![id, token],
    )?;
    Ok(())
}

/// The session device `id` was registered through, if any is.
pub fn device_session(c: &Connection, id: DeviceId) -> rusqlite::Result<Option<String>> {
    Ok(c.query_row("SELECT session_id FROM devices WHERE id = ?1", [id], |r| r.get(0)).optional()?.flatten())
}

/// The devices registered through session `session`.
pub fn session_devices(c: &Connection, session: &str) -> rusqlite::Result<Vec<Device>> {
    all(c, &format!("SELECT {DEVICE_COLUMNS} FROM devices WHERE session_id = ?1 ORDER BY id"), [session], device_row)
}

/// Whether user `user` signs in with a password: a local user has none.
pub fn has_password(c: &Connection, user: &str) -> rusqlite::Result<bool> {
    c.query_row("SELECT password_hash != '' FROM users WHERE id = ?1", [user], |r| r.get(0))
}

/// What the user named session `id`, if it is one.
pub fn session_name(c: &Connection, id: &str) -> rusqlite::Result<Option<DeviceName>> {
    Ok(c.query_row("SELECT renamed FROM tokens WHERE id = ?1 AND kind = 'session'", [id], |r| r.get(0)).optional()?.flatten())
}

/// Names session `id` as `name`, or as its device again with none; what it was named before.
pub fn rename_session(c: &Connection, id: &str, name: Option<&DeviceName>) -> rusqlite::Result<Option<DeviceName>> {
    let was = session_name(c, id)?;
    c.execute("UPDATE tokens SET renamed = ?2 WHERE id = ?1", params![id, name])?;
    Ok(was)
}

pub fn delete_device(c: &Connection, id: DeviceId) -> rusqlite::Result<()> {
    c.execute("DELETE FROM devices WHERE id = ?1", [id])?;
    Ok(())
}

fn plugin_row(r: &Row) -> rusqlite::Result<Plugin> {
    let (on, package, scope): (String, Option<String>, Option<String>) = (r.get(1)?, r.get(2)?, r.get(3)?);
    Ok(Plugin {
        id: r.get(0)?,
        on: json(1, &on)?,
        package: package.map(|p| json(2, &p)).transpose()?,
        scope: scope.map(|s| json(3, &s)).transpose()?,
        auto_update: r.get(4)?,
    })
}

/// The user's plugins whose being on is set.
pub fn plugins(c: &Connection, owner: &str) -> rusqlite::Result<Vec<Plugin>> {
    all(c, r#"SELECT id, "on", package, scope, auto_update FROM plugins WHERE owner_id = ?1 ORDER BY id"#, [owner], plugin_row)
}

/// Every user's plugins installed from GitHub, and whose each is.
pub fn github_plugins(c: &Connection) -> rusqlite::Result<Vec<(String, Plugin)>> {
    let plugins =
        all(c, r#"SELECT id, "on", package, scope, auto_update, owner_id FROM plugins WHERE package IS NOT NULL ORDER BY id"#, [], |r| {
            Ok((r.get(5)?, plugin_row(r)?))
        })?;
    Ok(plugins.into_iter().filter(|(_, p): &(String, Plugin)| p.id.github()).collect())
}

pub fn load_plugin(c: &Connection, owner: &str, id: &PluginId) -> rusqlite::Result<Option<Plugin>> {
    c.query_row(
        r#"SELECT id, "on", package, scope, auto_update FROM plugins WHERE owner_id = ?1 AND id = ?2"#,
        params![owner, id],
        plugin_row,
    )
    .optional()
}

/// Turns built-in plugin `b` on where `on` says, unless it is so: the change, if any.
pub fn set_plugin(c: &Connection, owner: &str, b: BuiltIn, on: Enabled) -> rusqlite::Result<Option<Change<Plugin>>> {
    let id = PluginId::from(b);
    let before = load_plugin(c, owner, &id)?;
    let after = Plugin { id, on, package: None, scope: None, auto_update: true };
    if before.as_ref() == Some(&after) {
        return Ok(None);
    }
    put_plugin(c, owner, before.as_ref(), &after, 0)?;
    Ok(Some(match before {
        Some(before) => Change::Updated { before, after },
        None => Change::Created(after),
    }))
}

/// The files of the packages plugin `p` keeps.
fn plugin_files(p: Option<&Plugin>) -> HashSet<FileId> {
    p.into_iter().flat_map(|p| p.files().map(|(f, _)| f)).collect()
}

/// Puts plugin `after` in place of `before`: the files of the packages it keeps are in use, those only
/// `before` kept no longer from `now` on.
pub fn put_plugin(c: &Connection, owner: &str, before: Option<&Plugin>, after: &Plugin, now: i64) -> rusqlite::Result<()> {
    c.execute(
        r#"INSERT INTO plugins (owner_id, id, "on", package, scope, auto_update) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
           ON CONFLICT (owner_id, id) DO UPDATE SET "on" = ?3, package = ?4, scope = ?5, auto_update = ?6"#,
        params![
            owner,
            after.id,
            serde_json::to_string(&after.on).expect("plain data"),
            after.package.as_ref().map(|p| serde_json::to_string(p).expect("plain data")),
            after.scope.as_ref().map(|s| serde_json::to_string(s).expect("plain data")),
            after.auto_update
        ],
    )?;
    let (was, is) = (plugin_files(before), plugin_files(Some(after)));
    for &f in was.difference(&is) {
        unused(c, f, now)?;
    }
    for &f in is.difference(&was) {
        in_use(c, f)?;
    }
    Ok(())
}

/// Deletes plugin `p`: the files of its packages are unused from `now` on.
pub fn delete_plugin(c: &Connection, owner: &str, p: &Plugin, now: i64) -> rusqlite::Result<()> {
    c.execute("DELETE FROM plugins WHERE owner_id = ?1 AND id = ?2", params![owner, p.id])?;
    // What agents asked of it goes too: none of it runs when it comes back.
    c.execute("DELETE FROM plugin_runs WHERE owner_id = ?1 AND plugin_id = ?2", params![owner, p.id])?;
    plugin_files(Some(p)).into_iter().try_for_each(|f| unused(c, f, now))
}

fn plugin_data_row(r: &Row) -> rusqlite::Result<PluginData> {
    let value: String = r.get(2)?;
    let value =
        serde_json::from_str(&value).map_err(|e| rusqlite::Error::FromSqlConversionFailure(2, rusqlite::types::Type::Text, Box::new(e)))?;
    Ok(PluginData { plugin: r.get(0)?, key: r.get(1)?, value })
}

/// What the user's plugins keep, by plugin and key.
pub fn plugin_data(c: &Connection, owner: &str) -> rusqlite::Result<Vec<PluginData>> {
    all(c, "SELECT plugin_id, key, value FROM plugin_data WHERE owner_id = ?1 ORDER BY plugin_id, key", [owner], plugin_data_row)
}

/// What plugin `plugin` keeps, by key.
pub fn data_of(c: &Connection, owner: &str, plugin: &PluginId) -> rusqlite::Result<Vec<PluginData>> {
    all(
        c,
        "SELECT plugin_id, key, value FROM plugin_data WHERE owner_id = ?1 AND plugin_id = ?2 ORDER BY key",
        params![owner, plugin],
        plugin_data_row,
    )
}

/// Whether plugin `plugin` keeps anything, installed or removed with its data kept: data, or hidden
/// folders (docs/design/plugins/folders.md).
pub fn has_plugin_data(c: &Connection, owner: &str, plugin: &PluginId) -> rusqlite::Result<bool> {
    c.query_row(
        "SELECT EXISTS (SELECT 1 FROM plugin_data WHERE owner_id = ?1 AND plugin_id = ?2)
             OR EXISTS (SELECT 1 FROM folders WHERE owner_id = ?1 AND plugin = ?2 AND access = 'hidden')",
        params![owner, plugin],
        |r| r.get(0),
    )
}

/// The plugins that keep anything, as `has_plugin_data`, by ID.
pub fn plugins_keeping(c: &Connection, owner: &str) -> rusqlite::Result<Vec<PluginId>> {
    c.prepare("SELECT plugin_id FROM plugin_data WHERE owner_id = ?1 UNION SELECT plugin FROM folders WHERE owner_id = ?1 AND access = 'hidden' ORDER BY 1")?
        .query_map([owner], |r| r.get(0))?
        .collect()
}

pub fn load_plugin_data(c: &Connection, owner: &str, plugin: &PluginId, key: &DataKey) -> rusqlite::Result<Option<PluginData>> {
    c.query_row(
        "SELECT plugin_id, key, value FROM plugin_data WHERE owner_id = ?1 AND plugin_id = ?2 AND key = ?3",
        params![owner, plugin, key],
        plugin_data_row,
    )
    .optional()
}

/// How much plugin `plugin` keeps under keys other than `key`, as `PluginData::size` counts it.
pub fn data_size(c: &Connection, owner: &str, plugin: &PluginId, key: &DataKey) -> rusqlite::Result<usize> {
    c.query_row(
        "SELECT coalesce(sum(length(CAST(key AS BLOB)) + length(CAST(value AS BLOB))), 0) FROM plugin_data
         WHERE owner_id = ?1 AND plugin_id = ?2 AND key != ?3",
        params![owner, plugin, key],
        |r| r.get::<_, i64>(0).map(|n| usize::try_from(n).expect("a size")),
    )
}

pub fn put_plugin_data(c: &Connection, owner: &str, d: &PluginData) -> rusqlite::Result<()> {
    c.execute(
        "INSERT INTO plugin_data (owner_id, plugin_id, key, value) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (owner_id, plugin_id, key) DO UPDATE SET value = ?4",
        params![owner, d.plugin, d.key, d.text()],
    )?;
    Ok(())
}

pub fn delete_plugin_data(c: &Connection, owner: &str, d: &PluginData) -> rusqlite::Result<()> {
    c.execute("DELETE FROM plugin_data WHERE owner_id = ?1 AND plugin_id = ?2 AND key = ?3", params![owner, d.plugin, d.key])?;
    Ok(())
}

fn plugin_badge_row(r: &Row) -> rusqlite::Result<PluginBadge> {
    Ok(PluginBadge { plugin: r.get(0)?, task: r.get(1)?, text: r.get(2)?, color: r.get(3)?, place: r.get(4)?, rank: r.get(5)? })
}

const BADGES: &str = "SELECT plugin_id, task_id, text, color, place, rank FROM plugin_badges";

/// The user's plugins' badges, on whichever tasks.
pub fn plugin_badges(c: &Connection, owner: &str) -> rusqlite::Result<Vec<PluginBadge>> {
    all(c, &format!("{BADGES} WHERE owner_id = ?1 ORDER BY task_id, plugin_id"), [owner], plugin_badge_row)
}

/// The badges on task `task`, with whose each is.
pub fn task_badges(c: &Connection, task: TaskId) -> rusqlite::Result<Vec<(String, PluginBadge)>> {
    all(
        c,
        "SELECT plugin_id, task_id, text, color, place, rank, owner_id FROM plugin_badges WHERE task_id = ?1 ORDER BY owner_id, plugin_id",
        [task],
        |r| Ok((r.get(6)?, plugin_badge_row(r)?)),
    )
}

/// The badges on the tasks in the subtree rooted at `id`, with whose they are.
pub fn subtree_badges(c: &Connection, id: FolderId) -> rusqlite::Result<Vec<(String, PluginBadge)>> {
    all(
        c,
        &format!(
            "{SUBTREE} SELECT plugin_id, task_id, text, color, place, rank, owner_id FROM plugin_badges
             WHERE task_id IN (SELECT id FROM tasks WHERE folder_id IN (SELECT id FROM sub)) ORDER BY task_id, owner_id, plugin_id"
        ),
        [id],
        |r| Ok((r.get(6)?, plugin_badge_row(r)?)),
    )
}

/// Plugin `plugin`'s badges.
pub fn badges_of(c: &Connection, owner: &str, plugin: &PluginId) -> rusqlite::Result<Vec<PluginBadge>> {
    all(c, &format!("{BADGES} WHERE owner_id = ?1 AND plugin_id = ?2 ORDER BY task_id"), params![owner, plugin], plugin_badge_row)
}

pub fn load_plugin_badge(c: &Connection, owner: &str, plugin: &PluginId, task: TaskId) -> rusqlite::Result<Option<PluginBadge>> {
    c.query_row(
        &format!("{BADGES} WHERE owner_id = ?1 AND plugin_id = ?2 AND task_id = ?3"),
        params![owner, plugin, task],
        plugin_badge_row,
    )
    .optional()
}

pub fn put_plugin_badge(c: &Connection, owner: &str, b: &PluginBadge) -> rusqlite::Result<()> {
    c.execute(
        "INSERT INTO plugin_badges (owner_id, plugin_id, task_id, text, color, place, rank) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT (owner_id, plugin_id, task_id) DO UPDATE SET text = ?4, color = ?5, place = ?6, rank = ?7",
        params![owner, b.plugin, b.task, b.text, b.color, b.place, b.rank],
    )?;
    Ok(())
}

pub fn delete_plugin_badge(c: &Connection, owner: &str, b: &PluginBadge) -> rusqlite::Result<()> {
    c.execute("DELETE FROM plugin_badges WHERE owner_id = ?1 AND plugin_id = ?2 AND task_id = ?3", params![owner, b.plugin, b.task])?;
    Ok(())
}

fn plugin_mark_row(r: &Row) -> rusqlite::Result<PluginMark> {
    Ok(PluginMark { plugin: r.get(0)?, day: r.get(1)?, text: r.get(2)?, color: r.get(3)? })
}

const MARKS: &str = "SELECT plugin_id, day, text, color FROM plugin_marks";

/// The user's plugins' marks.
pub fn plugin_marks(c: &Connection, owner: &str) -> rusqlite::Result<Vec<PluginMark>> {
    all(c, &format!("{MARKS} WHERE owner_id = ?1 ORDER BY day, plugin_id"), [owner], plugin_mark_row)
}

/// Plugin `plugin`'s marks.
pub fn marks_of(c: &Connection, owner: &str, plugin: &PluginId) -> rusqlite::Result<Vec<PluginMark>> {
    all(c, &format!("{MARKS} WHERE owner_id = ?1 AND plugin_id = ?2 ORDER BY day"), params![owner, plugin], plugin_mark_row)
}

/// How many days plugin `plugin` marks.
pub fn count_marks(c: &Connection, owner: &str, plugin: &PluginId) -> rusqlite::Result<usize> {
    c.query_row("SELECT count(*) FROM plugin_marks WHERE owner_id = ?1 AND plugin_id = ?2", params![owner, plugin], |r| r.get::<_, i64>(0))
        .map(|n| n as usize)
}

pub fn load_plugin_mark(c: &Connection, owner: &str, plugin: &PluginId, day: &Date) -> rusqlite::Result<Option<PluginMark>> {
    c.query_row(&format!("{MARKS} WHERE owner_id = ?1 AND plugin_id = ?2 AND day = ?3"), params![owner, plugin, day], plugin_mark_row)
        .optional()
}

pub fn put_plugin_mark(c: &Connection, owner: &str, m: &PluginMark) -> rusqlite::Result<()> {
    c.execute(
        "INSERT INTO plugin_marks (owner_id, plugin_id, day, text, color) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (owner_id, plugin_id, day) DO UPDATE SET text = ?4, color = ?5",
        params![owner, m.plugin, m.day, m.text, m.color],
    )?;
    Ok(())
}

pub fn delete_plugin_mark(c: &Connection, owner: &str, m: &PluginMark) -> rusqlite::Result<()> {
    c.execute("DELETE FROM plugin_marks WHERE owner_id = ?1 AND plugin_id = ?2 AND day = ?3", params![owner, m.plugin, m.day])?;
    Ok(())
}

fn reminder_handle_row(r: &Row) -> rusqlite::Result<ReminderHandle> {
    Ok(ReminderHandle { task: r.get(0)?, at: r.get(1)?, until: r.get(2)? })
}

const HANDLES: &str = "SELECT task_id, at, until FROM reminder_handles";

/// How each user handled the reminders of task `task`, with whose each is.
pub fn task_handles(c: &Connection, task: TaskId) -> rusqlite::Result<Vec<(String, ReminderHandle)>> {
    all(c, "SELECT task_id, at, until, owner_id FROM reminder_handles WHERE task_id = ?1 ORDER BY owner_id", [task], |r| {
        Ok((r.get(3)?, reminder_handle_row(r)?))
    })
}

/// How each user handled the reminders of the tasks in the subtree rooted at `id`, with whose each is.
pub fn subtree_handles(c: &Connection, id: FolderId) -> rusqlite::Result<Vec<(String, ReminderHandle)>> {
    all(
        c,
        &format!(
            "{SUBTREE} SELECT task_id, at, until, owner_id FROM reminder_handles
             WHERE task_id IN (SELECT id FROM tasks WHERE folder_id IN (SELECT id FROM sub)) ORDER BY task_id, owner_id"
        ),
        [id],
        |r| Ok((r.get(3)?, reminder_handle_row(r)?)),
    )
}

pub fn load_reminder_handle(c: &Connection, owner: &str, task: TaskId) -> rusqlite::Result<Option<ReminderHandle>> {
    c.query_row(&format!("{HANDLES} WHERE owner_id = ?1 AND task_id = ?2"), params![owner, task], reminder_handle_row).optional()
}

pub fn put_reminder_handle(c: &Connection, owner: &str, h: &ReminderHandle) -> rusqlite::Result<()> {
    c.execute(
        "INSERT INTO reminder_handles (owner_id, task_id, at, until) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (owner_id, task_id) DO UPDATE SET at = ?3, until = ?4",
        params![owner, h.task, h.at, h.until],
    )?;
    Ok(())
}

pub fn delete_reminder_handle(c: &Connection, owner: &str, task: TaskId) -> rusqlite::Result<()> {
    c.execute("DELETE FROM reminder_handles WHERE owner_id = ?1 AND task_id = ?2", params![owner, task])?;
    Ok(())
}

pub fn load_attachment(c: &Connection, id: AttachmentId) -> rusqlite::Result<Option<Attachment>> {
    c.query_row(&format!("{ATTACHMENTS} WHERE a.id = ?1"), [id], attachment_row).optional()
}

/// The attachment that has file `id` now.
pub fn file_attachment(c: &Connection, id: FileId) -> rusqlite::Result<Option<Attachment>> {
    c.query_row(&format!("{ATTACHMENTS} WHERE a.file_id = ?1"), [id], attachment_row).optional()
}

/// The attachment file `id` is the content of: now, or before it was saved back, kept for undoing that.
pub fn file_holder(c: &Connection, id: FileId) -> rusqlite::Result<Option<Attachment>> {
    c.query_row(&format!("{ATTACHMENTS} WHERE a.file_id = ?1 OR a.id = (SELECT old_of FROM files WHERE id = ?1)"), [id], attachment_row)
        .optional()
}

/// A task's attachments, in the order they were added.
pub fn task_attachments(c: &Connection, task: TaskId) -> rusqlite::Result<Vec<Attachment>> {
    all(c, &format!("{ATTACHMENTS} WHERE a.task_id = ?1 ORDER BY a.id"), [task], attachment_row)
}

pub fn job_attachments(c: &Connection, job: AiJobId) -> rusqlite::Result<Vec<Attachment>> {
    all(c, &format!("{ATTACHMENTS} WHERE a.job_id = ?1 ORDER BY a.id"), [job], attachment_row)
}

/// The attachments of the tasks in the subtree rooted at `id`.
pub fn subtree_attachments(c: &Connection, id: FolderId) -> rusqlite::Result<Vec<Attachment>> {
    all(
        c,
        &format!(
            "{SUBTREE} {ATTACHMENTS}
             WHERE a.task_id IN (SELECT id FROM tasks WHERE folder_id IN (SELECT id FROM sub)) ORDER BY a.id"
        ),
        [id],
        attachment_row,
    )
}

/// Attaches its file, which is then in use.
pub fn insert_attachment(c: &Connection, a: &Attachment) -> rusqlite::Result<()> {
    let (task, job) = holder_columns(a.holder);
    c.execute(
        "INSERT INTO attachments (id, file_id, task_id, job_id, name, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![a.id, a.file, task, job, a.name, a.created_at],
    )?;
    in_use(c, a.file)
}

/// Updates attachment `before` to `after`. One whose file changed keeps the one it had from `now` on, as
/// one of the newest it had, for undoing that (docs/design/attachments.md#电脑上改了自动存回); older
/// ones are unused from then on, cleared next.
pub fn update_attachment(c: &Connection, before: &Attachment, after: &Attachment, now: i64) -> rusqlite::Result<()> {
    let (task, job) = holder_columns(after.holder);
    c.execute(
        "UPDATE attachments SET file_id = ?2, task_id = ?3, job_id = ?4, name = ?5 WHERE id = ?1",
        params![after.id, after.file, task, job, after.name],
    )?;
    if after.file != before.file {
        c.execute("UPDATE files SET unused_at = ?2, old_of = ?3 WHERE id = ?1", params![before.file, now, after.id])?;
        in_use(c, after.file)?;
        c.execute(
            "UPDATE files SET unused_at = 0 WHERE id IN (
                 SELECT id FROM files WHERE old_of = ?1 AND unused_at > 0 AND NOT purged ORDER BY unused_at DESC, id DESC LIMIT -1 OFFSET ?2
             )",
            params![after.id, OLD_FILES_KEPT],
        )?;
    }
    Ok(())
}

/// How many files an attachment had before are kept for undoing.
const OLD_FILES_KEPT: i64 = 3;

/// Attached here, a file uploaded while syncing through a drive is no longer this device's alone: syncing
/// stopped since. Through a drive the trial that attaches it is rolled back, and reading in the commit says so.
fn in_use(c: &Connection, file: FileId) -> rusqlite::Result<()> {
    c.execute("UPDATE files SET unused_at = NULL, old_of = NULL, staged = 0 WHERE id = ?1", [file])?;
    Ok(())
}

/// A plugin's package no longer kept: nor one to install as downloaded from GitHub, so that a request to
/// install it made while it was offered, put in after the blocklist had it dropped, is refused.
fn unused(c: &Connection, file: FileId, now: i64) -> rusqlite::Result<()> {
    c.execute("UPDATE files SET unused_at = ?2, release = NULL WHERE id = ?1", params![file, now])?;
    Ok(())
}

/// Deletes the attachment; its file is unused from `now` on, kept as the attachment's for undoing it.
pub fn delete_attachment(c: &Connection, a: &Attachment, now: i64) -> rusqlite::Result<()> {
    c.execute("DELETE FROM attachments WHERE id = ?1", [a.id])?;
    c.execute("UPDATE files SET unused_at = ?2, old_of = ?3 WHERE id = ?1", params![a.file, now, a.id])?;
    Ok(())
}

/// A file uploaded, as recorded.
pub struct StoredFile {
    pub owner: String,
    pub media_type: MediaType,
    pub size: FileSize,
}

/// The file `id`, none once it was cleared through a drive (docs/local/drive.md#附件).
pub fn load_file(c: &Connection, id: FileId) -> rusqlite::Result<Option<StoredFile>> {
    c.query_row("SELECT owner_id, type, size FROM files WHERE id = ?1 AND NOT purged", [id], |r| {
        Ok(StoredFile { owner: r.get(0)?, media_type: r.get(1)?, size: r.get(2)? })
    })
    .optional()
}

/// Records a file just uploaded, not attached yet; `staged` on this device alone, syncing through a
/// drive, until it is attached in a commit.
pub fn insert_file(c: &Connection, id: FileId, f: &StoredFile, now: i64, staged: bool) -> rusqlite::Result<()> {
    c.execute(
        "INSERT INTO files (id, owner_id, type, size, created_at, unused_at, staged) VALUES (?1, ?2, ?3, ?4, ?5, ?5, ?6)",
        params![id, f.owner, f.media_type, f.size, now, staged],
    )?;
    Ok(())
}

/// A plugin's package the server downloaded from a release of GitHub repository `plugin`.
#[derive(Clone, Serialize, Deserialize)]
pub struct Fetched {
    pub plugin: PluginId,
    #[serde(flatten)]
    pub release: Release,
}

/// Records that file `id` is the package `fetched` says.
pub fn set_fetched(c: &Connection, id: FileId, fetched: &Fetched) -> rusqlite::Result<()> {
    c.execute("UPDATE files SET release = ?2 WHERE id = ?1", params![id, serde_json::to_string(fetched).expect("plain data")])?;
    Ok(())
}

/// Where file `id` was downloaded from, if the server downloaded it.
pub fn fetched(c: &Connection, id: FileId) -> rusqlite::Result<Option<Fetched>> {
    let release: Option<String> = c.query_row("SELECT release FROM files WHERE id = ?1", [id], |r| r.get(0)).optional()?.flatten();
    release
        .map(|s| {
            serde_json::from_str(&s).map_err(|e| rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(e)))
        })
        .transpose()
}

/// Gives file `id` the type `media_type`, for what its bytes were uploaded without one.
pub fn set_file_type(c: &Connection, id: FileId, media_type: &MediaType) -> rusqlite::Result<()> {
    c.execute("UPDATE files SET type = ?2 WHERE id = ?1", params![id, media_type])?;
    Ok(())
}

/// The files not cleared, by id with their sizes: those in use, and those no longer, which undoing may
/// bring back until they are.
pub fn kept_files(c: &Connection) -> rusqlite::Result<Vec<(FileId, FileSize)>> {
    c.prepare("SELECT id, size FROM files WHERE NOT purged")?.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect()
}

/// Whether file `id` was cleared through a drive: its id can't be used again.
pub fn file_purged(c: &Connection, id: FileId) -> rusqlite::Result<bool> {
    c.query_row("SELECT EXISTS (SELECT 1 FROM files WHERE id = ?1 AND purged)", [id], |r| r.get(0))
}

/// Whether file `id` is or was an attachment's: added with it, or having it now or before; or a plugin's
/// package now. A file is used once.
pub fn file_taken(c: &Connection, id: FileId) -> rusqlite::Result<bool> {
    c.query_row(
        "SELECT EXISTS (SELECT 1 FROM attachments WHERE id = ?1 OR file_id = ?1) OR EXISTS (SELECT 1 FROM files WHERE id = ?1 AND old_of IS NOT NULL)
             OR EXISTS (SELECT 1 FROM plugins WHERE ?1 IN (package ->> '$.file', package ->> '$.previous.file', package ->> '$.pending.file'))",
        [id],
        |r| r.get(0),
    )
}

/// Whether `user` sees task `id`: theirs, or in a folder shared with them.
pub fn sees_task(c: &Connection, user: &str, id: TaskId) -> rusqlite::Result<bool> {
    c.query_row(
        &format!("{SHARED} SELECT EXISTS (SELECT 1 FROM tasks WHERE id = ?2 AND (owner_id = ?1 OR folder_id IN shared))"),
        params![user, id],
        |r| r.get(0),
    )
}

/// Whether job `id` is `user`'s.
pub fn owns_job(c: &Connection, user: &str, id: AiJobId) -> rusqlite::Result<bool> {
    c.query_row("SELECT EXISTS (SELECT 1 FROM ai_jobs WHERE id = ?1 AND owner_id = ?2)", params![id, user], |r| r.get(0))
}

/// The shared folder `id` is in, or is.
pub fn shared_root(c: &Connection, id: FolderId) -> rusqlite::Result<Option<FolderId>> {
    c.query_row(
        "WITH RECURSIVE up(id, depth) AS (
             SELECT ?1, 0 UNION ALL SELECT f.parent_id, up.depth + 1 FROM folders f JOIN up ON f.id = up.id WHERE f.parent_id IS NOT NULL)
         SELECT id FROM up WHERE EXISTS (SELECT 1 FROM members WHERE folder_id = up.id) ORDER BY depth LIMIT 1",
        [id],
        |r| r.get(0),
    )
    .optional()
}

/// The shared folders in the subtree rooted at `id`, it included.
pub fn shared_within(c: &Connection, id: FolderId) -> rusqlite::Result<Vec<FolderId>> {
    let mut stmt =
        c.prepare_cached(&format!("{SUBTREE} SELECT id FROM sub WHERE EXISTS (SELECT 1 FROM members WHERE folder_id = sub.id)"))?;
    stmt.query_map([id], |r| r.get(0))?.collect()
}

/// Whether `owner` shares another folder than `id` named `name`.
pub fn shared_name_taken(c: &Connection, owner: &str, name: &str, id: FolderId) -> rusqlite::Result<bool> {
    c.query_row(
        "SELECT EXISTS (SELECT 1 FROM folders f WHERE owner_id = ?1 AND name = ?2 AND id <> ?3
             AND EXISTS (SELECT 1 FROM members WHERE folder_id = f.id))",
        params![owner, name, id],
        |r| r.get(0),
    )
}

/// Who a folder is shared with, by user id in order.
pub fn members(c: &Connection, id: FolderId) -> rusqlite::Result<Vec<String>> {
    c.prepare_cached("SELECT user_id FROM members WHERE folder_id = ?1 ORDER BY user_id")?.query_map([id], |r| r.get(0))?.collect()
}

/// Those of them who can only view it (docs/design/sharing.md), in order.
pub fn viewers(c: &Connection, id: FolderId) -> rusqlite::Result<Vec<String>> {
    c.prepare_cached("SELECT user_id FROM members WHERE folder_id = ?1 AND role = 'view' ORDER BY user_id")?
        .query_map([id], |r| r.get(0))?
        .collect()
}

pub fn set_role(c: &Connection, id: FolderId, user: &str, role: Role) -> rusqlite::Result<()> {
    let role = match role {
        Role::Edit => "edit",
        Role::View => "view",
    };
    c.execute("UPDATE members SET role = ?3 WHERE folder_id = ?1 AND user_id = ?2", params![id, user, role])?;
    Ok(())
}

pub fn insert_member(c: &Connection, id: FolderId, user: &str) -> rusqlite::Result<()> {
    c.execute("INSERT INTO members (folder_id, user_id) VALUES (?1, ?2)", params![id, user])?;
    Ok(())
}

pub fn delete_member(c: &Connection, id: FolderId, user: &str) -> rusqlite::Result<()> {
    c.execute("DELETE FROM members WHERE folder_id = ?1 AND user_id = ?2", params![id, user])?;
    Ok(())
}

fn person_row(r: &Row) -> rusqlite::Result<Person> {
    Ok(Person { id: r.get(0)?, username: r.get(1)?, display_name: r.get(2)? })
}

/// The people with these ids, but for those deleted since (docs/design.md#账号).
pub fn people(c: &Connection, ids: impl IntoIterator<Item = impl AsRef<str>>) -> rusqlite::Result<Vec<Person>> {
    ids.into_iter().filter_map(|id| person(c, id.as_ref()).optional().transpose()).collect()
}

pub fn person(c: &Connection, id: &str) -> rusqlite::Result<Person> {
    c.query_row("SELECT id, username, display_name FROM users WHERE id = ?1", [id], person_row)
}

/// The user's settings that go with the account.
pub fn prefs(c: &Connection, user: &str) -> rusqlite::Result<Prefs> {
    c.query_row("SELECT prefs FROM users WHERE id = ?1", [user], |r| {
        let json: String = r.get(0)?;
        serde_json::from_str(&json).map_err(|e| rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, e.into()))
    })
}

/// What the server writes in for `user` with no request of theirs: their language, else that of the
/// device they opened last (docs/design/languages.md#用哪种).
pub fn language(c: &Connection, user: &str) -> rusqlite::Result<Language> {
    let prefs = prefs(c, user)?;
    Ok(crate::auth::language_of(prefs.language, None, prefs.system_language))
}

pub fn set_prefs(c: &Connection, user: &str, prefs: &Prefs) -> rusqlite::Result<()> {
    c.execute("UPDATE users SET prefs = ?2 WHERE id = ?1", params![user, serde_json::to_string(prefs).expect("plain data")])?;
    Ok(())
}

/// Someone by the username they sign in with, whatever its case.
pub fn person_named(c: &Connection, username: &str) -> rusqlite::Result<Option<Person>> {
    c.query_row("SELECT id, username, display_name FROM users WHERE username = ?1", [username.trim()], person_row).optional()
}

/// Who else has `user` among the people of their snapshot: those sharing a folder with `user`, and
/// those who see a task `user` made or last changed.
pub fn known_by(c: &Connection, user: &str) -> rusqlite::Result<Vec<String>> {
    c.prepare_cached(
        "WITH RECURSIVE s(id, owner) AS (SELECT m.folder_id, f.owner_id FROM members m JOIN folders f ON f.id = m.folder_id
             WHERE f.owner_id = ?1 OR m.user_id = ?1),
         made(owner, folder) AS (SELECT owner_id, folder_id FROM tasks WHERE created_by = ?1 OR updated_by = ?1),
         up(id) AS (SELECT folder FROM made WHERE folder IS NOT NULL
             UNION SELECT f.parent_id FROM folders f JOIN up ON f.id = up.id WHERE f.parent_id IS NOT NULL)
         SELECT owner FROM s UNION SELECT m.user_id FROM members m JOIN s ON m.folder_id = s.id
         UNION SELECT owner FROM made UNION SELECT m.user_id FROM members m JOIN up ON m.folder_id = up.id
         EXCEPT SELECT ?1",
    )?
    .query_map([user], |r| r.get(0))?
    .collect()
}

/// All a user can see, in id order: their own data, and the folders shared with them, which there
/// have no parent.
/// What the user and their agents see: the snapshot without plugins' hidden folders
/// (docs/design/plugins/folders.md). The devices get all of it, for the plugins.
pub fn shown(c: &Connection, user: &str) -> rusqlite::Result<Snapshot> {
    Ok(snapshot(c, user)?.shown())
}

pub fn snapshot(c: &Connection, user: &str) -> rusqlite::Result<Snapshot> {
    let shares: Vec<(FolderId, String)> = c
        .prepare_cached(
            "SELECT DISTINCT m.folder_id, f.owner_id FROM members m JOIN folders f ON f.id = m.folder_id
             WHERE f.owner_id = ?1 OR m.folder_id IN (SELECT folder_id FROM members WHERE user_id = ?1) ORDER BY m.folder_id",
        )?
        .query_map([user], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    let shares = shares
        .into_iter()
        .map(|(folder_id, owner)| Ok(Share { members: members(c, folder_id)?, viewers: viewers(c, folder_id)?, folder_id, owner }))
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let visible = "owner_id = ?1 OR folder_id IN shared";
    let tasks: Vec<Task> = all(c, &format!("{SHARED} SELECT {TASK_SELECT} FROM tasks WHERE {visible} ORDER BY id"), [user], task_row)?;
    let mut ids: Vec<&str> = shares
        .iter()
        .flat_map(|s| std::iter::once(&s.owner).chain(&s.members))
        .chain(tasks.iter().flat_map(|t| [&t.created_by, &t.updated_by]))
        .map(String::as_str)
        .collect();
    ids.push(user);
    ids.sort();
    ids.dedup();
    let people = people(c, ids)?;
    let mut folders = all(
        c,
        &format!(
            "{SHARED} SELECT id, CASE WHEN id IN (SELECT folder_id FROM members WHERE user_id = ?1) THEN NULL ELSE parent_id END,
                 name, sort_key, created_at, updated_at, color, icon, description, sort_by, plugin, access, show
             FROM folders WHERE owner_id = ?1 OR id IN shared ORDER BY id"
        ),
        [user],
        folder_row,
    )?;
    // Shared from within a plugin's fenced folder, it is as that one (docs/api.md#共享).
    for f in folders.iter_mut().filter(|f| f.plugin.is_none() && shares.iter().any(|s| s.folder_id == f.id && s.owner != user)) {
        f.plugin = plugin_area(c, f.id)?;
    }
    Ok(Snapshot {
        folders,
        tasks,
        dependencies: all(
            c,
            &format!(
                "{SHARED} SELECT before_id, after_id, created_at FROM dependencies
                 WHERE before_id IN (SELECT id FROM tasks WHERE {visible}) ORDER BY before_id, after_id"
            ),
            [user],
            dep_row,
        )?,
        completions: all(
            c,
            &format!(
                "{SHARED} SELECT task_id, due_date, done_on, again, deleted FROM completions
                 WHERE task_id IN (SELECT id FROM tasks WHERE {visible}) ORDER BY task_id, due_date, again"
            ),
            [user],
            completion_row,
        )?,
        attachments: all(
            c,
            &format!(
                "{SHARED} {ATTACHMENTS}
                 WHERE a.task_id IN (SELECT id FROM tasks WHERE {visible}) OR a.job_id IN (SELECT id FROM ai_jobs WHERE owner_id = ?1)
                 ORDER BY a.id"
            ),
            [user],
            attachment_row,
        )?,
        ai_jobs: all(c, &format!("SELECT {JOB_COLUMNS} FROM ai_jobs WHERE owner_id = ?1 ORDER BY id"), [user], job_row)?,
        shares,
        people,
        prefs: prefs(c, user)?,
        devices: devices(c, user)?,
        plugins: plugins(c, user)?,
        plugin_data: plugin_data(c, user)?,
        plugin_badges: all(
            c,
            &format!(
                "{SHARED} {BADGES} WHERE owner_id = ?1 AND task_id IN (SELECT id FROM tasks WHERE {visible}) ORDER BY task_id, plugin_id"
            ),
            [user],
            plugin_badge_row,
        )?,
        plugin_marks: plugin_marks(c, user)?,
        reminder_handles: all(
            c,
            &format!("{SHARED} {HANDLES} WHERE owner_id = ?1 AND task_id IN (SELECT id FROM tasks WHERE {visible}) ORDER BY task_id"),
            [user],
            reminder_handle_row,
        )?,
    })
}

/// The latest mutation sequence number: every change a user is to see up to it has been sent to them,
/// or will download with their data.
pub fn latest_seq(c: &Connection, user: &str) -> rusqlite::Result<i64> {
    c.query_row("SELECT max(pruned_seq, coalesce((SELECT max(seq) FROM mutations), 0)) FROM users WHERE id = ?1", [user], |r| r.get(0))
}
