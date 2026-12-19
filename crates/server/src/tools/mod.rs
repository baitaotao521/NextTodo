//! Tools for agents and scripts: one implementation behind the command line, MCP and
//! `/api/v1/tools`. See `docs/agent.md`.

pub(crate) mod args;
mod dates;
mod log;
mod read;
pub(crate) mod text;
pub(crate) mod write;

pub use args::due_typed;

pub(crate) use dates::{RepeatGiven, defaults_for, new_due, others, when};
pub(crate) use write::{Edit, edit_fields};
pub(crate) use write::{PlannedTask, plan_into};

use std::sync::Arc;

use crate::rt::Instant;
use axum::extract::{Path, State};
use axum::http::HeaderMap;
use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64;
use nexttodo_core::board::{Board, Now};
use nexttodo_core::model::{Date, FolderId, MutationId, Person, Task, Time};
use nexttodo_core::tr;
use rmcp::handler::server::common::schema_for_type;
use rmcp::model::JsonObject;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::AppState;
use crate::ai::usage::UsageArgs;
use crate::auth::Auth;
use crate::drive::{self, Route, Synced};
use crate::error::{ApiError, Json, from_value};
use crate::files::Files;
use crate::mutate::Actor;
use crate::plugins::{self, Source};
use crate::runs::{self, Ran};
use crate::store;
use args::*;
use write::{Write, WriteCx};

/// The largest arguments a tool takes: `attach`'s, a 20 MB file in base64 (docs/agent.md#工具接口).
pub const MAX_BODY: usize = 28 * 1024 * 1024;

/// What a tool returns: text for people and agents, data for programs.
#[derive(Debug, Serialize, Deserialize)]
pub struct Output {
    pub text: String,
    pub data: Value,
}

/// A tool's answer as sent. A read tool's also says what it is as of: it includes every change up
/// to `seq`, as `/changes` numbers them.
#[derive(Serialize)]
pub struct Reply {
    #[serde(flatten)]
    pub output: Output,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub seq: Option<i64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Read,
    Write,
    /// Writes that remove things.
    Destructive,
}

#[derive(Serialize)]
pub struct Tool {
    pub name: &'static str,
    pub description: &'static str,
    #[serde(skip)]
    pub kind: Kind,
    pub input_schema: Arc<JsonObject>,
}

/// Context for read tools.
pub struct Cx<'a> {
    pub user: &'a str,
    pub now: i64,
    /// The user's day and time, or UTC's if they don't say.
    pub local: Now,
    pub files: &'a Files,
    /// Whether this is an app's server, in local mode.
    pub local_mode: bool,
}

type ReadFn = Box<dyn FnOnce(&Connection, &Cx) -> Result<Output, ApiError> + Send>;
/// Builds a write tool's operations; again each time the sync task tries it, from the data then.
pub(crate) type WriteFn = Box<dyn Fn(&WriteCx) -> Result<Write, ApiError> + Send + Sync>;

enum Call {
    Read(ReadFn),
    Write(WriteFn),
    /// `install`, whose package is downloaded or unpacked and kept first, holding nothing meanwhile.
    Install(InstallArgs),
    /// `plugin_run`, which waits for a device to run the action.
    Run(RunArgs),
    /// `sync`, which waits for the drive instead of reading the database.
    Sync,
}

macro_rules! tools {
    ($($kind:ident $name:literal($args:ty) => $run:path, $desc:literal;)*) => {
        pub fn list() -> Vec<Tool> {
            vec![$(Tool { name: $name, description: $desc, kind: tools!(@kind $kind), input_schema: with_common(schema_for_type::<$args>(), tools!(@retried $kind)) }),*]
        }

        fn parse_call(name: &str, args: Value) -> Result<Call, ApiError> {
            match name {
                $($name => {
                    let args: $args = from_value(args)?;
                    Ok(tools!(@call $kind, $run, args))
                })*
                _ => Err(ApiError::not_found(tr!("不存在名为 {{name}} 的工具", name = name))),
            }
        }
    };
    (@kind Sync) => { Kind::Read };
    (@kind Install) => { Kind::Write };
    (@kind Run) => { Kind::Write };
    (@retried Read) => { false };
    (@retried Sync) => { false };
    // A plugin's action runs as often as it is asked to.
    (@retried Run) => { false };
    (@retried $kind:ident) => { true };
    (@kind $kind:ident) => { Kind::$kind };
    (@call Read, $run:path, $args:ident) => { Call::Read(Box::new(move |c, cx| $run(c, cx, $args))) };
    (@call Sync, $run:path, $args:ident) => {{ let _ = $args; Call::Sync }};
    (@call Install, $run:path, $args:ident) => { Call::Install($args) };
    (@call Run, $run:path, $args:ident) => { Call::Run($args) };
    (@call $kind:ident, $run:path, $args:ident) => { Call::Write(Box::new(move |w| $run(w, $args.clone()))) };
}

tools! {
    Read "tree"(NoArgs) => read::tree, "文件夹树，以及每个文件夹中（含子文件夹）的待办数和可做数；共享的文件夹注明共享人和成员，他人共享给我的列在最后。";
    Read "list"(ListArgs) => read::list, "列出一个文件夹的子文件夹和事项，事项按先后顺序；默认不含已完成的，默认最多列出 50 项（limit 最多 500）。文件夹中有 AI 整理请求时在开头注明；位于共享的文件夹中时在开头写明共享人和成员。";
    Read "next"(NextArgs) => read::next, "接下来：当前可做的事项（前置均已完成），按最紧的截止时间从早到晚排列（自己的截止时间，或后续更早的截止时间，此时带 due_by；后续设了时段的按时段的开始），没有截止时间的排在后面，默认最多列出 50 项（limit 最多 500）；共享的文件夹中仅列出交给我的和未指定负责人的。回答“现在该做什么”时使用。";
    Read "agenda"(AgendaArgs) => read::agenda, "日程：从今天（或 from 指定的日期）起若干天（默认 7 天，最多 140 天）内每天截止的事项和时段经过那天的事项（时段经过的每一天都列），重复事项之后的每一次也列在当天并注明；开头另列在这段时间之前截止、已逾期的事项；done 时每天另列当天截止、已完成或已放弃的事项；同时列出这几天的节日、节气和国家规定的放假、补班。共享的文件夹中他人的事项也列出，set_prefs 的 calendar_only_mine 中的文件夹除外（仅列出我的事项）。回答“这周有什么要做”“哪天有什么截止”“哪天放假”时使用；做完了哪些用 recap。";
    Read "recap"(RecapArgs) => read::recap, "回顾：一段时间（from 到 to，默认本周第一天到今天）里完成了什么、还有什么逾期，按文件夹分组。不重复的事项按完成时刻所在的当地日期算（同时提供 today 和 time 时按当地时间，否则按 UTC），重复事项按每次的完成记录合成一行、写次数；放弃的不算。已逾期是截止在这段时间里、已经过了、还没完成的。仅列出我的事项。回答“上周做完了哪些”、写日报周报和总结时使用。";
    Read "show"(ShowArgs) => read::show, "事项详情：状态、文件夹、负责人、截止时间和提醒、前置、后续、附件、来源和描述。";
    Read "search"(SearchArgs) => read::search, "按关键词搜索事项的标题、描述和附件的名称，不区分大小写，最多列出 50 项；附件的名称对上的，在事项下面列出这些附件。";
    Read "graph"(GraphArgs) => read::graph, "文件夹（含子文件夹）中的事项和依赖，按先后顺序列出，每项后面是它的前置；连到文件夹外的事项也一并列出。";
    Read "log"(LogArgs) => read::log, "最近的改动批次，新的在前，包括其他成员在共享的文件夹中所做的。撤销时须用批次号。";
    Read "tags"(NoArgs) => read::tags, "用户的标签：可见事项上的标签，以及新建或设置了颜色、标记、倒数日的标签，常用的在前；列出各自的待办数、颜色、是否在月历上标出和倒数日。添加标签前先查看已有哪些，沿用已有的写法。";
    Read "prefs"(NoArgs) => read::prefs, "用户跟着账号的设置：新事项默认附带的提醒、日历中一周的第一天和节假日的地区、保留的最近完成事项数、快速添加放入的文件夹。主题、主题色等外观各设备自己设，不在此列。插件的启用见 plugins。";
    Read "devices"(NoArgs) => read::devices, "用户的设备：名称、手机还是电脑、哪种 App、ID；网页和桌面 App 可远程锁定，另写是否开启隐私锁、当前已锁定还是已解锁，正在锁定或解锁的也注明。";
    Read "plugins"(NoArgs) => read::plugins, "用户的插件：内置的日历、农历、节假日、倒数日、AI 整理、每日汇总、附件、回顾、日历订阅、邮件和推送，各自在哪些设备上启用（所有设备、所有手机、所有电脑、未启用，或列出的几台）；装上的插件另有写给 agent 的说明和它给 agent 的动作（用 plugin_run 运行）。隐私锁和写入系统日历只能在那台设备上开关。";
    Read "jobs"(NoArgs) => read::jobs, "用户提交的 AI 整理请求：等待中、正在整理、失败的，以及建议待用户确认的；失败的附带原因。已整理并变成事项的不在此列出。";
    Read "ai_usage"(UsageArgs) => read::ai_usage, "AI 整理和插件调用模型的用量：近若干天（默认 30 天）的次数和 token 合计，以及每次调用的种类、模型、输入和输出 token、用时和输出速度，新的在前，每次 50 条。用户询问 AI 整理或插件用了多少 token、哪个模型更快时使用。";
    Read "attachment"(AttachmentArgs) => read::attachment, "读取一个附件（ID 见 show）：PNG、JPEG、WebP、GIF 图片（5 MB 以内）返回图片，text/* 或 application/json 类型的 UTF-8 文本文件（1 MB 以内）返回内容，其他文件仅返回名称、类型和大小。";
    Read "attachments"(AttachmentsArgs) => read::attachments, "文件夹（含子文件夹，默认根目录 /，即看得到的全部）中事项的附件，已完成、已放弃的事项的也在，按添加时间从新到旧：ID、名称、类型、大小、添加时间和所在事项；给了 name 只列出名称中包含它的。找以前的文件时使用，读取内容用 attachment。默认最多列出 50 项（limit 最多 500）。";
    Sync "sync"(NoArgs) => sync, "本机模式借网盘同步时立即同步：读取网盘中其他设备的改动、写入这台设备的改动后再返回，最多等待 15 秒，届时仍未完成的返回“仍在同步”，之后读到的可能不是最新的。用户说刚在其他设备上修改过时，先调用它再读取。连接服务器时无需使用。";
    Write "add"(AddArgs) => write::add, "添加一个事项；文件夹不存在时一并新建。一次添加多个或带依赖的事项时用 apply。";
    Write "edit"(EditArgs) => write::edit, "修改事项的标题、描述、截止时间、提醒或负责人；仅修改提供的字段，due、remind 为 null 表示清除，assign、unassign 在现有的负责人基础上增减。用 done_at 修改已结束事项的完成时间，或重复事项最晚一条完成记录的日期；其他记录仅能用 HTTP API 修改。修改描述中的一段用 replace，追加内容用 append，不要读出整段再整段写回，以免覆盖用户同时所做的修改。";
    Write "done"(DoneArgs) => write::done, "将事项标为完成，结果中会列出因此变为可做的事项。重复事项不会完成，而是将截止时间顺延到下一次（repeat_until 当天及之前的最后一次直接完成）：提供 at 时按它的日期，未提供 at 时须提供 today；用 at 补记实际完成的当地日期或时刻，未同时提供 today 和 time 时按 UTC 换算；打卡类的长期事项全部完成时用 end_repeat 结束重复并完成。";
    Write "drop"(DropArgs) => write::drop_tasks, "放弃事项：不再做，与完成一样结束、不再阻挡后续，结果中会列出因此变为可做的事项；重复事项整体结束，仅本次不做时用 skip。with_after 连同尚未结束的后续一并放弃。";
    Write "reopen"(TasksArgs) => write::reopen, "重新打开已完成或已放弃的事项；还在重复的事项撤销最近一次完成。";
    Write "skip"(TasksArgs) => write::skip, "跳过重复事项的本次：截止时间顺延到下一次，但不算完成，须提供 today。已是最后一次的不能跳过，不再做时用 done 的 end_repeat。";
    Write "pause"(TasksArgs) => write::pause, "暂停重复事项：一段时间不做，期间不在 next 和日历中、不提醒、不阻挡后续，截止时间不变；以后用 resume 恢复。仅本次不做用 skip，不再做用 done 的 end_repeat。";
    Write "resume"(TasksArgs) => write::resume, "恢复暂停的重复事项，须提供 today：截止已过的从今天接着算下一次（按完成日算的改为今天）。";
    Write "mkdir"(MkdirArgs) => write::mkdir, "新建文件夹，路径上缺少的层级一并新建。";
    Write "rename"(RenameArgs) => write::rename, "重命名文件夹或附件。";
    Write "move"(MoveArgs) => write::move_to, "将事项或文件夹移到一个已有的文件夹，/ 即根目录。移入、移出共享的文件夹时，移除连到外部的依赖和无法查看新位置的负责人，并改用新主人的编号。";
    Write "describe"(DescribeArgs) => write::describe, "设置文件夹的描述：这个文件夹放什么、项目的背景，Markdown，整段替换，空字符串清除。描述显示在文件夹页，tree 和 list 里也有，用来判断事项该放进哪个文件夹。";
    Write "style"(StyleArgs) => write::style, "设置文件夹的颜色和图标；颜色也用于其中事项的勾选圆圈和日历中的事项块（用户关闭“事项用文件夹的颜色”时除外）。为 null 时恢复默认，未提供的不修改。";
    Write "sort"(SortArgs) => write::sort, "设置文件夹（/ 即根目录）里事项的排序方式：自定义（手动顺序），或按截止、可做时间、创建时间。有先后关系的一串照样排在一起，同一层之间按选的排。仅在用户要求时使用。";
    Write "set_prefs"(SetPrefsArgs) => write::set_prefs, "修改用户跟着账号的设置，仅修改提供的项，每台设备随之改变；仅在用户明确要求修改设置时使用。不记入改动记录，不能撤销。";
    Write "tag"(TagArgs) => write::tag, "修改标签的名称（改为已有的即合并）、颜色、是否在月历上标出和倒数日，或删除标签；仅提供 name 时新建该标签（已存在则报错），即使尚无事项带有该标签，也列在我的标签中；改名和删除仅修改我能编辑的事项，可撤销。给事项添加、移除标签用 add 的 tags 和 edit 的 tag、untag。";
    Write "copy"(CopyArgs) => write::copy, "复制一个事项，或复制文件夹，连同其中的子文件夹、事项、附件和它们之间的依赖。副本中的事项均为待办，截止时间（连同时段）、可做时间、提醒和重复不变（due_after 的截止时间按副本的前置重新计算）；复制单个事项时附带附件，不带依赖。用于再记一件相似的事，或将一套流程当作模板反复使用。";
    Destructive "delete"(DeleteArgs) => write::delete, "删除事项或文件夹；文件夹连同其中的子文件夹和事项一并删除。可用 undo 撤销。";
    Write "dep_add"(DepArgs) => write::dep_add, "添加一条依赖：before 完成后才能做 after。只能连接私人的事项，或同一个共享的文件夹中的事项；会成环时拒绝，并列出环上的事项。";
    Write "dep_remove"(DepArgs) => write::dep_remove, "删除一条依赖。";
    Write "attach"(AttachArgs) => write::attach, "给事项添加一个附件，文件内容以 base64 提供，最多 20 MB，原样保存。";
    Destructive "detach"(DetachArgs) => write::detach, "删除附件。可用 undo 撤销。";
    Write "share"(ShareArgs) => write::share, "将自己的文件夹共享给同一台服务器上的其他人，或添加成员、修改成员的权限：默认可查看和修改其中的全部内容，view 时为只读，仅可查看。";
    Destructive "unshare"(UnshareArgs) => write::unshare, "共享人移除成员，未提供用户时即停止共享；成员未提供用户时即自己退出共享。";
    Write "apply"(ApplyArgs) => write::apply, "按计划批量新建文件夹、事项和依赖，要么全部成功，要么全部不生效。新事项用 ref 互相引用，已有事项用编号。先用 dry_run 预览，展示给用户。";
    Write "device"(DeviceArgs) => write::device, "修改用户的一台设备（见 devices）的名称或备注，用于区分各台设备，仅在用户明确要求时使用。不记入改动记录，不能撤销。";
    Write "lock"(LockArgs) => write::lock, "远程锁定或解锁用户的一台设备（见 devices），仅在用户明确要求时使用。锁定在该设备联网后生效；解锁仅在 2 分钟内送达时生效，超时作废。不记入改动记录，不能撤销。";
    Write "enable"(EnableArgs) => write::enable, "设置插件在哪些设备上启用（见 plugins、devices），停用为 none；日历订阅、邮件和推送由服务端运行，只能 all 或 none。仅在用户明确要求时使用。不记入改动记录，不能撤销。";
    Write "auto_update"(AutoUpdateArgs) => write::auto_update, "设置从 GitHub 安装的插件是否每天自动更新；关掉后有新版本时由用户在详情页同意后更新，停用名单照常检查。仅在用户明确要求时使用。不记入改动记录，不能撤销。";
    Write "scope"(ScopeArgs) => write::scope, "设置要了 read、write 权限的插件能读写哪些文件夹（连同子文件夹），其余的事项它读不到、改不了；不给 folders 时为所有事项。仅在用户明确要求时使用。不记入改动记录，不能撤销。";
    Install "install"(InstallArgs) => write::install, "安装插件，或给装上的换上新版本：从插件包 plugin.zip 安装（data，base64，最多 20 MB），或从 GitHub 仓库安装它最新的 Release（repo）。插件能读写的内容由它要的权限决定：安装前向用户说明插件要的权限和要连的网站，经用户同意。仅在用户明确要求时使用。不记入改动记录，不能撤销。";
    Destructive "rollback"(RollbackArgs) => write::rollback, "把插件退回上一个版本：插件的数据和小标签回到更新前，用新版本以后记下的会丢掉，之后不再自动更新到退掉的版本；只有更新过、留着上一个版本的能退回（见 plugins）。退回前向用户说明，经用户同意。仅在用户明确要求时使用。不记入改动记录，不能撤销。";
    Destructive "uninstall"(UninstallArgs) => write::uninstall, "删除安装的插件和它的小标签，数据也一起删除，除非 keep_data；内置插件不能删除，用 enable 停用。仅在用户明确要求时使用。不记入改动记录，不能撤销。";
    Run "plugin_run"(RunArgs) => run_action, "运行插件给 agent 的动作（见 plugins），同用户在插件的界面里操作：在用户开着 NextTodo、启用着这个插件的一台设备上运行，最多等 30 秒，返回插件给的结果；没有这样的设备时，可排队的动作排队（看不到结果），其余的报错，请用户打开 NextTodo 后再试。插件的数据和它 hidden 的文件夹只经动作读写。";
    Write "undo"(UndoArgs) => write::undo, "撤销一个批次（批次号见写操作的结果或 log）。撤销本身也是一个新批次。仅可撤销可查看全部改动、且有权执行的批次。";
}

/// A tool's arguments and `today` and `time`, which every tool takes (docs/agent.md#引用); a write's
/// also `request_id` (docs/agent.md#重试).
fn with_common(schema: Arc<JsonObject>, retried: bool) -> Arc<JsonObject> {
    let mut s = (*schema).clone();
    let properties = s.entry("properties").or_insert_with(|| json!({}));
    properties["today"] = json!({
        "type": "string",
        "description": "用户当地今天的日期，如 2026-11-08：用于判断可做时间是否已到；完成重复事项时按 at 的日期，未提供 at 时必须提供 today，下一次的截止日期据此计算。未提供 today 时，可做时间按 UTC 判断",
    });
    properties["time"] = json!({
        "type": "string",
        "description": "用户当地当前的时间，如 18:30，与 today 一起提供：用于判断可做时间是否已到。仅提供 today 时，当天起可做的均视为已到；at 和 done_at 的时刻换算须同时提供 today 和 time，否则按 UTC",
    });
    if retried {
        properties["request_id"] = json!({
            "type": "string",
            "description": "本次改动的 ID，UUIDv7，可不提供。返回“可能已生效”时，用错误中给出的 request_id 原样重发：已生效的仅返回第一次的结果，不会再次生效",
        });
    }
    Arc::new(s)
}

#[derive(Deserialize)]
struct Local {
    today: Option<Date>,
    time: Option<Time>,
}

/// The `today` and `time` given with a tool's arguments, taken out of them.
fn take_local(args: &mut Value) -> Result<Option<Now>, ApiError> {
    let Some(o) = args.as_object_mut() else { return Ok(None) };
    let given = from_value::<Local>(json!({ "today": o.remove("today"), "time": o.remove("time") }))?;
    match given {
        Local { today: Some(today), time } => Ok(Some(Now { today, time })),
        Local { today: None, time: None } => Ok(None),
        Local { today: None, time: Some(_) } => Err(ApiError::invalid(tr!("指定 time 时也须指定 today"), Some("today".into()))),
    }
}

#[derive(Deserialize)]
struct RequestId {
    request_id: Option<MutationId>,
}

/// A write's change id: `request_id`, as given with its arguments, or `header`, the `Idempotency-Key`
/// sent with them.
fn change_id(request_id: Option<Value>, header: Option<MutationId>) -> Result<Option<MutationId>, ApiError> {
    let RequestId { request_id } = from_value(json!({ "request_id": request_id }))?;
    match (header, request_id) {
        (Some(header), Some(id)) if header != id => {
            Err(ApiError::invalid(tr!("Idempotency-Key 和 request_id 不一致"), Some("request_id".into())))
        }
        (header, id) => Ok(header.or(id)),
    }
}

/// The folder at a path; `None` is the root.
fn find_folder(b: &Board, path: &str) -> Result<Option<FolderId>, ApiError> {
    b.find_folder(path).ok_or_else(|| ApiError::not_found(tr!("未找到文件夹 /{{path}}", path = path.trim().trim_matches('/'))))
}

fn find_task<'a>(b: &Board<'a>, r: &TaskRef) -> Result<&'a Task, ApiError> {
    let owner = match &r.user {
        Some(name) => person(b, name)?.id.as_str(),
        None => b.me(),
    };
    b.task_by_number(owner, r.number).ok_or_else(|| ApiError::not_found(tr!("不存在事项 {{r}}", r = r)))
}

/// Someone in the user's shared folders by username.
fn person<'a>(b: &Board<'a>, username: &str) -> Result<&'a Person, ApiError> {
    b.person_named(username.trim()).ok_or_else(|| ApiError::not_found(tr!("共享文件夹中无成员“{{username}}”", username = username.trim())))
}

/// Runs a tool. `id`, the `Idempotency-Key` sent with it, makes a write idempotent, as `request_id` in
/// `args` does: the same id returns the first result.
pub async fn call(st: &AppState, auth: Auth, name: &str, mut args: Value, id: Option<MutationId>) -> Result<Reply, ApiError> {
    let now = st.clock.now();
    let local = take_local(&mut args)?;
    // Read tools make no change, and leave it be.
    let request_id = args.as_object_mut().and_then(|o| o.remove("request_id"));
    let files = st.files.clone();
    let local_mode = st.local.is_some();
    let new_id = || MutationId(uuid::Uuid::now_v7());
    let (build, id): (WriteFn, MutationId) = match parse_call(name, args)? {
        // The read and the sequence number come from the same call on the one connection: no
        // change can come between them.
        Call::Read(run) => {
            return st
                .db
                .call(move |c| {
                    let local = local.unwrap_or_else(|| Now::utc(now));
                    let output = run(c, &Cx { user: &auth.user_id, now, local, files: &files, local_mode })?;
                    Ok(Reply { output, seq: Some(store::latest_seq(c, &auth.user_id)?) })
                })
                .await;
        }
        Call::Sync => return Ok(Reply { output: sync(st).await?, seq: None }),
        Call::Run(a) => return Ok(Reply { output: run_action(st, &auth, a).await?, seq: None }),
        Call::Write(build) => {
            auth.require_write()?;
            (build, change_id(request_id, id)?.unwrap_or_else(new_id))
        }
        Call::Install(a) => {
            auth.require_write()?;
            let id = change_id(request_id, id)?.unwrap_or_else(new_id);
            // A retry gets the first answer without the package downloaded again: GitHub may be out of reach now.
            let asking = auth.clone();
            let made = st
                .db
                .call(move |c| {
                    write::earlier(c, &Actor { user: &asking.user_id, token_id: &asking.token_id, via: asking.via(), plugin: None }, id)
                })
                .await?;
            if let Some(output) = made {
                return Ok(Reply { output, seq: None });
            }
            let from = match (a.data, a.repo) {
                (Some(data), None) => Source::Zip(
                    BASE64.decode(data.as_bytes()).map_err(|_| ApiError::invalid(tr!("data 不是有效的 base64"), Some("data".into())))?,
                ),
                (None, Some(repo)) => Source::GitHub(repo),
                _ => return Err(ApiError::invalid(tr!("data 和 repo 须指定且仅指定一个"), None)),
            };
            let (checked, on) = (plugins::checked(st, &auth.user_id, from).await?, a.on);
            (Box::new(move |w| write::install(w, &checked, on.clone())), id)
        }
    };
    let _direct = match st.drive.route().await {
        Route::Drive(d) => {
            let output = d.tool(auth.into(), id, build, local, Some(Instant::now() + drive::WAIT)).await?;
            return Ok(Reply { output, seq: None });
        }
        Route::Direct(held) => held,
    };
    let hub = st.hub.clone();
    st.db
        .call(move |c| {
            let (output, to) = write::run(c, &auth, &files, id, now, local, &build)?;
            hub.notify(&to);
            Ok(Reply { output, seq: None })
        })
        .await
}

/// Runs a plugin's action for an agent on a device of the user's (docs/design/plugins/agent.md).
async fn run_action(st: &AppState, auth: &Auth, a: RunArgs) -> Result<Output, ApiError> {
    let RunArgs { plugin: named, action: wanted, args } = a;
    let user = auth.user_id.clone();
    let (plugin, action) = st
        .db
        .call(move |c| {
            let id = write::plugin_named(c, &user, &named)?;
            let actions = store::load_plugin(c, &user, &id)?.and_then(|p| p.package?.manifest.agent).map(|g| g.actions);
            let action = actions.into_iter().flatten().find(|x| x.id.as_str() == wanted).ok_or_else(|| {
                ApiError::not_found(tr!(
                    "插件“{{plugin}}”没有名为 {{action}} 的动作，见 plugins",
                    plugin = named.as_str(),
                    action = wanted.as_str()
                ))
            })?;
            Ok((id, action))
        })
        .await?;
    if action.changes {
        auth.require_write()?;
    }
    match runs::run(st, &auth.user_id, &plugin, &action, Value::Object(args), auth.via().map(str::to_owned)).await? {
        Ran::Answered(result) => Ok(Output { text: result.to_string(), data: json!({ "result": result }) }),
        Ran::Queued => Ok(Output {
            text: tr!("现在没有能运行这个插件的设备，已排队：用户在启用着它的设备上打开 NextTodo 后运行，7 天内没有就丢掉；结果看不到。"),
            data: json!({ "queued": true }),
        }),
    }
}

/// Syncs now, when syncing through a drive, and says whether what is read after is the latest.
async fn sync(st: &AppState) -> Result<Output, ApiError> {
    let stopped =
        || ApiError::unavailable(st.drive.stopped().map_or_else(|| tr!("同步已停止"), |why| tr!("同步已停止：{{why}}", why = why)));
    let Some(drive) = st.drive.current().await else {
        if st.drive.stopped().is_some() {
            return Err(stopped());
        }
        return Ok(Output { text: tr!("未开启借网盘同步，读取的已是最新数据。"), data: json!({ "syncing": false }) });
    };
    let done = match drive.sync(drive::WAIT).await {
        Synced::Done => true,
        Synced::Pending => false,
        Synced::HeldUp(problem) => return Err(ApiError::unavailable(tr!("同步受阻：{{problem}}", problem = problem))),
        Synced::Stopped => return Err(stopped()),
    };
    let text = if done { tr!("已同步。") } else { tr!("仍在同步，读到的可能不是最新的。") };
    Ok(Output { text, data: json!({ "syncing": true, "done": done, "synced_at": drive.status().synced_at }) })
}

pub async fn list_tools() -> Json<Vec<Tool>> {
    Json(list())
}

pub async fn call_tool(
    State(st): State<AppState>,
    auth: Auth,
    Path(name): Path<String>,
    headers: HeaderMap,
    Json(args): Json<Value>,
) -> Result<Json<Reply>, ApiError> {
    let id = headers
        .get("idempotency-key")
        .map(|v| {
            v.to_str()
                .ok()
                .and_then(|s| s.parse::<uuid::Uuid>().ok())
                .and_then(|id| MutationId::try_from(id).ok())
                .ok_or_else(|| ApiError::invalid(tr!("Idempotency-Key 必须是 UUIDv7"), Some("Idempotency-Key".into())))
        })
        .transpose()?;
    call(&st, auth, &name, args, id).await.map(Json)
}
