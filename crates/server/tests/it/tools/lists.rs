//! What is next, the agenda, lists and search, and how far they go.

use axum::http::StatusCode;
use serde_json::{Value, json};

use super::{numbers, text};
use crate::common::TestApp;

#[tokio::test]
async fn next_lists_only_the_folders_asked_for() {
    let t = TestApp::new();
    let s = t.admin().await;
    t.ok(&s, "add", json!({ "title": "写周报", "folder": "/工作" })).await;
    t.ok(&s, "add", json!({ "title": "改首页", "folder": "/工作/网站" })).await;
    t.ok(&s, "add", json!({ "title": "背单词", "folder": "/学习" })).await;
    t.ok(&s, "add", json!({ "title": "买菜" })).await;
    let titles = async |folders: Value| {
        let next = t.ok(&s, "next", json!({ "folders": folders })).await;
        next["data"]["tasks"].as_array().unwrap().iter().map(|t| t["title"].as_str().unwrap().to_owned()).collect::<Vec<_>>()
    };
    assert_eq!(titles(json!(["/工作"])).await, ["写周报", "改首页"], "with its subfolders");
    assert_eq!(titles(json!(["/学习"])).await, ["背单词"]);
    assert_eq!(titles(json!(["/学习", "/"])).await, ["买菜", "写周报", "改首页", "背单词"], "the root is all of them");
    assert_eq!(titles(json!(["/旧项目", "/"])).await.len(), 4, "also with a folder gone");
    let none = t.ok(&s, "next", json!({ "folders": ["/学习"], "limit": 1 })).await;
    assert_eq!(none["data"]["total"], 1);
    t.ok(&s, "done", json!({ "tasks": [3] })).await;
    assert_eq!(text(&t.ok(&s, "next", json!({ "folders": ["/学习"] })).await), "这些文件夹中暂无可做的事项。");
    assert_eq!(t.tool(&s, "next", json!({ "folders": ["/生活"] })).await.status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn next_within_some_days_lists_what_is_to_be_made_by_then_overdue_too() {
    let t = TestApp::new();
    let s = t.admin().await;
    t.ok(&s, "add", json!({ "title": "交报告", "due": "2026-11-10" })).await;
    t.ok(&s, "add", json!({ "title": "买菜", "due": "2026-11-12 18:00" })).await;
    t.ok(&s, "add", json!({ "title": "订机票", "due": "2026-11-19" })).await;
    t.ok(&s, "add", json!({ "title": "体检", "due": "2026-11-20" })).await;
    t.ok(&s, "add", json!({ "title": "读书" })).await;
    // No deadline of its own, but one to make: that of the task after it.
    t.ok(&s, "add", json!({ "title": "写初稿" })).await;
    t.ok(&s, "add", json!({ "title": "定稿", "due": "2026-11-13", "after": [6] })).await;
    let titles = async |within: u32| {
        let next = t.ok(&s, "next", json!({ "within": within, "today": "2026-11-12" })).await;
        next["data"]["tasks"].as_array().unwrap().iter().map(|t| t["title"].as_str().unwrap().to_owned()).collect::<Vec<_>>()
    };
    assert_eq!(titles(0).await, ["交报告", "买菜"], "overdue and today");
    assert_eq!(titles(7).await, ["交报告", "买菜", "写初稿", "订机票"], "the next 7 days, as the app groups them");
    let none = t.ok(&s, "next", json!({ "within": 0, "today": "2026-11-09" })).await;
    assert_eq!((text(&none), &none["data"]["total"]), ("这段时间内暂无要截止的可做事项。", &json!(0)));
    let far = t.tool(&s, "next", json!({ "within": 367 })).await;
    assert_eq!((far.status, far.body["details"]["field"].as_str()), (StatusCode::BAD_REQUEST, Some("within")));
}

#[tokio::test]
async fn next_leaves_out_the_folders_hidden_from_it_unless_picked_from_within() {
    let t = TestApp::new();
    let s = t.admin().await;
    t.ok(&s, "add", json!({ "title": "写周报", "folder": "/工作" })).await;
    t.ok(&s, "add", json!({ "title": "随手记", "folder": "/备忘" })).await;
    t.ok(&s, "add", json!({ "title": "书单", "folder": "/备忘/读书" })).await;
    let titles = async |folders: Value| {
        let next = t.ok(&s, "next", if folders.is_null() { json!({}) } else { json!({ "folders": folders }) }).await;
        next["data"]["tasks"].as_array().unwrap().iter().map(|t| t["title"].as_str().unwrap().to_owned()).collect::<Vec<_>>()
    };
    t.ok(&s, "set_prefs", json!({ "hidden_from_next": ["/备忘"] })).await;
    assert_eq!(t.ok(&s, "prefs", json!({})).await["data"]["hidden_from_next"], json!(["/备忘"]));
    assert_eq!(titles(Value::Null).await, ["写周报"], "with its subfolders");
    assert_eq!(titles(json!(["/"])).await, ["写周报"]);
    assert_eq!(titles(json!(["/备忘"])).await, ["随手记", "书单"], "picked, it lists them");
    assert_eq!(titles(json!(["/备忘/读书"])).await, ["书单"], "and from within");
    assert_eq!(t.tool(&s, "set_prefs", json!({ "hidden_from_next": ["/"] })).await.status, StatusCode::BAD_REQUEST);
    t.ok(&s, "set_prefs", json!({ "hidden_from_next": null })).await;
    assert_eq!(titles(Value::Null).await, ["写周报", "随手记", "书单"]);
}

#[tokio::test]
async fn agenda_lists_what_is_due_each_day_and_what_is_overdue() {
    let t = TestApp::new();
    let s = t.admin().await;
    t.ok(&s, "add", json!({ "title": "交报告", "folder": "/工作", "due": "2026-11-18" })).await;
    t.ok(&s, "add", json!({ "title": "开例会", "folder": "/工作", "due": "2026-11-20 10:00", "repeat": "1w" })).await;
    t.ok(&s, "add", json!({ "title": "买菜", "due": "2026-11-21" })).await;
    t.ok(&s, "add", json!({ "title": "背单词" })).await;
    let agenda = t.ok(&s, "agenda", json!({ "today": "2026-11-20", "days": 8 })).await;
    assert_eq!(
        text(&agenda),
        "已逾期：\n  #1 [可做] 交报告 · /工作 · 截止 2026-11-18\n2026-11-20（今天）：\n  #2 [可做] 开例会 · /工作 · 截止 2026-11-20 10:00，每周\n\
         2026-11-21（明天）：\n  #3 [可做] 买菜 · 截止 2026-11-21\n2026-11-22（小雪）\n2026-11-27：\n  #2 开例会 · /工作 · 截止 2026-11-27 10:00，每周 · 之后的一次"
    );
    let data = &agenda["data"];
    assert_eq!(numbers(&data["overdue"]), [1]);
    let dates: Vec<&str> = data["days"].as_array().unwrap().iter().map(|d| d["date"].as_str().unwrap()).collect();
    assert_eq!(dates, ["2026-11-20", "2026-11-21", "2026-11-27"]);
    let later = &data["days"][2]["tasks"][0];
    assert_eq!((later["later"].as_bool(), later["due"]["date"].as_str()), (Some(true), Some("2026-11-20")), "due as it is now");
    assert!(data["days"][0]["tasks"][0].get("later").is_none());

    // A later time starts as far before it as the task does now, for the month widget to draw it across days.
    t.ok(&s, "add", json!({ "title": "备课", "start": "2026-11-23", "due": "2026-11-25", "repeat": "1w" })).await;
    let week = t.ok(&s, "agenda", json!({ "today": "2026-11-20", "days": 13 })).await;
    let prep: Vec<(&str, Option<&str>, Option<&str>)> = week["data"]["days"]
        .as_array()
        .unwrap()
        .iter()
        .flat_map(|d| {
            d["tasks"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|t| t["title"] == "备课")
                .map(move |t| (d["date"].as_str().unwrap(), t["start"].as_str(), t["later_start"].as_str()))
        })
        .collect();
    assert_eq!(prep, [("2026-11-25", Some("2026-11-23"), None), ("2026-12-02", Some("2026-11-23"), Some("2026-11-30"))]);
    assert_eq!(data["marks"], json!([{ "date": "2026-11-22", "term": "小雪" }]));

    let work = t.ok(&s, "agenda", json!({ "today": "2026-11-20", "folders": ["/工作"] })).await;
    assert_eq!((numbers(&work["data"]["overdue"]), numbers(&work["data"]["days"][0]["tasks"])), (vec![1], vec![2]), "a week, in /工作");
    assert_eq!(work["data"]["days"].as_array().unwrap().len(), 1);
    let none = t.ok(&s, "agenda", json!({ "today": "2026-11-01", "days": 1 })).await;
    assert_eq!(text(&none), "今天起 1 天内无截止的事项，也无逾期的事项。");
    assert_eq!(none["data"], json!({ "overdue": [], "days": [], "marks": [] }));
    // The most it takes: the “月历” widget fetches up to 140.
    t.ok(&s, "agenda", json!({ "days": 140 })).await;
    for days in [0, 141] {
        assert_eq!(t.tool(&s, "agenda", json!({ "days": days })).await.status, StatusCode::BAD_REQUEST);
    }
}

#[tokio::test]
async fn recap_lists_what_was_done_from_the_first_day_of_the_week_on_the_users_days_and_what_of_it_is_overdue() {
    let t = TestApp::new();
    let s = t.admin().await;
    t.ok(&s, "add", json!({ "title": "写周报", "folder": "/工作" })).await;
    t.ok(&s, "add", json!({ "title": "站会", "folder": "/工作", "due": "2026-11-30", "repeat": "1d" })).await;
    t.ok(&s, "add", json!({ "title": "修打印机", "due": "2026-11-17" })).await;
    t.ok(&s, "add", json!({ "title": "上周的", "due": "2026-11-13" })).await;
    let local = |today: &str| json!({ "today": today, "time": "10:00" });
    // Late on Tuesday where the user is, whatever the server's clock says.
    t.ok(&s, "done", json!({ "tasks": [1], "at": "2026-11-17 23:30", "today": "2026-11-19", "time": "10:00" })).await;
    for today in ["2026-11-16", "2026-11-18"] {
        t.ok(&s, "done", json!({ "tasks": [2], "today": today })).await;
    }
    let recap = t.ok(&s, "recap", local("2026-11-19")).await;
    assert_eq!(
        text(&recap),
        "2026-11-16 至 2026-11-19\n\n完成 2 项\n/工作\n  #1 写周报 · 2026-11-17 完成\n  #2 站会 · 完成 2 次，最近 2026-11-18\n\n已逾期 1 项\n  #3 修打印机 · 截止 2026-11-17"
    );
    let data = &recap["data"];
    assert_eq!((numbers(&data["done"]), numbers(&data["overdue"])), (vec![1, 2], vec![3]));
    assert_eq!((data["done"][1]["times"].as_u64(), data["done"][1]["last_done"].as_str()), (Some(2), Some("2026-11-18")));

    t.ok(&s, "set_prefs", json!({ "week_start": "sunday" })).await;
    let sunday = t.ok(&s, "recap", json!({ "today": "2026-11-19", "time": "10:00", "folders": ["/工作"] })).await;
    assert!(text(&sunday).starts_with("2026-11-15 至 2026-11-19\n"), "from Sunday");
    assert_eq!(numbers(&sunday["data"]["overdue"]), Vec::<i64>::new(), "in /工作");
    let earlier = t.ok(&s, "recap", json!({ "today": "2026-11-19", "from": "2026-11-09", "to": "2026-11-14" })).await;
    assert_eq!(text(&earlier), "2026-11-09 至 2026-11-14\n\n已逾期 1 项\n  #4 上周的 · 截止 2026-11-13");
    for (from, to) in [("2026-11-19", "2026-11-18"), ("2025-11-17", "2026-11-18")] {
        assert_eq!(t.tool(&s, "recap", json!({ "from": from, "to": to })).await.status, StatusCode::BAD_REQUEST, "{from} to {to}");
    }
}

#[tokio::test]
async fn agenda_from_a_past_day_lists_what_was_due_then_and_with_done_what_has_ended() {
    let t = TestApp::new();
    let s = t.admin().await;
    t.ok(&s, "add", json!({ "title": "交报告", "due": "2026-11-17" })).await;
    t.ok(&s, "add", json!({ "title": "早交", "due": "2026-11-10" })).await;
    t.ok(&s, "add", json!({ "title": "写周报", "due": "2026-11-16" })).await;
    t.ok(&s, "add", json!({ "title": "跑步", "due": "2026-11-16", "repeat": "1d" })).await;
    t.ok(&s, "done", json!({ "tasks": [3, 4], "today": "2026-11-16" })).await;
    let agenda = t.ok(&s, "agenda", json!({ "today": "2026-11-18", "from": "2026-11-16", "days": 3, "done": true })).await;
    let data = &agenda["data"];
    assert_eq!(numbers(&data["overdue"]), [2], "only those before the days");
    let day = |i: usize| {
        let d = &data["days"][i];
        (d["date"].as_str().unwrap(), numbers(&d["tasks"]), d.get("done").map_or_else(Vec::new, numbers))
    };
    assert_eq!(day(0), ("2026-11-16", vec![], vec![3, 4]));
    assert_eq!(day(1), ("2026-11-17", vec![4, 1], vec![]), "in the list's order, the newest first");
    assert_eq!(day(2), ("2026-11-18", vec![4], vec![]));
    assert_eq!(data["days"][0]["done"][1]["done_on"], "2026-11-16", "the time it was done");
    assert!(data["days"][0]["done"][0].get("done_on").is_none());
    assert!(data["days"][1].get("done").is_none());
    let said = text(&agenda);
    assert!(
        said.contains("2026-11-16：\n  #3 [已完成] 写周报 · 截止 2026-11-16\n  #4 跑步 · 截止 2026-11-17，每天 · 这一次 2026-11-16 完成\n"),
        "{said}"
    );
    assert!(said.contains("2026-11-17（昨天）：\n"), "{said}");

    // Without `done`, as before: what has ended is not there.
    let due = t.ok(&s, "agenda", json!({ "today": "2026-11-18", "from": "2026-11-16", "days": 1 })).await;
    assert_eq!((numbers(&due["data"]["overdue"]), &due["data"]["days"]), (vec![2], &json!([])));
    let none = t.ok(&s, "agenda", json!({ "today": "2026-11-18", "from": "2026-11-01", "days": 1 })).await;
    assert_eq!(text(&none), "2026-11-01 起 1 天内无截止的事项，也无逾期的事项。");
}

#[tokio::test]
async fn agenda_says_the_festivals_and_the_days_off() {
    let t = TestApp::new();
    let s = t.admin().await;
    let none = t.ok(&s, "agenda", json!({ "today": "2027-02-06", "days": 1 })).await;
    assert_eq!(text(&none), "今天起 1 天内无截止的事项，也无逾期的事项。\n2027-02-06（今天，春节，放假）");
    t.ok(&s, "add", json!({ "title": "贴春联", "due": "2027-02-05" })).await;
    let agenda = t.ok(&s, "agenda", json!({ "today": "2027-02-04", "days": 4 })).await;
    assert_eq!(
        text(&agenda),
        "2027-02-04（今天，立春）\n2027-02-05（明天，除夕，放假）：\n  #1 [可做] 贴春联 · 截止 2027-02-05\n2027-02-06（春节，放假）\n2027-02-07（放假）"
    );
    assert_eq!(
        agenda["data"]["marks"],
        json!([
            { "date": "2027-02-04", "term": "立春" },
            { "date": "2027-02-05", "festival": "除夕", "holiday": "off" },
            { "date": "2027-02-06", "festival": "春节", "holiday": "off" },
            { "date": "2027-02-07", "holiday": "off" },
        ])
    );
    let work = t.ok(&s, "agenda", json!({ "today": "2027-02-14", "days": 1 })).await;
    assert_eq!(work["data"]["marks"], json!([{ "date": "2027-02-14", "holiday": "work" }]));
    t.ok(&s, "add", json!({ "title": "写总结", "folder": "/工作", "due": "2027-03-01" })).await;
    let work = t.ok(&s, "agenda", json!({ "today": "2027-02-04", "days": 2, "folders": ["/工作"] })).await;
    assert_eq!(
        text(&work),
        "这些文件夹中今天起 2 天内无截止的事项，也无逾期的事项。\n2027-02-04（今天，立春）\n2027-02-05（明天，除夕，放假）"
    );
    assert_eq!((&work["data"]["days"], work["data"]["marks"].as_array().unwrap().len()), (&json!([]), 2), "whatever the folders");

    // Another region's, by name; none at all once the user marks none, the festivals still said.
    t.ok(&s, "set_prefs", json!({ "holiday_region": "US" })).await;
    let us = t.ok(&s, "agenda", json!({ "today": "2027-07-04", "days": 2 })).await;
    assert!(text(&us).ends_with("\n2027-07-04（今天，独立日，放假）\n2027-07-05（明天，独立日补假，放假）"), "{}", text(&us));
    t.ok(&s, "set_prefs", json!({ "holiday_region": "HK" })).await;
    let hk = t.ok(&s, "agenda", json!({ "today": "2027-02-06", "days": 2 })).await;
    assert_eq!(hk["data"]["marks"], json!([{ "date": "2027-02-06", "name": "春节", "holiday": "off" }]), "no 补班 nor days off around it");
    t.ok(&s, "enable", json!({ "plugin": "节假日", "on": "none" })).await;
    let off = t.ok(&s, "agenda", json!({ "today": "2027-02-06", "days": 1 })).await;
    assert_eq!(off["data"]["marks"], json!([{ "date": "2027-02-06", "festival": "春节" }]));
}

#[tokio::test]
async fn next_says_which_step_a_task_is() {
    let t = TestApp::new();
    let s = t.admin().await;
    t.ok(&s, "add", json!({ "title": "开通账号" })).await;
    t.ok(&s, "add", json!({ "title": "配置", "after": [1] })).await;
    t.ok(&s, "add", json!({ "title": "上线", "after": [2] })).await;
    t.ok(&s, "add", json!({ "title": "买菜" })).await;
    t.ok(&s, "done", json!({ "tasks": [1] })).await;
    let next = t.ok(&s, "next", json!({})).await;
    assert_eq!(text(&next), "#4 买菜\n#2 配置 · 第 2/3 步 · 解锁 1 项");
    assert!(next["data"]["tasks"][0].get("step").is_none());
    assert_eq!(next["data"]["tasks"][1]["step"], json!([2, 3]));
}

#[tokio::test]
async fn lists_search_and_the_log() {
    let t = TestApp::new();
    let s = t.admin().await;
    let token = t.call("POST", "/tokens", Some(&s), Some(json!({ "name": "Claude Code", "scope": "write" }))).await.body;
    let agent = token["secret"].as_str().unwrap();
    let plan = json!({ "folder": "/论文", "tasks": [
        { "ref": "draft", "title": "写初稿", "description": "用 Rust 画图" },
        { "title": "改稿", "after": ["draft"] },
    ] });
    t.ok(agent, "apply", json!({ "plan": plan })).await;
    let list = t.ok(&s, "list", json!({ "folder": "论文" })).await;
    assert_eq!(numbers(&list["data"]["tasks"]), vec![1, 2]);
    assert!(text(&list).contains("#2 [等 1 项] 改稿"), "{}", text(&list));
    assert_eq!(t.ok(&s, "search", json!({ "query": "rust" })).await["data"]["total"], 1);

    t.ok(&s, "done", json!({ "tasks": [1] })).await;
    assert_eq!(numbers(&t.ok(&s, "list", json!({ "folder": "/论文" })).await["data"]["tasks"]), vec![2]);
    assert_eq!(numbers(&t.ok(&s, "list", json!({ "folder": "/论文", "all": true })).await["data"]["tasks"]), vec![2, 1]);

    let log = t.ok(&s, "log", json!({})).await["data"].clone();
    assert_eq!((log[0]["actor"].clone(), log[1]["actor"].as_str()), (Value::Null, Some("Claude Code")));
    assert!(log[1]["summary"].as_str().unwrap().contains("添加 2 项"), "{}", log[1]);
    let undo = t.ok(&s, "undo", json!({ "batch": log[0]["batch"] })).await;
    assert!(text(&undo).contains("重新打开 #1 写初稿"), "{}", text(&undo));
    assert!(t.ok(&s, "log", json!({ "limit": 1 })).await["data"][0]["summary"].as_str().unwrap().starts_with("撤销批次"));
}

#[tokio::test]
async fn lists_stop_at_the_limit_and_say_how_many_more() {
    let t = TestApp::new();
    let s = t.admin().await;
    let plan = json!({ "folder": "/论文", "tasks": [{ "title": "查资料" }, { "title": "写初稿" }, { "title": "改稿" }] });
    t.ok(&s, "apply", json!({ "plan": plan })).await;
    let next = t.ok(&s, "next", json!({ "limit": 2 })).await;
    assert_eq!((numbers(&next["data"]["tasks"]), next["data"]["total"].as_i64()), (vec![1, 2], Some(3)));
    assert!(text(&next).ends_with("\n另有 1 项未列出，可调大 limit"), "{}", text(&next));
    let list = t.ok(&s, "list", json!({ "folder": "/论文", "limit": 1 })).await;
    assert_eq!(text(&list), "/论文\n  #1 [可做] 查资料\n另有 2 项未列出，可调大 limit");
    assert_eq!(list["data"]["total"], 3);
    let found = t.ok(&s, "search", json!({ "query": "稿", "limit": 1 })).await;
    assert_eq!(text(&found), "找到 2 项：\n#2 [可做] 写初稿 · /论文\n另有 1 项未列出，可调大 limit");
    assert!(!text(&t.ok(&s, "next", json!({})).await).contains("另有"));
    for limit in [0, 501] {
        assert_eq!(t.tool(&s, "next", json!({ "limit": limit })).await.status, StatusCode::BAD_REQUEST);
    }
}

#[tokio::test]
async fn search_finds_tasks_by_their_attachments_names_and_lists_those() {
    let t = TestApp::new();
    let s = t.admin().await;
    t.ok(&s, "add", json!({ "title": "报销", "folder": "/财务" })).await;
    t.ok(&s, "add", json!({ "title": "寄发票" })).await;
    t.ok(&s, "attach", json!({ "task": 1, "name": "发票-12月.TXT", "data": "5oql5Lu3" })).await;
    t.ok(&s, "attach", json!({ "task": 1, "name": "合同.txt", "data": "5oql5Lu3" })).await;
    let found = t.ok(&s, "search", json!({ "query": "发票-12月.txt" })).await;
    let id = found["data"]["tasks"][0]["attachments"][0]["id"].as_str().unwrap().to_owned();
    assert_eq!(found["data"]["tasks"][0]["attachments"], json!([{ "id": id, "name": "发票-12月.TXT" }]), "{found}");
    assert_eq!(text(&found), format!("找到 1 项：\n#1 [可做] 报销 · /财务\n  {id} 发票-12月.TXT（text/plain，6 B）"));

    let found = t.ok(&s, "search", json!({ "query": "发票" })).await["data"]["tasks"].clone();
    assert_eq!(numbers(&found), [2, 1]);
    assert_eq!((&found[0]["attachments"], found[1]["attachments"].as_array().map(Vec::len)), (&Value::Null, Some(1)), "by its title, none");
}

#[tokio::test]
async fn attachments_lists_those_of_a_folders_tasks_the_latest_first() {
    let t = TestApp::new();
    let alice = t.admin().await;
    let bob = t.user(&alice, "bob").await;
    t.ok(&bob, "add", json!({ "title": "刷墙", "folder": "/装修" })).await;
    t.ok(&bob, "share", json!({ "folder": "/装修", "users": ["alice"] })).await;
    t.ok(&alice, "add", json!({ "title": "画图", "folder": "/项目" })).await;
    t.ok(&alice, "add", json!({ "title": "定稿", "folder": "/项目/封面" })).await;
    t.ok(&alice, "add", json!({ "title": "买菜" })).await;
    for (who, task, name) in [(&alice, 1, "草图.txt"), (&alice, 2, "终稿.txt"), (&alice, 3, "菜单.txt"), (&bob, 1, "色卡.txt")] {
        t.ok(who, "attach", json!({ "task": task, "name": name, "data": "5oql5Lu3" })).await;
    }
    t.ok(&alice, "done", json!({ "tasks": [2] })).await;
    let names = |listed: &Value| {
        listed["data"]["attachments"].as_array().unwrap().iter().map(|a| a["name"].as_str().unwrap().to_owned()).collect::<Vec<_>>()
    };

    let listed = t.ok(&alice, "attachments", json!({ "folder": "/项目" })).await;
    assert_eq!((names(&listed), &listed["data"]["total"]), (vec!["终稿.txt".to_owned(), "草图.txt".to_owned()], &json!(2)));
    let last = &listed["data"]["attachments"][0];
    assert_eq!(last["task"], json!({ "number": 2, "title": "定稿", "status": "done" }));
    assert_eq!((last["type"].as_str(), last["size"].as_i64(), last["created_at"].is_i64()), (Some("text/plain"), Some(6), true));
    let lines: Vec<&str> = text(&listed).lines().collect();
    assert_eq!(lines[0], "共 2 个附件：");
    assert!(
        lines[1].starts_with(&format!("{} 终稿.txt（text/plain，6 B），刚刚，#2 [已完成] 定稿 · /项目/封面", last["id"].as_str().unwrap())),
        "{}",
        lines[1]
    );
    assert!(lines[2].ends_with("，#1 [可做] 画图"), "in the folder listed, no path: {}", lines[2]);

    let all = t.ok(&alice, "attachments", json!({})).await;
    assert_eq!(names(&all), ["色卡.txt", "菜单.txt", "终稿.txt", "草图.txt"], "the root's: every one seen");
    assert_eq!(all["data"]["attachments"][0]["task"]["owner"], "bob");
    assert_eq!(names(&t.ok(&alice, "attachments", json!({ "name": "稿" })).await), ["终稿.txt"]);
    let one = t.ok(&alice, "attachments", json!({ "limit": 1 })).await;
    assert_eq!((names(&one).len(), &one["data"]["total"]), (1, &json!(4)));
    assert!(text(&one).ends_with("\n另有 3 项未列出，可调大 limit"), "{}", text(&one));
    t.ok(&alice, "mkdir", json!({ "path": "/空" })).await;
    assert_eq!(text(&t.ok(&alice, "attachments", json!({ "folder": "/空" })).await), "暂无附件。");
    assert_eq!(t.tool(&alice, "attachments", json!({ "folder": "/没有" })).await.status, StatusCode::NOT_FOUND);
}
