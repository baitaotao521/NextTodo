//! The rules of changes as `fixtures/apply.json` has them; the web app applies the same cases locally
//! (apps/web/src/domain/apply-fixtures.test.ts). Names stand for ids: each is given one as it first
//! comes, and the snapshot is read back in names.

use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;

use crate::common::{TestApp, id};
use axum::http::StatusCode;
use nexttodo_core::model::{AiJobId, JobState, SortKey};
use nexttodo_server::mutate::{self, Actor};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use tokio::sync::Semaphore;

mod random;

#[derive(Deserialize)]
struct Case {
    name: String,
    me: Option<String>,
    #[serde(default)]
    folders: Vec<GivenFolder>,
    /// Whether the plugin makes the changes, `prior` and `ops`.
    #[serde(default)]
    by_plugin: bool,
    /// Who installed the plugin: the user the case is about, when it has the plugin's folders or changes.
    installed: Option<Vec<String>>,
    #[serde(default)]
    shares: Vec<GivenShare>,
    #[serde(default)]
    tasks: Vec<GivenTask>,
    #[serde(default)]
    deps: Vec<(String, String)>,
    /// Attachment, the task or AI job it belongs to.
    #[serde(default)]
    attachments: Vec<(String, String)>,
    /// AI job, folder, state.
    #[serde(default)]
    jobs: Vec<(String, Option<String>, JobState)>,
    #[serde(default)]
    prior: Vec<Batch>,
    #[serde(default)]
    no_effects: bool,
    /// None in the random cases (random.rs), whose batches are all compared.
    #[serde(default)]
    ops: Vec<Value>,
    /// The day on the device the change is made on.
    today: Option<String>,
    error: Option<Value>,
    expect: Option<Map<String, Value>>,
}

#[derive(Deserialize)]
struct Batch {
    id: String,
    ops: Vec<Value>,
    today: Option<String>,
    /// Whether the plugin makes it, as all changes are when the case says so.
    #[serde(default)]
    by_plugin: bool,
}

/// Folder, parent, and what others can do in it when it is the plugin's own.
#[derive(Deserialize)]
struct GivenFolder(String, Option<String>, #[serde(default)] Option<String>);

/// The plugin the cases' own folders and changes are of, installed from a file.
const PLUGIN: &str = "file/pomodoro";

/// Task, folder, assignees, tags.
#[derive(Deserialize)]
struct GivenTask(String, Option<String>, #[serde(default)] Vec<String>, #[serde(default)] Vec<String>);

/// Folder, owner, members, those of them who can only view it.
#[derive(Deserialize)]
struct GivenShare(String, String, Vec<String>, #[serde(default)] Vec<String>);

/// The fields of operations that hold ids of things, and of users.
const THINGS: [&str; 10] = ["id", "folder_id", "parent_id", "task_id", "job_id", "before", "after", "mutation", "file", "was"];
const USERS: [&str; 4] = ["assign", "unassign", "assignees", "user_id"];

/// The test server with Alice, Bob and Carol, and the ids names stand for.
struct World {
    t: TestApp,
    /// Whether the changes submitted are the plugin's.
    plugin: bool,
    secrets: HashMap<String, String>,
    ids: HashMap<String, String>,
    names: HashMap<String, String>,
}

impl World {
    async fn new() -> Self {
        let t = TestApp::new();
        let alice = t.admin().await;
        let mut w = World { plugin: false, secrets: HashMap::new(), ids: HashMap::new(), names: HashMap::new(), t };
        for name in ["bob", "carol"] {
            let secret = w.t.user(&alice, name).await;
            w.secrets.insert(name.into(), secret);
        }
        w.secrets.insert("alice".into(), alice);
        for name in ["alice", "bob", "carol"] {
            let user = w.t.me(&w.secrets[name]).await;
            w.named(name, user);
        }
        w
    }

    fn named(&mut self, name: &str, id: String) {
        self.names.insert(id.clone(), name.to_owned());
        self.ids.insert(name.to_owned(), id);
    }

    /// The id `name` stands for, a new one the first time.
    fn id(&mut self, name: &str) -> String {
        if !self.ids.contains_key(name) {
            self.named(name, id());
        }
        self.ids[name].clone()
    }

    /// `op` with ids in place of names.
    fn op(&mut self, op: &Value) -> Value {
        let mut op = op.clone();
        for (key, value) in op.as_object_mut().unwrap() {
            // The devices a plugin is on, not where it is on all of them or none.
            if key == "on"
                && let Value::Array(names) = value
            {
                *value = names.iter().map(|n| json!(self.id(n.as_str().unwrap()))).collect();
            } else if THINGS.contains(&key.as_str()) || USERS.contains(&key.as_str()) {
                match value {
                    Value::String(name) => *value = json!(self.id(name)),
                    Value::Array(names) => *value = names.iter().map(|n| json!(self.id(n.as_str().unwrap()))).collect(),
                    _ => {}
                }
            }
        }
        op
    }

    async fn mutate(&mut self, by: &str, ops: &[Value], today: Option<&str>) -> (StatusCode, Value) {
        self.submit(by, id(), ops, today).await
    }

    async fn submit(&mut self, by: &str, mutation: String, ops: &[Value], today: Option<&str>) -> (StatusCode, Value) {
        let ops: Vec<Value> = ops.iter().map(|op| self.op(op)).collect();
        // What is saved back is uploaded first.
        for op in ops.iter().filter(|op| op["op"] == "attachment.save") {
            assert_eq!(self.t.upload(&self.secrets[by], op["file"].as_str().unwrap(), "text/plain", b"1").await.status, StatusCode::OK);
        }
        let mut m = json!({ "id": mutation, "ops": ops });
        if let Some(today) = today {
            m["today"] = today.into();
        }
        if self.plugin {
            m["plugin"] = PLUGIN.into();
        }
        let r = self.t.call("POST", "/mutations", Some(&self.secrets[by]), Some(m)).await;
        (r.status, r.body)
    }

    async fn given(&mut self, by: &str, ops: Vec<Value>) {
        let (status, body) = self.mutate(by, &ops, None).await;
        assert_eq!(status, StatusCode::OK, "{body}");
    }

    fn name(&self, id: &Value) -> Value {
        id.as_str().map_or(Value::Null, |id| json!(self.names[id]))
    }

    /// What the case looks at of `user`'s data, in names.
    async fn seen(&self, user: &str) -> Map<String, Value> {
        self.seen_in(&self.t.snapshot(&self.secrets[user]).await)
    }

    /// The same of snapshot `snap`.
    fn seen_in(&self, snap: &Value) -> Map<String, Value> {
        let all = |key: &str| snap[key].as_array().unwrap().clone();
        let by = |key: &str, of: &dyn Fn(&Value) -> Value| -> Value {
            all(key).iter().map(|v| (self.names[v["id"].as_str().unwrap()].clone(), of(v))).collect::<Map<_, _>>().into()
        };
        let mut deps: Vec<Value> = all("dependencies").iter().map(|d| json!([self.name(&d["before"]), self.name(&d["after"])])).collect();
        deps.sort_by_key(Value::to_string);
        let assignees: Map<String, Value> = all("tasks")
            .iter()
            .filter(|t| !t["assignees"].as_array().unwrap().is_empty())
            .map(|t| {
                let mut people: Vec<Value> = t["assignees"].as_array().unwrap().iter().map(|u| self.name(u)).collect();
                people.sort_by_key(Value::to_string);
                (self.names[t["id"].as_str().unwrap()].clone(), people.into())
            })
            .collect();
        let mut seen = Map::new();
        seen.insert("folders".into(), by("folders", &|f| self.name(&f["parent_id"])));
        seen.insert("folder_names".into(), by("folders", &|f| f["name"].clone()));
        seen.insert("sorts".into(), by("folders", &|f| f["sort_by"].clone()));
        let descriptions: Map<String, Value> = all("folders")
            .iter()
            .filter(|f| f["description"] != "")
            .map(|f| (self.names[f["id"].as_str().unwrap()].clone(), f["description"].clone()))
            .collect();
        seen.insert("descriptions".into(), descriptions.into());
        seen.insert("tasks".into(), by("tasks", &|t| self.name(&t["folder_id"])));
        seen.insert("titles".into(), by("tasks", &|t| t["title"].clone()));
        seen.insert("dues".into(), by("tasks", &|t| t["due"].clone()));
        seen.insert("deps".into(), deps.into());
        seen.insert("assignees".into(), assignees.into());
        let tags: Map<String, Value> = all("tasks")
            .iter()
            .filter(|t| !t["tags"].is_null())
            .map(|t| (self.names[t["id"].as_str().unwrap()].clone(), t["tags"].clone()))
            .collect();
        seen.insert("tags".into(), tags.into());
        seen.insert(
            "attachments".into(),
            by("attachments", &|a| self.name(if a["task_id"].is_null() { &a["job_id"] } else { &a["task_id"] })),
        );
        seen.insert("jobs".into(), by("ai_jobs", &|j| j["state"].clone()));
        seen.insert("job_folders".into(), by("ai_jobs", &|j| self.name(&j["folder_id"])));
        let access: Map<String, Value> = all("folders")
            .iter()
            .filter(|f| !f["plugin"].is_null())
            .map(|f| (self.names[f["id"].as_str().unwrap()].clone(), f["plugin"]["access"].clone()))
            .collect();
        seen.insert("access".into(), access.into());
        let due: Map<String, Value> = all("tasks")
            .iter()
            .filter(|t| !t["due"].is_null())
            .map(|t| (self.names[t["id"].as_str().unwrap()].clone(), t["due"]["date"].clone()))
            .collect();
        seen.insert("due".into(), due.into());
        let start_reminders: Map<String, Value> = all("tasks")
            .iter()
            .filter(|t| !t["start_reminders"].is_null())
            .map(|t| (self.names[t["id"].as_str().unwrap()].clone(), t["start_reminders"].clone()))
            .collect();
        seen.insert("start_reminders".into(), start_reminders.into());
        let ended: Map<String, Value> = all("tasks")
            .iter()
            .filter(|t| !t["done_at"].is_null())
            .map(|t| (self.names[t["id"].as_str().unwrap()].clone(), json!(if t["dropped"] == true { "dropped" } else { "done" })))
            .collect();
        seen.insert("ended".into(), ended.into());
        let mut dropped: Vec<String> =
            all("tasks").iter().filter(|t| t["dropped"] == true).map(|t| self.names[t["id"].as_str().unwrap()].clone()).collect();
        dropped.sort();
        seen.insert("dropped".into(), dropped.into());
        seen.insert("done_at".into(), by("tasks", &|t| t["done_at"].clone()));
        seen.insert("start".into(), by("tasks", &|t| t["start"].clone()));
        seen.insert("completions".into(), by("tasks", &|t| t["completions"].clone()));
        let mut records: Vec<Value> = all("completions")
            .iter()
            .map(|r| {
                let mut seen = vec![self.name(&r["task_id"]), r["due"].clone(), r["again"].clone(), r["done"].clone()];
                if r["deleted"] == true {
                    seen.push("deleted".into());
                }
                Value::from(seen)
            })
            .collect();
        records.sort_by_key(Value::to_string);
        seen.insert("records".into(), records.into());
        let mut repeating: Vec<String> =
            all("tasks").iter().filter(|t| !t["due"]["repeat"].is_null()).map(|t| self.names[t["id"].as_str().unwrap()].clone()).collect();
        repeating.sort();
        seen.insert("repeating".into(), repeating.into());
        let mut paused: Vec<String> =
            all("tasks").iter().filter(|t| t["paused"] == true).map(|t| self.names[t["id"].as_str().unwrap()].clone()).collect();
        paused.sort();
        seen.insert("paused".into(), paused.into());
        let mut order: Vec<(String, String)> = all("tasks")
            .iter()
            .map(|t| (t["sort_key"].as_str().unwrap().to_owned(), self.names[t["id"].as_str().unwrap()].clone()))
            .collect();
        order.sort();
        seen.insert("order".into(), order.into_iter().map(|(_, name)| name).collect::<Vec<_>>().into());
        seen.insert("sort_keys".into(), by("tasks", &|t| t["sort_key"].clone()));
        let prefs = &snap["prefs"];
        let listed = |key: &str| if prefs[key].is_null() { json!([]) } else { prefs[key].clone() };
        seen.insert("prefs".into(), json!({ "tag_styles": listed("tag_styles"), "filters": listed("filters") }));
        seen.insert("theme".into(), json!({ "theme": prefs["theme"], "plugin_theme": prefs["plugin_theme"] }));
        let request = |r: &Value| if r.is_null() { Value::Null } else { json!({ "lock": r["lock"], "by": r["by"] }) };
        seen.insert(
            "devices".into(),
            by("devices", &|d| json!({ "app": d["app"], "kind": d["kind"], "locked": d["locked"], "request": request(&d["request"]) })),
        );
        let plugins: Map<String, Value> = all("plugins")
            .iter()
            .map(|p| {
                let on = match &p["on"] {
                    Value::Array(ids) => {
                        let mut names: Vec<Value> = ids.iter().map(|id| self.name(id)).collect();
                        names.sort_by_key(Value::to_string);
                        names.into()
                    }
                    on => on.clone(),
                };
                (p["id"].as_str().unwrap().to_owned(), on)
            })
            .collect();
        seen.insert("plugins".into(), plugins.into());
        let people = |list: &Value| {
            let mut names: Vec<Value> = list.as_array().into_iter().flatten().map(|u| self.name(u)).collect();
            names.sort_by_key(Value::to_string);
            names
        };
        let shares: Map<String, Value> = all("shares")
            .iter()
            .map(|sh| {
                let folder = self.names[sh["folder_id"].as_str().unwrap()].clone();
                (folder, json!({ "owner": self.name(&sh["owner"]), "members": people(&sh["members"]), "viewers": people(&sh["viewers"]) }))
            })
            .collect();
        seen.insert("shares".into(), shares.into());
        seen
    }
}

/// Makes what the case gives, each thing by whoever has it: the owner of the shared folder it is
/// in, otherwise the user the case is about.
async fn give(w: &mut World, c: &Case, me: &str) {
    let shared: HashMap<&str, &str> = c.shares.iter().map(|GivenShare(f, owner, ..)| (f.as_str(), owner.as_str())).collect();
    let parents: HashMap<&str, Option<&str>> = c.folders.iter().map(|GivenFolder(f, p, _)| (f.as_str(), p.as_deref())).collect();
    let access: HashMap<&str, &str> = c.folders.iter().filter_map(|GivenFolder(f, _, a)| Some((f.as_str(), a.as_deref()?))).collect();
    // What is in the plugin's folders others can't change, the plugin makes.
    let plugins = |folder: Option<&str>| {
        let mut cur = folder;
        while let Some(f) = cur {
            if let Some(a) = access.get(f) {
                return *a != "edit";
            }
            cur = parents[f];
        }
        false
    };
    if !access.is_empty() || c.by_plugin {
        for user in c.installed.clone().unwrap_or_else(|| vec![me.to_owned()]) {
            let (status, checked) = crate::plugins::check(&w.t, &w.secrets[user.as_str()], &crate::plugins::package("1.0.0")).await;
            assert_eq!(status, StatusCode::OK, "{checked}");
            assert_eq!(w.t.mutate(&w.secrets[user.as_str()], json!([crate::plugins::install(&checked)])).await.status, StatusCode::OK);
        }
    }
    let owner = |folder: Option<&str>| {
        let mut cur = folder;
        while let Some(f) = cur {
            if let Some(owner) = shared.get(f) {
                return owner.to_string();
            }
            cur = parents[f];
        }
        me.to_owned()
    };
    for GivenFolder(f, parent, access) in &c.folders {
        w.plugin = access.is_some() || plugins(parent.as_deref());
        w.given(&owner(Some(f)), vec![json!({ "op": "folder.create", "id": f, "name": f, "parent_id": parent, "access": access })]).await;
    }
    for GivenShare(f, by, members, viewers) in &c.shares {
        let added = members.iter().map(|m| json!({ "op": "share.add", "folder_id": f, "username": m }));
        let ops =
            added.chain(viewers.iter().map(|v| json!({ "op": "share.role", "folder_id": f, "user_id": v, "role": "view" }))).collect();
        w.plugin = plugins(Some(f));
        w.given(by, ops).await;
    }
    w.plugin = false;
    let mut task_owner = HashMap::new();
    let mut task_folder = HashMap::new();
    // In the order given, as the web app's side has them.
    let mut key = None;
    for GivenTask(task, folder, assignees, tags) in &c.tasks {
        let by = owner(folder.as_deref());
        key = Some(SortKey::after(key.as_ref()));
        let op = json!({ "op": "task.create", "id": task, "title": task, "folder_id": folder, "sort_key": key, "assignees": assignees, "tags": tags });
        w.plugin = plugins(folder.as_deref());
        w.given(&by, vec![op]).await;
        w.plugin = false;
        task_owner.insert(task.as_str(), by);
        task_folder.insert(task.as_str(), folder.as_deref());
    }
    for (before, after) in &c.deps {
        w.plugin = plugins(task_folder[before.as_str()]) || plugins(task_folder[after.as_str()]);
        w.given(&task_owner[before.as_str()].clone(), vec![json!({ "op": "dep.add", "before": before, "after": after })]).await;
        w.plugin = false;
    }
    for (job, folder, _) in &c.jobs {
        let op = json!({ "op": "ai_job.create", "id": job, "text": "整理", "local_time": "2026-11-23 10:00 星期一", "folder_id": folder });
        w.given(me, vec![op]).await;
    }
    for (a, of) in &c.attachments {
        let by = task_owner.get(of.as_str()).cloned().unwrap_or_else(|| me.to_owned());
        let file = w.id(a);
        assert_eq!(w.t.upload(&w.secrets[&by], &file, "text/plain", b"1").await.status, StatusCode::OK);
        let holder = if task_owner.contains_key(of.as_str()) { "task_id" } else { "job_id" };
        let op = json!({ "op": "attachment.add", "id": a, "name": format!("{a}.txt"), "type": "text/plain", "size": 1, holder: of });
        w.given(&by, vec![op]).await;
    }
    for (job, _, state) in &c.jobs {
        // On as the server's AI organizing takes it: from waiting to running, and then on.
        let steps = match state {
            JobState::Waiting => vec![],
            JobState::Running => vec![(JobState::Waiting, JobState::Running)],
            _ => vec![(JobState::Waiting, JobState::Running), (JobState::Running, *state)],
        };
        let (user, id) = (w.ids[me].clone(), serde_json::from_value::<AiJobId>(json!(w.ids[job])).unwrap());
        let now = w.t.state.clock.now();
        w.t.state
            .db
            .call(move |c| {
                let actor = Actor { user: &user, token_id: "", via: Some("AI 整理"), plugin: None };
                for (from, to) in steps {
                    let error = (to == JobState::Failed).then(|| "模型接口出错".to_owned());
                    mutate::set_job_state(c, &actor, id, from, to, error, now)?;
                }
                Ok(())
            })
            .await
            .unwrap();
    }
}

// On threads of their own: each case has a server. As many at once as there are cores, as the random
// ones (random.rs).
#[tokio::test(flavor = "multi_thread")]
async fn changes_go_as_the_fixtures_say() {
    let cases: Vec<Case> = serde_json::from_str(include_str!("../../../../fixtures/apply.json")).unwrap();
    let at_once = Arc::new(Semaphore::new(std::thread::available_parallelism().unwrap().get()));
    let mut runs = tokio::task::JoinSet::new();
    for c in cases {
        let at_once = at_once.clone();
        runs.spawn(async move {
            let _turn = at_once.acquire_owned().await.unwrap();
            goes_as_it_says(c).await;
        });
    }
    while let Some(run) = runs.join_next().await {
        // Its own panic, which names the case.
        if let Err(e) = run {
            std::panic::resume_unwind(e.into_panic());
        }
    }
}

async fn goes_as_it_says(c: Case) {
    let mut w = World::new().await;
    let me = c.me.clone().unwrap_or_else(|| "alice".into());
    give(&mut w, &c, &me).await;
    for batch in c.prior {
        w.plugin = c.by_plugin || batch.by_plugin;
        let mutation = w.id(&batch.id);
        let (status, body) = w.submit(&me, mutation, &batch.ops, batch.today.as_deref()).await;
        assert_eq!(status, StatusCode::OK, "{name}, {id}: {body}", name = c.name, id = batch.id);
    }
    w.plugin = c.by_plugin;
    let before = w.t.snapshot(&w.secrets[&me]).await;
    let (status, body) = w.mutate(&me, &c.ops, c.today.as_deref()).await;
    let wanted = match (c.error, c.expect) {
        (Some(error), None) => {
            assert!(!status.is_success(), "{}: {body}", c.name);
            assert_eq!(body["code"], error["code"], "{}", c.name);
            if error["code"] == "invalid" {
                assert_eq!(status, StatusCode::BAD_REQUEST, "{}", c.name);
            }
            assert_eq!(body["message"], error["message"], "{}", c.name);
            if let Some(field) = error.get("field") {
                assert_eq!(&body["details"]["field"], field, "{}", c.name);
            }
            // Turned down, the batch leaves nothing behind, what came before the refused operation included.
            assert_eq!(w.t.snapshot(&w.secrets[&me]).await, before, "{}", c.name);
            return;
        }
        (None, Some(expect)) if !expect.is_empty() => expect,
        _ => panic!("{}: either an error, or what to expect", c.name),
    };
    assert_eq!(status, StatusCode::OK, "{}: {body}", c.name);
    if c.no_effects {
        assert_eq!(body["effects"], json!([]), "{}", c.name);
    }
    let seen = w.seen(&me).await;
    let wanted: BTreeMap<_, _> = wanted.into_iter().collect();
    for (what, mut value) in wanted {
        if what == "deps" {
            value.as_array_mut().unwrap().sort_by_key(Value::to_string);
        }
        assert_eq!(seen[&what], value, "{}: {what}", c.name);
    }
}
