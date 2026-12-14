//! Folders named by path and managed, copied with all in them, their colours and icons, and their
//! descriptions, and how they sort their tasks.

use axum::http::StatusCode;
use serde_json::{Value, json};

use super::text;
use crate::common::{self, TestApp};

#[tokio::test]
async fn folders_are_named_by_path() {
    let t = TestApp::new();
    let s = t.admin().await;
    assert!(text(&t.ok(&s, "mkdir", json!({ "path": "/学习/毕业论文" })).await).contains("新建 2 个文件夹"));
    assert_eq!(t.tool(&s, "mkdir", json!({ "path": "学习/毕业论文" })).await.status, StatusCode::CONFLICT);
    t.ok(&s, "mkdir", json!({ "path": "/生活" })).await;
    assert_eq!(t.tool(&s, "rename", json!({ "folder": "/生活", "name": "学习" })).await.status, StatusCode::CONFLICT, "siblings differ");
    assert_eq!(t.tool(&s, "rename", json!({ "folder": "/生活", "name": "a/b" })).await.status, StatusCode::BAD_REQUEST);

    t.ok(&s, "rename", json!({ "folder": "/学习", "name": "课程" })).await;
    assert_eq!(t.tool(&s, "list", json!({ "folder": "/学习" })).await.status, StatusCode::NOT_FOUND);
    t.ok(&s, "add", json!({ "title": "写开题报告", "folder": "/课程/毕业论文" })).await;
    t.ok(&s, "add", json!({ "title": "买菜" })).await;
    t.ok(&s, "move", json!({ "tasks": [2], "folders": ["/课程/毕业论文"], "to": "/生活" })).await;
    let tree = t.ok(&s, "tree", json!({})).await["data"].clone();
    let paths: Vec<&str> = tree.as_array().unwrap().iter().map(|f| f["path"].as_str().unwrap()).collect();
    assert_eq!(paths, vec!["/", "/课程", "/生活", "/生活/毕业论文"]);
    // Counting those in subfolders too.
    let pending: Vec<u64> = tree.as_array().unwrap().iter().map(|f| f["pending"].as_u64().unwrap()).collect();
    assert_eq!(pending, vec![2, 0, 2, 1]);

    t.ok(&s, "delete", json!({ "tasks": [1], "folders": ["/生活", "/生活/毕业论文", "/生活"] })).await;
    let snap = t.snapshot(&s).await;
    assert_eq!((snap["folders"].as_array().unwrap().len(), snap["tasks"].clone()), (1, json!([])));
}

#[tokio::test]
async fn a_folder_copies_with_all_in_it_open_again() {
    let t = TestApp::new();
    let s = t.admin().await;
    t.ok(&s, "add", json!({ "title": "外部审批", "folder": "/其他" })).await;
    t.ok(&s, "add", json!({ "title": "审价", "folder": "/合同", "after": [1] })).await;
    t.ok(
        &s,
        "add",
        json!({ "title": "盖章", "folder": "/合同/盖章", "due": "2026-11-20 18:00", "remind": 60, "repeat": "1w", "after": [2] }),
    )
    .await;
    t.ok(&s, "attach", json!({ "task": 2, "name": "报价.txt", "data": "5oql5Lu3" })).await;
    let old = t.ok(&s, "show", json!({ "task": 2 })).await["data"]["attachments"][0]["id"].as_str().unwrap().to_owned();
    t.ok(&s, "edit", json!({ "task": 2, "description": format!("见[报价](attachment:{old})") })).await;
    t.ok(&s, "done", json!({ "tasks": [1, 2] })).await;
    t.ok(&s, "done", json!({ "tasks": [3], "today": "2026-11-20" })).await;

    let copied = t.ok(&s, "copy", json!({ "folder": "/合同" })).await;
    assert!(text(&copied).contains("合同 副本"), "{}", text(&copied));
    let list = t.ok(&s, "list", json!({ "folder": "/合同 副本", "all": true })).await["data"].clone();
    assert_eq!(list["folders"].as_array().unwrap().len(), 1, "{list}");
    let review = list["tasks"][0].clone();
    assert_eq!(
        (review["title"].as_str(), review["status"].as_str()),
        (Some("审价"), Some("ready")),
        "open again, the outside link left behind"
    );
    let review = t.ok(&s, "show", json!({ "task": review["number"] })).await["data"].clone();
    let new = review["attachments"][0]["id"].as_str().unwrap();
    assert_ne!(new, old);
    assert_eq!(review["description"], format!("见[报价](attachment:{new})"));
    assert_eq!(t.download(&s, new).await.2, "报价".as_bytes());
    let stamp = t.ok(&s, "list", json!({ "folder": "/合同 副本/盖章" })).await["data"]["tasks"][0].clone();
    let stamp = t.ok(&s, "show", json!({ "task": stamp["number"] })).await["data"].clone();
    assert_eq!(
        stamp["due"],
        json!({ "date": "2026-11-27", "time": "18:00", "reminders": [{ "before": 60 }], "repeat": { "every": 1, "unit": "week", "from": "due" } })
    );
    assert_eq!(stamp["completions"], Value::Null, "counted from nothing again");
    assert_eq!(stamp["waiting_on"], 1, "it waits for the copy of 审价");

    let again = t.ok(&s, "copy", json!({ "folder": "/合同", "to": "/其他" })).await;
    t.ok(&s, "copy", json!({ "folder": "/合同" })).await;
    let tree = text(&t.ok(&s, "tree", json!({})).await).to_owned();
    for path in ["其他", "合同", "合同 副本", "合同 副本 2"] {
        assert!(tree.lines().any(|l| l.trim_start().starts_with(path)), "{path} in {tree}");
    }
    assert_eq!(t.tool(&s, "copy", json!({ "folder": "/" })).await.status, StatusCode::BAD_REQUEST);
    t.ok(&s, "undo", json!({ "batch": again["data"]["batch"] })).await;
    assert!(t.ok(&s, "list", json!({ "folder": "/其他" })).await["data"]["folders"].as_array().unwrap().is_empty());

    // Undone after something was added to it, the copy goes but what was added stays, with the
    // folders it is in.
    let copied = t.ok(&s, "copy", json!({ "folder": "/合同", "to": "/其他" })).await;
    t.ok(&s, "add", json!({ "title": "复制后加的", "folder": "/其他/合同/盖章" })).await;
    t.ok(&s, "undo", json!({ "batch": copied["data"]["batch"] })).await;
    let tree = text(&t.ok(&s, "tree", json!({})).await).to_owned();
    let kept = t.ok(&s, "list", json!({ "folder": "/其他/合同", "all": true })).await["data"].clone();
    assert_eq!((kept["tasks"].as_array().unwrap().len(), kept["folders"][0]["name"].as_str()), (0, Some("盖章")), "{tree}");
    let added = t.ok(&s, "list", json!({ "folder": "/其他/合同/盖章", "all": true })).await["data"]["tasks"].clone();
    assert_eq!(added.as_array().unwrap().iter().map(|t| t["title"].as_str().unwrap()).collect::<Vec<_>>(), ["复制后加的"]);
    // One moved into another it made meanwhile, empty, they all go.
    for path in ["/流程/甲", "/流程/乙"] {
        t.ok(&s, "mkdir", json!({ "path": path })).await;
    }
    let copied = t.ok(&s, "copy", json!({ "folder": "/流程" })).await;
    t.ok(&s, "move", json!({ "folders": ["/流程 副本/甲"], "to": "/流程 副本/乙" })).await;
    t.ok(&s, "undo", json!({ "batch": copied["data"]["batch"] })).await;
    assert!(!text(&t.ok(&s, "tree", json!({})).await).contains("流程 副本"));
    // Made in place of one deleted, it goes before that one is back, freeing the name.
    let (old, new) = (common::id(), common::id());
    t.mutate(&s, json!([{ "op": "folder.create", "id": old, "name": "工作" }])).await;
    let swap = t.mutate(&s, json!([{ "op": "folder.delete", "id": old }, { "op": "folder.create", "id": new, "name": "工作" }])).await;
    t.ok(&s, "undo", json!({ "batch": swap.body["seq"] })).await;
    let ids = async || t.snapshot(&s).await["folders"].as_array().unwrap().iter().map(|f| f["id"].clone()).collect::<Vec<_>>();
    let found = ids().await;
    assert!(found.contains(&json!(old)) && !found.contains(&json!(new)));
    // Holding a task it made, moved in since, it waits for the task to go in turn, after what was done
    // to the task is undone.
    let (old, new, folder) = (common::id(), common::id(), common::id());
    t.mutate(&s, json!([{ "op": "task.create", "id": old, "title": "旧的" }])).await;
    let file = t.attach(&s, &old, "发票.txt", b"abc").await;
    let made = t
        .mutate(
            &s,
            json!([
                { "op": "task.create", "id": new, "title": "新的" },
                { "op": "attachment.update", "id": file, "task_id": new },
                { "op": "dep.add", "before": old, "after": new },
                { "op": "dep.remove", "before": old, "after": new },
                { "op": "folder.create", "id": folder, "name": "归档" },
            ]),
        )
        .await;
    t.mutate(&s, json!([{ "op": "task.update", "id": new, "folder_id": folder }])).await;
    t.ok(&s, "undo", json!({ "batch": made.body["seq"] })).await;
    let after = t.snapshot(&s).await;
    let has = |kind: &str, id: &str| after[kind].as_array().unwrap().iter().any(|x| x["id"] == json!(id));
    let on = after["attachments"].as_array().unwrap().iter().find(|a| a["id"] == json!(file)).map(|a| a["task_id"].clone());
    let linked = after["dependencies"].as_array().unwrap().iter().any(|d| d["after"] == json!(new));
    assert_eq!((on, has("tasks", &new), has("folders", &folder), linked), (Some(json!(old)), false, false, false));
    // One it deleted, its ID taken again by one it made that holds what was put in it since, can't
    // come back: nothing is undone.
    let (folder, task) = (common::id(), common::id());
    t.mutate(&s, json!([{ "op": "folder.create", "id": folder, "name": "原文件夹" }])).await;
    let swap = t
        .mutate(
            &s,
            json!([
                { "op": "task.create", "id": task, "title": "临时事项" },
                { "op": "folder.delete", "id": folder },
                { "op": "folder.create", "id": folder, "name": "替换文件夹" },
            ]),
        )
        .await;
    t.mutate(&s, json!([{ "op": "task.update", "id": task, "folder_id": folder }])).await;
    let r = t.tool(&s, "undo", json!({ "batch": swap.body["seq"] })).await;
    assert_eq!(
        (r.status, r.body["message"].as_str()),
        (StatusCode::CONFLICT, Some("文件夹“原文件夹”无法恢复：取代它的文件夹中已加入内容，请先移出"))
    );
    assert!(text(&t.ok(&s, "tree", json!({})).await).contains("替换文件夹"));

    // As long as a name may be, it is cut short to leave room for the rest.
    let long = "長".repeat(100);
    t.ok(&s, "mkdir", json!({ "path": format!("/{long}") })).await;
    t.ok(&s, "copy", json!({ "folder": format!("/{long}") })).await;
    let copy = format!("{} 副本", "長".repeat(97));
    assert!(text(&t.ok(&s, "tree", json!({})).await).lines().any(|l| l.trim_start().starts_with(&copy)));
}

#[tokio::test]
async fn a_folder_takes_a_colour_and_an_icon_that_copies_keep() {
    let t = TestApp::new();
    let s = t.admin().await;
    t.ok(&s, "add", json!({ "title": "复习", "folder": "/学习" })).await;
    let styled = t.ok(&s, "style", json!({ "folder": "/学习", "color": "blue", "icon": "book" })).await;
    t.ok(&s, "copy", json!({ "folder": "/学习" })).await;
    let looks = |tree: Value| {
        tree.as_array().unwrap().iter().map(|f| (f["name"].clone(), f["color"].clone(), f["icon"].clone())).collect::<Vec<_>>()
    };
    assert_eq!(
        looks(t.ok(&s, "tree", json!({})).await["data"].clone()),
        [
            (json!("/"), Value::Null, Value::Null),
            (json!("学习"), json!("blue"), json!("book")),
            (json!("学习 副本"), json!("blue"), json!("book"))
        ]
    );
    // Back to the default, one at a time.
    t.ok(&s, "style", json!({ "folder": "/学习", "color": null })).await;
    assert_eq!(looks(t.ok(&s, "tree", json!({})).await["data"].clone())[1], (json!("学习"), Value::Null, json!("book")));
    t.ok(&s, "undo", json!({ "batch": styled["data"]["batch"] })).await;
    assert_eq!(looks(t.ok(&s, "tree", json!({})).await["data"].clone())[1], (json!("学习"), Value::Null, Value::Null));
    // A colour of one's own, in either case, is kept in lower case.
    t.ok(&s, "style", json!({ "folder": "/学习", "color": "#3478F6" })).await;
    assert_eq!(looks(t.ok(&s, "tree", json!({})).await["data"].clone())[1].1, json!("#3478f6"));
    let mut bad = vec![json!({ "folder": "/学习" }), json!({ "folder": "/", "icon": "book" })];
    bad.extend(["black", "3478f6", "#3478f", "#3478f60", "#34g8f6", "#+478f6"].map(|c| json!({ "folder": "/学习", "color": c })));
    for bad in bad {
        assert_eq!(t.tool(&s, "style", bad.clone()).await.status, StatusCode::BAD_REQUEST, "{bad}");
    }
}

#[tokio::test]
async fn a_folder_has_a_description_read_in_the_tree_and_whole_in_its_list() {
    let t = TestApp::new();
    let s = t.admin().await;
    // Made with one, which goes to the last folder of the path.
    t.ok(&s, "mkdir", json!({ "path": "/项目/装修", "description": "老房翻新，**预算** 10 万\n\n工期两个月" })).await;
    let tree = t.ok(&s, "tree", json!({})).await;
    let described =
        |tree: &Value| tree["data"].as_array().unwrap().iter().map(|f| (f["name"].clone(), f["description"].clone())).collect::<Vec<_>>();
    assert_eq!(
        described(&tree),
        [(json!("/"), Value::Null), (json!("项目"), Value::Null), (json!("装修"), json!("老房翻新，**预算** 10 万…"))]
    );
    assert!(text(&tree).contains("装修") && text(&tree).contains("描述：老房翻新，**预算** 10 万…"), "{}", text(&tree));
    let list = t.ok(&s, "list", json!({ "folder": "/项目/装修" })).await;
    assert!(text(&list).contains("  描述：\n    老房翻新，**预算** 10 万\n    \n    工期两个月"), "{}", text(&list));
    assert_eq!(list["data"]["description"], "老房翻新，**预算** 10 万\n\n工期两个月");

    // Replaced whole, and copied with the folder.
    let set = t.ok(&s, "describe", json!({ "folder": "/项目", "description": "家里的事" })).await;
    t.ok(&s, "copy", json!({ "folder": "/项目" })).await;
    let copies = described(&t.ok(&s, "tree", json!({})).await);
    assert_eq!(copies[3..], [(json!("项目 副本"), json!("家里的事")), (json!("装修"), json!("老房翻新，**预算** 10 万…"))]);
    let log = &t.ok(&s, "log", json!({ "limit": 2 })).await["data"][1]["head"];
    assert_eq!((log["kind"].as_str(), log["detail"].as_str()), (Some("folder_described"), Some("修改文件夹的描述")), "{log}");
    // Undone, and cleared.
    t.ok(&s, "undo", json!({ "batch": set["data"]["batch"] })).await;
    assert_eq!(described(&t.ok(&s, "tree", json!({})).await)[1], (json!("项目"), Value::Null));
    t.ok(&s, "describe", json!({ "folder": "/项目/装修", "description": "" })).await;
    assert_eq!(t.ok(&s, "list", json!({ "folder": "/项目/装修" })).await["data"].get("description"), None);
    // Read as written, to be written back the same: a code block keeps its indentation.
    t.ok(&s, "describe", json!({ "folder": "/项目/装修", "description": "    npm run build\n" })).await;
    let list = t.ok(&s, "list", json!({ "folder": "/项目/装修" })).await;
    assert_eq!(list["data"]["description"], "    npm run build\n");
    assert!(text(&list).contains("  描述：\n        npm run build"), "{}", text(&list));
    assert_eq!(t.tool(&s, "describe", json!({ "folder": "/", "description": "全部" })).await.status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn an_agent_reads_and_changes_the_settings_that_go_with_the_account() {
    let t = TestApp::new();
    let s = t.admin().await;
    t.ok(&s, "mkdir", json!({ "path": "/工作" })).await;
    let shown = t.ok(&s, "prefs", json!({})).await;
    assert!(text(&shown).contains("有具体时间的事项默认提醒：不提醒"), "{shown}");
    assert_eq!(shown["data"]["add_to"], Value::Null);

    let set = t
        .ok(
            &s,
            "set_prefs",
            json!({ "remind_timed": ["30m", 0], "remind_dated": "1d", "week_start": "sunday", "keep_done": 3, "keep_chains": true, "add_to": "/工作" }),
        )
        .await;
    // The first to come first, as the app lists them.
    assert!(text(&set).contains("有具体时间的事项默认提醒：提前 30 分钟、截止时"), "{set}");
    assert!(!text(&set).contains("可撤销"));
    let data = t.ok(&s, "prefs", json!({})).await["data"].clone();
    assert_eq!(data["remind_dated"], json!(["1d 09:00"]));
    assert_eq!(
        (&data["week_start"], &data["keep_done"], &data["keep_chains"], &data["add_to"]),
        (&json!("sunday"), &json!(3), &json!(true), &json!("/工作"))
    );

    // Only what is given changes; null takes one back to the default.
    t.ok(&s, "set_prefs", json!({ "remind_dated": null, "add_to": null })).await;
    let data = t.ok(&s, "prefs", json!({})).await["data"].clone();
    assert_eq!((&data["remind_timed"], &data["remind_dated"], &data["add_to"]), (&json!([30, 0]), &json!([]), &Value::Null));

    // Quick instructions: the one the app comes with until the user has their own; [] leaves none.
    let built_in = json!([{ "name": "整理标题和描述", "text": "把标题改清楚，描述改成简洁的书面语，补上漏掉的先后关系。" }]);
    assert_eq!(data["tidy_prompts"], built_in);
    let mine = json!([{ "name": "合并重复", "text": "合并重复的事项" }, { "name": "推迟", "text": "没到期的都推迟一周" }]);
    let set = t.ok(&s, "set_prefs", json!({ "tidy_prompts": mine })).await;
    assert!(text(&set).contains("AI 整理的快捷指令：合并重复、推迟"), "{set}");
    t.ok(&s, "set_prefs", json!({ "tidy_prompts": [] })).await;
    let shown = t.ok(&s, "prefs", json!({})).await;
    assert_eq!(shown["data"]["tidy_prompts"], json!([]));
    assert!(text(&shown).contains("AI 整理的快捷指令：无"));
    t.ok(&s, "set_prefs", json!({ "tidy_prompts": null })).await;
    assert_eq!(t.ok(&s, "prefs", json!({})).await["data"]["tidy_prompts"], built_in);

    // The folder fixed is gone: no path to write back.
    t.ok(&s, "set_prefs", json!({ "add_to": "/工作" })).await;
    t.ok(&s, "delete", json!({ "folders": ["/工作"] })).await;
    let shown = t.ok(&s, "prefs", json!({})).await;
    assert_eq!((&shown["data"]["add_to"], &shown["data"]["add_to_gone"]), (&Value::Null, &json!(true)));
    assert!(text(&shown).contains("固定的文件夹已不在"));

    for bad in [
        json!({}),
        json!({ "remind_timed": ["09:00"] }),
        json!({ "remind_dated": ["90m"] }),
        json!({ "keep_done": 21 }),
        json!({ "add_to": "/工作" }),
    ] {
        assert_ne!(t.tool(&s, "set_prefs", bad.clone()).await.status, StatusCode::OK, "{bad}");
    }
}

#[tokio::test]
async fn a_folder_sorted_by_due_keeps_its_chains_and_a_member_may_sort_a_shared_one() {
    let t = TestApp::new();
    let alice = t.admin().await;
    t.ok(&alice, "mkdir", json!({ "path": "/工作" })).await;
    for (title, due) in [("整理", None), ("报销", Some("2026-11-20")), ("订票", Some("2026-11-15")), ("开会", Some("2026-11-10"))] {
        t.ok(&alice, "add", json!({ "title": title, "folder": "/工作", "due": due })).await;
    }
    t.ok(&alice, "dep_add", json!({ "before": 1, "after": 4 })).await;
    let titles = |list: &Value| -> Vec<String> {
        list["data"]["tasks"].as_array().unwrap().iter().map(|t| t["title"].as_str().unwrap().to_owned()).collect()
    };
    let sorted = t.ok(&alice, "sort", json!({ "folder": "/工作", "by": "due" })).await;
    assert!(text(&sorted).contains("可撤销"), "{}", text(&sorted));
    // The one without a due date goes by the deadline the one after it is to make.
    let list = t.ok(&alice, "list", json!({ "folder": "/工作" })).await;
    assert_eq!(
        (titles(&list), &list["data"]["sort_by"]),
        (vec!["整理".into(), "开会".into(), "订票".into(), "报销".into()], &json!("due"))
    );
    assert!(text(&list).contains("排序方式：截止"));
    let batch = t.ok(&alice, "log", json!({ "limit": 1 })).await["data"][0]["batch"].clone();
    assert_eq!(t.ok(&alice, "log", json!({ "batch": batch })).await["data"][0]["head"]["kind"], "folder_sort_by");
    // A copy sorts the same; undone, it is by hand again.
    t.ok(&alice, "copy", json!({ "folder": "/工作" })).await;
    assert_eq!(t.ok(&alice, "list", json!({ "folder": "/工作 副本" })).await["data"]["sort_by"], "due");
    t.ok(&alice, "undo", json!({ "batch": batch })).await;
    assert_eq!(t.ok(&alice, "list", json!({ "folder": "/工作" })).await["data"].get("sort_by"), None);
    // The root's goes with the settings.
    t.ok(&alice, "add", json!({ "title": "买菜" })).await;
    t.ok(&alice, "add", json!({ "title": "洗衣服" })).await;
    t.ok(&alice, "sort", json!({ "folder": "/", "by": "created" })).await;
    assert_eq!(titles(&t.ok(&alice, "list", json!({})).await), vec!["洗衣服", "买菜"]);
    assert_eq!(t.snapshot(&alice).await["prefs"]["root_sort_by"], "created");
    // Dragged there meanwhile, by hand then, which undoing takes back too.
    let snap = t.snapshot(&alice).await;
    let task = snap["tasks"].as_array().unwrap().iter().find(|t| t["title"] == "买菜").unwrap()["id"].clone();
    let r =
        t.mutate(&alice, json!([{ "op": "task.update", "id": task, "sort_key": "a5" }, { "op": "prefs.set", "root_sort_by": null }])).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(t.snapshot(&alice).await["prefs"].get("root_sort_by"), None);
    let dragged = t.ok(&alice, "log", json!({ "limit": 1 })).await["data"][0]["batch"].clone();
    t.ok(&alice, "undo", json!({ "batch": dragged })).await;
    assert_eq!(t.snapshot(&alice).await["prefs"]["root_sort_by"], "created");
    // A member who may edit sorts the shared folder itself; one who may only view does not.
    let bob = t.user(&alice, "bob").await;
    let carol = t.user(&alice, "carol").await;
    t.ok(&alice, "share", json!({ "folder": "/工作", "users": ["bob"] })).await;
    t.ok(&alice, "share", json!({ "folder": "/工作", "users": ["carol"], "view": true })).await;
    t.ok(&bob, "sort", json!({ "folder": "@alice/工作", "by": "start" })).await;
    assert_eq!(t.ok(&alice, "list", json!({ "folder": "/工作" })).await["data"]["sort_by"], "start");
    assert_eq!(t.tool(&carol, "sort", json!({ "folder": "@alice/工作", "by": "due" })).await.status, StatusCode::FORBIDDEN);
}
