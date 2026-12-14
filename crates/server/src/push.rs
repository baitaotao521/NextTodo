//! The reminders sent by the ways the users turned on, at the start of each minute: each as it comes,
//! those the quiet hours held together as they end, and the daily digest (docs/design/push.md#什么时候发);
//! and a message to try a way with.

use std::collections::HashSet;
use std::time::Duration;

use axum::extract::{Path, State};
use axum::http::StatusCode;
use lettre::Address;
use nexttodo_core::board::{Board, Now};
use nexttodo_core::i18n;
use nexttodo_core::model::{Date, TaskId, Time};
use nexttodo_core::reminders::{self, Reminder, Zone};
use nexttodo_core::tr;
use rusqlite::{Connection, params};

use crate::ai::llm::Http;
use crate::auth::Auth;
use crate::channels::{self, Channel, ChannelKind, Note, Quiet, Target};
use crate::error::ApiError;
use crate::mail::{self, Mail};
use crate::qq::{self, Bound};
use crate::reminders::Local;
use crate::{AppState, hooks, store};

const MINUTE: i64 = 60_000;
const DAY: i64 = 24 * 60 * MINUTE;
/// How long after its time a reminder, or a digest, is still sent.
const LATE: i64 = 10 * MINUTE;
/// How many reminders a user may be sent by each way in a day.
const A_DAY: usize = 200;

pub async fn run(st: AppState) {
    loop {
        let wait = MINUTE - st.clock.now().rem_euclid(MINUTE);
        tokio::time::sleep(Duration::from_millis(wait.unsigned_abs())).await;
        send_due(&st).await;
    }
}

/// A way turned on, with where its user is.
struct On {
    user: String,
    zone: String,
    channel: Channel,
    to: To,
    /// The day the last digest went out.
    digested: Option<String>,
}

/// Where a way sends to.
enum To {
    Email(Address),
    Qq(Bound),
    Hook(Target),
}

/// What goes out, of the reminders `of`, each recorded as sent once it is.
struct Message {
    note: Note,
    of: Vec<(TaskId, i64)>,
}

/// What a user is sent by a way now: the reminders, and on the day `.0` its digest, if any is due.
struct Due {
    messages: Vec<Message>,
    digest: Option<(Date, Option<Message>)>,
}

/// Sends what has come by now, not long ago, and has not been sent. A failure is logged, and tried again
/// the next time while not too late, with the user's others by that way after it: waiting on the way
/// once, not for each, should it or the address keep failing.
pub async fn send_due(st: &AppState) {
    let Some(mail) = st.mail.as_deref() else { return };
    let (now, mails, bot) = (st.clock.now(), mail.sends(), st.qq.sends());
    // A failure is already logged by the error conversion, here and below.
    let Ok(on) = st.db.call(move |c| Ok(turned_on(c, now, mails, bot)?)).await else { return };
    'users: for On { user, zone, channel, to, digested } in on {
        let zone = match Local::named(&zone) {
            Some(zone) => zone,
            None => {
                if mail.first_unknown(&user, &zone) {
                    tracing::warn!(user, zone, "unknown time zone, no reminders sent");
                }
                continue;
            }
        };
        let (id, kind) = (user.clone(), channel.kind);
        let Ok(due) = st.db.call(move |c| due(c, &id, &channel, digested.as_deref(), &zone, now)).await else { continue };
        for m in due.messages {
            if let Err(why) = deliver(st, mail, kind, &to, m.note).await {
                tracing::warn!(user, kind = kind.as_str(), why, "reminder not sent");
                continue 'users;
            }
            let (user, sent) = (user.clone(), st.clock.now());
            let _ = st
                .db
                .call(move |c| {
                    let mut insert =
                        c.prepare_cached("INSERT INTO pushed (user_id, kind, task_id, at, sent_at) VALUES (?1, ?2, ?3, ?4, ?5)")?;
                    for (task, at) in m.of {
                        insert.execute(params![user, kind.as_str(), task, at, sent])?;
                    }
                    Ok(())
                })
                .await;
        }
        let Some((day, digest)) = due.digest else { continue };
        if let Some(m) = digest
            && let Err(why) = deliver(st, mail, kind, &to, m.note).await
        {
            tracing::warn!(user, kind = kind.as_str(), why, "daily digest not sent");
            continue;
        }
        let _ = st
            .db
            .call(move |c| {
                c.execute(
                    "UPDATE channels SET digested = ?1 WHERE user_id = ?2 AND kind = ?3",
                    params![day.as_str(), user, kind.as_str()],
                )?;
                Ok(())
            })
            .await;
    }
}

/// Sends `note` by `kind` to `to`; on failure, why, for the log.
async fn deliver(st: &AppState, mail: &Mail, kind: ChannelKind, to: &To, note: Note) -> Result<(), String> {
    match to {
        To::Email(address) => mail.send(address.clone(), &note.title, note.body).await,
        To::Qq(to) => qq(st, to.clone(), note).await.map_err(|why| why.logged),
        To::Hook(target) => hook(st, kind, target.clone(), note).await.map_err(|why| why.logged),
    }
}

/// Sends `note` to the QQ `to`.
async fn qq(st: &AppState, to: Bound, note: Note) -> Result<(), hooks::Unsent> {
    let st = st.clone();
    crate::spawn_blocking(move || qq::send(&st, &to, &note)).await.expect("sending panicked")
}

/// Sends `note` by `kind`, a way but email, to `to`.
async fn hook(st: &AppState, kind: ChannelKind, to: Target, note: Note) -> Result<(), hooks::Unsent> {
    let (http, now) = (Http { public_only: st.public_only.clone() }, st.clock.now());
    crate::spawn_blocking(move || hooks::send(&http, kind, &to, &note, now)).await.expect("sending panicked")
}

/// Sends a message by `kind` to where its reminders go, to see that they get there.
pub async fn test(State(st): State<AppState>, auth: Auth, Path(kind): Path<ChannelKind>) -> Result<StatusCode, ApiError> {
    auth.require_device()?;
    channels::offered(&st, kind)?;
    if kind == ChannelKind::Email {
        mail::test_reminder(&st, &auth.user_id).await?;
        return Ok(StatusCode::NO_CONTENT);
    }
    let user = auth.user_id.clone();
    let note = Note::new(tr!("NextTodo 测试消息"), tr!("提醒将以此形式发送到此处。"));
    let sent = if kind == ChannelKind::Qq {
        let Some(to) = st.db.call(move |c| Ok(qq::bound(c, &user)?)).await? else {
            return Err(ApiError::invalid(tr!("须先绑定 QQ"), None));
        };
        qq(&st, to, note).await
    } else {
        let Some(to) = st.db.call(move |c| Ok(channels::load(c, &user, kind)?.target)).await? else {
            return Err(ApiError::invalid(tr!("须先填写地址"), None));
        };
        hook(&st, kind, to, note).await
    };
    if let Err(why) = sent {
        tracing::warn!(user = auth.user_id, kind = kind.as_str(), why = why.logged, "test message not sent");
        return Err(ApiError::upstream(tr!("无法发送测试消息：{{why}}", why = why.told)));
    }
    Ok(StatusCode::NO_CONTENT)
}

/// The ways turned on of the users with somewhere for them to go and a time zone, who have not turned the
/// plugin off: email only where the server `mails`, QQ where it has a bot. Clears what was sent a day ago and
/// before, which counts no more.
fn turned_on(c: &Connection, now: i64, mails: bool, bot: bool) -> rusqlite::Result<Vec<On>> {
    c.execute("DELETE FROM pushed WHERE sent_at <= ?1", [now - DAY])?;
    let sql = format!(
        "SELECT {}, digested, u.id, u.email, u.qq, u.prefs ->> 'time_zone' FROM channels JOIN users u ON u.id = user_id
         WHERE enabled AND u.prefs ->> 'time_zone' IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM plugins p WHERE p.owner_id = u.id AND p.id = 'push' AND p.\"on\" = '\"none\"')
           AND CASE kind WHEN 'email' THEN ?1 AND u.email IS NOT NULL WHEN 'qq' THEN ?2 AND u.qq IS NOT NULL
               ELSE target IS NOT NULL END",
        channels::COLUMNS
    );
    c.prepare_cached(&sql)?
        .query_map(params![mails, bot], |r| {
            let mut channel = channels::read(r)?;
            let to = match channel.kind {
                ChannelKind::Email => To::Email(r.get::<_, String>(10)?.parse().expect("an address verified")),
                ChannelKind::Qq => To::Qq(serde_json::from_str(&r.get::<_, String>(11)?).expect("written by `qq::heard`")),
                _ => To::Hook(channel.target.take().expect("only those with one")),
            };
            Ok(On { channel, to, digested: r.get(8)?, user: r.get(9)?, zone: r.get(12)? })
        })?
        .collect()
}

/// What `user` is to be sent by `ch` now, in their language: the reminders as many as the day has room for.
fn due(c: &Connection, user: &str, ch: &Channel, digested: Option<&str>, zone: &Local, now: i64) -> Result<Due, ApiError> {
    let kind = ch.kind.as_str();
    let snap = store::snapshot(c, user)?;
    let board = Board::new(&snap, Now::utc(now), user);
    // A day back, as far as quiet hours may hold one.
    let sent: HashSet<(TaskId, i64)> = c
        .prepare_cached("SELECT task_id, at FROM pushed WHERE user_id = ?1 AND kind = ?2")?
        .query_map(params![user, kind], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?;
    let today: u32 = c.query_row("SELECT count(*) FROM pushed WHERE user_id = ?1 AND kind = ?2", params![user, kind], |r| r.get(0))?;
    let mut due = i18n::answering_blocking(store::language(c, user)?, || {
        let all: Vec<Reminder> = reminders::reminders(&board, zone)
            .into_iter()
            .filter(|r| r.at <= now && r.at > now - DAY && !sent.contains(&(r.task.id, r.at)) && ch.filter.passes(&board, r.task))
            .collect();
        let mut messages = Vec::new();
        if ch.remind {
            let held = |at: i64| ch.quiet.as_ref().is_some_and(|q| zone.holds(q, at));
            messages.extend(all.iter().filter(|r| r.at > now - LATE && !held(r.at)).map(|r| together(&[r], ch.hide)));
            if let Some((from, to)) = ch.quiet.as_ref().and_then(|q| zone.ended(q, now)) {
                let held: Vec<&Reminder> = all.iter().filter(|r| r.at >= from && r.at < to).collect();
                if !held.is_empty() {
                    messages.push(together(&held, ch.hide));
                }
            }
        }
        let digest = ch.digest.as_ref().and_then(|at| zone.just_passed(at, now)).filter(|day| digested != Some(day.as_str())).map(|day| {
            let m = digest_of(&board, ch, &day);
            (day, m)
        });
        let mut due = Due { messages, digest };
        if ch.kind == ChannelKind::Email {
            for m in due.messages.iter_mut().chain(due.digest.as_mut().and_then(|(_, m)| m.as_mut())) {
                m.note.body = signed(std::mem::take(&mut m.note.body));
            }
        }
        due
    });
    let mut room = A_DAY.saturating_sub(today as usize);
    let fits = due
        .messages
        .iter()
        .take_while(|m| {
            let fits = m.of.len() <= room;
            room = room.saturating_sub(m.of.len());
            fits
        })
        .count();
    if fits < due.messages.len() {
        tracing::warn!(user, kind, "over the reminders a day");
        due.messages.truncate(fits);
    }
    Ok(due)
}

/// One message of `rs`, the reminders earliest first: one alone as it comes, under its title; more, under
/// how many, a line each.
fn together(rs: &[&Reminder], hide: bool) -> Message {
    let note =
        match rs {
            [r] if !hide => Note {
                title: r.task.title.as_str().to_owned(),
                body: r.body.clone(),
                time: r.when.clone(),
                folder: r.place.clone(),
                task: Some(r.task.id),
            },
            [_] => Note::new(tr!("NextTodo 提醒"), tr!("有 {{count}} 项提醒", count = 1)),
            _ if hide => Note::new(tr!("{{count}} 项提醒", count = rs.len()), String::new()),
            _ => Note::new(
                tr!("{{count}} 项提醒", count = rs.len()),
                rs.iter()
                    .map(|r| {
                        if r.body.is_empty() {
                            r.task.title.as_str().to_owned()
                        } else {
                            format!("{} · {}", r.task.title.as_str(), r.body)
                        }
                    })
                    .collect::<Vec<_>>()
                    .join("\n"),
            ),
        };
    Message { note, of: rs.iter().map(|r| (r.task.id, r.at)).collect() }
}

/// The digest of `date`, of the tasks `ch` lets through; none when there are none.
fn digest_of(b: &Board, ch: &Channel, date: &Date) -> Option<Message> {
    let left: Vec<_> = reminders::digest(b, date).into_iter().filter(|t| ch.filter.passes(b, t)).collect();
    let titles = if ch.hide { String::new() } else { left.iter().map(|t| t.title.as_str()).collect::<Vec<_>>().join("、") };
    (!left.is_empty())
        .then(|| Message { note: Note::new(tr!("今天仍有 {{count}} 项未完成", count = left.len()), titles), of: Vec::new() })
}

/// An email's `body` with how to turn its reminders off under it.
fn signed(body: String) -> String {
    let off = tr!("可在 NextTodo 的“设置 → 提醒 → 邮件”中关闭。");
    if body.is_empty() { off } else { format!("{body}\n\n{off}") }
}

impl Local {
    /// The quiet hours `q` that end on `day`, as the moments they begin and end: a time the clocks skip
    /// as long after it as they skip, as reminders have it.
    fn quiet(&self, q: &Quiet, day: &Date) -> Option<(i64, i64)> {
        let began = if q.from < q.to { day.clone() } else { day.minus(1) };
        Some((self.moment(&began, &q.from)?, self.moment(day, &q.to)?))
    }

    /// Whether quiet hours `q` hold a reminder that comes at moment `at`: those ending that day, or the
    /// next, over midnight.
    fn holds(&self, q: &Quiet, at: i64) -> bool {
        let Some((day, _)) = self.clock(at) else { return false };
        [day.plus(1), day].iter().any(|d| self.quiet(q, d).is_some_and(|(from, to)| from <= at && at < to))
    }

    /// The quiet hours `q` that ended not long before `now`, as the moments they begin and end.
    fn ended(&self, q: &Quiet, now: i64) -> Option<(i64, i64)> {
        self.quiet(q, &self.just_passed(&q.to, now)?)
    }

    /// The day, today or yesterday, it was `time` on not long before `now`: as the clock went past it,
    /// or past where it would be in an hour the clocks skip.
    fn just_passed(&self, time: &Time, now: i64) -> Option<Date> {
        let (today, _) = self.clock(now)?;
        [today.minus(1), today].into_iter().find(|day| self.moment(day, time).is_some_and(|at| at <= now && now - at < LATE))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quiet_hours_hold_and_end_by_the_local_clock_over_midnight_and_skipped_hours() {
        let time = |t: &str| Time::try_from(t.to_owned()).unwrap();
        let date = |d: &str| Date::try_from(d.to_owned()).unwrap();
        let quiet = |from: &str, to: &str| Quiet { from: time(from), to: time(to) };
        let shanghai = Local::named("Asia/Shanghai").unwrap();
        let at = |zone: &Local, d: &str, t: &str| zone.moment(&date(d), &time(t)).unwrap();
        let night = quiet("22:00", "07:00");
        let held = |d: &str, t: &str| shanghai.holds(&night, at(&shanghai, d, t));
        assert!(held("2025-11-01", "22:00") && held("2025-11-01", "23:30") && held("2025-11-02", "00:00") && held("2025-11-02", "06:59"));
        assert!(!held("2025-11-02", "07:00") && !held("2025-11-02", "12:00") && !held("2025-11-01", "21:59"));
        let window = Some((at(&shanghai, "2025-11-01", "22:00"), at(&shanghai, "2025-11-02", "07:00")));
        assert_eq!(shanghai.ended(&night, at(&shanghai, "2025-11-02", "07:00") + 30_000), window);
        assert_eq!(shanghai.ended(&night, at(&shanghai, "2025-11-02", "07:09")), window);
        assert_eq!(shanghai.ended(&night, at(&shanghai, "2025-11-02", "07:10")), None);
        assert_eq!(shanghai.ended(&night, at(&shanghai, "2025-11-02", "06:59")), None);
        // A digest at 23:59 the server sends a minute late, the next day.
        assert_eq!(shanghai.just_passed(&time("23:59"), at(&shanghai, "2025-11-02", "00:00")), Some(date("2025-11-01")));

        // In New York the clocks skip 02:00–03:00 on 2026-03-08: 02:30 comes as 03:30 does. A reminder at
        // 03:15 is held by hours ending at 02:30, to go out at 03:30, and not by hours starting then.
        let new_york = Local::named("America/New_York").unwrap();
        let (three_fifteen, three_thirty) = (at(&new_york, "2026-03-08", "03:15"), at(&new_york, "2026-03-08", "03:30"));
        let (ending, starting) = (quiet("23:00", "02:30"), quiet("02:30", "07:00"));
        assert!(new_york.holds(&ending, three_fifteen) && !new_york.holds(&ending, three_thirty));
        assert!(!new_york.holds(&starting, three_fifteen) && new_york.holds(&starting, three_thirty));
        assert_eq!(new_york.ended(&ending, three_thirty), Some((at(&new_york, "2026-03-07", "23:00"), three_thirty)));
        assert_eq!(new_york.ended(&ending, three_thirty - 60_000), None);
    }
}
