//! When to remind of the user's tasks (docs/design/dates.md#提醒) and what a reminder says, as the web
//! app's `domain/reminders.ts` has it, and what a daily digest lists: for the email reminders the server
//! sends (docs/design/push.md), and as the apps hand them to the device, for the Android app to fetch
//! before it shows one (docs/android/reminders.md#弹出前先取最新的).
//! `fixtures/board.json` and `fixtures/notes.json` hold both to the same.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use ts_rs::TS;

use crate::board::{Board, Now};
use crate::i18n;
use crate::model::{Date, Occurrence, Remind, RemindOn, Show, Task, TaskId, Time};
use crate::repeat::{day_number, parts};
use crate::tr;

/// Where the user is: their local dates and times as moments, milliseconds since 1970-01-01, and back.
pub trait Zone {
    /// The moment it is `time` on `date`; of a time the clocks skip, as long after it as they skip,
    /// and of one they go through twice, the first, as browsers have it. None out of the zone's range.
    fn moment(&self, date: &Date, time: &Time) -> Option<i64>;
    /// The date and time at moment `ms`, at most a month before one `moment` gave; none before the
    /// first date there is.
    fn now(&self, ms: i64) -> Option<Now>;
}

/// A reminder of an unfinished task of the user's: when it comes, and what it says under the title.
pub struct Reminder<'a> {
    pub task: &'a Task,
    /// Milliseconds since 1970-01-01.
    pub at: i64,
    pub body: String,
    /// Of what the body says, when the task is due, starts or can be done from, and its folder.
    pub when: Option<String>,
    pub place: Option<String>,
    /// Whether one of the reminders at its moment is at a time of its own.
    pub own: bool,
}

/// Whether task `t` is reminded of: the user's, or in a plugin's view-only folder, and not in a plugin's
/// folder that leaves it out of reminders (docs/design/plugins/folders.md).
fn reminded(b: &Board, t: &Task) -> bool {
    (b.mine(t) || b.viewed(t.folder_id).is_some()) && b.shows(t.folder_id, Show::Reminders)
}

/// Every reminder there is, those past too, earliest first.
pub fn reminders<'a>(b: &Board<'a>, zone: &impl Zone) -> Vec<Reminder<'a>> {
    let mut all: Vec<Reminder> = b.tasks().flat_map(|t| reminders_of(b, t, zone)).collect();
    all.sort_by_key(|r| r.at);
    all
}

/// The unfinished tasks reminded of due by the end of `date`, earliest due first: what a daily digest of that
/// day lists (docs/design/dates.md#提醒), as the web app's `digests` has it.
pub fn digest<'a>(b: &Board<'a>, date: &Date) -> Vec<&'a Task> {
    let mut left: Vec<&Task> = b
        .tasks()
        .filter(|t| t.done_at.is_none() && !t.paused && reminded(b, t) && t.due.as_ref().is_some_and(|d| d.date <= *date))
        .collect();
    b.by_due(&mut left);
    left
}

/// How much a reminder says (docs/design/dates.md#提醒): only that something is due, what and when, or
/// also the first line of the task's description.
#[derive(Clone, Copy, PartialEq, Eq, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum Telling {
    Hidden,
    Brief,
    Described,
}

/// A reminder as the apps hand it to the device (docs/android/reminders.md): for which time of a
/// repeating task, whether it can be done from the notification, how many prerequisites the task waits
/// for as it comes, and its start, which the device reads by its own clock.
#[derive(Serialize, TS)]
#[ts(export)]
pub struct DeviceReminder {
    pub task: TaskId,
    pub at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub occurrence: Option<Occurrence>,
    pub completable: bool,
    pub title: String,
    pub body: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub note: Option<String>,
    pub waiting: usize,
    pub start: Option<Date>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub start_time: Option<Time>,
    /// Put off until then, elsewhere too (docs/design/dates.md#提醒).
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub until: Option<i64>,
}

/// Every reminder there is as the device takes it, those past too, earliest first, saying as much as
/// `telling` says; `now`, the moment it is, the prerequisites of those past counted as of then. Those the
/// user saw are left out, and those put off say until when.
pub fn device_reminders(b: &Board, zone: &impl Zone, telling: Telling, now: i64) -> Vec<DeviceReminder> {
    let list = reminders(b, zone);
    // A reminder put off is so no more once the next of its task's has come (docs/design/dates.md#提醒).
    let mut last_come = HashMap::new();
    for r in list.iter().filter(|r| r.at <= now) {
        let last = last_come.entry(r.task.id).or_insert(r.at);
        *last = (*last).max(r.at);
    }
    list.into_iter()
        .filter_map(|r| {
            let t = r.task;
            let handle = b.handle(t.id, r.at);
            if handle.is_some_and(|h| h.until.is_none()) {
                return None;
            }
            let until = handle.and_then(|h| h.until).filter(|_| last_come.get(&t.id).is_none_or(|&last| last <= r.at));
            // Of a repeating task, one at a time of its own is of none of its times.
            let completable = b.viewed(t.folder_id).is_none() && !(r.own && t.due.as_ref().is_some_and(|d| d.repeat.is_some()));
            let (title, body, note) = match telling {
                Telling::Hidden => (tr!("有事项提醒"), String::new(), None),
                Telling::Brief => (t.title.as_str().to_owned(), r.body, None),
                Telling::Described => (t.title.as_str().to_owned(), r.body, note_of(t.description.as_str())),
            };
            Some(DeviceReminder {
                task: t.id,
                at: r.at,
                occurrence: t.occurrence().filter(|_| completable),
                completable,
                title,
                body,
                note,
                waiting: b.waiting_on(t, &zone.now(r.at.max(now))?),
                start: t.start.clone(),
                start_time: t.start_time.clone(),
                until,
            })
        })
        .collect()
}

/// The daily digests as the apps hand them to the device (docs/android/reminders.md), which says them of
/// what is left by then: none while they are off, and whether they hide what they are of.
#[derive(Serialize, TS)]
#[ts(export)]
pub struct DeviceDigests {
    pub hide: bool,
    pub list: Vec<DeviceDigest>,
}

/// A daily digest: when, and the tasks it lists, each with its time, as reminders have it, for the
/// device to take out one done there.
#[derive(Serialize, TS)]
#[ts(export)]
pub struct DeviceDigest {
    pub at: i64,
    pub tasks: Vec<DigestTask>,
}

/// A task a daily digest lists.
#[derive(Serialize, TS)]
#[ts(export)]
pub struct DigestTask {
    pub task: TaskId,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub occurrence: Option<Occurrence>,
    pub title: String,
}

/// How many days from today the digests are reckoned for: the app may not run in between.
const DIGEST_DAYS: u32 = 7;

/// The digests at `time`, none for none, of each day from yesterday, whose an alarm held back may not
/// have shown yet, to `DIGEST_DAYS` from today: none on a day with nothing left.
pub fn device_digests(b: &Board, zone: &impl Zone, time: Option<&Time>, hide: bool) -> DeviceDigests {
    let today = &b.now().today;
    let days = std::iter::once(today.minus(1)).chain((0..DIGEST_DAYS).map(|i| today.plus(i)));
    let digest_of = |day: Date, time: &Time| {
        let tasks: Vec<DigestTask> = digest(b, &day)
            .into_iter()
            .map(|t| DigestTask { task: t.id, occurrence: t.occurrence(), title: t.title.as_str().to_owned() })
            .collect();
        if tasks.is_empty() {
            return None;
        }
        Some(DeviceDigest { at: zone.moment(&day, time)?, tasks })
    };
    let list = time.map_or_else(Vec::new, |time| days.filter_map(|day| digest_of(day, time)).collect());
    DeviceDigests { hide, list }
}

/// The longest the line of a description a reminder shows may be, in characters.
const NOTE_MAX: usize = 100;

/// The first line of `description` with words on it, as a reminder shows it: without the Markdown marks
/// of the line, links and emphasis, code as it is written, at most `NOTE_MAX` characters. None when
/// there is none. The web app's `noteOf` says it with patterns; each step here does what one of them does.
pub fn note_of(description: &str) -> Option<String> {
    let mut fenced = false;
    for raw in description.split('\n') {
        // A fence's own line, with the code's language, says nothing.
        let opened = raw.trim_start_matches(space);
        if opened.starts_with("```") || opened.starts_with("~~~") {
            fenced = !fenced;
            continue;
        }
        let line = if fenced {
            raw.trim_matches(space).to_owned()
        } else {
            // Code in the line kept aside as it is, and put back once the marks around it are gone; what
            // leaves it there is not the line's.
            let chars: Vec<char> = raw.chars().filter(|c| !matches!(c, '\u{E000}' | '\u{E001}')).collect();
            let mut code = Vec::new();
            let text = code_aside(&chars[line_marks(&chars)..], &mut code);
            let text = single(&paired(
                &paired(&links(&text), |s, i| s[i..].starts_with(&['*', '*']) || s[i..].starts_with(&['~', '~'])),
                |s, i| s[i..].starts_with(&['_', '_']) && !i.checked_sub(1).is_some_and(|j| word(s[j])),
            ));
            put_back(&text, &code).trim_matches(space).to_owned()
        };
        if !line.chars().any(char::is_alphanumeric) {
            continue;
        }
        return Some(match line.char_indices().nth(NOTE_MAX) {
            Some((end, _)) => format!("{}…", &line[..end]),
            None => line,
        });
    }
    None
}

/// What patterns take as a space (`\s`).
fn space(c: char) -> bool {
    (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}'
}

/// What ends a line for patterns (`.` takes all else); `\n` has split the lines.
fn breaks(c: char) -> bool {
    matches!(c, '\r' | '\u{2028}' | '\u{2029}')
}

/// What a word is made of, by the side of `__`.
fn word(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

/// How many characters at the start of `s` mark a quote, a heading, or an item of a list or of tasks.
fn line_marks(s: &[char]) -> usize {
    let skip = |mut i: usize, f: &dyn Fn(char) -> bool| {
        while s.get(i).is_some_and(|&c| f(c)) {
            i += 1;
        }
        i
    };
    let spaced = |i: usize| s.get(i).is_some_and(|&c| space(c));
    let mut i = skip(0, &space);
    while s.get(i) == Some(&'>') {
        i = skip(i + 1, &space);
    }
    let hashes = skip(i, &|c| c == '#') - i;
    if (1..=6).contains(&hashes) && spaced(i + hashes) {
        return skip(i + hashes, &space);
    }
    let digits = skip(i, &|c| c.is_ascii_digit());
    let marked = match s.get(i) {
        Some('-' | '*' | '+') => i + 1,
        _ if digits > i && matches!(s.get(digits), Some('.' | ')')) => digits + 1,
        _ => return i,
    };
    if !spaced(marked) {
        return i;
    }
    let item = skip(marked, &space);
    let ticked =
        s.get(item) == Some(&'[') && matches!(s.get(item + 1), Some(' ' | 'x' | 'X')) && s.get(item + 2) == Some(&']') && spaced(item + 3);
    if ticked { skip(item + 3, &space) } else { item }
}

/// `s` with each span of code, between as many backticks on each side, put into `code` and left as
/// `\u{E000}n\u{E001}`, `n` its place there.
fn code_aside(s: &[char], code: &mut Vec<String>) -> Vec<char> {
    let mut out = Vec::new();
    let mut i = 0;
    'next: while i < s.len() {
        let ticks = s[i..].iter().take_while(|&&c| c == '`').count();
        // Fewer ticks on each side when as many as there are close none.
        for n in (1..=ticks).rev() {
            if let Some(end) = closing(s, i + n, |s, j| s.len() >= j + n && s[j..j + n].iter().all(|&c| c == '`')) {
                out.push('\u{E000}');
                out.extend(code.len().to_string().chars());
                out.push('\u{E001}');
                code.push(s[i + n..end].iter().collect());
                i = end + n;
                continue 'next;
            }
        }
        out.push(s[i]);
        i += 1;
    }
    out
}

/// Where the first text from `from` on, at least a character within the line, is followed by what
/// `closes` sees at the index after it.
fn closing(s: &[char], from: usize, closes: impl Fn(&[char], usize) -> bool) -> Option<usize> {
    (from + 1..=s.len()).take_while(|&j| !breaks(s[j - 1])).find(|&j| closes(s, j))
}

/// `s` with the code set aside by `code_aside` back.
fn put_back(s: &[char], code: &[String]) -> String {
    let s: String = s.iter().collect();
    let mut parts = s.split('\u{E000}');
    let mut out = parts.next().unwrap_or_default().to_owned();
    for part in parts {
        let (n, rest) = part.split_once('\u{E001}').expect("closed");
        out.push_str(&code[n.parse::<usize>().expect("its place")]);
        out.push_str(rest);
    }
    out
}

/// `s` with links and pictures, `[text](url)` and `![text](url)`, as their text.
fn links(s: &[char]) -> Vec<char> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < s.len() {
        let open = if s[i] == '!' && s.get(i + 1) == Some(&'[') { i + 1 } else { i };
        let close = (s[open] == '[').then(|| s[open + 1..].iter().position(|&c| c == ']')).flatten().map(|p| open + 1 + p);
        if let Some(close) = close
            && s.get(close + 1) == Some(&'(')
            && let Some(end) = s[close + 2..].iter().position(|&c| c == ')')
        {
            out.extend(&s[open + 1..close]);
            i = close + 2 + end + 1;
            continue;
        }
        out.push(s[i]);
        i += 1;
    }
    out
}

/// `s` with text between two-character marks as its text: a mark `opens` at an index, the same two
/// characters close it, and the text begins and ends with other than a space. An underscore mark ends
/// a word neither side.
fn paired(s: &[char], opens: impl Fn(&[char], usize) -> bool) -> Vec<char> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < s.len() {
        if opens(s, i) && s.get(i + 2).is_some_and(|&c| !space(c)) {
            let mark = [s[i], s[i + 1]];
            let underscored = mark[0] == '_';
            let close = closing(s, i + 2, |s, j| {
                !space(s[j - 1]) && s[j..].starts_with(&mark) && !(underscored && s.get(j + 2).is_some_and(|&c| word(c)))
            });
            if let Some(end) = close {
                out.extend(&s[i + 2..end]);
                i = end + 2;
                continue;
            }
        }
        out.push(s[i]);
        i += 1;
    }
    out
}

/// `s` with text between single asterisks as its text: it begins and ends with other than a space, and
/// has no asterisk but, as the last character, one right before the closing one.
fn single(s: &[char]) -> Vec<char> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < s.len() {
        let p = i + 1;
        if s[i] == '*' && s.get(p).is_some_and(|&c| !space(c)) {
            let r = s[p + 1..].iter().position(|&c| c == '*').map_or(s.len(), |n| p + 1 + n);
            // The longest first: to an asterisk followed by the closing one, else to the character before
            // the first asterisk; else the one character, closed at once.
            let last = [r, r - 1]
                .into_iter()
                .find(|&m| m > p && m < s.len() && !space(s[m]) && s.get(m + 1) == Some(&'*'))
                .or((s.get(p + 1) == Some(&'*')).then_some(p));
            if let Some(m) = last {
                out.extend(&s[p..=m]);
                i = m + 2;
                continue;
            }
        }
        out.push(s[i]);
        i += 1;
    }
    out
}

/// What reminders go by: the due date, the start of the span, or when the task can be done from.
struct Until<'t> {
    date: &'t Date,
    time: Option<&'t Time>,
    by: By,
}

#[derive(Clone, Copy)]
enum By {
    Due,
    From,
    Start,
}

/// The reminders of `t`, one at each moment, but for those before the first date there is.
fn reminders_of<'a>(b: &Board<'a>, t: &'a Task, zone: &impl Zone) -> Vec<Reminder<'a>> {
    if t.done_at.is_some() || t.paused || !reminded(b, t) {
        return Vec::new();
    }
    let due = t.due.as_ref().map(|d| Until { date: &d.date, time: d.time(), by: By::Due });
    let from = t.due.as_ref().and_then(|d| d.from.as_ref()).map(|f| Until { date: &f.date, time: f.time(), by: By::From });
    let start = t.start.as_ref().map(|date| Until { date, time: t.start_time.as_ref(), by: By::Start });
    // What a moment says is what the first of its reminders, by the due date, the start of the span, when
    // it can be done from or at a time of its own, goes by.
    let mut moments: Vec<(i64, Option<&Until>, bool)> = Vec::new();
    let mut add = |at: Option<i64>, says, own| {
        let Some(at) = at else { return };
        match moments.iter_mut().find(|m| m.0 == at) {
            Some(m) => m.2 |= own,
            None => moments.push((at, says, own)),
        }
    };
    if let (Some(d), Some(u)) = (&t.due, &due) {
        for r in d.reminders() {
            add(remind_at(zone, u, &r), Some(u), false);
        }
    }
    if let (Some(d), Some(u)) = (&t.due, &from) {
        for r in d.from_reminders() {
            add(remind_at(zone, u, &r), Some(u), false);
        }
    }
    if let Some(u) = &start {
        for r in &t.start_reminders {
            add(remind_at(zone, u, r), Some(u), false);
        }
    }
    for r in &t.remind_at {
        add(zone.moment(&r.date, &r.time), due.as_ref(), true);
    }
    let place = t.folder_id.map(|f| b.place(f));
    let times =
        t.due.as_ref().filter(|d| d.repeat.is_some()).and(b.completions_of(t)).map(|c| tr!("已完成 {{count}} 次", count = c.count.get()));
    moments
        .into_iter()
        .filter_map(|(at, says, own)| {
            let today = zone.now(at)?.today;
            let when = says.map(|u| {
                let when = format_due(u.date, u.time, &today);
                i18n::upper_first(&match (u.by, u.time.is_some()) {
                    (By::Due, true) => tr!("{{when}} 截止", when = when),
                    (By::Due, false) => tr!("{{when}}截止", when = when),
                    (By::From, true) => tr!("{{when}} 开始", when = when),
                    (By::From, false) => tr!("{{when}}开始", when = when),
                    (By::Start, true) => tr!("{{when}} 起可做", when = when),
                    (By::Start, false) => tr!("{{when}}起可做", when = when),
                })
            });
            let body = [when.clone(), place.clone(), times.clone()].into_iter().flatten().collect::<Vec<_>>().join(" · ");
            Some(Reminder { task: t, at, body, when, place: place.clone(), own })
        })
        .collect()
}

/// When reminder `r` of `u` comes.
fn remind_at(zone: &impl Zone, u: &Until, r: &Remind) -> Option<i64> {
    match r {
        Remind::Before(b) => deadline(zone, u).map(|d| d - i64::from(b.before) * 60_000),
        Remind::On(RemindOn { days, time }) => zone.moment(&u.date.minus(*days), time),
    }
}

/// The time given, or the end of the day for a date alone.
fn deadline(zone: &impl Zone, u: &Until) -> Option<i64> {
    match u.time {
        Some(time) => zone.moment(u.date, time),
        None => zone.moment(&u.date.plus(1), &Time::try_from("00:00".to_owned()).expect("a time of day")),
    }
}

/// `今天 18:00`, `明天`, `周五`, `11月20日 18:00`, `2027年3月15日`, as of `today`, in the language spoken
/// as the web app's `formatDue` writes them: `today 18:00`, `Fri`, `Mar 15, 2027`.
fn format_due(date: &Date, time: Option<&Time>, today: &Date) -> String {
    let time = time.map_or_else(String::new, |t| format!(" {}", t.as_str()));
    // From Monday, 0; 1970-01-01 was a Thursday.
    let weekday = |d: &Date| (day_number(parts(d)) + 3).rem_euclid(7);
    match date.days_after(today) {
        0 => tr!("今天{{time}}", time = time),
        -1 => tr!("昨天{{time}}", time = time),
        1 => tr!("明天{{time}}", time = time),
        days if days > 1 && days < 7 - weekday(today) => format!("{}{time}", i18n::weekday_of(date)),
        _ => format!("{}{time}", i18n::date(date, parts(today).0)),
    }
}
