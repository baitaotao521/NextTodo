//! Random boards, as docs/random-tests.md has them: made here from a seed and written for the web app
//! to read, the results written for check.sh to compare with the web app's, and checked against the
//! rules of docs/design.md.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::PathBuf;

use nexttodo_core::board::{Board, Now, Snapshot, Status};
use nexttodo_core::calendar;
use nexttodo_core::model::{Access, Date, Folder, FolderId, Show, Task, TaskId, Time};
use nexttodo_core::reminders;
use rand::rngs::ChaCha8Rng;
use rand::seq::{IndexedRandom, SliceRandom};
use rand::{RngExt, SeedableRng};
use serde_json::{Value, json};

use super::{Case, Names, Utc, snapshot, status_name};

/// The batch `fixtures/random/board.jsonl` holds.
const SEED: u64 = 1;
const COUNT: usize = 200;

fn var(name: &str) -> Option<String> {
    std::env::var(name).ok()
}

#[test]
fn random_boards() {
    // As the TypeScript types are: into the repository, unless check.sh or random.sh says where; a seed
    // and a count of their own only there, the repository's being the batch it holds.
    let (input, seed, count) = match var("RANDOM_INPUT_DIR") {
        Some(dir) => (
            PathBuf::from(dir),
            var("RANDOM_SEED").map_or(SEED, |s| s.parse().unwrap()),
            var("RANDOM_COUNT").map_or(COUNT, |s| s.parse().unwrap()),
        ),
        None => (PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../../fixtures/random")), SEED, COUNT),
    };
    let mut rng = ChaCha8Rng::seed_from_u64(seed);
    let cases: Vec<Value> = (0..count).map(|i| case(&mut rng, i)).collect();
    std::fs::create_dir_all(&input).unwrap();
    let (path, text) = (input.join("board.jsonl"), lines(&cases));
    // Left alone when the same: a test reading it meanwhile, another session's, would find it cut short.
    if std::fs::read_to_string(&path).ok().as_deref() != Some(text.as_str()) {
        std::fs::write(&path, text).unwrap();
    }

    let mut results = Vec::new();
    let mut broken = Vec::new();
    for raw in &cases {
        let case: Case = serde_json::from_value(raw.clone()).unwrap();
        let mut names = Names::default();
        let snap = snapshot(&case, &mut names).shown();
        let me = names.id("me");
        let mut folders: Vec<(String, Option<FolderId>)> = vec![("/".to_owned(), None)];
        for f in &case.folders {
            let n = f["id"].as_str().unwrap();
            let id = serde_json::from_value(json!(names.id(n))).unwrap();
            // Not a plugin's hidden one, which the user's board leaves out (`Snapshot::shown`).
            if snap.folders.iter().any(|f| f.id == id) {
                folders.push((n.to_owned(), Some(id)));
            }
        }
        let now = Now {
            today: Date::try_from(case.today.clone().unwrap()).unwrap(),
            time: case.time.clone().map(|t| Time::try_from(t).unwrap()),
        };
        let board = Board::new(&snap, now.clone(), &me);
        let got = outputs(&board, &names, &folders);

        let mut shuffled = snap.clone();
        shuffled.folders.shuffle(&mut rng);
        shuffled.tasks.shuffle(&mut rng);
        shuffled.dependencies.shuffle(&mut rng);
        let other = outputs(&Board::new(&shuffled, now.clone(), &me), &names, &folders);
        let differ: Vec<&str> =
            got.as_object().unwrap().iter().filter(|(k, v)| other[k.as_str()] != **v).map(|(k, _)| k.as_str()).collect();
        if !differ.is_empty() {
            broken.push(format!("{}: the snapshot shuffled gives another {}", case.name, differ.join(", ")));
        }
        rules(&case.name, &snap, &board, &names, &folders, &mut broken);

        let mut line = json!({ "name": case.name });
        line.as_object_mut().unwrap().extend(got.as_object().unwrap().clone());
        results.push(line);
    }
    if let Some(dir) = var("RANDOM_OUTPUT_DIR") {
        std::fs::write(PathBuf::from(dir).join("board-rust.jsonl"), lines(&results)).unwrap();
    }

    assert!(broken.is_empty(), "{} broken:\n{}", broken.len(), broken.iter().take(20).cloned().collect::<Vec<_>>().join("\n"));
    // What the batch has to have, so that a generator gone wrong doesn't test less unseen.
    let statuses: HashSet<&str> = results
        .iter()
        .flat_map(|r| r["status"].as_object().unwrap().values())
        .flat_map(|s| s.as_str().unwrap().split(", "))
        .map(|s| s.split(' ').next().unwrap())
        .collect();
    for s in ["ready", "waiting", "not", "paused", "done", "dropped"] {
        assert!(statuses.contains(s), "no random case has a task {s}");
    }
    let some = |what: &str, has: &dyn Fn(&Value) -> bool| assert!(results.iter().any(has), "no random case has {what}");
    some("a task ready and left out of next", &|r| {
        r["status"].as_object().unwrap().iter().any(|(n, s)| s == "ready" && !r["next"].as_array().unwrap().contains(&json!(n)))
    });
    some("a task unlocking others", &|r| r["unlocks"].as_object().unwrap().values().any(|v| !v.as_array().unwrap().is_empty()));
    some("a deadline to make", &|r| !r["due_by"].as_object().unwrap().is_empty());
    some("a reminder", &|r| !r["reminders"].as_array().unwrap().is_empty());
    some("an end on the calendar", &|r| !r["agenda"]["done"].as_object().unwrap().is_empty());
    some("three steps", &|r| r["steps"].as_object().unwrap().values().any(|s| s[1].as_u64().is_some_and(|n| n >= 3)));
    let by_start = cases.iter().zip(&results).any(|(c, r)| {
        let spans = |name: &Value| c["tasks"].as_array().unwrap().iter().any(|t| t["id"] == *name && !t["due"]["from"].is_null());
        r["due_by"].as_object().unwrap().values().any(spans)
    });
    assert!(by_start, "no random case has a deadline to make by the start of a span");
}

fn lines(values: &[Value]) -> String {
    values.iter().map(|v| v.to_string() + "\n").collect()
}

/// A board in `fixtures/board.json`'s form, without what to expect: around 2026-11-12.
fn case(rng: &mut ChaCha8Rng, i: usize) -> Value {
    let base = Date::try_from("2026-11-12".to_owned()).unwrap();
    let day = |off: i64| (if off < 0 { base.minus(off.unsigned_abs() as u32) } else { base.plus(off as u32) }).as_str().to_owned();
    let today: i64 = rng.random_range(-3..=3);
    let mut c = json!({ "name": format!("random {i}"), "today": day(today), "folders": [], "tasks": [], "deps": [] });
    if rng.random_bool(0.7) {
        c["time"] = hm(rng).into();
    }

    let folders = rng.random_range(0..=4);
    let mut parents: Vec<Option<usize>> = Vec::new();
    for k in 0..folders {
        let mut f = json!({ "id": format!("F{k}"), "name": format!("F{k}"), "key": key(rng) });
        let parent = (k > 0 && rng.random_bool(0.5)).then(|| rng.random_range(0..k));
        if let Some(p) = parent {
            f["parent"] = format!("F{p}").into();
        }
        parents.push(parent);
        if rng.random_bool(0.3) {
            f["sort"] = sort(rng).into();
        }
        // A plugin's folder, at the top, which says what the user may do in it and where what is in it shows
        // (docs/design/plugins/folders.md).
        if parent.is_none() && rng.random_bool(0.2) {
            let access = *["edit", "view", "hidden"].choose(rng).unwrap();
            let mut plugin = json!({ "id": "a/p", "access": access });
            if access != "hidden" && rng.random_bool(0.6) {
                let show: Vec<&str> = ["tree", "next", "calendar", "reminders"].into_iter().filter(|_| rng.random_bool(0.5)).collect();
                plugin["show"] = show.into();
            }
            f["plugin"] = plugin;
        }
        c["folders"].as_array_mut().unwrap().push(f);
    }
    let root = |mut k: usize| {
        while let Some(p) = parents[k] {
            k = p;
        }
        k
    };
    let plugin = |k: usize| c["folders"][k]["plugin"].clone();
    let hidden_at: Vec<bool> = (0..folders).map(|k| plugin(k)["access"] == "hidden").collect();
    // F0 shared, by the user or with them, who may only view it; its tasks assigned to some of those in it who can
    // change it (docs/design/sharing.md). Not a plugin's folder hidden or left out of the tree, which can't be.
    let mut people: Vec<&str> = Vec::new();
    let sharable = folders > 0 && !hidden_at[0] && plugin(0)["show"].as_array().is_none_or(|s| s.contains(&json!("tree")));
    if sharable && rng.random_bool(0.4) {
        let owner = *["me", "ann"].choose(rng).unwrap();
        let members: Vec<&str> = if owner == "me" { vec!["bob"] } else { vec!["bob", "me"] };
        let viewers: Vec<&str> = members.iter().copied().filter(|_| rng.random_bool(0.3)).collect();
        c["shares"] = json!([{ "folder": "F0", "owner": owner, "members": members, "viewers": viewers }]);
        if rng.random_bool(0.4) {
            c["calendar_only_mine"] = json!(["F0"]);
        }
        people = std::iter::once(owner).chain(members).filter(|p| !viewers.contains(p)).collect();
    }
    let shared = c.get("shares").is_some();
    // Where tasks can be linked (docs/design/sharing.md, docs/design/plugins/folders.md): privately, in the
    // shared folder, or in a plugin's hidden one.
    let place = |f: Option<usize>| f.map(root).filter(|&r| (r == 0 && shared) || hidden_at[r]);
    if rng.random_bool(0.25) {
        c["root_sort"] = sort(rng).into();
    }
    let hidden: Vec<String> = (0..folders).filter(|_| rng.random_bool(0.15)).map(|k| format!("F{k}")).collect();
    if !hidden.is_empty() {
        c["hidden_from_next"] = hidden.into();
    }

    let n = rng.random_range(1..=10);
    let mut places = Vec::new();
    for k in 0..n {
        let mut t = json!({ "id": format!("T{k}"), "key": key(rng) });
        let mut folder = None;
        if folders > 0 && rng.random_bool(0.6) {
            let f = rng.random_range(0..folders);
            t["folder"] = format!("F{f}").into();
            folder = Some(f);
            if shared && root(f) == 0 && rng.random_bool(0.4) {
                let to: Vec<&str> = people.iter().copied().filter(|_| rng.random_bool(0.5)).collect();
                t["assignees"] = to.into();
            }
        }
        places.push(place(folder));
        if rng.random_bool(0.4) {
            t["created"] = (rng.random_range(0..=4u32) * 100).into();
        }
        // Its due day and time, and whether it repeats.
        let mut due: Option<(i64, Option<String>)> = None;
        let mut repeats = false;
        if rng.random_bool(0.5) {
            let off = today + rng.random_range(-5..=10);
            let mut d = json!({ "date": day(off) });
            let mut time = None;
            if rng.random_bool(0.4) {
                let at = hm(rng);
                d["time"] = at.clone().into();
                time = Some(at);
                if rng.random_bool(0.3) {
                    d["reminders"] = json!([{ "before": 0 }]);
                }
            }
            if rng.random_bool(0.35) {
                let unit = *["day", "week", "month"].choose(rng).unwrap();
                let from = *["due", "done"].choose(rng).unwrap();
                d["repeat"] = json!({ "every": rng.random_range(1..=3u32), "unit": unit, "from": from });
                repeats = true;
                if rng.random_bool(0.5) {
                    t["completions"] = json!({ "count": rng.random_range(1..=4u32), "last": day(today - rng.random_range(0..=7)) });
                }
            }
            // The start of its span (docs/design/dates.md#时段): earlier, at a time just when it has one.
            if rng.random_bool(0.3) {
                let mut from = match &time {
                    Some(at) => {
                        let start = hm(rng);
                        let back = if start < *at { rng.random_range(0..=2) } else { rng.random_range(1..=2) };
                        json!({ "date": day(off - back), "time": start })
                    }
                    None => json!({ "date": day(off - rng.random_range(1..=3)) }),
                };
                if rng.random_bool(0.3) {
                    from["reminders"] = if time.is_some() {
                        json!([{ "before": 0 }])
                    } else {
                        json!([{ "days": rng.random_range(0..=1), "time": hm(rng) }])
                    };
                }
                d["from"] = from;
            }
            t["due"] = d;
            due = Some((off, time));
        }
        // Not after it is due, nor later in the day.
        if rng.random_bool(0.3) {
            let mut start = today + rng.random_range(-3..=5);
            if let Some((off, _)) = &due {
                start = start.min(*off);
            }
            t["start"] = day(start).into();
            if rng.random_bool(0.4) {
                let mut at = hm(rng);
                if let Some((off, Some(time))) = &due
                    && *off == start
                {
                    at = at.min(time.clone());
                }
                t["start_time"] = at.into();
            }
        }
        // What repeats goes on rather than ends.
        if repeats {
            if rng.random_bool(0.2) {
                t["paused"] = true.into();
            }
        } else {
            let ended = rng.random_range(0..100);
            if ended < 28 {
                t["done_at"] = rng.random_range(1..=4u32).into();
                t["dropped"] = (ended >= 20).into();
            }
        }
        c["tasks"].as_array_mut().unwrap().push(t);
    }

    // A random order the dependencies go along, so that they make no cycle.
    let mut order: Vec<usize> = (0..n).collect();
    order.shuffle(rng);
    let p = *[0.1, 0.25, 0.5].choose(rng).unwrap();
    for a in 0..n {
        for b in a + 1..n {
            if rng.random_bool(p) && places[order[a]] == places[order[b]] {
                c["deps"].as_array_mut().unwrap().push(json!([format!("T{}", order[a]), format!("T{}", order[b])]));
            }
        }
    }
    c
}

fn hm(rng: &mut ChaCha8Rng) -> String {
    format!("{:02}:{:02}", rng.random_range(0..24u32), [0, 30].choose(rng).unwrap())
}

/// Few, so that tasks share them.
fn key(rng: &mut ChaCha8Rng) -> String {
    format!("a{}", rng.random_range(0..8u32))
}

fn sort(rng: &mut ChaCha8Rng) -> &'static str {
    ["due", "start", "created"].choose(rng).unwrap()
}

/// What a board gives, by name, as the web app's test writes it too.
fn outputs(board: &Board, names: &Names, folders: &[(String, Option<FolderId>)]) -> Value {
    let list = |tasks: Vec<&Task>| tasks.into_iter().map(|t| names.name(t)).collect::<Vec<_>>();
    let tasks: Vec<&Task> = board.tasks().collect();
    let per_task = |of: &dyn Fn(&Task) -> Value| tasks.iter().map(|t| (names.name(t), of(t))).collect::<BTreeMap<_, _>>();
    let per_folder = |of: &dyn Fn(Option<FolderId>) -> Value| folders.iter().map(|(n, f)| (n.clone(), of(*f))).collect::<BTreeMap<_, _>>();
    let steps = board.steps();
    let mut told: Vec<(String, String, String)> = reminders::reminders(board, &Utc)
        .into_iter()
        .map(|r| {
            let at = Now::utc(r.at);
            (names.name(r.task), format!("{} {}", at.today.as_str(), at.time.unwrap().as_str()), r.body)
        })
        .collect();
    told.sort_by(|a, b| (&a.1, &a.0).cmp(&(&b.1, &b.0)));
    let today = &board.now().today;
    let agenda = calendar::agenda(board, today, 21);
    let due: BTreeMap<String, Vec<String>> = agenda
        .days
        .into_iter()
        .map(|(day, list)| (day.as_str().to_owned(), list.iter().map(|d| names.name(d.task) + if d.later { "+" } else { "" }).collect()))
        .collect();
    let done: BTreeMap<String, Vec<String>> = calendar::ended_between(board, today, &today.plus(20))
        .into_iter()
        .map(|(day, list)| {
            (day.as_str().to_owned(), list.iter().map(|d| names.name(d.task) + if d.record.is_some() { "✓" } else { "" }).collect())
        })
        .collect();
    json!({
        "status": per_task(&|t| status_name(board.status(t)).into()),
        "unlocks": per_task(&|t| list(board.unlocks(t)).into()),
        "open_after": per_task(&|t| list(board.open_after(t)).into()),
        "steps": per_task(&|t| json!(steps.get(&t.id))),
        "completions": per_task(&|t| json!(board.completions_of(t))),
        "order": per_folder(&|f| list(board.tasks_in(f)).into()),
        "within": per_folder(&|f| {
            let mut all = list(board.within(f));
            all.sort();
            all.into()
        }),
        "in_next": per_folder(&|f| list(board.next().into_iter().filter(|t| board.in_next(t, f)).collect()).into()),
        "paths": per_folder(&|f| board.path(f).into()),
        "next": list(board.next()),
        "next_start": board.next_start().map(|(d, t)| t.map_or_else(|| d.as_str().to_owned(), |t| format!("{} {}", d.as_str(), t.as_str()))),
        "due_by": board.due_by().into_iter().map(|(id, (s, _))| (names.name(board.task(id).unwrap()), names.name(s))).collect::<BTreeMap<_, _>>(),
        "reminders": told,
        "digest": list(reminders::digest(board, today)),
        "agenda": { "overdue": list(agenda.overdue), "due": due, "done": done },
    })
}

/// When `t` is due, to compare: a date without a time is the end of that day.
fn deadline(t: &Task) -> Option<(String, String)> {
    t.due.as_ref().map(|d| (d.date.as_str().to_owned(), d.at.as_ref().map_or("24:00".to_owned(), |at| at.time.as_str().to_owned())))
}

/// When what comes before `t` is to be done by: the start of its span, a date alone at the start of that
/// day, or else when it is due (docs/design/dates.md#后续的截止).
fn to_make(t: &Task) -> Option<(String, String)> {
    match t.due.as_ref().and_then(|d| d.from.as_ref()) {
        Some(f) => Some((f.date.as_str().to_owned(), f.at.as_ref().map_or("00:00".to_owned(), |at| at.time.as_str().to_owned()))),
        None => deadline(t),
    }
}

/// The rules docs/random-tests.md lists, each as the design says it rather than as the board works it out.
fn rules(c: &str, snap: &Snapshot, board: &Board, names: &Names, folders: &[(String, Option<FolderId>)], broken: &mut Vec<String>) {
    let now = board.now();
    let me = board.me();
    let by_id: HashMap<TaskId, &Task> = snap.tasks.iter().map(|t| (t.id, t)).collect();
    let mut after: HashMap<TaskId, Vec<TaskId>> = HashMap::new();
    for d in &snap.dependencies {
        after.entry(d.before).or_default().push(d.after);
    }
    let name = |id: &TaskId| names.name(by_id[id]);

    for t in board.tasks() {
        let n = names.name(t);
        // docs/design.md#派生状态: those still to do only where no prerequisite repeats.
        let before = board.before(t);
        let want = if t.done_at.is_some() {
            Some(if t.dropped { Status::Dropped } else { Status::Done })
        } else if t.paused {
            Some(Status::Paused)
        } else if before.iter().all(|p| !p.repeats()) {
            let on = before.iter().filter(|p| p.done_at.is_none()).count();
            let not_started = t.start.as_ref().is_some_and(|s| {
                s > &now.today || (s == &now.today && t.start_time.as_ref().zip(now.time.as_ref()).is_some_and(|(at, now)| at > now))
            });
            Some(if on == 0 && !not_started { Status::Ready } else { Status::Waiting { on, not_started } })
        } else {
            None
        };
        if let Some(want) = want
            && board.status(t) != want
        {
            broken.push(format!("{c}: {n} is {}, the rules say {}", status_name(board.status(t)), status_name(want)));
        }
        // docs/design/repeat.md#暂停: what has ended or is paused holds up nothing, and what is open and has not
        // repeated yet always does.
        let open = t.done_at.is_none() && !t.paused;
        if board.holds_up(t) != open && (!open || t.completions.is_none()) {
            broken.push(format!("{c}: {n} holds up the tasks after it: {}", board.holds_up(t)));
        }
        // What it unlocks is what becomes ready once it is done.
        if t.done_at.is_none() && !t.repeats() {
            let mut done = snap.clone();
            done.tasks.iter_mut().find(|x| x.id == t.id).unwrap().done_at = Some(9);
            let then = Board::new(&done, now.clone(), me);
            let mut want: Vec<String> = board
                .after(t)
                .into_iter()
                .filter(|a| board.status(a) != Status::Ready && then.status(then.task(a.id).unwrap()) == Status::Ready)
                .map(|a| names.name(a))
                .collect();
            let mut got: Vec<String> = board.unlocks(t).into_iter().map(|a| names.name(a)).collect();
            want.sort();
            got.sort();
            if got != want {
                broken.push(format!("{c}: {n} unlocks {got:?}, done it makes {want:?} ready"));
            }
        }
    }

    // docs/design.md#排序: each task once; open ones after those they depend on through open tasks; the
    // ended ones after, the latest first.
    for (f_name, f) in folders {
        let list = board.tasks_in(*f);
        let mut got: Vec<TaskId> = list.iter().map(|t| t.id).collect();
        let mut want: Vec<TaskId> = snap.tasks.iter().filter(|t| t.folder_id == *f).map(|t| t.id).collect();
        got.sort();
        want.sort();
        if got != want {
            broken.push(format!("{c}: {f_name} lists other tasks than those in it"));
            continue;
        }
        let pos: HashMap<TaskId, usize> = list.iter().enumerate().map(|(i, t)| (t.id, i)).collect();
        let open = list.iter().take_while(|t| t.done_at.is_none()).count();
        if list[open..].iter().any(|t| t.done_at.is_none()) || list[open..].windows(2).any(|w| w[0].done_at < w[1].done_at) {
            broken.push(format!("{c}: {f_name} lists the ended tasks out of place"));
        }
        for a in &list[..open] {
            let mut seen = HashSet::new();
            let mut todo = after.get(&a.id).cloned().unwrap_or_default();
            while let Some(x) = todo.pop() {
                if by_id[&x].done_at.is_some() || !seen.insert(x) {
                    continue;
                }
                if pos.get(&x).is_some_and(|&px| px < pos[&a.id]) {
                    broken.push(format!("{c}: {f_name} lists {} before {}, which it depends on", name(&x), names.name(a)));
                }
                todo.extend(after.get(&x).into_iter().flatten());
            }
        }
    }

    // docs/design.md#接下来: all that is ready and the user's to do, where what is in its folder may show;
    // those with a deadline to make first, the earliest first. The user's: not in a plugin's view-only folder,
    // nor in a shared one they may only view or where it is assigned to others only (docs/design/sharing.md);
    // shown, unless a plugin's folder it is in leaves “接下来” out (docs/design/plugins/folders.md).
    let folder: HashMap<FolderId, &Folder> = snap.folders.iter().map(|f| (f.id, f)).collect();
    let around = |f: Option<FolderId>| std::iter::successors(f.map(|id| folder[&id]), |f| f.parent_id.map(|p| folder[&p]));
    let to_do = |t: &Task| {
        let viewed = around(t.folder_id).any(|f| f.plugin.as_ref().is_some_and(|p| p.access == Access::View));
        let share = around(t.folder_id).find_map(|f| snap.shares.iter().find(|s| s.folder_id == f.id));
        let edits = share.is_none_or(|s| s.owner == me || (s.members.iter().any(|m| m == me) && !s.viewers.iter().any(|v| v == me)));
        let assigned = share.is_none() || t.assignees.is_empty() || t.assignees.iter().any(|a| a == me);
        let shown = around(t.folder_id).all(|f| f.plugin.as_ref().and_then(|p| p.show.as_ref()).is_none_or(|s| s.contains(&Show::Next)));
        !viewed && edits && assigned && shown
    };
    let next = board.next();
    let ready: HashSet<TaskId> = board.tasks().filter(|t| board.status(t) == Status::Ready && to_do(t)).map(|t| t.id).collect();
    if next.len() != ready.len() || next.iter().map(|t| t.id).collect::<HashSet<_>>() != ready {
        broken.push(format!("{c}: next lists other tasks than the ready ones"));
    }
    let due_by = board.due_by();
    let leads: Vec<_> =
        next.iter().map(|t| due_by.get(&t.id).map_or_else(|| deadline(t), |(s, _)| to_make(s))).map(|d| (d.is_none(), d)).collect();
    if leads.windows(2).any(|w| w[0] > w[1]) {
        broken.push(format!("{c}: next lists tasks out of their deadlines' order"));
    }

    // docs/design/dates.md#后续的截止: along those holding up the open tasks after them, the soonest
    // deadline of those not ended nor paused, or the start of its span, when before its own; at once, the
    // first by ID.
    for t in board.tasks() {
        let mut want = None;
        if board.holds_up(t) {
            let mut seen = HashSet::new();
            let mut todo = vec![t.id];
            let mut soonest: Option<((String, String), TaskId)> = None;
            while let Some(id) = todo.pop() {
                for a in after.get(&id).into_iter().flatten() {
                    let at = by_id[a];
                    if at.done_at.is_some() || at.paused || !seen.insert(*a) {
                        continue;
                    }
                    if let Some(d) = to_make(at)
                        && soonest.as_ref().is_none_or(|s| (&d, *a) < (&s.0, s.1))
                    {
                        soonest = Some((d, *a));
                    }
                    if board.holds_up(at) {
                        todo.push(*a);
                    }
                }
            }
            want = soonest.filter(|(d, _)| deadline(t).is_none_or(|own| *d < own)).map(|(_, id)| id);
        }
        let got = due_by.get(&t.id).map(|(s, _)| s.id);
        if got != want {
            let n = |id: Option<TaskId>| id.map(|i| name(&i));
            broken.push(format!("{c}: {} goes by the deadline of {:?}, the rules say {:?}", names.name(t), n(got), n(want)));
        }
    }

    // docs/design.md#关联进度: a step after the one it depends on, and within all of them.
    let steps = board.steps();
    for d in &snap.dependencies {
        let (a, b) = (steps.get(&d.before), steps.get(&d.after));
        if a.zip(b).is_none_or(|(a, b)| b.0 <= a.0 || a.0 > a.1 || b.0 > b.1) {
            broken.push(format!("{c}: {} is step {a:?}, {} after it {b:?}", name(&d.before), name(&d.after)));
        }
    }
}
