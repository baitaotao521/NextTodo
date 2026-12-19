//! The commands and their arguments, as `nexttodo --help` shows them.

use crate::VERSION;
use clap::{Args, Parser, Subcommand};
use nexttodo_core::tr;
use std::path::PathBuf;

#[derive(Parser)]
#[command(name = "nexttodo", version = VERSION, about = tr!("NextTodo 命令行：查看和管理待办"))]
pub struct Cli {
    #[arg(long, global = true, help = tr!("输出 JSON 数据"))]
    pub json: bool,
    #[arg(
        long,
        global = true,
        value_name = "UUIDv7",
        help = tr!("写操作的改动 ID：报告“可能已生效”时，用错误中给出的 ID 重发同一条命令，已生效的不会再次生效")
    )]
    pub request_id: Option<String>,
    #[command(subcommand)]
    pub command: Command,
}

#[derive(Subcommand)]
pub enum Command {
    #[command(about = tr!("用用户名和密码或接入码登录，生成令牌并保存到配置文件"))]
    Login(LoginArgs),
    #[command(about = tr!("文件夹树"))]
    Tree,
    #[command(about = tr!("列出文件夹中的子文件夹和事项"))]
    Ls(LsArgs),
    #[command(about = tr!("接下来：当前可做的事项"))]
    Next(NextArgs),
    #[command(about = tr!("日程：今天起若干天内每天截止的和时段经过那天的事项，以及已逾期的事项"))]
    Agenda(AgendaArgs),
    #[command(about = tr!("回顾：一段时间里完成的和逾期的事项"))]
    Recap(RecapArgs),
    #[command(about = tr!("事项详情"))]
    Show(ShowArgs),
    #[command(about = tr!("搜索事项的标题、描述和附件的名称"))]
    Search(SearchArgs),
    #[command(about = tr!("文件夹中的事项和依赖"))]
    Graph(GraphArgs),
    #[command(about = tr!("最近的改动批次，或一个批次的全部改动"))]
    Log(LogArgs),
    #[command(about = tr!("AI 整理的请求：等待、正在整理和失败的"))]
    Jobs,
    #[command(about = tr!("用户的设备：手机还是电脑、哪种 App；网页和桌面 App 另显示隐私锁和锁定状态"))]
    Devices,
    #[command(about = tr!("修改一台设备的名称或备注"))]
    Device(DeviceArgs),
    #[command(about = tr!("远程锁定或解锁一台设备"))]
    Lock(LockArgs),
    #[command(about = tr!("插件在哪些设备上启用"))]
    Plugins,
    #[command(about = tr!("设置插件在哪些设备上启用，none 为停用"))]
    Enable(EnableArgs),
    #[command(about = tr!("设置插件能读写哪些文件夹，不给文件夹时为所有事项"))]
    Scope(ScopeArgs),
    #[command(name = "auto-update", about = tr!("设置从 GitHub 安装的插件是否每天自动更新"))]
    AutoUpdate(AutoUpdateArgs),
    #[command(about = tr!("从插件包 plugin.zip 或 GitHub 仓库安装插件，或更新已安装的插件"))]
    Install(InstallArgs),
    #[command(about = tr!("将插件退回上一个版本，数据恢复到更新前"))]
    Rollback(RollbackArgs),
    #[command(about = tr!("删除安装的插件"))]
    Uninstall(UninstallArgs),
    #[command(name = "plugin-run", about = tr!("运行插件给 agent 的动作，等它的结果"))]
    PluginRun(PluginRunArgs),
    #[command(about = tr!("AI 整理调用模型的用量：合计和每次调用的 token、用时和速度"))]
    Usage(UsageArgs),
    #[command(about = tr!("跟着账号的设置：不指定选项时列出，指定时修改指定项，各设备随之变化"))]
    Prefs(PrefsArgs),
    #[command(about = tr!("借网盘同步时立即同步"))]
    Sync,
    #[command(about = tr!("添加一个事项"))]
    Add(AddArgs),
    #[command(about = tr!("修改事项"))]
    Edit(EditArgs),
    #[command(about = tr!("标为完成"))]
    Done(DoneArgs),
    #[command(about = tr!("放弃：不再执行，与完成一样不再阻挡后续；重复的事项整体结束"))]
    Drop(DropArgs),
    #[command(about = tr!("重新打开已完成或放弃的事项"))]
    Reopen(TasksArgs),
    #[command(about = tr!("跳过重复事项的这一次：顺延到下一次，不算完成"))]
    Skip(TasksArgs),
    #[command(about = tr!("暂停重复事项：一段时间不做，期间不提醒、不阻挡后续"))]
    Pause(TasksArgs),
    #[command(about = tr!("恢复暂停的重复事项：截止已过的从今天接着算"))]
    Resume(TasksArgs),
    #[command(about = tr!("新建文件夹，缺少的上级一并新建"))]
    Mkdir(MkdirArgs),
    #[command(about = tr!("文件夹或附件改名"))]
    Rename(RenameArgs),
    #[command(about = tr!("移动事项（编号）或文件夹（路径）到另一个文件夹"))]
    Mv(MvArgs),
    #[command(about = tr!("设文件夹的颜色和图标"))]
    Style(StyleArgs),
    #[command(about = tr!("设置文件夹的描述：存放的内容、项目背景等，Markdown，整段替换"))]
    Describe(DescribeArgs),
    #[command(about = tr!("设置文件夹里事项的排序方式；有先后关系的一串照样排在一起"))]
    Sort(SortArgs),
    #[command(about = tr!("我的标签：各有几项待办，颜色、是否在月历上标出和倒数日"))]
    Tags,
    #[command(about = tr!("新建标签（仅指定名称），为标签改名（改为已有的即合并）、设置颜色、月历标记和倒数日，或删除标签"))]
    Tag(TagArgs),
    #[command(about = tr!("复制一个事项（编号，含附件，不含依赖），或文件夹（路径，连同其中的事项、附件和依赖），事项均为待办"))]
    Cp(CpArgs),
    #[command(about = tr!("删除事项（编号）或文件夹（路径，连同其中的全部内容）"))]
    Rm(RmArgs),
    #[command(about = tr!("加减依赖"))]
    Dep {
        #[command(subcommand)]
        command: Dep,
    },
    #[command(about = tr!("为事项添加附件，每个文件一个批次"))]
    Attach(AttachArgs),
    #[command(about = tr!("删除附件"))]
    Detach(DetachArgs),
    #[command(about = tr!("文件夹中事项的附件，新添加的在前"))]
    Attachments(AttachmentsArgs),
    #[command(about = tr!("下载附件"))]
    Download(DownloadArgs),
    #[command(about = tr!("将该账号自身的数据下载为备份文件：可在本机模式中恢复，也可导入其他账号"))]
    Export(ExportArgs),
    #[command(about = tr!("将备份文件（本机模式的备份，或导出的文件）导入该账号，原有的数据不变"))]
    Import(ImportArgs),
    #[command(about = tr!("按计划批量新建文件夹、事项和依赖"), after_help = tr!("计划的格式：

folder: /工作/网站改版   # 放入的文件夹，默认根目录；不存在时一并新建
tasks:
  - ref: design          # 计划内的名称，供 after、before 引用
    title: 出设计稿
    due: 2026-11-20 18:00
    remind: 1h
  - title: 联调
    after: [design, 42]  # 计划中的 ref，或已有事项的编号

每项还可以写 description、start、due_after、repeat、repeat_from、repeat_until、assign、before，写法同 add 的同名选项（--due-after 写作 due_after）；tags 写作 [早上, 电话]，同 add 的 --tag；folder 相对于上面的 folder，以 / 或 @ 开头时是完整路径。"))]
    Apply(ApplyArgs),
    #[command(about = tr!("将自己的文件夹共享给他人，或添加成员、修改成员的权限"))]
    Share(ShareArgs),
    #[command(about = tr!("共享人移除成员，不指定用户名即停止共享；成员不指定用户名即自行退出"))]
    Unshare(UnshareArgs),
    #[command(about = tr!("撤销一个批次"))]
    Undo(UndoArgs),
    #[command(about = tr!("MCP 服务器（stdio），转接到 NEXTTODO_URL 的服务器；本机模式的 App 用它接入 agent"))]
    Mcp,
    #[command(about = tr!("教 agent 使用 NextTodo 的 skill"))]
    Skill {
        #[command(subcommand)]
        command: Skill,
    },
}

#[derive(Args)]
pub struct LoginArgs {
    #[arg(long, help = tr!("服务器地址，如 https://todo.example.com"))]
    pub url: Option<String>,
    #[arg(long, help = tr!("接入码，代替用户名和密码：在 App 的“设置 → agent 接入”中复制接入指令即可获得"))]
    pub code: Option<String>,
    #[arg(long, default_value = tr!("命令行"), help = tr!("令牌名，将显示在改动记录中"))]
    pub name: String,
    #[arg(long, conflicts_with = "code", help = tr!("生成只读令牌"))]
    pub read_only: bool,
}

#[derive(Args)]
pub struct LsArgs {
    #[arg(help = tr!("文件夹路径，默认根目录"))]
    pub folder: Option<String>,
    #[arg(long, help = tr!("包括已完成的"))]
    pub all: bool,
    #[arg(long, help = tr!("最多列出多少项，默认 50，最多 500"))]
    pub limit: Option<u32>,
}

#[derive(Args)]
pub struct NextArgs {
    #[arg(long = "folder", num_args = 1.., value_name = tr!("路径"), help = tr!("仅列出这些文件夹（含子文件夹）中的事项"))]
    pub folders: Option<Vec<String>>,
    #[arg(long = "tag", num_args = 1.., value_name = tr!("标签"), help = tr!("仅列出带其中任一标签的事项"))]
    pub tags: Vec<String>,
    #[arg(long, value_name = tr!("天数"), help = tr!("仅列出截止时间（自身的，或更早的后续事项的截止或时段的开始）在今天起若干天内的，含已逾期；0 为今天"))]
    pub within: Option<u32>,
    #[arg(long, help = tr!("最多列出多少项，默认 50，最多 500"))]
    pub limit: Option<u32>,
    #[arg(long = "plugin", num_args = 1.., value_name = "ID", help = tr!("同时给出这些插件放在标题后面的小标签（--json 时）"))]
    pub plugins: Vec<String>,
}

#[derive(Args)]
pub struct AgendaArgs {
    #[arg(long, value_name = tr!("日期"), help = tr!("起始日期，如 2026-11-01，默认今天；可早于今天"))]
    pub from: Option<String>,
    #[arg(long, help = tr!("列出天数，默认 7，最多 140"))]
    pub days: Option<u32>,
    #[arg(long, help = tr!("每天另外列出截止在当天、已完成或已放弃的"))]
    pub done: bool,
    #[arg(long = "folder", num_args = 1.., value_name = tr!("路径"), help = tr!("仅列出这些文件夹（含子文件夹）中的事项"))]
    pub folders: Option<Vec<String>>,
    #[arg(long = "tag", num_args = 1.., value_name = tr!("标签"), help = tr!("仅列出带其中任一标签的事项"))]
    pub tags: Vec<String>,
    #[arg(long = "plugin", num_args = 1.., value_name = "ID", help = tr!("同时给出这些插件放在标题后面的小标签和日历上的标记（--json 时）"))]
    pub plugins: Vec<String>,
}

#[derive(Args)]
pub struct RecapArgs {
    #[arg(long, value_name = tr!("日期"), help = tr!("起始日期，如 2026-11-01，默认本周的第一天"))]
    pub from: Option<String>,
    #[arg(long, value_name = tr!("日期"), help = tr!("结束日期，含当天，默认今天"))]
    pub to: Option<String>,
    #[arg(long = "folder", num_args = 1.., value_name = tr!("路径"), help = tr!("仅列出这些文件夹（含子文件夹）中的事项"))]
    pub folders: Option<Vec<String>>,
    #[arg(long = "tag", num_args = 1.., value_name = tr!("标签"), help = tr!("仅列出带其中任一标签的事项"))]
    pub tags: Vec<String>,
}

#[derive(Args)]
pub struct ShowArgs {
    #[arg(value_parser = task, help = task_help())]
    pub task: String,
}

#[derive(Args)]
pub struct SearchArgs {
    #[arg(required = true, help = tr!("关键词"))]
    pub query: Vec<String>,
    #[arg(long, help = tr!("最多列出多少项，默认 50，最多 500"))]
    pub limit: Option<u32>,
}

#[derive(Args)]
pub struct GraphArgs {
    #[arg(help = tr!("文件夹路径，默认全部"))]
    pub folder: Option<String>,
    #[arg(long, help = tr!("包括已完成的"))]
    pub all: bool,
    #[arg(long, help = tr!("输出 Mermaid 流程图"))]
    pub mermaid: bool,
}

#[derive(Args)]
pub struct LogArgs {
    #[arg(help = tr!("仅查看该批次，每类变化列出全部事项"))]
    pub batch: Option<i64>,
    #[arg(short = 'n', default_value_t = 10, help = tr!("条数，最多 100"))]
    pub limit: u32,
    #[arg(long, help = tr!("仅列出该批次之前的，用于向前翻页"))]
    pub before: Option<i64>,
    #[arg(long, help = tr!("仅列出删除了事项、文件夹或附件的批次"))]
    pub deleted: bool,
    #[arg(long, value_name = "ID", help = tr!("仅列出该插件做的改动"))]
    pub plugin: Option<String>,
}

#[derive(Args)]
pub struct UsageArgs {
    #[arg(long, help = tr!("列出最近天数，默认 30，最多 90"))]
    pub days: Option<u32>,
    #[arg(long, value_parser = ["organize", "tidy", "test", "plugin"], help = tr!("仅列出该类调用：organize 是 AI 添加，tidy 是 AI 整理事项，test 是测试配置，plugin 是插件调用的"))]
    pub kind: Option<String>,
    #[arg(long, value_name = "ID", help = tr!("仅列出该插件的调用"))]
    pub plugin: Option<String>,
    #[arg(long, help = tr!("仅列出该模型的调用"))]
    pub model: Option<String>,
    #[arg(long, value_name = "ID", help = tr!("仅列出这条之前的，用于向后翻页"))]
    pub before: Option<i64>,
}

#[derive(Args)]
pub struct PrefsArgs {
    #[arg(long, num_args = 1.., value_name = tr!("提醒"), conflicts_with = "no_remind_timed", help = tr!("有具体时间的事项默认带的提醒，如 30m 0 \"start 0\""))]
    pub remind_timed: Option<Vec<String>>,
    #[arg(long, help = tr!("有具体时间的事项默认不带提醒"))]
    pub no_remind_timed: bool,
    #[arg(long, num_args = 1.., value_name = tr!("提醒"), conflicts_with = "no_remind_dated", help = tr!("仅有日期的事项默认带的提醒，如 09:00 \"1d 20:00\" \"start 1d 20:00\""))]
    pub remind_dated: Option<Vec<String>>,
    #[arg(long, help = tr!("仅有日期的事项默认不带提醒"))]
    pub no_remind_dated: bool,
    #[arg(long, conflicts_with = "no_language", help = tr!("界面的语言，如 zh（{{zh}}）、en（{{en}}）", zh = "简体中文", en = "English"))]
    pub language: Option<String>,
    #[arg(long, help = tr!("语言改回跟随系统"))]
    pub no_language: bool,
    #[arg(long, value_parser = ["monday", "sunday"], help = tr!("日历中一周从周一还是周日开始"))]
    pub week_start: Option<String>,
    #[arg(long, value_name = tr!("地区代码"), help = tr!("节假日插件标注哪个地区的节假日，如 CN（中国大陆，默认）、HK、US，列表见 agent 文档"))]
    pub holiday_region: Option<String>,
    #[arg(long, value_name = "true|false", help = tr!("倒数日插件启用时，所有事项的截止均显示为剩余天数"))]
    pub countdown_all: Option<bool>,
    #[arg(long, value_name = "0–20", help = tr!("文件夹中最近完成的几项保留在原处"))]
    pub keep_done: Option<u8>,
    #[arg(long, value_name = "true|false", help = tr!("有先后关系的一串事项全部结束前，文件夹中已完成的保留在原处"))]
    pub keep_chains: Option<bool>,
    #[arg(long, value_name = tr!("路径"), conflicts_with = "no_add_to", help = tr!("快速添加固定放入的文件夹，/ 表示根目录"))]
    pub add_to: Option<String>,
    #[arg(long, help = tr!("快速添加改回用上次选的文件夹"))]
    pub no_add_to: bool,
    #[arg(long, value_parser = ["top", "bottom"], help = tr!("新建事项未指定位置时排在文件夹的最前 top（默认）还是最后 bottom"))]
    pub new_tasks: Option<String>,
    #[arg(
        long,
        num_args = 1..,
        value_name = tr!("路径"),
        conflicts_with = "no_hidden_from_next",
        help = tr!("不在“接下来”中显示的文件夹，连同子文件夹，整组替换原有的")
    )]
    pub hidden_from_next: Option<Vec<String>>,
    #[arg(long, help = tr!("所有文件夹均在“接下来”中显示"))]
    pub no_hidden_from_next: bool,
    #[arg(
        long,
        num_args = 1..,
        value_name = tr!("路径"),
        conflicts_with = "no_calendar_only_mine",
        help = tr!("日历和 agenda 中仅列出我的事项的共享文件夹，整组替换原有的")
    )]
    pub calendar_only_mine: Option<Vec<String>>,
    #[arg(long, help = tr!("日历和 agenda 中列出每个共享文件夹中他人的事项"))]
    pub no_calendar_only_mine: bool,
    #[arg(
        long,
        num_args = 0..,
        value_name = tr!("名字=内容"),
        conflicts_with = "no_tidy_prompts",
        help = tr!("“AI 整理事项”的快捷指令，整组替换原有的，如 \"整理=把标题改清楚\"；不带值即全部清除")
    )]
    pub tidy_prompts: Option<Vec<String>>,
    #[arg(long, help = tr!("快捷指令改回自带的“整理标题和描述”"))]
    pub no_tidy_prompts: bool,
    #[arg(
        long,
        num_args = 0..,
        value_name = tr!("名字=条件"),
        conflicts_with = "no_filters",
        help = tr!("保存的筛选，整组替换原有的：条件是文件夹路径和标签，用逗号隔开，如 \"工作早上=/工作,#早上\"；不带值即全部清除")
    )]
    pub filters: Option<Vec<String>>,
    #[arg(long, help = tr!("删除所有保存的筛选"))]
    pub no_filters: bool,
    #[arg(long, value_parser = ["keep", "drop", "auto"], help = tr!("AI 整理时模型识别过的图片在整理后是否保留：keep 保留，drop 删除，auto 由模型判断（默认）"))]
    pub ai_pictures: Option<String>,
}

#[derive(Args)]
pub struct AddArgs {
    pub title: String,
    #[arg(long, help = tr!("文件夹路径，不存在时一并新建"))]
    pub folder: Option<String>,
    #[arg(short, long, allow_hyphen_values = true, help = tr!("描述，Markdown"))]
    pub description: Option<String>,
    #[arg(
        long,
        help = tr!("可做时间（不是时段的开始）：2026-11-14 或 \"2026-11-14 09:30\"，农历写作 {{lunar}}、\"{{lunar_time}}\"（今天起最近的那天），没到时事项处于等待", lunar = LUNAR, lunar_time = LUNAR_TIME)
    )]
    pub start: Option<String>,
    #[arg(
        long,
        conflicts_with = "due_after",
        help = tr!("截止时间：2026-11-20 或 \"2026-11-20 18:00\"；占一段时间的写成时段，开始和截止用 - 隔开：\"2026-12-21 14:00-15:00\"、\"2026-12-21 22:00 - 2026-12-22 02:00\"、\"2026-12-01 - 2026-12-15\"；农历写作 {{lunar}}、\"{{lunar_time}}\"（今天起最近的那天）；配合 1lm:1,15 这类重复时，从所写月份起、不早于可做时间，取这几天中最早的一天，如需指定第一次，请写公历日期", lunar = LUNAR, lunar_time = LUNAR_TIME)
    )]
    pub due: Option<String>,
    #[arg(
        long,
        value_name = tr!("天数"),
        help = tr!("代替 --due：前置（--after）全部完成后多久内截止，30d、2w 或 \"3d 18:00\"，从前置全部完成之日起算，0d 表示当天；无前置时从今天起算")
    )]
    pub due_after: Option<String>,
    #[arg(long, num_args = 1.., value_name = tr!("提醒"), help = tr!("提醒，可指定多个：提前时长 30m、2h、1d、1w 或分钟数（0 表示截止时），或截止当天的时间 09:00、提前几天的时间 \"1d 20:00\"；按时段的开始计算的在前面加 from，如 \"from 15m\"，按可做时间计算的在前面加 start，如 \"start 30m\"；在某一时刻提醒一次的写 \"2026-12-15 10:00\""))]
    pub remind: Vec<String>,
    #[arg(
        long,
        value_name = tr!("间隔"),
        help = tr!("重复：1d 每天、2w 每两周、3m 每三个月、1y 每年，1w:1,2,3,4,5 每周一到周五、1w:1,3,5 每周一三五，workdays 每个法定工作日（周一到周五，跳过放假、包含补班的周末），1m:1,15 每月 1 号和 15 号、1m:31 每月最后一天；按农历的在单位前加 l，可在冒号后写日期（1–30，初一到三十），不写的按截止日期的农历日期：1ly 每年农历的这一天、1lm:1,15 农历每月初一和十五；须有截止时间")
    )]
    pub repeat: Option<String>,
    #[arg(long, requires = "repeat", value_parser = ["due", "done"], help = tr!("下一次从哪天算：due 按截止日期（默认），done 从完成那天"))]
    pub repeat_from: Option<String>,
    #[arg(
        long,
        requires = "repeat",
        value_name = tr!("日期"),
        help = tr!("重复截止日期（YYYY-MM-DD，含当天），不指定则永不结束；完成最后一次后，事项即完成")
    )]
    pub repeat_until: Option<String>,
    #[arg(long, num_args = 1.., value_name = tr!("用户名"), help = tr!("负责人：共享文件夹中的共享人或可编辑的成员"))]
    pub assign: Vec<String>,
    #[arg(long = "tag", num_args = 1.., value_name = tr!("标签"), help = tr!("标签，如 早上 电话"))]
    pub tags: Vec<String>,
    #[arg(long, num_args = 1.., value_parser = task, help = tr!("前置事项的编号"))]
    pub after: Vec<String>,
    #[arg(long, num_args = 1.., value_parser = task, help = tr!("后续事项的编号"))]
    pub before: Vec<String>,
}

#[derive(Args)]
pub struct EditArgs {
    #[arg(value_parser = task, help = task_help())]
    pub task: String,
    #[arg(long)]
    pub title: Option<String>,
    #[arg(short, long, allow_hyphen_values = true, help = tr!("描述，整段替换"))]
    pub description: Option<String>,
    #[arg(
        long,
        num_args = 2,
        allow_hyphen_values = true,
        value_names = [tr!("原文"), tr!("新文")],
        conflicts_with = "description",
        help = tr!("将描述中恰好出现一次的原文替换为新文，可指定多次")
    )]
    pub replace: Vec<String>,
    #[arg(long, allow_hyphen_values = true, conflicts_with = "description", help = tr!("在描述末尾另起一行追加"))]
    pub append: Option<String>,
    #[arg(
        long,
        conflicts_with = "no_start",
        help = tr!("可做时间（不是时段的开始）：2026-11-14 或 \"2026-11-14 09:30\"，农历写作 {{lunar}}、\"{{lunar_time}}\"（今天起最近的那天）；仅写日期时移除原有的时间", lunar = LUNAR, lunar_time = LUNAR_TIME)
    )]
    pub start: Option<String>,
    #[arg(long, help = tr!("清除可做时间"))]
    pub no_start: bool,
    #[arg(long, conflicts_with_all = ["no_due", "due_after"], help = tr!("截止时间，整个替换：2026-11-20 或 \"2026-11-20 18:00\"；占一段时间的写成时段，开始和截止用 - 隔开：\"2026-12-21 14:00-15:00\"、\"2026-12-21 22:00 - 2026-12-22 02:00\"、\"2026-12-01 - 2026-12-15\"；只写一个时刻的去掉原来的时段；农历写作 {{lunar}}、\"{{lunar_time}}\"（今天起最近的那天）；配合 1lm:1,15 这类重复时，从所写月份起、不早于可做时间，取这几天中最早的一天，如需指定第一次，请写公历日期", lunar = LUNAR, lunar_time = LUNAR_TIME))]
    pub due: Option<String>,
    #[arg(
        long,
        value_name = tr!("天数"),
        conflicts_with = "no_due",
        help = tr!("代替 --due：前置全部完成后多久内截止，30d、2w 或 \"3d 18:00\"，从前置全部完成之日起算，0d 表示当天；前置已全部完成或无前置的，从今天起算")
    )]
    pub due_after: Option<String>,
    #[arg(long, help = tr!("清除截止时间，包括前置完成后几天内的截止"))]
    pub no_due: bool,
    #[arg(long, num_args = 1.., value_name = tr!("提醒"), conflicts_with = "no_remind", help = tr!("提醒，可指定多个：提前时长 30m、2h、1d、1w 或分钟数（0 表示截止时），或截止当天的时间 09:00、提前几天的时间 \"1d 20:00\"；按时段的开始计算的在前面加 from，如 \"from 15m\"，按可做时间计算的在前面加 start，如 \"start 30m\"；在某一时刻提醒一次的写 \"2026-12-15 10:00\"，整体替换原有的"))]
    pub remind: Vec<String>,
    #[arg(long, help = tr!("清除提醒"))]
    pub no_remind: bool,
    #[arg(
        long,
        value_name = tr!("间隔"),
        conflicts_with = "no_repeat",
        help = tr!("重复：1d 每天、2w 每两周、3m 每三个月、1y 每年，1w:1,2,3,4,5 每周一到周五、1w:1,3,5 每周一三五，workdays 每个法定工作日（周一到周五，跳过放假、包含补班的周末），1m:1,15 每月 1 号和 15 号、1m:31 每月最后一天；按农历的在单位前加 l，不写日期的按截止日期的农历日期，1ly 每年农历的这一天、1lm:1,15 农历每月初一和十五")
    )]
    pub repeat: Option<String>,
    #[arg(long, requires = "repeat", value_parser = ["due", "done"], help = tr!("下一次从哪天算：due 按截止日期（默认），done 从完成那天"))]
    pub repeat_from: Option<String>,
    #[arg(
        long,
        requires = "repeat",
        value_name = tr!("日期"),
        help = tr!("重复截止日期（YYYY-MM-DD，含当天），不指定则永不结束；完成最后一次后，事项即完成")
    )]
    pub repeat_until: Option<String>,
    #[arg(long, help = tr!("不再重复"))]
    pub no_repeat: bool,
    #[arg(long, requires = "due", help = tr!("修改重复事项的截止日期时仅修改本次，下一次仍按原来的日期计算"))]
    pub this_time: bool,
    #[arg(long, num_args = 1.., value_name = tr!("用户名"), help = tr!("添加负责人"))]
    pub assign: Vec<String>,
    #[arg(long, num_args = 1.., value_name = tr!("用户名"), help = tr!("移除负责人"))]
    pub unassign: Vec<String>,
    #[arg(long, num_args = 1.., value_name = tr!("标签"), help = tr!("添加标签"))]
    pub tag: Vec<String>,
    #[arg(long, num_args = 1.., value_name = tr!("标签"), help = tr!("移除标签"))]
    pub untag: Vec<String>,
    #[arg(long, num_args = 1..=2, value_name = tr!("时间"), help = tr!("修改完成时间：YYYY-MM-DD 或 YYYY-MM-DD HH:MM"))]
    pub done_at: Vec<String>,
}

#[derive(Args)]
pub struct DoneArgs {
    #[arg(required = true, value_parser = task, help = task_help())]
    pub tasks: Vec<String>,
    #[arg(long, help = tr!("重复的事项结束重复、直接完成，如读完一本书时"))]
    pub end_repeat: bool,
    #[arg(long, num_args = 1..=2, value_name = tr!("时间"), help = tr!("补记完成：YYYY-MM-DD 或 YYYY-MM-DD HH:MM"))]
    pub at: Vec<String>,
}

#[derive(Args)]
pub struct DropArgs {
    #[arg(required = true, value_parser = task, help = task_help())]
    pub tasks: Vec<String>,
    #[arg(long, help = tr!("连同尚未结束的后续（含后续的后续）一并放弃"))]
    pub with_after: bool,
}

#[derive(Args)]
pub struct TasksArgs {
    #[arg(required = true, value_parser = task, help = task_help())]
    pub tasks: Vec<String>,
}

#[derive(Args)]
pub struct MkdirArgs {
    pub path: String,
    #[arg(short, long, allow_hyphen_values = true, help = tr!("最后一层文件夹的描述，Markdown"))]
    pub description: Option<String>,
}

#[derive(Args)]
pub struct DescribeArgs {
    pub folder: String,
    #[arg(required_unless_present = "clear", allow_hyphen_values = true, help = tr!("描述，Markdown"))]
    pub description: Option<String>,
    #[arg(long, conflicts_with = "description", help = tr!("清除描述"))]
    pub clear: bool,
}

#[derive(Args)]
pub struct SortArgs {
    #[arg(help = tr!("文件夹路径，/ 即根目录"))]
    pub folder: String,
    #[arg(value_parser = ["manual", "due", "start", "created"], help = tr!("manual 自定义（手动顺序），due 按截止，start 按可做时间，created 按创建时间（新的在前）"))]
    pub by: String,
}

#[derive(Args)]
pub struct RenameArgs {
    #[arg(value_name = tr!("文件夹或附件 ID"), help = tr!("文件夹路径；带 --attachment 时是附件 ID"))]
    pub target: String,
    pub name: String,
    #[arg(long, help = tr!("为附件改名"))]
    pub attachment: bool,
}

#[derive(Args)]
pub struct MvArgs {
    #[arg(required = true, num_args = 2.., help = tr!("要移动的事项和文件夹，最后一个是目标文件夹"))]
    pub items: Vec<String>,
}

#[derive(Args)]
pub struct TagArgs {
    #[arg(help = tr!("标签，如 早上"))]
    pub name: String,
    #[arg(long, value_name = tr!("新名字"), help = tr!("改名，我可编辑的事项均随之修改；改为已有的标签即合并"))]
    pub rename: Option<String>,
    #[arg(long, value_name = tr!("分组"), conflicts_with_all = ["no_group", "before"], help = tr!("移入该分组，排在该组最后"))]
    pub group: Option<String>,
    #[arg(long, conflicts_with = "before", help = tr!("移到未分组"))]
    pub no_group: bool,
    #[arg(long, value_name = tr!("标签"), help = tr!("排到该标签前面，并移入其分组"))]
    pub before: Option<String>,
    #[arg(long, conflicts_with = "no_color", help = tr!("颜色，取值同 style 的 --color"))]
    pub color: Option<String>,
    #[arg(long, help = tr!("改回默认的颜色"))]
    pub no_color: bool,
    #[arg(long, value_name = "true|false", help = tr!("在月历上标出：带该标签的事项截止当天，日期下方显示标签名（纪念日、生日）"))]
    pub mark: Option<bool>,
    #[arg(long, value_name = "true|false", help = tr!("倒数日：带这个标签的事项截止显示剩余天数"))]
    pub countdown: Option<bool>,
    #[arg(long, conflicts_with_all = ["rename", "group", "no_group", "before", "color", "no_color", "mark", "countdown"], help = tr!("从我可编辑的事项中移除该标签，可撤销"))]
    pub delete: bool,
}

#[derive(Args)]
pub struct StyleArgs {
    pub folder: String,
    #[arg(
        long,
        conflicts_with = "no_color",
        help = tr!("预设的 red、orange、amber、yellow、lime、green、teal、cyan、blue、indigo、purple、pink、brown、gray，或自定义的 #rrggbb")
    )]
    pub color: Option<String>,
    #[arg(long, help = tr!("改回默认的颜色"))]
    pub no_color: bool,
    #[arg(long, conflicts_with = "no_icon", help = tr!("图标的名字，见 docs/data-model.md 的 folders，如 briefcase、book、house"))]
    pub icon: Option<String>,
    #[arg(long, help = tr!("改回默认的图标"))]
    pub no_icon: bool,
}

#[derive(Args)]
pub struct CpArgs {
    #[arg(value_name = tr!("事项或文件夹"))]
    pub item: String,
    #[arg(value_name = tr!("目标文件夹"), help = tr!("副本放入的文件夹，排在最后；默认事项放在原文件夹，文件夹与原文件夹同级"))]
    pub to: Option<String>,
    #[arg(long, help = tr!("文件夹副本的名字，默认用原名，同一层已有时叫“原名 副本”"))]
    pub name: Option<String>,
}

#[derive(Args)]
pub struct RmArgs {
    #[arg(required = true)]
    pub items: Vec<String>,
}

#[derive(Args)]
pub struct AttachArgs {
    #[arg(value_parser = task, help = task_help())]
    pub task: String,
    #[arg(required = true, value_name = tr!("文件"))]
    pub files: Vec<PathBuf>,
    #[arg(long, help = tr!("附件的名称，默认为文件名；只能与单个文件一起指定"))]
    pub name: Option<String>,
}

#[derive(Args)]
pub struct DetachArgs {
    #[arg(required = true, value_name = tr!("附件 ID"))]
    pub attachments: Vec<String>,
}

#[derive(Args)]
pub struct AttachmentsArgs {
    #[arg(help = tr!("文件夹路径，含子文件夹，默认全部"))]
    pub folder: Option<String>,
    #[arg(long, value_name = tr!("关键词"), help = tr!("仅列出名称中包含该文字的"))]
    pub name: Option<String>,
    #[arg(long, help = tr!("最多列出多少项，默认 50，最多 500"))]
    pub limit: Option<u32>,
}

#[derive(Args)]
pub struct DownloadArgs {
    #[arg(value_name = tr!("附件 ID"))]
    pub id: String,
    #[arg(short, long, help = tr!("保存到的文件或目录，默认为当前目录，使用附件的名称"))]
    pub output: Option<PathBuf>,
}

#[derive(Args)]
pub struct ExportArgs {
    #[arg(value_name = tr!("文件"), help = tr!("保存到的文件，默认为当前目录下的 NextTodo-<用户名>-<日期>.tar"))]
    pub file: Option<PathBuf>,
}

#[derive(Args)]
pub struct ImportArgs {
    #[arg(value_name = tr!("备份文件"))]
    pub file: PathBuf,
}

#[derive(Args)]
pub struct ApplyArgs {
    #[arg(help = tr!("YAML 计划文件，- 表示从标准输入读"))]
    pub file: PathBuf,
    #[arg(long, help = tr!("仅预览，不保存"))]
    pub dry_run: bool,
}

#[derive(Args)]
pub struct ShareArgs {
    pub folder: String,
    #[arg(required = true, value_name = tr!("用户名"))]
    pub users: Vec<String>,
    #[arg(long, help = tr!("只能查看，不能修改；已是成员的改为该权限"))]
    pub view: bool,
}

#[derive(Args)]
pub struct UnshareArgs {
    pub folder: String,
    #[arg(value_name = tr!("用户名"))]
    pub users: Vec<String>,
}

#[derive(Args)]
pub struct EnableArgs {
    #[arg(help = tr!("插件的 ID 或名称，见 nexttodo plugins"))]
    pub plugin: String,
    #[arg(
        required = true,
        help = tr!("all 所有设备、phones 所有手机、computers 所有电脑、none 停用，或一台或几台设备的名称或 ID，见 nexttodo devices")
    )]
    pub on: Vec<String>,
}

#[derive(Args)]
pub struct AutoUpdateArgs {
    #[arg(help = tr!("插件的 ID 或名称，见 nexttodo plugins"))]
    pub plugin: String,
    #[arg(value_parser = ["on", "off"], help = tr!("on 每天自动更新，off 有新版本时在详情页同意后更新"))]
    pub state: String,
}

#[derive(Args)]
pub struct ScopeArgs {
    #[arg(help = tr!("插件的 ID 或名称，见 nexttodo plugins"))]
    pub plugin: String,
    #[arg(value_name = tr!("路径"), help = tr!("文件夹的路径，如 /工作，连同子文件夹；不给时为所有事项"))]
    pub folders: Vec<String>,
}

#[derive(Args)]
pub struct InstallArgs {
    #[arg(value_name = tr!("文件或仓库"), help = tr!("插件包 plugin.zip，或 GitHub 仓库“所有者/仓库名”或它的地址"))]
    pub from: String,
    #[arg(
        long,
        num_args = 1..,
        help = tr!("在哪些设备上启用，写法同 nexttodo enable；未指定时，新安装的按插件适配的设备启用，更新的保持不变")
    )]
    pub on: Vec<String>,
}

#[derive(Args)]
pub struct RollbackArgs {
    #[arg(help = tr!("插件的 ID 或名称，见 nexttodo plugins"))]
    pub plugin: String,
}

#[derive(Args)]
pub struct UninstallArgs {
    #[arg(help = tr!("插件的 ID 或名称，见 nexttodo plugins"))]
    pub plugin: String,
    #[arg(long, help = tr!("保留插件的数据，重新安装后可继续使用；默认一并删除"))]
    pub keep_data: bool,
}

#[derive(Args)]
pub struct PluginRunArgs {
    #[arg(help = tr!("插件的 ID 或名称，见 nexttodo plugins"))]
    pub plugin: String,
    #[arg(help = tr!("动作的 ID，见 nexttodo plugins"))]
    pub action: String,
    #[arg(help = tr!("动作的参数，JSON 对象，如 {\"habit\":\"跑步\"}；没有参数的不给"))]
    pub args: Option<String>,
}

#[derive(Args)]
pub struct DeviceArgs {
    #[arg(help = tr!("设备的名称或 ID，见 nexttodo devices"))]
    pub device: String,
    #[arg(long, conflicts_with = "no_name", help = tr!("新名称"))]
    pub name: Option<String>,
    #[arg(long, help = tr!("改回设备自己的名称"))]
    pub no_name: bool,
    #[arg(long, conflicts_with = "no_note", help = tr!("备注，最多 100 字，如“办公室的电脑”"))]
    pub note: Option<String>,
    #[arg(long, help = tr!("去掉备注"))]
    pub no_note: bool,
}

#[derive(Args)]
pub struct LockArgs {
    #[arg(help = tr!("设备的名称或 ID，见 nexttodo devices"))]
    pub device: String,
    #[arg(long, help = tr!("解锁：该设备须在 2 分钟内联网才会解锁"))]
    pub unlock: bool,
}

#[derive(Args)]
pub struct UndoArgs {
    pub batch: i64,
}

#[derive(Subcommand)]
pub enum Skill {
    #[command(about = tr!("安装到 agent 的 skill 目录：默认为本机已有的 ~/.claude/skills、~/.codex/skills"))]
    Install {
        #[arg(long, help = tr!("skill 目录，可指定多个"))]
        dir: Vec<PathBuf>,
    },
    #[command(about = tr!("输出 skill 的内容，供不支持 skill 的 agent 写入长期记忆或规则文件"))]
    Show {
        #[arg(default_value = "nexttodo", value_parser = clap::builder::PossibleValuesParser::new(crate::SKILLS.map(|(name, _)| name)), help = tr!("skill 名称：nexttodo 用于管理待办，nexttodo-plugin 用于编写插件"))]
        name: String,
    },
}

#[derive(Subcommand)]
pub enum Dep {
    #[command(about = tr!("添加依赖：前置完成后才能做后续"))]
    Add {
        #[arg(value_parser = task)]
        before: String,
        #[arg(value_parser = task)]
        after: String,
    },
    #[command(about = tr!("删依赖"))]
    Rm {
        #[arg(value_parser = task)]
        before: String,
        #[arg(value_parser = task)]
        after: String,
    },
}

/// Lunar dates as they are written, in Chinese in every language (docs/design/languages.md#翻译哪些).
const LUNAR: &str = "农历八月十五";
const LUNAR_TIME: &str = "农历腊月廿三 18:00";

fn task_help() -> String {
    tr!("事项编号：12 或 #12；他人共享的文件夹中的写作 @alice#42")
}

/// A task by number: `12`, `#12`, or `@alice#42` in a folder someone else shares.
fn task(s: &str) -> Result<String, String> {
    let number = match s.strip_prefix('@') {
        Some(rest) => rest.split_once('#').map(|(_, n)| n),
        None => Some(s.strip_prefix('#').unwrap_or(s)),
    };
    match number.map(str::parse::<i64>) {
        Some(Ok(_)) => Ok(s.to_owned()),
        _ => Err(tr!("“{{s}}”不是事项编号", s = s)),
    }
}

/// Whether an argument is a task rather than a folder path.
pub fn is_task(item: &str) -> bool {
    task(item).is_ok()
}

/// Splits arguments into tasks and folder paths.
pub fn items(items: &[String]) -> (Vec<&str>, Vec<&str>) {
    items.iter().map(String::as_str).partition(|item| is_task(item))
}
