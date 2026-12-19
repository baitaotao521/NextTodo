# 数据模型

服务端的 SQLite 数据库。概念和规则的产品层定义见[总体设计](design.md#概念和规则)。

## 约定

- SQLite，WAL 模式，`STRICT` 表，开启外键。
- 时间戳是 UTC 的 Unix 毫秒整数。
- 截止日期和时间是浮动的本地时间：日期 `YYYY-MM-DD`，时间 `HH:MM`，不带时区。“18:00 截止”在哪个时区看都是当地 18:00。
- 实体 ID 是 UUIDv7 文本。文件夹、事项和改动的 ID 由客户端生成，离线时就能互相引用；用户和令牌的 ID 由服务端生成。
- 顺序键是分数索引字符串（base62，与 `fractional-indexing` 库的算法一致），按字节序比较。插到两项之间时生成介于两者之间的新键，不改动其他行。

## 表

### users

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT PK | |
| username | TEXT UNIQUE（不区分大小写） | 登录名，3–32 位字母、数字、下划线 |
| display_name | TEXT | 显示名 |
| password_hash | TEXT | Argon2id，PHC 字符串 |
| is_admin | INTEGER | 0 或 1 |
| next_task_number | INTEGER | 下一个事项编号，从 1 开始 |
| email | TEXT，可空 | [验证过的邮箱](design/push.md#邮箱)，邮件提醒发到这里 |
| qq | TEXT（JSON），可空 | [绑定的 QQ](design/push.md#绑定-qq) `{openid, origin, at}`：QQ 在服务器的机器人那里的 openid，绑定时设备连接的地址（提醒里的链接用），和绑定的时刻；QQ 提醒发到这里。换了机器人时清空 |
| pruned_seq | INTEGER | 改动日志已删除到的序号，客户端的 `since` 比它小就要重新下载；加入、退出或被移出[共享](design/sharing.md)时设为那个改动的序号，让这个人的设备重新下载 |
| created_at | INTEGER | |

### invites

| 列 | 类型 | 说明 |
|---|---|---|
| code | TEXT PK | 随机邀请码 |
| created_by | TEXT → users | |
| used_by | TEXT → users，可空 | 用过后填上 |
| created_at / used_at | INTEGER | |

### tokens

会话、API 令牌和[日历订阅](design/ical.md)的链接放在同一张表。

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT PK | |
| user_id | TEXT → users | |
| kind | TEXT | `session`（登录设备）、`api`（给 agent 和命令行）或 `calendar`（日历订阅的链接，只能取日历） |
| name | TEXT | 设备名、令牌名或链接的名字；令牌名用作改动来源的显示名 |
| renamed | TEXT，可空 | 会话：用户在[已登录的设备](ui/settings.md)里改的名字，有就用它代替 `name` |
| scope | TEXT | `read` 或 `write`；会话总是 `write`，日历订阅总是 `read` |
| secret_hash | BLOB UNIQUE | 令牌明文的 SHA-256 |
| origin | TEXT，可空 | 会话：登录时页面的 `Origin`，网页的同步连接据此认 Cookie，见 [API](api.md#同步协议)；不是从网页登录的、加这一列以前登录的为空 |
| created_at / last_used_at | INTEGER | |

### folders

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT PK | |
| owner_id | TEXT → users | 共享的文件夹和里面的一切都属于共享人 |
| parent_id | TEXT → folders，可空 | 空表示在根目录；删除父文件夹时级联删除 |
| name | TEXT | 1–100 字，单行，不含 `/` 和控制字符 |
| sort_key | TEXT | 同一层内的顺序 |
| sort_by | TEXT，可空 | 里面事项的[排序方式](design.md#排序)：`due`（截止）、`start`（可做时间）、`created`（创建时间）；空是自定义，按手动顺序 |
| color | TEXT，可空 | [颜色](ui.md#文件夹的颜色和图标)：预设的 `red`、`orange`、`amber`、`yellow`、`lime`、`green`、`teal`、`cyan`、`blue`、`indigo`、`purple`、`pink`、`brown`、`gray`，或自己调的 `#rrggbb`（写的时候大小写都行，存成小写）；空表示默认 |
| icon | TEXT，可空 | [图标](ui.md#文件夹的颜色和图标)：`briefcase`、`graduation-cap`、`book`、`pen`、`file`、`laptop`、`code`、`flask`、`calculator`、`lightbulb`、`target`、`house`、`cart`、`utensils`、`coffee`、`shirt`、`baby`、`paw`、`heart`、`gift`、`dumbbell`、`bike`、`heart-pulse`、`pill`、`wallet`、`piggy-bank`、`plane`、`car`、`map-pin`、`music`、`camera`、`palette`、`gamepad`、`star`、`flag`、`rocket`、`trophy`、`wrench`、`leaf`、`users`，依次是界面上那 40 个图标；空表示默认 |
| description | TEXT | [描述](design.md#文件夹)，Markdown，最长 20000 字；除换行和制表符外不含控制字符；空字符串表示没有 |
| plugin | TEXT，可空 | [插件的文件夹](design/plugins/folders.md)：建它的插件的 ID，只在插件建的那一层上，里面的子文件夹和事项随它 |
| access | TEXT，可空 | 插件以外的人能做什么：`edit`、`view`、`hidden`；有 `plugin` 时才有 |
| show | TEXT，可空 | `edit`、`view` 的里面的事项出现在哪里：JSON 数组，`tree`、`next`、`calendar`、`reminders` 里的几个；空是全部 |
| created_at / updated_at | INTEGER | |

同一个用户同一层的文件夹不重名：唯一索引 `(owner_id, coalesce(parent_id, ''), CASE WHEN access = 'hidden' OR instr(show, '"tree"') = 0 THEN plugin ELSE '' END, name)`，根目录里插件 `hidden` 和不在文件夹树里的文件夹只和同一个插件这样的比。

### tasks

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT PK | |
| owner_id | TEXT → users | |
| number | INTEGER | 每个用户内唯一的短编号；换了主人（移进、移出别人共享的文件夹）就换成新主人的 |
| folder_id | TEXT → folders，可空 | 空表示在根目录；删除文件夹时级联删除 |
| title | TEXT | 1–200 字，单行，不含控制字符 |
| description | TEXT | Markdown，最长 20000 字；除换行和制表符外不含控制字符 |
| done_at | INTEGER，可空 | 空表示待办，有值是结束的时间 |
| dropped | INTEGER | [放弃](design.md#放弃)了为 1，否则为 0；为 1 时 `done_at` 有值，是放弃的时间 |
| start_date | TEXT，可空 | [可做时间](design/dates.md#可做时间)的日期，没到时事项等着；有 `due_date` 时不能晚于截止。它原来叫开始时间，列名和 API 的 `start` 沿用旧名：不是时段的开始（那是 `due_from_date`），改名会改掉已有字段的意思，见[可做时间](design/dates.md#可做时间) |
| start_time | TEXT，可空 | 可做时间的几点几分，只能在有 `start_date` 时设置；没有时从那天 0 点起 |
| start_reminders | TEXT，可空 | 按可做时间算的[提醒](design/dates.md#提醒)，JSON 列表，写法同 `reminders`；只能在有 `start_date` 时设置，提前多久的要有 `start_time`；没有时为空 |
| remind_at | TEXT，可空 | 指定时间的提醒，JSON 列表 `[{date, time}]`，按时刻先后排、不重复；没有时为空 |
| tags | TEXT，可空 | [标签](design/tags.md)，JSON 列表，按加上的先后排、不重复，最多 10 个；没有时为空 |
| due_date | TEXT，可空 | |
| due_time | TEXT，可空 | 只能在有 `due_date` 时设置 |
| due_from_date | TEXT，可空 | [时段](design/dates.md#时段)的开始那天，API 的 `due.from`；只能在有 `due_date`、没有 `due_after` 时设置，早于截止 |
| due_from_time | TEXT，可空 | 时段开始的几点几分：没有 `due_from_date` 时为空；有时，有 `due_time` 就必须有、没有就不能有，同一天的早于 `due_time` |
| due_from_reminders | TEXT，可空 | 按时段的开始算的[提醒](design/dates.md#提醒)，JSON 列表，写法同 `reminders`；只能在有 `due_from_date` 时设置；没有时为空 |
| reminders | TEXT，可空 | 按截止时间算的[提醒](design/dates.md#提醒)，JSON 列表，写法同 [API](api.md) 的 `reminders`；提前多久的只能在有 `due_time` 时设置；没有提醒时为空 |
| repeat_every | INTEGER，可空 | [重复](design/repeat.md#重复)的间隔数，1–365；只能在有 `due_date` 时设置 |
| repeat_unit | TEXT，可空 | `day`、`week` 或 `month` |
| repeat_from | TEXT，可空 | 下一次从哪天算：`due`（截止日期）或 `done`（完成那天） |
| repeat_days | INTEGER，可空 | 按周重复在周几，按位存：周一是 1，周二是 2，……，周日是 64；只能在 `repeat_unit` 为 `week` 时设置，空表示截止日期那天 |
| repeat_monthdays | INTEGER，可空 | 按月重复在几号，按位存：1 号是 1，2 号是 2，3 号是 4，……，31 号是 2³⁰；只能在 `repeat_unit` 为 `month` 时设置，空表示截止日期那天 |
| repeat_lunar | INTEGER | 按[农历](design/repeat.md#重复)重复为 1，否则为 0；为 1 时 `repeat_unit` 是 `month`，`repeat_monthdays` 不为空，只到 30 号（初一到三十） |
| repeat_legal | INTEGER | [每个法定工作日](design/repeat.md#重复)为 1，否则为 0；为 1 时 `repeat_every` 是 1，`repeat_unit` 是 `week`，`repeat_days` 是周一到周五 |
| repeat_region | TEXT，可空 | 每个法定工作日按哪个[地区](design/repeat.md#其他地区)的放假，地区代码，空是中国大陆；只能在 `repeat_legal` 为 1 时设置 |
| repeat_until | TEXT，可空 | [重复到](design/repeat.md#重复)哪天（含这天），空表示一直重复；只能在有重复时设置，不早于 `due_date` |
| paused | INTEGER | [暂停](design/repeat.md#暂停)了为 1，否则为 0；为 1 时要有重复、没结束 |
| repeat_moved_from | TEXT，可空 | [仅修改本次](design/repeat.md#重复)时这一次原来的截止日期，下一次从它往后推；只能在 `repeat_from` 为 `due` 时设置 |
| due_after | TEXT，可空 | [前置完成后几天内](design/dates.md#前置完成后的截止)截止，JSON，写法同 [API](api.md#前置完成后的截止) 的 `due_after`；有它时 `due_date` 等几列是它给的截止时间，前置没都完成时为空 |
| unlocked_on | TEXT，可空 | 前置都完成的那天，截止日期从它（或更晚的可做时间 `start_date`）算起；只能在有 `due_after` 时设置 |
| completion_count | INTEGER，可空 | 重复的事项[完成过几次](design/repeat.md#重复)，至少 1；从没完成过时为空。结束重复并完成不算 |
| last_completed | TEXT，可空 | 最近一次完成的日期（完成那台设备上的当天） |
| sort_key | TEXT | 文件夹内的手动顺序 |
| created_at / updated_at | INTEGER | |
| created_by / updated_by | TEXT | 添加和最后修改它的用户 ID，共享的文件夹里可能不是主人 |
| created_via / updated_via | TEXT，可空 | 用 API 令牌改动时记令牌名，AI 整理添加的记“AI 整理”；本人在设备上改动时为空 |

`(owner_id, number)` 唯一。重复的三列同时有值或同时为空，已完成的事项（`done_at` 有值）不能有。开始、截止、提醒和重复的约束同时用 `CHECK` 写在表上（四种提醒加起来最多 100 个），`completion_count` 和 `last_completed` 也一样同时有值或同时为空。

### completions

重复事项的[完成记录](design/repeat.md#重复)，每次完成一条。

| 列 | 类型 | 说明 |
|---|---|---|
| task_id | TEXT | 事项，删除事项时一起删除 |
| due_date | TEXT | 完成的是截止在哪天的那一次 |
| again | INTEGER | 这一次在这一回以前完成过几回：第一回是 0，同一次又完成一回是 1，依此类推 |
| done_on | TEXT | 在哪天完成（完成那台设备上的当天） |
| deleted | INTEGER | 1 是删除了的记录：不再算数，也不显示；留着它，同一次再完成时不占用它的 `again`。默认 0 |

`(task_id, due_date, again)` 是主键：同一次完成了几回就有几条。

### dependencies

| 列 | 类型 | 说明 |
|---|---|---|
| before_id | TEXT → tasks | 前置 |
| after_id | TEXT → tasks | 后续 |
| owner_id | TEXT → users | |
| created_at | INTEGER | |

主键 `(before_id, after_id)`，`CHECK (before_id <> after_id)`；任一端的事项被删除时级联删除。

### members

[共享](design/sharing.md)的文件夹的成员，共享人不在里面。一个文件夹有成员就是共享的，最后一个成员离开时回到私人的。

| 列 | 类型 | 说明 |
|---|---|---|
| folder_id | TEXT → folders | 共享的文件夹；删除时级联删除 |
| user_id | TEXT → users | 成员 |
| role | TEXT | `edit`（可编辑，默认）或 `view`（只读），见[权限](design/sharing.md) |

主键 `(folder_id, user_id)`，另有 `user_id` 上的索引，用来找一个人看得到的文件夹。

### assignees

事项的负责人，只有共享的文件夹里的事项有，都是这个文件夹的共享人或可编辑的成员。

| 列 | 类型 | 说明 |
|---|---|---|
| task_id | TEXT → tasks | 删除事项时级联删除 |
| user_id | TEXT → users | |

主键 `(task_id, user_id)`。

### attachments

事项和 AI 整理请求的[附件](design/attachments.md)。

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT PK | 客户端生成，加附件时也是它第一个文件的 ID |
| file_id | TEXT → files，唯一 | 现在用的文件：[存回](design/attachments.md#电脑上改了自动存回)以后换成新内容的；一个文件只属于一个附件 |
| task_id | TEXT → tasks，可空 | 所属的事项；删除事项时级联删除 |
| job_id | TEXT → ai_jobs，可空 | 所属的 AI 整理请求；删除请求时级联删除。和 `task_id` 正好一个有值 |
| name | TEXT | 1–200 字，单行，不含控制字符、`/` 和 `\`，不是 `.` 或 `..` |
| created_at | INTEGER | |

`task_id`、`job_id` 上各有索引。看得到所属的事项或请求的人，看得到它。附件的类型和大小只存在文件那一行，接口里的附件连同文件的这两项一起给出。

### files

附件的文件和插件的包，存在数据目录的 `files/<id>` 里，不经同步协议传给设备；借网盘同步时传进网盘，各设备按需下载，见[附件](local/drive.md#附件)。

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT PK | |
| owner_id | TEXT → users | 上传的人，只有他能把它加为附件、装上它 |
| type | TEXT | MIME 类型，如 `image/png` |
| size | INTEGER | 字节数，1 到 20 MB |
| created_at | INTEGER | |
| unused_at | INTEGER，可空 | 没有附件或插件用它时，从何时起：上传后还没加为附件，附件已删除，存回后换下来，插件换了版本（上一个版本的包留到再下次）或删了；有附件或插件用它时为空 |
| old_of | TEXT，可空 | 没有附件用它、撤销还可能还给哪个附件：存回后换下来的旧内容，删掉的附件的文件。这样的文件不能再加给别的附件；每个附件只留最近 3 份，更早的 `unused_at` 记为 0，下次清理时删掉 |
| purged | INTEGER | 0 或 1：借网盘同步时已清理，文件删了、行留着，这个 ID 不能再用 |
| staged | INTEGER | 0 或 1：借网盘同步时只上传了、还没在网盘的提交里加为附件，是这台设备自己的 |
| release | TEXT（JSON），可空 | 服务端从 GitHub 下载的插件包：`{plugin, published_at?, notes}`，哪个仓库（插件 ID）、Release 发布的时间（毫秒，GitHub 限制访问次数时装的没有）和更新说明。[`plugin.install`](api.md#改动) 用它核对插件 ID、记下 Release；上传的文件为空 |

已清理的行一定没人用（`unused_at` 不为空），也不再是哪台设备自己的（`staged` 为 0），由表的约束保证。

每天清理一次：在一个事务里删掉 `unused_at` 在 90 天以前的行，再删它们的文件；行删了以后，加附件和撤销都用不上它了，所以不会删掉刚恢复的文件。`files/` 里没有对应行的文件（写到一半的，或写完、还没记下就中断的）一天以后也删掉：在数据库的锁里逐个再查一次没有行才删，上传的文件也在这把锁里换上、记下，所以不会删掉刚记下的。借网盘同步时改为写进网盘、各设备一起清理，见[附件](local/drive.md#附件)。

### server_settings

只有一行，服务器的设置。

| 列 | 类型 | 说明 |
|---|---|---|
| id | INTEGER PK | 固定为 1 |
| compress_images | INTEGER | 上传前是否[压缩图片](design/attachments.md)，默认 1 |
| smtp | TEXT，可空 | [发信邮箱](design/push.md#发信邮箱)，JSON `{host, port, username, password, from?, name}`，含密码；没配置时为空。不随[网盘同步](local/drive.md)的快照出去 |
| private_network | INTEGER | AI 整理能不能连[内网地址](ai.md#保存位置和安全)，默认 0 |
| qq | TEXT，可空 | [QQ 机器人](design/push.md#qq-机器人)，JSON `{app_id, secret, share}`，含 AppSecret；没配置时为空。不随网盘同步的快照出去 |
| backup | TEXT，可空 | [上传到网盘](deploy.md#上传到网盘)，JSON `{drive, keep, language, uploaded, failed}`：`drive` 同借网盘同步的网盘设置，含密码或密钥；`keep` 是网盘里保留几份快照；`language` 是开启上传的管理员的语言，失败的原因用它写；`uploaded` 是上次上传成功的时间（毫秒），`failed` 是之后那次失败的原因，没有时为空；没开启时为空 |
| env_imported | INTEGER | 环境变量里的发信邮箱和 `NEXTTODO_AI_PRIVATE_NETWORK` 导入过没有，导入过的不再读，默认 0 |

### channels

每个用户每种[提醒方式](design/push.md#设置页)的设置，没改过的没有行，按默认的算。

| 列 | 类型 | 说明 |
|---|---|---|
| user_id | TEXT → users | |
| kind | TEXT | `email`，发到 `users.email`；`qq`，发到 `users.qq`；`feishu`、`dingtalk`、`wecom`、`webhook`，发到 `target` |
| enabled | INTEGER | 开没开，默认 0 |
| remind | INTEGER | 到点提醒，默认 1 |
| digest | TEXT，可空 | 每日汇总的发送时间 `HH:MM`；空为不发 |
| digested | TEXT，可空 | 上次发每日汇总的日期，一天只发一次 |
| filter | TEXT（JSON），可空 | 只发哪些文件夹和标签的：`{folders?, tags?}`；空为全部 |
| hide | INTEGER | 隐藏内容，默认 0 |
| quiet | TEXT（JSON），可空 | 免打扰时段 `{from, to}`；空为关 |
| target | TEXT（JSON），可空 | 群机器人和 Webhook 发到哪里：`{url, secret?, body?, origin}`，机器人或 Webhook 的地址、签名密钥、Webhook 自定义的请求体，和链接用的网页版地址（[群机器人和 Webhook](design/push.md#群机器人和-webhook)）；没填过和邮件、QQ 的为空 |

主键 `(user_id, kind)`。

### pushed

各方式发过的提醒，不重发：哪个事项哪个时刻由哪种方式发过。

| 列 | 类型 | 说明 |
|---|---|---|
| user_id | TEXT → users | |
| kind | TEXT | 同 `channels.kind` |
| task_id | TEXT | |
| at | INTEGER | 提醒的时刻（毫秒） |
| sent_at | INTEGER | 什么时候发的；发了一天以上的删掉，也用来数 24 小时内发了几条 |

主键 `(user_id, kind, task_id, at)`。

### reminder_handles

每人在每个事项上最近一次[处理提醒](design/dates.md#提醒)（“知道了”或稍后提醒），属于处理的用户；事项完成（重复的事项完成、跳过或改了这一次也算，重新打开也不回来）或删掉时一起删，已结束的事项上不记。

| 列 | 类型 | 说明 |
|---|---|---|
| owner_id | TEXT → users | |
| task_id | TEXT → tasks | 和 `owner_id` 一起是主键：每人每个事项只记一条，后来的换掉先前的 |
| at | INTEGER | 处理的那条提醒的时刻（毫秒） |
| until | INTEGER | 推迟到的时刻（毫秒），晚于 `at`；“知道了”的为空 |

### ai_jobs

[AI 整理](ai.md)的请求。整理成功时请求删除，整理出的事项随之添加；[整理文件夹](ai.md#整理文件夹)完成时请求留下，带着建议，等用户应用或放弃。

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT PK | 客户端生成 |
| owner_id | TEXT → users | |
| folder_id | TEXT → folders，可空 | 整理出的事项放进这里，或要整理的就是这里的事项；空表示根目录；删除文件夹时级联删除 |
| kind | TEXT | `organize`（整理请求）或 `tidy`（整理文件夹） |
| text | TEXT | 原文，或整理文件夹的要求；1–10000 字；除换行和制表符外不含控制字符 |
| local_time | TEXT | 提交时的本地时间，如 `2026-11-04 16:30 星期三`，单行，最长 40 字 |
| day / time | TEXT，可空 | 提交时在日历里选中的日期、钟点，重试不变；见 [AI 整理](ai.md#接口) |
| apply | INTEGER | 整理文件夹完成后[直接应用](ai.md#整理文件夹)，只用于 `tidy`；重试不变，撤销应用后请求回来时为 0 |
| to_tidy | INTEGER | 整理请求的原文里有要修改已有事项的部分，[留给整理文件夹](ai.md#添加)：这时 `text` 换成摘出的那几句，`state` 是 `failed`，`error` 说明原因；只用于 `organize`，重试后为 0 |
| reminders | TEXT，可空 | 提交（或重试）整理的设备的[默认提醒](ai.md#提示词和结果)，JSON `{timed, dated, timed_from?, dated_from?, timed_start?, dated_start?}`（`*_from` 按时段的开始，`*_start` 按可做时间）：`timed`、`timed_from`、`timed_start` 是 `[{before}]`，`dated`、`dated_from`、`dated_start` 是 `[{days, time}]`，各自排好序、不重复，同一行（`timed*` 三样、`dated*` 三样）合计最多 100 个；那台设备没设的为空 |
| state | TEXT | `waiting`（等待）、`running`（整理中）、`failed`（失败）或 `ready`（整理文件夹的建议待确认） |
| error | TEXT，可空 | 失败的原因，只在 `failed` 时有 |
| suggestions | TEXT，可空 | 建议，JSON 数组，每条按独有的字段区分：修改 `{task, title?, description?, due?, done?, folder?, after, unlink?, reason, was}`（`due` 为 `null` 是清除）、删除 `{delete, reason, was}`、新建 `{create, title, description?, due?, after, before, reason}`（`create` 是新事项的 ID）、调整顺序 `{order, reason}`、改文件夹的颜色和图标 `{style, color?, icon?, reason, was}`（`style` 是文件夹 ID，`null` 是改回默认）；修改和删除的 `was` 是整理时事项的 `{title, description, due}`，改颜色和图标的是文件夹的 `{color, icon}`。只在 `ready` 时有 |
| chat | INTEGER | 1 表示由[对话](ai.md#对话)的回复创建，待确认的修改显示在那条回复下面，不在列表里单独占一行；0 是普通请求 |
| run | TEXT，可空 | 借网盘同步时正在整理的这一轮：开始那次改动的 ID，只在 `running` 时有，见[运行](local/drive.md#运行) |
| created_at / updated_at | INTEGER | |

### ai_configs

同步到服务器或[网盘](ai.md#保存位置和安全)的 AI 整理的[模型配置](ai.md#模型配置)，每个用户可以有几套，正在用的一套 `active` 为 1。按写入的先后（rowid）排列，就是设置里列出的顺序：改动时整组删掉重写。

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT PK | 客户端生成；从只能存一套的版本升级来的那套是用户 ID |
| user_id | TEXT → users | 有索引 |
| name | TEXT | 名字，不超过 20 字；为空时显示服务商名 |
| provider | TEXT | 预设服务商（`deepseek`、`qwen`、`openai`）或 `custom` |
| base_url | TEXT | 接口地址，`https://` 开头 |
| model | TEXT | |
| thinking | TEXT | `off`、`low` 或 `high` |
| vision | INTEGER | 模型能否识别图片，0 或 1，见 [AI 整理](ai.md#附件) |
| format | TEXT | 接口格式，`chat`（Chat Completions）或 `responses`，见 [AI 整理](ai.md#模型配置)；预设的服务商只能是 `chat` |
| api_key | BLOB | API 密钥。`sealed` 为 1 时加密：24 字节随机 nonce 加 XChaCha20-Poly1305 密文，附加数据是用户 ID，所以换到别人名下解不开；为 0 时是 UTF-8 原文 |
| sealed | INTEGER | 1：服务器用 `NEXTTODO_SECRET_KEY` 加密；0：本机模式同步到网盘，不加密 |
| active | INTEGER | 1：正在用的那套，每个用户至多一套（唯一索引） |
| updated_at | INTEGER | |

### ai_usage

AI 整理每次调用模型的[用量](ai.md#用量)，只增不改，保留 90 天：写入时删掉这个用户更早的。借网盘同步时是这台设备自己的，不进网盘。

| 列 | 类型 | 说明 |
|---|---|---|
| id | INTEGER PK | 自增 |
| user_id | TEXT → users | 和 `at` 一起有索引 |
| at | INTEGER | 开始调用的时间，毫秒 |
| kind | TEXT | `organize`（AI 添加）、`tidy`（AI 整理事项）或 `test`（测试配置） |
| model | TEXT | |
| error | TEXT，可空 | 失败的原因；成功时为空 |
| input_tokens / cached_tokens / output_tokens / reasoning_tokens | INTEGER，可空 | 输入、其中命中缓存的、输出、其中思考的 token 数，接口没给的为空 |
| first_ms | INTEGER，可空 | 首字用时，毫秒；接口不用流式回复或没回复时为空 |
| total_ms | INTEGER | 总用时，毫秒 |

### ai_notes

AI 整理的[说明](ai.md#说明)，每个用户每个文件夹（含根目录）最多一份。

| 列 | 类型 | 说明 |
|---|---|---|
| user_id | TEXT → users | 写说明的人 |
| folder_id | TEXT，可空 | `NULL` 是根目录，即全局说明。不设外键：文件夹删除后说明留着，撤销删除时随文件夹回来 |
| text | TEXT | 1–2000 字 |
| updated_at | INTEGER | |

唯一索引 `(user_id, ifnull(folder_id, ''))`。

### ai_chats

AI [对话](ai.md#对话)的目录，每个用户在每个文件夹（含根目录）可以有多段。没有消息的对话不出现。

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT PK | 服务端生成 |
| owner_id | TEXT → users | 对话的主人；共享文件夹里各成员各聊各的 |
| folder_id | TEXT → folders，可空 | `NULL` 是根目录；删除文件夹时级联删除，撤销删除文件夹不恢复 |
| title | TEXT | 第一句用户消息的第一行，去掉首尾空白，最多 80 字；还没有用户消息时是“新对话” |
| created_at / updated_at | INTEGER | 毫秒；每加一条消息更新 `updated_at`，至少比原来的值大 1，用来排目录 |

### ai_messages

AI [对话](ai.md#对话)的消息，属于一段 `ai_chats`。

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT PK | 服务端生成 |
| owner_id | TEXT → users | 说话的用户；共享文件夹里各成员各聊各的 |
| folder_id | TEXT → folders，可空 | `NULL` 是根目录；删除文件夹时级联删除，撤销删除文件夹不恢复 |
| chat_id | TEXT → ai_chats | 这段对话；删除对话时级联删除；旧数据在迁移时按用户和文件夹归成一段 |
| role | TEXT | `user` 或 `assistant` |
| content | TEXT | 消息原文；用户的最多 10000 字。助手的内容不含用来标记改动和提问的 `[[CHANGES]]`、`[[ASK]]` |
| attachments | TEXT，可空 | 附件的 JSON 数组，每项 `{id, name, type, size}`，只有用户消息有 |
| job_id | TEXT，可空 | 这条回复触发的整理请求（`ai_jobs.id`），待确认的修改显示在回复下面；应用或放弃后请求删除，消息留着，界面显示“修改已应用或已放弃” |
| ask | TEXT，可空 | 这条回复的提问，JSON `{question, options, recommended}`；选项显示在回复下面，点了作为用户的话发出去。服务端把建议项放到第一个，`recommended` 记为 0 |
| created_at | INTEGER | 毫秒；每段对话读取时从旧到新，最多 200 条，更早的删掉 |

### devices

用户的每个 App 和浏览器：[插件](design/plugins.md#启用和设备)按它们启用，其中网页和桌面 App 由同一账号的其他设备[锁定、解锁](design.md#远程锁定和解锁)。

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT PK | 设备生成的 ID，一个账号一个 |
| owner_id | TEXT → users | |
| name | TEXT | 设备自己报的名称，1–100 字，如“Chrome · macOS”，桌面 App 后面加电脑名 |
| app | TEXT | 哪种 App：`browser`、`desktop`、`android`、`ios`、`harmony`。迁移 058 以前只有网页和桌面 App，记的是是不是桌面 App |
| kind | TEXT | `phone`（手机和平板）或 `computer`（电脑）；浏览器按所在的系统分。迁移 058 以前的都记为 `computer`，下次登记时改对 |
| pin | INTEGER | 开没开隐私锁 |
| alias | TEXT，可空 | 用户在[已登录的设备](ui/settings.md)里给它的会话、或在[隐私锁](ui/lock.md)的“其他设备”里给它起的名字，显示时用它代替 `name`；分开存，设备再报自己的名字时不会以为被改了。设备换了会话登记（新登记、从列表里去掉后再登记、退出后重新登录）时取那个会话的名字，同一个会话再登记时不变 |
| note | TEXT，可空 | 用户写的备注，1–100 字，如“办公室的台式机”，写在名称下面。迁移 065 加的 |
| session_id | TEXT → tokens，可空 | 它登记时用的会话，会话改了名时据此改 `alias`，改了 `alias` 时也据此给会话改名。会话是每台电脑自己的，所以网盘的快照里不带，读入快照时保留本机的 |
| locked | INTEGER | 现在锁着没有 |
| request | TEXT（JSON），可空 | 别的设备的请求，还没回应：`{lock, by, at}`，锁定还是解锁、请求方的名称、点的时间（毫秒） |

### plugins

用户的[插件](design/plugins.md)在哪里启用，装上的插件还有它的包。内置插件没有这一行的，按它的默认启用，见[内置插件](design/plugins.md#内置插件)。

| 列 | 类型 | 说明 |
|---|---|---|
| owner_id | TEXT → users | |
| id | TEXT | 插件 ID，和 `owner_id` 一起是主键。内置插件是 `calendar`、`lunar`、`holidays`、`countdown`、`ai`、`daily_summary`、`attachments`、`ical`、`push` |
| on | TEXT（JSON） | `"all"`、`"phones"`、`"computers"`、`"none"`，或[设备](#devices) ID 的列表（排好序、不重复、至少一台）。迁移 059 把原来设置里关掉的农历、节假日记为 `"none"`，原来所有事项或某个标签开着倒数日的，倒数日记为 `"all"` |
| package | TEXT（JSON），可空 | 装上的插件的包：`{manifest, file, size, installed_at, updated_at, generation, release?, unconfirmed?}`，读出的 `plugin.json`、包在 [`files`](#files) 里的 ID 和大小、装上和换上这个版本的时间（毫秒）；`release` 是从 GitHub 装的这个版本的 Release `{published_at?, notes}`，取自包的 `files.release`；`generation` 是插件的数据的[代](design/plugins/data.md)，装上时是包的文件 ID，换版本不变；`unconfirmed` 为 `true` 是[导入](local/backup.md#导入)的、权限还没确认过，启用时清掉。另有几项，没有时不写：`previous` 是[退回](design/plugins/install.md)用的上一个版本 `{manifest, file, size, release?, data, badges, marks}`，`data` 是更新前插件的数据 `{键: 值}`，`badges` 是更新前的小标签 `{事项 ID: {text, color, place?}}`，同 [`plugin_badges`](#plugin_badges)，`marks` 是更新前日历上的标记 `{日子: {text, color}}`，同 [`plugin_marks`](#plugin_marks)，较早记下的没有这一项；`pending` 是等用户同意的新版本（要了更多权限的，或关掉了自动更新时的） `{manifest, file, size, release}`；`declined` 是退掉的版本，不再自动更新到它；`blocked` 是在[停用名单](design/plugins/install.md)上的原因，写法同 `name`。`previous`、`pending` 的包同 `file` 算有插件用着。内置插件为空 |
| auto_update | INTEGER | 从 GitHub 装的插件是否每天自动换上新版本（[安装和更新](design/plugins/install.md)），1 是，默认 1；关掉的新版本都等用户同意 |
| scope | TEXT（JSON），可空 | 装上的插件能读写的文件夹（[范围](design/plugins/permissions.md)）：文件夹 ID 的列表，连同子文件夹；为空是所有事项。内置插件为空 |

### plugin_data

插件自己的[数据](design/plugins/data.md)，每个键一行，属于装它的用户。删除插件时留着数据的，插件没了这里还在。

| 列 | 类型 | 说明 |
|---|---|---|
| owner_id | TEXT → users | |
| plugin_id | TEXT | 插件 ID |
| key | TEXT | 键，1 到 200 个字；和 `owner_id`、`plugin_id` 一起是主键 |
| value | TEXT（JSON） | 值，按 JavaScript 的 `JSON.stringify` 写（数字 `1.0` 写成 `1`），网页本地算的大小和服务端一样。每个插件的键和值（UTF-8 字节）合起来最多 1 MB，导入时也查 |

### plugin_badges

插件在事项上的[小标签](design/plugins/data.md)，属于加它的用户；事项删掉时一起删。

| 列 | 类型 | 说明 |
|---|---|---|
| owner_id | TEXT → users | |
| plugin_id | TEXT | 插件 ID |
| task_id | TEXT → tasks | 和 `owner_id`、`plugin_id` 一起是主键：每个插件在每个事项上最多一个 |
| text | TEXT | 文字，1 到 8 个字，一行 |
| color | TEXT | `primary`、`error`、`warn`、`neutral` |
| place | TEXT，可空 | 在事项行上的位置：`title` 紧跟标题；空是同标签一起，在标题下面 |
| rank | INTEGER，可空 | 用户按这个插件的小标签给文件夹排序时用的数，小的在前，空的排在后面，见[筛选和排序](design/plugins/runtime.md) |

### plugin_marks

插件在日历上一天的[标记](design/plugins/data.md)，属于加它的用户。

| 列 | 类型 | 说明 |
|---|---|---|
| owner_id | TEXT → users | |
| plugin_id | TEXT | 插件 ID |
| day | TEXT | 日子，`YYYY-MM-DD`；和 `owner_id`、`plugin_id` 一起是主键：每个插件每天最多一个，一共最多 2000 天 |
| text | TEXT | 文字，1 到 4 个字，一行 |
| color | TEXT | 同 [`plugin_badges`](#plugin_badges) |

### plugin_runs

agent 让插件运行的[动作](design/plugins/agent.md)：排着等设备的，和交给了设备、还没回答的。设备回答了就删掉；排着的，和交给设备后一直没回答的（设备断开了），超过 7 天的在下一次发起或交出运行时删掉；删除插件时删掉它的。本机模式里是这台电脑自己的，不借网盘同步。

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT PK | 运行 ID，UUIDv7 |
| owner_id | TEXT → users | |
| plugin_id | TEXT | 插件 ID |
| action | TEXT | 动作 ID |
| args | TEXT（JSON） | 参数 |
| agent | TEXT | 让它运行的令牌名 |
| created_at | INTEGER | |
| sent_at | INTEGER，可空 | 交给设备的时间；排着的为空 |

### mutations

改动日志，用于幂等、增量同步和撤销。

| 列 | 类型 | 说明 |
|---|---|---|
| seq | INTEGER PK AUTOINCREMENT | 全局递增序号 |
| id | TEXT UNIQUE | 客户端生成的改动 ID |
| owner_id | TEXT → users | 提交改动的用户 |
| token_id | TEXT | 提交改动的令牌；服务端自己做的改动（AI 整理）为空字符串 |
| actor | TEXT | 来源显示名的快照：会话为空，API 令牌为令牌名，AI 整理为“AI 整理”，插件为 agent 运行动作时做的为让它运行的令牌名 |
| plugin | TEXT，可空 | 插件用 `nt.apply` 做的改动：[插件](design/plugins/data.md) ID，由主体填 |
| ops | TEXT（JSON），可空 | 提交的操作 |
| effects | TEXT（JSON），可空 | 实际产生的全部实体变化，见 [API](api.md#变化) |
| reply | TEXT（JSON），可空 | 通过工具做的改动：工具的回复，同一个幂等键重发时原样返回 |
| created_at | INTEGER | |
| hidden | TEXT（JSON），可空 | `effects` 里哪几条（从 0 起的序号）发生在插件 `hidden` 的[文件夹](design/plugins/folders.md)里，[改动记录](design/history.md)里不写；没有的为空，全是的整批不列 |

操作、变化和回复保留 90 天：服务端每天把更早的行的 `ops`、`effects`、`reply` 清空，删掉对应的 `deliveries`，行本身留下，这样很久以前的改动被重新提交时仍然认得出来，不会再生效一次。按序号整段清理，所有用户的 `pruned_seq` 一起推进，只增不减。

### deliveries

每个改动发给谁、各人看到的是什么样子。只发给看得到其中变化的人，提交的人总在里面。

| 列 | 类型 | 说明 |
|---|---|---|
| user_id | TEXT → users | |
| seq | INTEGER → mutations | |
| effects | TEXT（JSON），可空 | 这个人看到的变化，和 `mutations.effects` 不同时才有：事项移出共享的文件夹，留下的成员看到的是它被删除；空表示看到全部 |

主键 `(user_id, seq)`。增量同步、改动记录和撤销都按这张表取一个人的改动。

[恢复快照](deploy.md#备份和恢复)时，换上的数据库接着此前的序号编号：`mutations` 的自增序号和每个用户的 `pruned_seq` 都设为快照和被替换的数据库里最大的序号加一，且不小于恢复时的毫秒时间戳，之前的行一并清空。设备记着的序号都比它小，于是收到 `resync`、重新下载；之后的改动序号也都比设备见过的大，小组件这样按序号取舍的列表照常更新。被替换的数据库坏了或丢了、读不出序号时，靠的是时间戳：此前的序号从 1 或从上次恢复时起逐个增加，只要时钟没有回拨到上次恢复之前，上次恢复以来的改动也没有快过一毫秒一个，就都比它小；否则见过更大序号的设备收不到 `resync`，留着恢复前的数据，要让那台设备联网同步之后退出登录、重新登录，才会重新下载（退出登录会删掉设备上还没发出的改动）。

### epoch

只有一行，记着这个数据库的代号：建库时随机生成，[恢复备份](local/backup.md#恢复)或[快照](deploy.md#备份和恢复)时换一个新的。序号只在同一个代号下有意义，见[数据代号](local.md#数据代号)。

| 列 | 类型 | 说明 |
|---|---|---|
| id | INTEGER PK | 固定为 1 |
| value | TEXT | 32 位十六进制的随机串 |

### sync_state

本机模式[借网盘同步](local/drive.md)时，这台设备在网盘历史里的位置；没开着时没有行。最多一行，和读入的数据在同一个事务里写。

| 列 | 类型 | 说明 |
|---|---|---|
| id | INTEGER PK | 固定为 1 |
| generation | TEXT | 同步的这一代的代号 |
| applied | INTEGER | 读到的提交的编号 |

### sync_runs

借网盘同步时，这台设备开始的 AI 整理，在写开始整理的提交之前记下，整理完或失败后删掉；启动时还在的记为失败，见[运行](local/drive.md#运行)。

| 列 | 类型 | 说明 |
|---|---|---|
| run | TEXT PK | 开始那次改动的 ID |
| job_id | TEXT | 整理的请求 |

## 规则

服务端应用改动时在事务里检查，任何一条不满足就整个改动不生效：

- 引用的文件夹、事项都必须存在，且当前用户看得到：自己的，或共享给自己的文件夹里的。共享的文件夹本身只有共享人能改名、改颜色和图标、移动、删除和管理成员。
- 文件夹不能移到自己或自己的子孙下面；同一层不能重名。
- 依赖不能指向自己、不能重复、不能成环；成环时返回环上的事项。两端在同一处：都是私人的，或在同一个共享的文件夹里。
- 负责人只能设在共享的文件夹里的事项上，须是这个文件夹的共享人或可编辑的成员。共享的文件夹不能放进另一个共享的文件夹，里面也不能再共享文件夹。
- 事项或文件夹移进、移出共享的文件夹时，连到外面的依赖、看不到它的负责人一起去掉；换了主人的事项取新主人的编号。
- 截止时间和提醒满足上面的约束；标题、名称、描述满足长度限制。
- 删除文件夹时，子文件夹、事项、相关依赖、附件和其中的 AI 整理请求一起删除，全部记进同一个改动的变化里，撤销时一起恢复。删除事项、请求时它们的附件同样。删掉的附件，文件的 `unused_at` 记为当时，撤销恢复时清空。存回换下来的文件同样记下 `unused_at`，`old_of` 记下附件；撤销存回时换回来，已清理的不能撤销。
- 加附件时：文件已上传，是本人上传的，还没加为附件，类型和大小与上传时一致；所属的事项看得到，请求是自己的。撤销删除时恢复附件只看所属的事项（或请求）在不在、看不看得到，以及文件还在不在（`files` 里有这一行），不看是谁上传的。
- 事项或文件夹移进、移出共享的文件夹时，事项的附件跟着走：变化里为没变的附件也记一笔，新看到的人收到附件新建，看不到了的人收到删除；撤销移动时同样。
- 新事项的编号取 `next_task_number` 并加一。撤销删除或撤销换主人的移动时恢复原编号，前提是这个号新主人发过（小于它的 `next_task_number`）且没被占用，否则取新号。
