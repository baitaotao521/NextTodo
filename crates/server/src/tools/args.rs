//! Tool arguments. Descriptions are written for the agents that read the tool list.

use std::collections::BTreeMap;

use nexttodo_core::board::Now;
use nexttodo_core::holidays::Region;
use nexttodo_core::lunar;
use nexttodo_core::model::{
    AiPictures, AttachmentId, BadgeText, Date, Description, DeviceName, DeviceNote, Due, DueAfter, Every, FileName, FilterName,
    FolderColor, FolderIcon, KeepDone, Language, MediaType, Monthdays, NewTasks, Period, PluginId, Remind, RemindBefore, RemindOn,
    RepeatFrom, SortBy, Tag, TagGroup, TidyPrompts, Time, Title, WeekStart, Weekdays,
};
use nexttodo_core::tr;
use schemars::JsonSchema;
use serde::{Deserialize, Deserializer};

use crate::mutate::check_completion_date;

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct NoArgs {}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ListArgs {
    #[schemars(description = "文件夹路径，如 /工作/网站改版；默认根目录 /")]
    pub folder: Option<String>,
    #[serde(default)]
    #[schemars(description = "同时列出已完成的事项")]
    pub all: bool,
    #[schemars(description = "最多列出的项数，默认 50，上限 500", range(min = 1, max = 500))]
    pub limit: Option<u32>,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct NextArgs {
    #[schemars(description = "仅列出这些文件夹（含子文件夹）中的事项，路径如 /工作、@alice/装修；含 / 时即全部")]
    pub folders: Option<Vec<String>>,
    #[serde(default)]
    #[schemars(with = "Vec<String>", description = "仅列出带其中任一标签的事项，如 [\"早上\"]")]
    pub tags: Vec<Tag>,
    #[schemars(
        description = "仅列出要赶的截止（自己的，或更早的后续的截止；后续设了时段的按时段的开始）在今天起这么多天以内的，含已逾期，没有截止的不列：0 为已逾期和今天，7 同“接下来”的“7 天内”分组及以前",
        range(max = 366)
    )]
    pub within: Option<u32>,
    #[schemars(description = "最多列出的项数，默认 50，上限 500", range(min = 1, max = 500))]
    pub limit: Option<u32>,
    #[serde(default)]
    #[schemars(with = "Vec<String>", description = "同时给出这些插件放在事项标题后面的小标签（badges），按这里的先后；小组件用")]
    pub plugins: Vec<PluginId>,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct AgendaArgs {
    #[schemars(with = "Option<String>", description = "起始日期，YYYY-MM-DD，默认今天；可早于今天，用于查看过去几天")]
    pub from: Option<Date>,
    #[schemars(description = "列出的天数，默认 7，上限 140", range(min = 1, max = 140))]
    pub days: Option<u32>,
    #[serde(default)]
    #[schemars(description = "每天另列当天截止、已完成或已放弃的事项，以及重复事项当次的完成记录；默认 false")]
    pub done: bool,
    #[schemars(description = "仅列出这些文件夹（含子文件夹）中的事项，路径如 /工作、@alice/装修；含 / 时即全部")]
    pub folders: Option<Vec<String>>,
    #[serde(default)]
    #[schemars(with = "Vec<String>", description = "仅列出带其中任一标签的事项，如 [\"早上\"]")]
    pub tags: Vec<Tag>,
    #[serde(default)]
    #[schemars(
        with = "Vec<String>",
        description = "同时给出这些插件放在事项标题后面的小标签（badges），和它们在这几天的日历上的标记（plugin_marks），同一天的按这里的先后取第一个；小组件用"
    )]
    pub plugins: Vec<PluginId>,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct RecapArgs {
    #[schemars(with = "Option<String>", description = "起始日期，YYYY-MM-DD，默认本周的第一天（按 prefs 的一周的第一天）")]
    pub from: Option<Date>,
    #[schemars(with = "Option<String>", description = "结束日期，YYYY-MM-DD，含当天，默认今天；不早于 from，从 from 到 to 最多 366 天")]
    pub to: Option<Date>,
    #[schemars(description = "仅列出这些文件夹（含子文件夹）中的事项，路径如 /工作；含 / 时即全部")]
    pub folders: Option<Vec<String>>,
    #[serde(default)]
    #[schemars(with = "Vec<String>", description = "仅列出带其中任一标签的事项，如 [\"工作\"]")]
    pub tags: Vec<Tag>,
}

/// A task by number: `42` or `"#42"`, `"@alice#42"` in a folder someone else shares, which is
/// alice's #42.
#[derive(Clone, Deserialize, JsonSchema)]
#[serde(try_from = "TaskRefArg")]
pub struct TaskRef {
    pub user: Option<String>,
    pub number: i64,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(untagged)]
#[schemars(description = "事项编号：42 或 \"#42\"；他人共享给我的文件夹中的事项写作 \"@alice#42\"")]
enum TaskRefArg {
    Number(i64),
    Text(String),
}

impl TryFrom<TaskRefArg> for TaskRef {
    type Error = String;

    fn try_from(r: TaskRefArg) -> Result<Self, String> {
        match r {
            TaskRefArg::Number(number) => Ok(TaskRef { user: None, number }),
            TaskRefArg::Text(s) => task_ref(&s)
                .map(|(user, number)| TaskRef { user: user.map(str::to_owned), number })
                .ok_or_else(|| tr!("“{{s}}”不是事项编号", s = s)),
        }
    }
}

impl std::fmt::Display for TaskRef {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        match &self.user {
            Some(user) => write!(f, "@{user}#{}", self.number),
            None => write!(f, "#{}", self.number),
        }
    }
}

/// A task number written as text: `"42"` or `"#42"`, or `"@alice#42"` with whose it is.
pub fn task_ref(s: &str) -> Option<(Option<&str>, i64)> {
    let s = s.trim();
    let (user, number) = match s.strip_prefix('@') {
        Some(rest) => rest.split_once('#').map(|(user, n)| (Some(user.trim()), n))?,
        None => (None, s.strip_prefix('#').unwrap_or(s)),
    };
    Some((user, number.trim().parse().ok()?))
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ShowArgs {
    #[schemars(description = "事项编号")]
    pub task: TaskRef,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct SearchArgs {
    #[schemars(description = "关键词")]
    pub query: String,
    #[schemars(description = "最多列出的项数，默认 50，上限 500", range(min = 1, max = 500))]
    pub limit: Option<u32>,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct GraphArgs {
    #[schemars(description = "文件夹路径，包含其子文件夹；默认根目录 /，即全部事项")]
    pub folder: Option<String>,
    #[serde(default)]
    #[schemars(description = "同时列出已完成的事项")]
    pub all: bool,
    #[serde(default)]
    #[schemars(description = "输出 Mermaid 流程图")]
    pub mermaid: bool,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct LogArgs {
    #[schemars(description = "条数，默认 10，上限 100", range(min = 1, max = 100))]
    pub limit: Option<u32>,
    #[schemars(description = "批次号：仅列出该批次之前的，用于向前翻页")]
    pub before: Option<i64>,
    #[schemars(description = "仅列出删除了事项、文件夹或附件的批次")]
    #[serde(default)]
    pub deleted: bool,
    #[schemars(description = "插件 ID：仅列出该插件做的改动")]
    pub plugin: Option<String>,
    #[schemars(description = "批次号：仅查看该批次，每类变化列出全部事项；提供此参数时其他参数无效")]
    pub batch: Option<i64>,
}

/// What `add`, a plan and `edit` say alike (`add` is a plan of one task), written once so it stays alike.
mod about {
    pub const TITLE: &str = "标题，以动作表述";
    pub const FOLDER: &str = "文件夹路径；默认根目录 /；不存在时一并新建";
    pub const DESCRIPTION: &str = "描述，Markdown；写明怎样算完成";
    pub const START: &str = "可做时间，不是时段的开始：2026-11-14 或 2026-11-14 09:30，农历的写法同 due；没到时事项处于等待，不进入“接下来”；不能晚于截止时间。会议这类几点到几点的事写成 due 的时段，不用它";
    pub const DUE: &str = "截止时间：2026-11-20 或 2026-11-20 18:00。占一段时间的写成时段，开始和截止用 - 隔开：2026-12-21 14:00-15:00（同一天）、2026-12-21 22:00 - 2026-12-22 02:00（跨天）、2026-12-01 - 2026-12-15（只有日期的几天）；两头都有时刻或都只有日期，开始早于截止；时段不挡可做，日历按它画。农历写作 农历八月十五、农历腊月廿三 18:00，取今天起最近的那一天（小月没有三十时取当月最后一天，除夕写作农历腊月三十），不写月份的 农历初一 取今天起的第一个初一；搭配按农历每月日期的重复（如 1lm:1,15）时，从所写的月份起（未写月份或写的是本月时，从当前起）、不早于可做时间，取这几天中最先到的一天；须指定第一次的日期时写公历日期";
    pub const DUE_AFTER: &str = "代替 due：前置（after）全部完成后多长时间内截止，30d（天）、2w（周）或 3d 18:00，从前置全部完成的当天起算，0d 即当天。用于期限从另一件事完成时起算的事项，如拿到发票后 30 天内报销；设置时前置已全部完成或无前置的，从今天起算；可做时间更晚时从可做时间起算。remind 照常提供，不能与 repeat 同时使用，不能带时段";
    pub const REMIND: &str = "提醒，一个或多个（列表）：提前时长写作 \"30m\"、\"2h\"、\"1d\"、\"1w\" 或分钟数，0 即截止时，须有带具体时刻的截止时间（截止仅有日期时，整天的如 \"1d\"、0 表示提前相应天数的 09:00）；\"09:00\" 是截止当天的时刻，\"1d 20:00\" 是提前 1 天的 20:00，截止仅有日期时也可设；按时段的开始计算的在前面加 from，如 \"from 15m\"、\"from 0\"，须有时段；按可做时间计算的在前面加 start，如 \"start 30m\"、\"start 0\"，须有可做时间；在某一时刻提醒一次的写日期和时刻，如 \"2026-12-15 10:00\"，没有截止时间也可设。如 [\"30m\", \"1d 20:00\"]。不写时，有截止、时段、可做时间的带上用户设的默认提醒；[] 表示不要提醒";
    pub const REPEAT: &str = "重复：间隔数加单位，1d 每天、2w 每两周、3m 每三个月、1y 每年；按周的可在冒号后写星期（1 周一到 7 周日），1w:1,2,3,4,5 每周一到周五、1w:1,3,5 每周一三五；workdays 每个法定工作日（周一到周五，跳过放假，包含补班的周末），用户说“每个工作日”时一般指它；按月的可在冒号后写日期（1–31，没有该日的月份取最后一天），1m:1,15 每月 1 号和 15 号、1m:31 每月最后一天；按农历的在单位前加 l，可在冒号后写日期（1–30，即初一到三十），不写时取截止日期的农历日期：1ly 每年农历的这一天、1lm:1,15 农历每月初一和十五；须有截止时间，按截止那天算（跨夜的时段按结束那天）。完成时截止时间顺延到下一次，时段的开始和可做时间随之顺延，事项不会真正完成（repeat_until 当天及之前的最后一次除外）";
    pub const REPEAT_FROM: &str = "下一次的起算日期：due 按截止日期（默认），done 按完成当天；仅能与 repeat 一起提供";
    pub const TAGS: &str =
        "标签，如 [\"早上\", \"电话\"]：不含空格、# 和逗号，不能全是数字，最多 20 字；每个事项最多 10 个。用户已有的标签见 tags";
    pub const REPEAT_UNTIL: &str =
        "重复的结束日期（YYYY-MM-DD，含当天），未提供则永不结束；完成最后一次后事项即完成。仅能与 repeat 一起提供";
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct AddArgs {
    #[schemars(with = "String", description = about::TITLE)]
    pub title: Title,
    #[schemars(description = about::FOLDER)]
    pub folder: Option<String>,
    #[schemars(with = "Option<String>", description = about::DESCRIPTION)]
    pub description: Option<Description>,
    #[schemars(with = "Option<String>", description = about::START)]
    pub start: Option<WhenText>,
    #[schemars(with = "Option<String>", description = about::DUE)]
    pub due: Option<DueText>,
    #[schemars(with = "Option<String>", description = about::DUE_AFTER)]
    pub due_after: Option<DueAfterText>,
    #[schemars(with = "Option<RemindInput>", description = about::REMIND)]
    pub remind: Option<RemindText>,
    #[schemars(with = "Option<String>", description = about::REPEAT)]
    pub repeat: Option<RepeatText>,
    #[schemars(with = "Option<String>", description = about::REPEAT_FROM)]
    pub repeat_from: Option<RepeatFrom>,
    #[schemars(with = "Option<String>", description = about::REPEAT_UNTIL)]
    pub repeat_until: Option<Date>,
    #[serde(default)]
    #[schemars(description = "负责人的用户名：仅共享的文件夹中可设，须是共享人或可编辑的成员；不设则任何人均可做")]
    pub assign: Vec<String>,
    #[serde(default)]
    #[schemars(with = "Vec<String>", description = about::TAGS)]
    pub tags: Vec<Tag>,
    #[serde(default)]
    #[schemars(description = "前置事项的编号：它们完成后才能做此事项")]
    pub after: Vec<TaskRef>,
    #[serde(default)]
    #[schemars(description = "后续事项的编号：此事项完成后才能做它们")]
    pub before: Vec<TaskRef>,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct EditArgs {
    #[schemars(description = "事项编号")]
    pub task: TaskRef,
    #[schemars(with = "Option<String>", description = "新标题")]
    pub title: Option<Title>,
    #[schemars(with = "Option<String>", description = "新描述，Markdown，整段替换；仅修改其中一段时用 replace 或 append")]
    pub description: Option<Description>,
    #[serde(default)]
    #[schemars(
        description = "在服务端当前的描述上依次替换：old 必须恰好出现一次，未找到时返回冲突，说明可能已被修改，须先 show 再修改。别处同时修改的内容不受影响"
    )]
    pub replace: Vec<Replace>,
    #[schemars(description = "在描述末尾另起一行追加，在 replace 之后执行")]
    pub append: Option<String>,
    #[serde(default, deserialize_with = "nullable")]
    #[schemars(
        with = "Option<String>",
        description = "可做时间，不是时段的开始：2026-11-14 或 2026-11-14 09:30，农历的写法同 due；没到时事项处于等待；仅写日期时移除原有的时刻；null 清除。不能晚于截止时间。未提供 remind 时，按可做时间算的提醒同 due 的规则"
    )]
    pub start: Option<Option<WhenText>>,
    #[serde(default, deserialize_with = "nullable")]
    #[schemars(
        with = "Option<String>",
        description = "截止时间，整个替换：2026-11-20 或 2026-11-20 18:00。占一段时间的写成时段，开始和截止用 - 隔开：2026-12-21 14:00-15:00（同一天）、2026-12-21 22:00 - 2026-12-22 02:00（跨天）、2026-12-01 - 2026-12-15（只有日期的几天），两头都有时刻或都只有日期，开始早于截止；只写一个时刻的去掉原来的时段。农历写作 农历八月十五、农历腊月廿三 18:00，取今天起最近的那一天（小月没有三十时取当月最后一天，除夕写作农历腊月三十），不写月份的 农历初一 取今天起的第一个初一；搭配按农历每月日期的重复（如 1lm:1,15）时，从所写的月份起（未写月份或写的是本月时，从当前起）、不早于可做时间，取这几天中最先到的一天；须指定第一次的日期时写公历日期；null 清除（连同时段）。未提供 remind 时，原来没有截止（时段）的带上用户设的默认提醒；有没有具体时刻变了时，原来正好是默认提醒的换成另一种的默认提醒，不是的保留，不带具体时刻时移除提前若干分钟的提醒"
    )]
    pub due: Option<Option<DueText>>,
    #[serde(default, deserialize_with = "nullable")]
    #[schemars(
        with = "Option<String>",
        description = "代替 due：前置全部完成后多长时间内截止，30d（天）、2w（周）或 3d 18:00，从前置全部完成的当天起算，0d 即当天；前置已全部完成或没有前置时，从今天起算；可做时间更晚时从可做时间起算；null 清除。提醒按 due 的规则保留，时段连同按它的提醒去掉，不能与 repeat 同时使用"
    )]
    pub due_after: Option<Option<DueAfterText>>,
    #[serde(default, deserialize_with = "nullable")]
    #[schemars(
        with = "Option<RemindInput>",
        description = "提醒，一个或多个（列表），整体替换原有的：提前时长写作 \"30m\"、\"2h\"、\"1d\"、\"1w\" 或分钟数，0 即截止时，须有带具体时刻的截止时间（截止仅有日期时，整天的如 \"1d\"、0 表示提前相应天数的 09:00）；\"09:00\" 是截止当天的时刻，\"1d 20:00\" 是提前 1 天的 20:00，截止仅有日期时也可设；按时段的开始计算的在前面加 from，如 \"from 15m\"、\"from 0\"，须有时段；按可做时间计算的在前面加 start，如 \"start 30m\"、\"start 0\"，须有可做时间；在某一时刻提醒一次的写日期和时刻，如 \"2026-12-15 10:00\"，没有截止时间也可设；null 或 [] 清除"
    )]
    pub remind: Option<Option<RemindText>>,
    #[serde(default, deserialize_with = "nullable")]
    #[schemars(
        with = "Option<String>",
        description = "重复：间隔数加单位，1d 每天、2w 每两周、3m 每三个月、1y 每年；按周的可在冒号后写星期（1 周一到 7 周日），1w:1,2,3,4,5 每周一到周五、1w:1,3,5 每周一三五；workdays 每个法定工作日（周一到周五，跳过放假，包含补班的周末），用户说“每个工作日”时一般指它；按月的可在冒号后写日期（1–31，没有该日的月份取最后一天），1m:1,15 每月 1 号和 15 号、1m:31 每月最后一天；按农历的在单位前加 l，可在冒号后写日期（1–30，即初一到三十），不写时取截止日期的农历日期：1ly 每年农历的这一天、1lm:1,15 农历每月初一和十五；null 取消重复。仅修改截止时间时重复保留"
    )]
    pub repeat: Option<Option<RepeatText>>,
    #[schemars(with = "Option<String>", description = about::REPEAT_FROM)]
    pub repeat_from: Option<RepeatFrom>,
    #[schemars(with = "Option<String>", description = about::REPEAT_UNTIL)]
    pub repeat_until: Option<Date>,
    #[serde(default)]
    #[schemars(
        description = "true：按截止日期计算的重复事项修改 due 的日期时仅修改本次，下一次仍按原来的日期往后推（本周的例会改到周三，下周仍是周一）；未提供则修改本次及以后，从新的日期起算"
    )]
    pub this_time: bool,
    #[serde(default)]
    #[schemars(description = "添加为负责人的用户名，在服务端当前的负责人基础上添加；须是共享人或可编辑的成员")]
    pub assign: Vec<String>,
    #[serde(default)]
    #[schemars(description = "不再负责的用户名，从服务端当前的负责人中移除")]
    pub unassign: Vec<String>,
    #[serde(default)]
    #[schemars(with = "Vec<String>", description = "添加的标签，接在服务端当前的标签之后，如 [\"早上\"]；每个事项最多 10 个")]
    pub tag: Vec<Tag>,
    #[serde(default)]
    #[schemars(with = "Vec<String>", description = "移除的标签，从服务端当前的标签中移除")]
    pub untag: Vec<Tag>,
    #[schemars(
        with = "Option<String>",
        description = "修改已结束事项的完成时间，或仍在重复的事项最晚一条完成记录的日期。当地时间 YYYY-MM-DD 或 YYYY-MM-DD HH:MM，不早于 1970-01-01，不晚于当前时间；仅提供日期时保留原有的时刻；未同时提供 today 和 time 时按 UTC 换算"
    )]
    pub done_at: Option<DoneWhen>,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Replace {
    #[schemars(description = "描述中现有的一段原文")]
    pub old: String,
    #[schemars(description = "替换后的内容，可为空")]
    pub new: String,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct TasksArgs {
    #[schemars(description = "事项编号", length(min = 1))]
    pub tasks: Vec<TaskRef>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(try_from = "String")]
pub struct DoneWhen {
    pub date: Date,
    time: Option<Time>,
}

impl TryFrom<String> for DoneWhen {
    type Error = String;

    fn try_from(value: String) -> Result<Self, String> {
        let (date, time) = value.split_once(' ').map_or((value.as_str(), None), |(d, t)| (d, Some(t)));
        let invalid = |_| tr!("完成时间请写作 YYYY-MM-DD 或 YYYY-MM-DD HH:MM");
        let date = Date::try_from(date.to_owned()).map_err(invalid)?;
        check_completion_date(&date)?;
        Ok(Self { date, time: time.map(|t| Time::try_from(t.to_owned()).map_err(invalid)).transpose()? })
    }
}

pub(crate) fn local_millis(date: &Date, time: &Time) -> i64 {
    let (h, m) = time.as_str().split_once(':').expect("HH:MM");
    let minute = h.parse::<i64>().expect("hours") * 60 + m.parse::<i64>().expect("minutes");
    (date.days_after(&Date::utc(0)) * 1440 + minute) * 60_000
}

/// How far the user's clock is ahead of UTC at `now`, by the day and time they gave; none without a time.
pub(crate) fn utc_offset(local: &Now, now: i64) -> i64 {
    local.time.as_ref().map_or(0, |clock| local_millis(&local.today, clock) - now.div_euclid(60_000) * 60_000)
}

impl DoneWhen {
    pub(crate) fn at(&self, local: &Now, now: i64, previous: Option<i64>) -> Result<i64, String> {
        let offset = utc_offset(local, now);
        let at = match &self.time {
            Some(time) => local_millis(&self.date, time) - offset,
            None => {
                self.date.days_after(&Date::utc(0)) * 86_400_000
                    + (previous.unwrap_or(now).rem_euclid(86_400_000) + offset).rem_euclid(86_400_000)
                    - offset
            }
        };
        if at > now { Err(tr!("完成时间不能晚于当前时间")) } else { Ok(at) }
    }
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct DoneArgs {
    #[schemars(description = "事项编号", length(min = 1))]
    pub tasks: Vec<TaskRef>,
    #[schemars(description = "重复事项结束重复并直接完成，如读完一本书时；默认 false")]
    #[serde(default)]
    pub end_repeat: bool,
    #[schemars(
        with = "Option<String>",
        description = "补记完成时间：当地时间 YYYY-MM-DD 或 YYYY-MM-DD HH:MM，不早于 1970-01-01，不晚于当前时间；仅提供日期时使用当前的时刻，重复事项按 at 的日期而非 today 计算；未同时提供 today 和 time 时按 UTC 换算"
    )]
    pub at: Option<DoneWhen>,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct DropArgs {
    #[schemars(description = "事项编号", length(min = 1))]
    pub tasks: Vec<TaskRef>,
    #[schemars(description = "连同尚未结束的后续（含后续的后续）一并放弃；默认 false")]
    #[serde(default)]
    pub with_after: bool,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct MkdirArgs {
    #[schemars(description = "文件夹路径，如 /工作/网站改版")]
    pub path: String,
    #[serde(default)]
    #[schemars(with = "Option<String>", description = "最后一层文件夹的描述，Markdown：放什么、项目的背景")]
    pub description: Description,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct DescribeArgs {
    #[schemars(description = "文件夹路径")]
    pub folder: String,
    #[schemars(with = "String", description = "描述，Markdown：这个文件夹放什么、项目的背景；整段替换，空字符串清除")]
    pub description: Description,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct SortArgs {
    #[schemars(description = "文件夹路径，/ 即根目录")]
    pub folder: String,
    #[schemars(description = "manual 自定义（手动顺序），due 按截止，start 按可做时间，created 按创建时间（新的在前）")]
    pub by: SortChoice,
}

/// How a folder lists its tasks as `sort` takes it: manual order, or `SortBy`.
#[derive(Clone, Copy, Deserialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum SortChoice {
    Manual,
    Due,
    Start,
    Created,
}

impl From<SortChoice> for Option<SortBy> {
    fn from(c: SortChoice) -> Self {
        match c {
            SortChoice::Manual => None,
            SortChoice::Due => Some(SortBy::Due),
            SortChoice::Start => Some(SortBy::Start),
            SortChoice::Created => Some(SortBy::Created),
        }
    }
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct RenameArgs {
    #[schemars(description = "文件夹路径；与 attachment 必须提供且仅提供一个")]
    pub folder: Option<String>,
    #[schemars(with = "Option<String>", description = "附件 ID（见 show）；与 folder 必须提供且仅提供一个")]
    pub attachment: Option<AttachmentId>,
    #[schemars(description = "新名称，不能包含 / 和 \\")]
    pub name: String,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct AttachmentArgs {
    #[schemars(with = "String", description = "附件 ID（见 show）")]
    pub id: AttachmentId,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct AttachmentsArgs {
    #[schemars(description = "文件夹路径，包含其子文件夹；默认根目录 /，即看得到的全部")]
    pub folder: Option<String>,
    #[schemars(description = "只列出名称中包含它的附件，不区分大小写")]
    pub name: Option<String>,
    #[schemars(description = "最多列出的项数，默认 50，上限 500", range(min = 1, max = 500))]
    pub limit: Option<u32>,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct AttachArgs {
    #[schemars(description = "事项编号")]
    pub task: TaskRef,
    #[schemars(with = "String", description = "附件的名称，一般为文件名，如 报价单.pdf")]
    pub name: FileName,
    #[schemars(description = "文件内容的 base64，最多 20 MB")]
    pub data: String,
    #[serde(rename = "type")]
    #[schemars(with = "Option<String>", description = "文件类型，如 image/png；未提供时按名称的扩展名推断")]
    pub media_type: Option<MediaType>,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct DetachArgs {
    #[schemars(with = "Vec<String>", description = "要删除的附件 ID", length(min = 1))]
    pub attachments: Vec<AttachmentId>,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct MoveArgs {
    #[serde(default)]
    #[schemars(description = "要移动的事项编号")]
    pub tasks: Vec<TaskRef>,
    #[serde(default)]
    #[schemars(description = "要移动的文件夹路径")]
    pub folders: Vec<String>,
    #[schemars(description = "目标文件夹路径，必须已存在；/ 即根目录")]
    pub to: String,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct StyleArgs {
    #[schemars(description = "文件夹路径")]
    pub folder: String,
    #[serde(default, deserialize_with = "nullable")]
    #[schemars(
        with = "Option<String>",
        description = "颜色：预设的 red、orange、amber、yellow、lime、green、teal、cyan、blue、indigo、purple、pink、brown、gray，或自定义的 #rrggbb；null 恢复默认；未提供则不修改"
    )]
    pub color: Option<Option<FolderColor>>,
    #[serde(default, deserialize_with = "nullable")]
    #[schemars(
        with = "Option<String>",
        description = "图标：briefcase、graduation-cap、book、pen、file、laptop、code、flask、calculator、lightbulb、target、house、cart、utensils、coffee、shirt、baby、paw、heart、gift、dumbbell、bike、heart-pulse、pill、wallet、piggy-bank、plane、car、map-pin、music、camera、palette、gamepad、star、flag、rocket、trophy、wrench、leaf、users；null 恢复默认；未提供则不修改"
    )]
    pub icon: Option<Option<FolderIcon>>,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct SetPrefsArgs {
    #[serde(default, deserialize_with = "nullable")]
    #[schemars(
        with = "Option<String>",
        description = "界面语言：zh（简体中文）或 en（English）；null 恢复为跟随系统（默认）；未提供则不修改"
    )]
    pub language: Option<Option<Language>>,
    #[serde(default, deserialize_with = "nullable")]
    #[schemars(
        with = "Option<RemindInput>",
        description = "事项设置带具体时刻的截止时间、时段或可做时间时默认附带的提醒，整体替换原有的：提前时长写作 \"30m\"、\"2h\"、\"1d\" 或分钟数，0 即截止时；按时段的开始的加 \"from \"，按可做时间的加 \"start \"，如 [\"30m\", 0, \"from 15m\", \"start 0\"]；null 或 [] 表示不附带；未提供则不修改"
    )]
    pub remind_timed: Option<Option<RemindText>>,
    #[serde(default, deserialize_with = "nullable")]
    #[schemars(
        with = "Option<RemindInput>",
        description = "事项设置仅有日期的截止时间、时段或可做时间时默认附带的提醒，整体替换原有的：截止当天的时刻 \"09:00\"，提前几天的时刻 \"1d 20:00\"，整天的 \"1d\" 表示提前相应天数的 09:00；按时段的开始的加 \"from \"，如 \"from 09:00\"，按可做时间的加 \"start \"，如 \"start 1d 20:00\"；null 或 [] 表示不附带；未提供则不修改"
    )]
    pub remind_dated: Option<Option<RemindText>>,
    #[schemars(with = "Option<String>", description = "日历中一周的第一天：monday（默认）或 sunday；未提供则不修改")]
    pub week_start: Option<WeekStart>,
    #[serde(default, deserialize_with = "nullable")]
    #[schemars(
        with = "Option<String>",
        description = "节假日插件标出哪个地区的节假日，“每个法定工作日”重复也按该地区的放假计算：地区代码 CN（中国大陆，默认）、HK、MO、TW、SG、MY、JP、KR、TH、VN、ID、PH、IN、AE、US、CA、MX、BR、GB、IE、FR、DE、IT、ES、NL、CH、SE、RU、AU、NZ；null 恢复默认；未提供则不修改"
    )]
    pub holiday_region: Option<Option<Region>>,
    #[schemars(
        description = "倒数日插件启用时，所有事项行的截止时间都显示为剩余天数（“剩余 20 天”“逾期 3 天”），不只是开了倒数日的标签的，默认 false"
    )]
    pub countdown_all: Option<bool>,
    #[schemars(with = "Option<u8>", description = "文件夹中最近完成的几项划掉后保留在原处，0–20，默认 0")]
    pub keep_done: Option<KeepDone>,
    #[schemars(description = "有先后关系的一串事项全部结束前，文件夹中做完的保留在原处，默认 false")]
    pub keep_chains: Option<bool>,
    #[serde(default, deserialize_with = "nullable")]
    #[schemars(
        with = "Option<String>",
        description = "快速添加栏固定放入的文件夹路径，/ 即根目录；null 恢复为使用上次选择的；未提供则不修改"
    )]
    pub add_to: Option<Option<String>>,
    #[schemars(
        with = "Option<String>",
        description = "新建事项未指定位置时排在所在文件夹的最前 top（默认）还是最后 bottom，界面、命令行和 agent 新建的均适用；未提供则不修改"
    )]
    pub new_tasks: Option<NewTasks>,
    #[serde(default, deserialize_with = "nullable")]
    #[schemars(
        with = "Option<Vec<String>>",
        description = "不在“接下来”中显示的文件夹路径，连同子文件夹，next 中也不列出（筛选时选择了它或其中的文件夹除外）；整组替换原有的，[] 或 null 表示全部显示；未提供则不修改"
    )]
    pub hidden_from_next: Option<Option<Vec<String>>>,
    #[serde(default, deserialize_with = "nullable")]
    #[schemars(
        with = "Option<Vec<String>>",
        description = "日历和 agenda 中仅列出我的事项的共享的文件夹路径：其余共享的文件夹中交给别人的、只读文件夹中的也列出；整组替换原有的，[] 或 null 表示全部列出；未提供则不修改"
    )]
    pub calendar_only_mine: Option<Option<Vec<String>>>,
    #[serde(default, deserialize_with = "nullable")]
    #[schemars(
        with = "Option<Vec<TidyPromptInput>>",
        description = "“AI 整理事项”中的快捷指令，按显示顺序，整体替换原有的，最多 50 条；[] 表示全部清空；null 恢复为自带的“整理标题和描述”；未提供则不修改"
    )]
    pub tidy_prompts: Option<Option<TidyPrompts>>,
    #[serde(default, deserialize_with = "nullable")]
    #[schemars(description = "保存的筛选，按显示顺序，整体替换原有的，最多 20 个；[] 或 null 表示全部清空；未提供则不修改")]
    pub filters: Option<Option<Vec<FilterArg>>>,
    #[schemars(
        with = "Option<String>",
        description = "AI 整理时模型看过的图片在整理后是否保留：keep 附在事项上，drop 删除，auto（默认）由模型判断，照片、票据等保留，仅含文字的截图删除；未提供则不修改"
    )]
    pub ai_pictures: Option<AiPictures>,
}

/// A kept filter as an agent gives it: folders by path.
#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct FilterArg {
    #[schemars(with = "String", description = "名称，不超过 20 字，不能重名")]
    pub name: FilterName,
    #[serde(default)]
    #[schemars(description = "仅查看这些文件夹（含子文件夹）中的事项，路径如 /工作；未提供即全部文件夹")]
    pub folders: Vec<String>,
    #[serde(default)]
    #[schemars(with = "Vec<String>", description = "仅查看带其中任一标签的事项")]
    pub tags: Vec<Tag>,
    #[serde(default)]
    #[schemars(
        with = "BTreeMap<String, Vec<String>>",
        description = "仅查看带插件小标签的事项：键是插件 ID，值是小标签的文字，同一插件满足其一；folders、tags、badges 至少提供一项"
    )]
    pub badges: BTreeMap<PluginId, Vec<BadgeText>>,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct TagArgs {
    #[schemars(with = "String", description = "标签，如 早上")]
    pub name: Tag,
    #[schemars(with = "Option<String>", description = "改为此名称：我能编辑的事项上均修改；改为已有的标签即合并")]
    pub rename: Option<Tag>,
    #[serde(default, deserialize_with = "nullable")]
    #[schemars(with = "Option<String>", description = "移入该分组，排在该组最后；null 移到未分组；未提供则不修改")]
    pub group: Option<Option<TagGroup>>,
    #[schemars(with = "Option<String>", description = "排到该标签之前，并进入其分组；不能与 group 同时提供")]
    pub before: Option<Tag>,
    #[serde(default, deserialize_with = "nullable")]
    #[schemars(with = "Option<String>", description = "颜色，取值同 style 的 color；null 恢复默认；未提供则不修改")]
    pub color: Option<Option<FolderColor>>,
    #[schemars(description = "在月历上标出：带该标签的事项截止当天，在日期下方显示标签名（纪念日、生日）；未提供则不修改")]
    pub mark: Option<bool>,
    #[schemars(description = "倒数日：带该标签的事项截止时间显示为剩余天数，不论设置中的倒数日是否开启；未提供则不修改")]
    pub countdown: Option<bool>,
    #[serde(default)]
    #[schemars(description = "从我能编辑的事项上移除该标签，连同颜色和标记；不能与其他参数同时提供")]
    pub delete: bool,
}

/// What a quick instruction looks like to an agent; it is read as `TidyPrompts`, which checks it.
#[derive(JsonSchema)]
#[expect(dead_code, reason = "only its schema is used")]
pub struct TidyPromptInput {
    #[schemars(description = "标签上显示的名称，不超过 20 字")]
    pub name: String,
    #[schemars(description = "点按时填入整理要求的内容")]
    pub text: String,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct CopyArgs {
    #[schemars(description = "要复制的事项编号；与 folder 必须提供且仅提供一个")]
    pub task: Option<TaskRef>,
    #[schemars(description = "要复制的文件夹路径；与 task 必须提供且仅提供一个")]
    pub folder: Option<String>,
    #[schemars(
        description = "副本放入的已有文件夹（排在最后），/ 即根目录；未提供时，事项的副本在原文件夹中，文件夹的副本与原文件夹同级（他人共享给我的文件夹的副本在根目录）"
    )]
    pub to: Option<String>,
    #[schemars(description = "文件夹副本的名称，仅用于文件夹；未提供时用原名，已有同名的则命名为“原名 副本”“原名 副本 2”……")]
    pub name: Option<String>,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct DeleteArgs {
    #[serde(default)]
    #[schemars(description = "要删除的事项编号")]
    pub tasks: Vec<TaskRef>,
    #[serde(default)]
    #[schemars(description = "要删除的文件夹路径，其中的内容一并删除")]
    pub folders: Vec<String>,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct DepArgs {
    #[schemars(description = "前置事项的编号")]
    pub before: TaskRef,
    #[schemars(description = "后续事项的编号")]
    pub after: TaskRef,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ShareArgs {
    #[schemars(description = "自己的文件夹路径")]
    pub folder: String,
    #[schemars(description = "共享给这些人：填写他们登录用的用户名", length(min = 1))]
    pub users: Vec<String>,
    #[schemars(description = "只读：仅可查看，不能修改；未提供则可查看和修改。已是成员的改为此权限")]
    #[serde(default)]
    pub view: bool,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct UnshareArgs {
    #[schemars(description = "共享的文件夹的路径")]
    pub folder: String,
    #[serde(default)]
    #[schemars(description = "要移除的成员的用户名；共享人未提供则停止共享，成员未提供则自己退出")]
    pub users: Vec<String>,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ApplyArgs {
    pub plan: Plan,
    #[serde(default)]
    #[schemars(description = "仅预览将发生的变化，不保存")]
    pub dry_run: bool,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Plan {
    #[schemars(description = about::FOLDER)]
    pub folder: Option<String>,
    #[schemars(length(min = 1))]
    pub tasks: Vec<PlanTask>,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct PlanTask {
    #[serde(rename = "ref")]
    #[schemars(rename = "ref", description = "计划内的临时名称，供 after、before 引用；不可重复")]
    pub name: Option<String>,
    #[schemars(with = "String", description = about::TITLE)]
    pub title: Title,
    #[schemars(with = "Option<String>", description = about::DESCRIPTION)]
    pub description: Option<Description>,
    #[schemars(
        description = "文件夹：相对于计划的 folder，以 / 开头则为完整路径，以 @ 开头则为别人共享的文件夹（如 @alice/装修）；不存在时一并新建"
    )]
    pub folder: Option<String>,
    #[schemars(with = "Option<String>", description = about::START)]
    pub start: Option<WhenText>,
    #[schemars(with = "Option<String>", description = about::DUE)]
    pub due: Option<DueText>,
    #[schemars(with = "Option<String>", description = about::DUE_AFTER)]
    pub due_after: Option<DueAfterText>,
    #[schemars(with = "Option<RemindInput>", description = about::REMIND)]
    pub remind: Option<RemindText>,
    #[schemars(with = "Option<String>", description = about::REPEAT)]
    pub repeat: Option<RepeatText>,
    #[schemars(with = "Option<String>", description = about::REPEAT_FROM)]
    pub repeat_from: Option<RepeatFrom>,
    #[schemars(with = "Option<String>", description = about::REPEAT_UNTIL)]
    pub repeat_until: Option<Date>,
    #[serde(default)]
    #[schemars(description = "负责人的用户名：仅共享的文件夹中可设")]
    pub assign: Vec<String>,
    #[serde(default)]
    #[schemars(with = "Vec<String>", description = about::TAGS)]
    pub tags: Vec<Tag>,
    #[serde(default)]
    #[schemars(description = "前置：计划中的 ref，或已有事项的编号")]
    pub after: Vec<PlanRef>,
    #[serde(default)]
    #[schemars(description = "后续：计划中的 ref，或已有事项的编号")]
    pub before: Vec<PlanRef>,
}

/// A task in a plan: an existing task by number (`42`, `"#42"` or `"@alice#42"`), or a planned one by
/// `ref`.
#[derive(Clone, Deserialize, JsonSchema)]
#[serde(untagged)]
pub enum PlanRef {
    Number(i64),
    Name(String),
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct DeviceArgs {
    #[schemars(description = "设备的名称或 ID，见 devices；有多台同名设备时用 ID")]
    pub device: String,
    #[serde(default, deserialize_with = "nullable")]
    #[schemars(with = "Option<String>", description = "新名称；null 改回设备自己的名称；未提供则不修改")]
    pub name: Option<Option<DeviceName>>,
    #[serde(default, deserialize_with = "nullable")]
    #[schemars(with = "Option<String>", description = "备注，最多 100 字，如“办公室的电脑”；null 去掉；未提供则不修改")]
    pub note: Option<Option<DeviceNote>>,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct LockArgs {
    #[schemars(description = "设备的名称或 ID，见 devices；有多台同名设备时用 ID")]
    pub device: String,
    #[serde(default)]
    #[schemars(description = "true 时解锁，未提供时锁定")]
    pub unlock: bool,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct EnableArgs {
    #[schemars(description = "插件的 ID 或名称，见 plugins，如 lunar 或“农历”")]
    pub plugin: String,
    #[schemars(
        description = "在哪些设备上启用：all 所有设备、phones 所有手机、computers 所有电脑、none 停用，或一台设备的名称或 ID、几台的列表（见 devices）；all、phones、computers 包括以后登录的设备"
    )]
    pub on: OnArg,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct AutoUpdateArgs {
    #[schemars(description = "从 GitHub 安装的插件的 ID 或名称，见 plugins")]
    pub plugin: String,
    #[schemars(description = "是否每天自动更新；false 时有新版本由用户在详情页同意后更新")]
    pub on: bool,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ScopeArgs {
    #[schemars(description = "插件的 ID 或名称，见 plugins")]
    pub plugin: String,
    #[schemars(description = "插件能读写的文件夹的路径（连同子文件夹），如 [\"/工作\"]；不给时为所有事项")]
    pub folders: Option<Vec<String>>,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct InstallArgs {
    #[schemars(description = "插件包 plugin.zip 的 base64，最多 20 MB：从文件安装。和 repo 只给一个")]
    pub data: Option<String>,
    #[schemars(description = "GitHub 仓库，“所有者/仓库名”或仓库的地址：安装它最新的 Release。和 data 只给一个")]
    pub repo: Option<String>,
    #[schemars(
        description = "在哪些设备上启用，写法同 enable 的 on；不填时新装的按插件适配的设备，只应在一台设备上运行的先不启用；更新的保持原样"
    )]
    pub on: Option<OnArg>,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct RollbackArgs {
    #[schemars(description = "插件的 ID 或名称，见 plugins")]
    pub plugin: String,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct UninstallArgs {
    #[schemars(
        description = "插件的 ID 或名称，见 plugins；内置插件不能删除，只能用 enable 停用；删除了、留着数据的用它的 ID，删掉留着的数据"
    )]
    pub plugin: String,
    #[schemars(description = "为 true 时留着插件的数据，重新安装后接着用；默认一起删除。小标签总是一起去掉")]
    pub keep_data: Option<bool>,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct RunArgs {
    #[schemars(description = "安装了的插件的 ID 或名称，见 plugins")]
    pub plugin: String,
    #[schemars(description = "动作的 ID，见 plugins")]
    pub action: String,
    #[serde(default)]
    #[schemars(description = "动作的参数，照 plugins 里这个动作的 params；没有参数的不给")]
    pub args: serde_json::Map<String, serde_json::Value>,
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(untagged)]
pub enum OnArg {
    One(String),
    Some(Vec<String>),
}

#[derive(Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct UndoArgs {
    #[schemars(description = "批次号")]
    pub batch: i64,
}

/// A date as typed, with a time or without: `2026-11-20` or `2026-11-20 18:00`; or the next day so in
/// the lunar calendar, `农历八月十五`, `农历初一 09:00`.
#[derive(Clone, Deserialize)]
#[serde(try_from = "String")]
pub struct WhenText {
    day: DayText,
    pub time: Option<Time>,
}

/// A repeat on some days of every lunar month, and the start of the task repeating so: its first time
/// is the first of those days on both.
#[derive(Clone, Copy)]
pub struct Monthly<'a> {
    pub days: Monthdays,
    pub start: Option<&'a Date>,
}

#[derive(Clone)]
enum DayText {
    Date(Date),
    /// Day 1–30 of lunar month 1–12, a leap one or not, or of any month.
    Lunar(Option<(u32, bool)>, u32),
}

impl WhenText {
    /// The day of a lunar month it says, if it says one.
    pub fn lunar_day(&self) -> Option<u32> {
        match self.day {
            DayText::Lunar(_, day) => Some(day),
            DayText::Date(_) => None,
        }
    }

    /// The date it stands for `now`: a lunar day's next, today's only if its time hasn't passed; of a task
    /// repeating `monthly`, the first of its days from the month said on, and from its start.
    pub fn date(&self, now: &Now, monthly: Option<Monthly>) -> Result<Date, String> {
        let past = || tr!("农历日期最晚到 2100 年");
        let (month, day) = match &self.day {
            DayText::Date(d) => return Ok(d.clone()),
            DayText::Lunar(month, day) => (*month, *day),
        };
        let passed = self.time.as_ref().zip(now.time.as_ref()).is_some_and(|(at, now)| at < now);
        let from = if passed { now.today.plus(1) } else { now.today.clone() };
        let Some(Monthly { days, start }) = monthly else { return lunar::next(month, day, &from).ok_or_else(past) };
        // Of a month to come, from its first day; of the one it is, from now.
        let month_from = match month {
            Some(said) if now.today.lunar().is_some_and(|l| (l.month, l.leap) != said) => {
                Some(lunar::next(month, 1, &now.today).ok_or_else(past)?)
            }
            _ => None,
        };
        let from = [Some(from), month_from, start.cloned()].into_iter().flatten().max().expect("now is one");
        (1..=30).filter(|&d| days.has(d)).filter_map(|d| lunar::next(None, d, &from)).min().ok_or_else(past)
    }
}

impl TryFrom<String> for WhenText {
    type Error = String;

    fn try_from(s: String) -> Result<Self, String> {
        let s = s.trim();
        let (day, time) = match s.rsplit_once(char::is_whitespace) {
            Some((day, time)) if time.contains(':') => (day.trim_end(), Some(time)),
            _ => (s, None),
        };
        let day = match day.strip_prefix("农历") {
            Some(lunar) => lunar_day(lunar.trim()).ok_or_else(|| {
                tr!(
                    "农历日期“{{day}}”格式错误，应如 {{a}}、{{b}}、{{c}}，或不写月份的 {{first}}（下一个初一）",
                    day = day,
                    a = "农历八月十五",
                    b = "农历腊月廿三",
                    c = "农历闰六月初一",
                    first = "农历初一"
                )
            })?,
            None => DayText::Date(day.to_owned().try_into()?),
        };
        Ok(WhenText { day, time: time.map(|t| t.to_owned().try_into()).transpose()? })
    }
}

/// A due date as typed, a `WhenText`, or a span ending at it, the start and the due date either side of a
/// dash: `2026-12-21 14:00-15:00` on one day, `2026-12-21 22:00 - 2026-12-22 02:00`, `2026-12-01 -
/// 2026-12-15`; as `show` writes them too, with `–` (docs/agent.md#引用).
#[derive(Clone, Deserialize)]
#[serde(try_from = "String")]
pub struct DueText {
    pub due: WhenText,
    pub from: Option<FromText>,
}

/// Where a span starts: at a time on the day it is due, or when it says.
#[derive(Clone)]
pub enum FromText {
    SameDay(Time),
    On(WhenText),
}

impl DueText {
    pub fn timed(&self) -> bool {
        self.due.time.is_some()
    }

    /// Whether it has a span, at times (`true`) or on dates alone.
    pub fn span(&self) -> Option<bool> {
        self.from.as_ref().map(|_| self.timed())
    }
}

impl TryFrom<String> for DueText {
    type Error = String;

    fn try_from(s: String) -> Result<Self, String> {
        let s = s.trim().replace('–', "-");
        // What is wrong with the end of a span whose start reads, rather than that it isn't a date.
        let mut wrong = None;
        // The dash between them: the first after which both sides read, those inside dates not.
        for (i, _) in s.match_indices('-') {
            let (from, due) = (s[..i].trim(), s[i + 1..].trim());
            let Ok(from) = WhenText::try_from(from.to_owned()) else { continue };
            let end = match (&from.time, Time::try_from(due.to_owned())) {
                (Some(start), Ok(end)) => {
                    return Ok(DueText {
                        due: WhenText { day: from.day.clone(), time: Some(end) },
                        from: Some(FromText::SameDay(start.clone())),
                    });
                }
                (Some(_), Err(e)) if due.contains(':') && !due.contains(' ') => Err(e),
                _ => WhenText::try_from(due.to_owned()),
            };
            match end {
                Ok(due) => return Ok(DueText { due, from: Some(FromText::On(from)) }),
                Err(e) => wrong = wrong.or(Some(e)),
            }
        }
        WhenText::try_from(s).map(|due| DueText { due, from: None }).map_err(|e| wrong.unwrap_or(e))
    }
}

/// `d` as it is typed, the other way round from `DueText`: `2026-11-20 18:00`, `2026-12-21 14:00-15:00`,
/// `2026-12-21 22:00 - 2026-12-22 02:00`, `2026-12-01 - 2026-12-15`.
pub fn due_typed(d: &Due) -> String {
    let typed =
        |date: &Date, time: Option<&Time>| time.map_or_else(|| date.as_str().to_owned(), |t| format!("{} {}", date.as_str(), t.as_str()));
    let end = typed(&d.date, d.time());
    match &d.from {
        Some(f) if f.date == d.date => format!("{}-{}", typed(&f.date, f.time()), d.time().expect("timed on one day").as_str()),
        Some(f) => format!("{} - {end}", typed(&f.date, f.time())),
        None => end,
    }
}

/// A lunar day as typed after 农历: `八月十五`, `腊月廿三`, `闰六月初一`, `8月15`, or of any month, `初一`.
fn lunar_day(s: &str) -> Option<DayText> {
    let (month, day) = match s.split_once('月') {
        Some((m, day)) => {
            let (m, leap) = m.strip_prefix('闰').map_or((m, false), |m| (m, true));
            let n = match m {
                "正" => 1,
                "冬" => 11,
                "腊" => 12,
                m => number(m).filter(|n| (1..=12).contains(n))?,
            };
            (Some((n, leap)), day)
        }
        None => (None, s),
    };
    let day = day.strip_suffix('日').unwrap_or(day);
    let day = match day.strip_prefix('初') {
        Some(d) => number(d).filter(|d| *d <= 10)?,
        None => number(day)?,
    };
    (1..=30).contains(&day).then_some(DayText::Lunar(month, day))
}

/// A number up to 99 as typed in digits or in Chinese, as lunar days are: `15`, `五`, `十五`, `二十三`,
/// `廿三`, `三十`.
fn number(s: &str) -> Option<u32> {
    if !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()) {
        return s.parse().ok();
    }
    let digit = |c: &char| Some("一二三四五六七八九".chars().position(|d| d == *c)? as u32 + 1);
    let tens = |c: &char| digit(c).filter(|t| (2..=3).contains(t));
    match s.chars().collect::<Vec<_>>().as_slice() {
        ['十'] => Some(10),
        ['卅'] => Some(30),
        [d] => digit(d),
        ['十', d] => Some(10 + digit(d)?),
        ['廿', d] => Some(20 + digit(d)?),
        [t, '十'] => Some(tens(t)? * 10),
        [t, '十', d] => Some(tens(t)? * 10 + digit(d)?),
        _ => None,
    }
}

/// A due date some days after the prerequisites are done, as typed: `30d`, by the week `2w`, or with a
/// time, `3d 18:00`.
#[derive(Clone, Deserialize)]
#[serde(try_from = "String")]
pub struct DueAfterText {
    pub days: u16,
    pub time: Option<Time>,
}

impl TryFrom<String> for DueAfterText {
    type Error = String;

    fn try_from(s: String) -> Result<Self, String> {
        let s = s.trim();
        let (days, time) = s.split_once(' ').map_or((s, None), |(d, t)| (d, Some(t.trim())));
        let count = |unit: char| days.strip_suffix(unit).and_then(|n| n.parse::<u16>().ok());
        let days = count('d')
            .or_else(|| count('w').and_then(|w| w.checked_mul(7)))
            .ok_or_else(|| tr!("前置完成后多久内，写作 30d、2w 或 3d 18:00"))?;
        Ok(DueAfterText { days, time: time.map(|t| t.to_owned().try_into()).transpose()? })
    }
}

/// `a` as it is typed: the other way round from `DueAfterText`.
pub fn due_after_text(a: &DueAfter) -> String {
    match &a.at {
        Some(at) => format!("{}d {}", a.days, at.time.as_str()),
        None => format!("{}d", a.days),
    }
}

/// Reminders as typed (docs/agent.md#引用): one or a list of minutes before the due time, `60`, or as
/// long in minutes, hours, days or weeks, `"30m"`, `"2h"`, `"1d"`, `"1w"`, `"2h30m"`; a time on the due
/// date, `"09:00"`, or so many days or weeks before it, `"1d 20:00"`, `"1w 09:00"`. By the start of the
/// span the same after `from`, `"from 15m"`, and by when it can be done from after `start`, `"start 30m"`;
/// at a time of its own, a date and the time, `"2026-12-15 10:00"`. A list may also be one string,
/// `"1d, 60"`: models write them all so.
#[derive(Clone, Default, Deserialize)]
#[serde(try_from = "RemindInput")]
pub struct RemindText {
    pub due: Vec<Remind>,
    pub from: Vec<Remind>,
    pub start: Vec<Remind>,
    /// Each with its time.
    pub at: Vec<WhenText>,
}

#[derive(Deserialize, JsonSchema)]
#[serde(untagged)]
pub enum RemindInput {
    One(RemindItem),
    Many(Vec<RemindItem>),
}

#[derive(Deserialize, JsonSchema)]
#[serde(untagged)]
pub enum RemindItem {
    Minutes(u32),
    Text(String),
}

impl TryFrom<RemindInput> for RemindText {
    type Error = String;

    fn try_from(input: RemindInput) -> Result<Self, String> {
        let items = match input {
            RemindInput::One(item) => vec![item],
            RemindInput::Many(items) => items,
        };
        let mut all = RemindText::default();
        for item in items {
            match item {
                RemindItem::Minutes(before) => all.due.push(Remind::Before(RemindBefore { before })),
                RemindItem::Text(s) => {
                    for one in s.split([',', '，']).map(str::trim) {
                        if one.is_empty() && s.contains([',', '，']) {
                            return Err(tr!("提醒“{{s}}”中逗号之间不能留空", s = s));
                        }
                        let wrong = || {
                            tr!(
                                "提醒“{{one}}”格式错误，应为提前的分钟数如 60，提前时长如 \"30m\"、\"2h\"、\"1d\"、\"1w\"，截止当天的时间如 \"09:00\"，提前几天的时间如 \"1d 20:00\"；按时段的开始的在前面加 from，如 \"from 15m\"，按可做时间的在前面加 start，如 \"start 30m\"；指定时刻的写日期和时间，如 \"2026-12-15 10:00\"",
                                one = one
                            )
                        };
                        let by = |rest: &str| match rest.trim() {
                            "" => Some(Remind::Before(RemindBefore { before: 0 })),
                            rest => remind(rest),
                        };
                        if let Some(from) = one.strip_prefix("from") {
                            all.from.push(by(from).ok_or_else(wrong)?);
                        } else if let Some(start) = one.strip_prefix("start") {
                            all.start.push(by(start).ok_or_else(wrong)?);
                        } else if let Some(r) = remind(one) {
                            all.due.push(r);
                        } else {
                            let at = WhenText::try_from(one.to_owned()).map_err(|_| wrong())?;
                            if at.time.is_none() {
                                return Err(tr!("提醒“{{one}}”须指定时间，如 \"{{one}} 09:00\"", one = one));
                            }
                            all.at.push(at);
                        }
                    }
                }
            }
        }
        Ok(all)
    }
}

/// `r` as it is typed: the other way round from `remind`.
pub fn remind_text(r: &Remind) -> serde_json::Value {
    match r {
        Remind::Before(RemindBefore { before }) => (*before).into(),
        Remind::On(RemindOn { days: 0, time }) => time.as_str().into(),
        Remind::On(RemindOn { days, time }) => format!("{days}d {}", time.as_str()).into(),
    }
}

/// One by what `by` says as it is typed, `start` for when it can be done from and `from` for the start of
/// its span: `start 60`, `from 09:00`, `start 1d 20:00`.
pub fn by_remind_text(by: &str, r: &Remind) -> String {
    match r {
        Remind::Before(RemindBefore { before }) => format!("{by} {before}"),
        Remind::On(RemindOn { days: 0, time }) => format!("{by} {}", time.as_str()),
        Remind::On(RemindOn { days, time }) => format!("{by} {days}d {}", time.as_str()),
    }
}

/// One reminder as typed, if it is one.
fn remind(s: &str) -> Option<Remind> {
    // A time on the due date, or so many days or weeks before it: `09:00`, `1d 20:00`, `1w 09:00`.
    if s.contains(':') {
        let (before, time) = s.rsplit_once(char::is_whitespace).unwrap_or(("0d", s));
        let before = before.trim_end();
        let days = match before.strip_suffix('w') {
            Some(weeks) => weeks.parse::<u32>().ok()?.checked_mul(7)?,
            None => before.strip_suffix('d')?.parse().ok()?,
        };
        return Some(Remind::On(RemindOn { days, time: Time::try_from(time.to_owned()).ok()? }));
    }
    // So many minutes before the due time: `60`, or as long in minutes, hours, days or weeks, `2h30m`.
    s.parse().ok().or_else(|| minutes(s)).map(|before| Remind::Before(RemindBefore { before }))
}

/// The minutes in `s`, a length of time in minutes, hours, days and weeks: `30m`, `2h30m`, `1d 2h`.
fn minutes(s: &str) -> Option<u32> {
    let (mut total, mut number) = (0u32, None::<u32>);
    for c in s.chars() {
        let unit = match c {
            // Between a unit and the next number only: `1 2m` is no 12 minutes.
            _ if c.is_whitespace() && number.is_none() => continue,
            'm' => 1,
            'h' => 60,
            'd' => 1440,
            'w' => 7 * 1440,
            _ => {
                number = Some(number.unwrap_or(0).checked_mul(10)?.checked_add(c.to_digit(10)?)?);
                continue;
            }
        };
        total = total.checked_add(number.take()?.checked_mul(unit)?)?;
    }
    // Each number with its unit, and at least one.
    (number.is_none() && !s.trim().is_empty()).then_some(total)
}

/// How every statutory working day is typed (docs/design/repeat.md#重复).
pub const LEGAL_WORKDAYS: &str = "workdays";

/// A repeat as typed: `1d`, `2w`, `3m`, `1y` (12 months); weekly on some days, Monday 1 to Sunday 7,
/// `1w:1,3,5`; monthly on some days of the month, `1m:1,15`; by the lunar calendar on some days, 1–30,
/// `1lm:1,15`, `1ly:15`, or on the due date's, `1ly`; every statutory working day, `workdays`.
#[derive(Clone, Copy, Deserialize)]
#[serde(try_from = "String")]
pub struct RepeatText {
    pub every: Every,
    pub period: PeriodText,
}

/// What a repeat goes by: as typed, or by the lunar calendar on the due date's day in it, which is
/// known only once the due date is.
#[derive(Clone, Copy)]
pub enum PeriodText {
    Is(Period),
    LunarDueDay,
    /// By the days off of the region set in the settings.
    LegalWorkdays,
}

impl TryFrom<String> for RepeatText {
    type Error = String;

    fn try_from(s: String) -> Result<Self, String> {
        let wrong = || {
            tr!(
                "重复“{{s}}”格式错误，应为间隔数加单位，如 1d、2w、3m、1y；按周的可在冒号后写星期，如 1w:1,3,5；按月的可写日期，如 1m:1,15；按农历的在单位前加 l，可写日期，如 1ly、1lm:1,15；每个法定工作日写 workdays",
                s = s
            )
        };
        if s.trim() == LEGAL_WORKDAYS {
            return Ok(RepeatText { every: 1.try_into()?, period: PeriodText::LegalWorkdays });
        }
        let (interval, days) = s.trim().split_once(':').map_or((s.trim(), None), |(i, d)| (i, Some(d)));
        let Some(unit) = interval.chars().last() else { return Err(wrong()) };
        let n = &interval[..interval.len() - unit.len_utf8()];
        let (n, lunar) = n.strip_suffix('l').map_or((n, false), |n| (n, true));
        let n: u32 = n.parse().map_err(|_| wrong())?;
        let days =
            days.map(|d| d.split(',').map(|d| d.trim().parse::<u8>().map_err(|_| wrong())).collect::<Result<Vec<_>, _>>()).transpose()?;
        let lunar_on = |days: Option<Vec<u8>>| -> Result<PeriodText, String> {
            Ok(match days {
                Some(days) => PeriodText::Is(Period::LunarMonth(Monthdays::lunar(days)?)),
                None => PeriodText::LunarDueDay,
            })
        };
        let (n, period) = match (unit, days, lunar) {
            ('d', None, false) => (n, PeriodText::Is(Period::Day)),
            ('w', days, false) => (n, PeriodText::Is(Period::Week(days.map(Weekdays::try_from).transpose()?))),
            ('m', days, false) => (n, PeriodText::Is(Period::Month(days.map(Monthdays::try_from).transpose()?))),
            ('y', None, false) => (n.saturating_mul(12), PeriodText::Is(Period::Month(None))),
            ('m', days, true) => (n, lunar_on(days)?),
            ('y', days, true) => (n.saturating_mul(12), lunar_on(days)?),
            _ => return Err(wrong()),
        };
        Ok(RepeatText { every: n.try_into()?, period })
    }
}

/// Tells a missing field (`None`) from an explicit `null` (`Some(None)`).
fn nullable<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Option<Option<T>>, D::Error> {
    Option::deserialize(d).map(Some)
}
