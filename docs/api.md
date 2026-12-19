# API

服务端对外的接口。表结构和校验规则见[数据模型](data-model.md)。

## 认证

- 请求头 `Authorization: Bearer <令牌>`；网页用 HttpOnly Cookie `nt_session`，两者任选其一。
- 令牌明文是 `nt_` 加 43 位 base62 随机串（256 位熵），只在生成时返回一次，数据库只存它的 SHA-256。
- 只读令牌调用会产生改动的接口时返回 403。
- 可选请求头 `NextTodo-User: <用户 ID>`：请求是替这个用户发的，登录的已经是别人时（比如在另一个标签页换了账号，Cookie 跟着换了）返回 401 `unauthenticated`，别人的数据不会答给这个用户。网页替插件[读改动记录](design/plugins/runtime.md)时带上，作用同 [`hello`](#同步协议) 里的 `user`。
- Cookie 属性：`HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=34560000`（400 天）。页面经 HTTP 打开时（设置和清除 Cookie 的请求，`Origin` 以 `http://` 开头）不带 `Secure`，否则浏览器不存，见[网页端](web.md#经-http-打开)。
- 带请求体的接口只接受 `Content-Type: application/json`。别的网站用表单提交不了这种请求，所以不能借用户的 Cookie 调接口。上传附件的 `PUT /files/{id}` 例外，请求体是文件本身：表单发不了 PUT，别的网站同样借不了 Cookie。
- 文件夹、事项和改动的 ID 必须是 UUIDv7。

## 端点

路径前缀 `/api/v1`，收发 JSON。

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/version` | 不用登录：服务端的版本 `{version}`，如 `0.1.640`。App 用它判断服务器和[电脑](local/lan.md)的版本；没有它的旧服务器，从它分发的桌面更新（`/app/desktop.json`）读 |
| GET | `/auth/setup` | 不用登录：`{needed, pairing, computer?}`，`needed` 在服务器还没有任何账号时为 true，见[第一个管理员](deploy.md#第一个管理员)；`pairing` 在这是一台[让其他设备连接](local/lan.md)的电脑时为 true，登录用配对码；经电脑给其他设备的端口问时另有 `computer`，电脑的编号，见[地址变了](local/lan.md#地址变了) |
| POST | `/auth/setup` | 凭服务端日志里的设置码创建第一个管理员：`{code, username, password, display_name, device}`，成功后直接登录，同注册；已经有账号时 409 `conflict`，设置码不对时 400 `invalid`（`field` 是 `code`） |
| POST | `/auth/register` | 凭邀请码注册：`{invite, username, password, display_name, device}`，成功后直接登录 |
| POST | `/auth/login` | `{username, password, device}` → `{secret, user}`，同时设置 Cookie |
| POST | `/auth/pair` | 凭[配对码](local/lan.md#配对)登录：`{code, device}` → `{secret, user}`，同登录；只在本机模式下有。配对码不对、过期或用过时 400 `invalid`（`field` 是 `code`） |
| POST | `/auth/agent-code` | 不用登录：凭[接入码](design/agent-setup.md#接入码)生成 API 令牌：`{code, name}` → `{token, secret}`，同 `POST /tokens`，权限是接入码的。接入码不对、过期或用过时 400 `invalid`（`field` 是 `code`） |
| POST | `/auth/logout` | 注销当前会话，清除 Cookie；API 令牌调用返回 403 |
| POST | `/auth/logout-others` | 注销这个用户除当前会话以外的所有会话 → `{count}`，注销了几个；API 令牌和日历订阅不受影响。只能用会话，API 令牌调用返回 403 |
| GET | `/me` | 当前用户 |
| PATCH | `/me` | 改显示名、用户名 `{display_name?, username?}` → 用户。用户名同注册的规则，被别人占用时 409；改了以后用新用户名登录，已登录的设备和 API 令牌照常能用；共享的人看到的跟着变。只能用会话；本机模式不能改用户名，返回 400。用户带着 `email`（[验证过的邮箱](design/push.md#邮箱)，没有是 `null`）和 `qq`（[绑定 QQ](design/push.md#绑定-qq) 的时刻，没绑定是 `null`） |
| POST | `/me/email` | 往 `{address}` 发验证码 → 204；1 分钟内发过或 24 小时内发满 10 次时 429，发不出去时 502，服务器没配发信邮箱时 404。只能用会话 |
| POST | `/me/email/verify` | `{code}`：验证码对了，邮箱换成发验证码的那个地址，打开邮件提醒 → 用户；不对、过期或输错 5 次时 400（`field` 是 `code`）。只能用会话 |
| POST | `/me/qq` | 要一个[绑定 QQ](design/push.md#绑定-qq) 的绑定码：`{origin}`（设备连接的地址，提醒里的链接用）→ `{code, share}`，6 位数字，10 分钟内有效，原来的作废；`share` 是机器人的分享链接，管理员没填的是 `null`。服务器没配 QQ 机器人时 404。只能用会话 |
| GET | `/me/channels` | 服务器提供的每种[提醒方式](design/push.md#设置页)的设置：`[{kind, enabled, remind, digest, filter, hide, quiet, target?}]`，没改过的是默认的；`kind` 依次是 `email`（服务器配了发信邮箱才有）、`qq`（配了 QQ 机器人才有）、`feishu`、`dingtalk`、`wecom`、`webhook`，后四种的 `target` 是填的 `{url, secret?, body?, origin}`，没填过没有。只能用会话 |
| PUT | `/me/channels/{kind}` | 改这种方式的设置，只给要改的：`enabled`、`remind`、`hide` 是布尔；`digest` 是每日汇总的发送时间 `HH:MM`，`null` 为不发；`filter` 是 `{folders?, tags?}`，`{}` 为全部；`quiet` 是免打扰 `{from, to}`，`null` 为关，开始和结束相同时 400；`target` 是群机器人和 Webhook 发到哪里 `{url, secret?, body?, origin}`，邮件和 QQ 的给了 400，地址不合[规定](design/push.md#群机器人和-webhook)时 400（`field` 是 `url`、`body` 或 `origin`） → 改后的设置。打开邮件要先验证过邮箱，QQ 要先绑定过，别的要先填过 `target`，否则 400（`field` 是 `enabled`）；服务器不提供时 404。只能用会话 |
| POST | `/me/channels/{kind}/test` | 往这种方式发一条测试消息 → 204；邮件发到验证过的邮箱，QQ 发到绑定的 QQ，别的发到 `target`，没有时 400，发不出去时 502，别的方式的 `message` 写明对方回复了什么。只能用会话 |
| POST | `/auth/password` | 改密码：`{old_password, new_password}`；只能用会话，成功后注销这个用户的其他会话 |
| POST | `/auth/verify` | 核对密码：`{password}`，对了返回 204，不对返回 400；只能用会话。[隐私锁](design.md#隐私锁)用账号密码解锁时用 |
| GET | `/tokens` | 当前用户的会话、API 令牌和[日历订阅](design/ical.md)的链接（不含明文），`kind` 分别是 `session`、`api`、`calendar`；会话另有 `default_name`，登录时设备报的名称，改过名的 `name` 是改后的；经它登记了[设备](data-model.md#devices)的另有 `device`，那台设备的 ID（几台时是第一台），备注在设备上。令牌、邀请码和升级只能用会话管理，API 令牌调用返回 403 |
| PATCH | `/tokens/{id}` | 给会话改名 `{name}`，`null` 或空白改回默认名称；不是会话时 400。只能用会话。经这个会话登记的[设备](design.md#远程锁定和解锁)跟着改名（`device.alias`）；设备没改成时会话改回原名，网盘没有回应、可能已改成时不改回 |
| POST | `/tokens` | 生成 API 令牌：`{name, scope}` → `{token, secret}` |
| POST | `/agent-codes` | 生成[接入码](design/agent-setup.md#接入码)：`{scope}` → `{code, expires_at}`，这个用户原来的作废。只能用会话 |
| POST | `/tokens/calendar` | 生成日历订阅的链接：`{name}` → `{token, secret}`，链接是 `/api/v1/calendar/<secret>.ics` |
| DELETE | `/tokens/{id}` | 注销会话、删除令牌或停用日历订阅的链接 |
| GET | `/invites` | 管理员：自己生成的邀请码 |
| POST | `/invites` | 管理员：生成一个邀请码 |
| GET | `/admin/users` | 管理员：所有账号 `[{id, username, display_name, is_admin, created_at, last_used_at}]`，按注册先后；`last_used_at` 是这个账号的会话和 API 令牌最近一次用的时间，都没有时为空 |
| POST | `/admin/users/{id}/password` | 管理员：重设别人的密码 `{password}`，注销这个账号的会话；是自己时 400 |
| DELETE | `/admin/users/{id}` | 管理员：删除别人的账号，见[账号](design.md#账号)；是自己时 400 |
| GET | `/admin/upgrade` | 管理员：[在设置里升级](deploy.md#在设置里升级)的状态 `{state, …}`。`state` 是 `idle`；`downloading`，带 `version`、`received`、`total`（字节数）；`switching`，带 `version`；`failed`，带 `version` 和给用户看的 `message`；不能这样升级的（开发版）是 `unsupported` |
| POST | `/admin/upgrade` | 管理员：开始升级到 `{version}`，返回状态；正在下载或切换时只返回当前的状态。版本号要比服务端的新，否则 400 |
| GET | `/admin/snapshots` | 管理员：[每日快照](deploy.md#备份和恢复) `{dir, files, kept, last, upload}`：快照和附件的文件在服务器上的目录，保留几份，最新一份的时间（毫秒，还没有时为空）；`upload` 是[上传到网盘](deploy.md#上传到网盘) `{drive, keep, uploaded, failed, uploading}`，`drive` 不含密码和密钥（同 `GET /local/sync`），`uploaded` 是上次上传成功的时间，`failed` 是之后那次失败的原因，没开启时为空 |
| PUT | `/admin/snapshots/upload` | 管理员：开启上传到网盘或换一个网盘 `{drive}`，`drive` 同 `PUT /local/sync` 的，含密码或密钥。先试网盘，填得不对时 400（`field` 是出错的那一栏），文件夹里有别的东西时 400，连不上或网盘拒绝时 503；成功后马上开始上传 → 同 `GET /admin/snapshots`。本机模式下这几个都是 404 |
| PATCH | `/admin/snapshots/upload` | 管理员：`{keep}`，网盘里保留几份快照，7、30 或 90，下次上传时删掉多的 → 同 `GET /admin/snapshots`；没开启时 404 |
| POST | `/admin/snapshots/upload` | 管理员：立即上传，复制一份现在的数据库上传 → 202，进度看 `GET /admin/snapshots` 的 `uploading`；正在上传时不另开一次；没开启时 404 |
| DELETE | `/admin/snapshots/upload` | 管理员：停止上传到网盘，网盘里的不删 → 204 |
| GET | `/snapshot` | 完整数据：`{user, seq, folders, tasks, dependencies, completions, attachments, ai_jobs, shares, people, prefs, devices, plugins, plugin_data, plugin_badges, plugin_marks, reminder_handles}`，`user` 是数据所属用户的 ID，`prefs` 见下面的[跟着账号的设置](#跟着账号的设置)，`devices` 是用户的各个 App 和浏览器，见[设备](data-model.md#devices)，`plugins` 是改过在哪里启用的内置插件和装上的插件，见[插件](data-model.md#plugins)，`plugin_data` 是插件存的数据 `{plugin, key, value}`，`plugin_badges` 是插件在看得到的事项上的小标签 `{plugin, task, text, color, place?}`，见[插件的数据](data-model.md#plugin_data)，`reminder_handles` 是这个用户在看得到的事项上[处理提醒](design/dates.md#提醒)的记录 `{task, at, until?}`，见 [reminder_handles](data-model.md#reminder_handles)。包括共享给这个用户的文件夹和其中的一切，见[共享](#共享) |
| GET | `/changes?since=<seq>` | 增量：`{seq, changes}`；`since` 早于保留期时返回 410 |
| POST | `/mutations` | 提交一个改动，见下文 |
| POST | `/reminders` | Android 用：[弹出前先取最新的](android/reminders.md#弹出前先取最新的)，`{zone, now, telling, digest}` → `{reminders, digest, seq}`，这个用户的全部提醒和每日汇总，同网页交给 App 的（别处“知道了”的不在里面，推迟了的带着 `until`），文字用请求的语言。`zone` 是 IANA 时区名，`now` 是手机上现在的时间（毫秒），按它们算今天和还在等的前置；`telling` 是 `hidden`、`brief` 或 `described`，同[隐藏通知内容](design/dates.md#提醒)和显示描述；`digest` 是每日汇总的时刻 `HH:MM`，没开时为 `null`。`seq` 是算的时候的最新改动序号 |
| GET | `/sync` | WebSocket，见[同步协议](#同步协议) |
| PUT | `/files/{id}` | 上传附件的文件，见[附件](#附件) |
| GET | `/files/{id}` | 下载附件的文件 |
| GET | `/attachments/{id}` | 下载附件现在的文件，按附件的 ID，见[附件](#附件) |
| POST | `/plugins/check` | 检查上传的插件包 `{file}`，或下载 GitHub 仓库最新的插件包 `{repo}` → `{plugin, manifest, file, size, release?}`，见[插件](#插件) |
| GET | `/plugins/listed` | [社区列表](design/plugins/install.md) → `{plugins}`，见[插件](#插件) |
| GET | `/plugins/repository?plugin=所有者/仓库名` | 插件的 GitHub 仓库 → `{name, stars, homepage?, license?}`，见[插件](#插件) |
| GET | `/export` | 这个用户自己的数据，打成[备份](local/backup.md#备份)的 tar，`?today=YYYY-MM-DD` 是文件名里的日期；见[导出](local/backup.md#导出)。本机模式没有 |
| POST | `/import` | 把上传了的备份加进这个账号：`{id, database, files}` → `{tasks, folders, plugins, skipped_plugins, batch}`，加了几个事项、几个文件夹，导入的和已有而跳过的插件的名字，和批次序号。`id` 是客户端生成的改动 ID，重发不会导入两次，撤销也用它。见[导入](local/backup.md#导入)；只读令牌返回 403，本机模式没有 |
| GET | `/settings` | 服务器的设置：`{compress_images, private_network, mail, channels}`，是否在上传前[压缩图片](design/attachments.md)，AI 整理能不能连[内网地址](ai.md#保存位置和安全)，能不能发[邮件提醒](design/push.md)（配了发信邮箱），有没有[邮件和推送](design/push.md#提醒页的入口)这些提醒方式（服务器的程序有，App 自己的服务端没有） |
| PUT | `/settings` | 管理员改服务器的设置，本机模式下是本机用户：`{compress_images?, private_network?}`，只改给出的 → 设置；只能用会话 |
| GET | `/settings/mail` | 管理员：[发信邮箱](design/push.md#发信邮箱) `{host, port, username, password, from?, name}`，`password` 总是空的；没配置时 `null`；只能用会话 |
| PUT | `/settings/mail` | 管理员：保存发信邮箱，立即生效；`password` 空着且 `username` 没变时沿用存着的。格式不对时 400（`field` 是出错的那项），不连发信服务器；只能用会话 |
| DELETE | `/settings/mail` | 管理员：删除发信邮箱，不再发邮件 → 204；只能用会话 |
| POST | `/settings/mail/test` | 管理员：用给的发信邮箱（同 `PUT`，不保存）发一封测试邮件给自己验证过的邮箱，没有就发给发信邮箱自己 → `{to}`；发不出去时 502，写着发信服务器回的原因；只能用会话 |
| GET | `/settings/qq` | 管理员：[QQ 机器人](design/push.md#qq-机器人) `{app_id, secret, share}`，`secret` 总是空的；没配置时 `null`；只能用会话 |
| PUT | `/settings/qq` | 管理员：保存 QQ 机器人，立即生效；`secret` 空着且 `app_id` 没变时沿用存着的；换了 `app_id` 时解除所有用户绑定的 QQ。格式不对时 400（`field` 是出错的那项），不连 QQ 开放平台；只能用会话 |
| DELETE | `/settings/qq` | 管理员：删除 QQ 机器人，解除所有用户绑定的 QQ → 204；只能用会话 |
| POST | `/settings/qq/test` | 管理员：用给的（同 `PUT`，不保存）向 QQ 开放平台取令牌、问网关地址 → 204；不成时 502，写着平台回的原因；只能用会话 |
| GET | `/calendar/<secret>.ics` | 不用登录，凭路径里的密钥：[日历订阅](design/ical.md)的 iCalendar 文件；密钥不对或已停用时 401 |
| GET | `/tools` | 工具列表，见 [agent 接入](agent.md#工具接口) |
| POST | `/tools/{name}` | 调用一个工具 |
| | `/ai/…` | AI 整理的服务商、配置、测试和[对话](ai.md#对话)，见 [AI 整理](ai.md#接口)。`POST /ai/chat` 的输入还可带可选 `attachments`（每项 `{id, name, type, size}`，文件先经 `PUT /files/{id}` 上传） |
| GET | `/local/sync` | 本机模式：[借网盘同步](local/drive.md)的情况 `{drive, status, stopped}`。开着时 `drive` 是网盘（不含密码和 Secret Access Key），`status` 是 `{enabling, synced_at, problem}`：还在开启、上次同步完的时间、受阻的原因；`stopped` 是同步自己停下的原因。`/local/sync` 的这几个接口只能用会话 |
| POST | `/local/sync/now` | 本机模式：[立即同步](local/drive.md#立即同步)，读完网盘里的提交、写完排着的改动，或者受阻了，就返回同步的情况，同 `GET`，最多等 15 秒。没在同步时直接返回 |
| PUT | `/local/sync` | 本机模式：开启，`{config, replace}`。`config` 是 `{kind: "webdav", url, user, password, folder}` 或 `{kind: "s3", endpoint, region, bucket, access_key, secret_key, path_style, folder}`。文件夹里已有数据时，`replace` 为 false 返回 409 `has_data`，为 true 时准备好网盘里的数据，下次启动换上，App 随即重启。成功返回 204 |
| PATCH | `/local/sync` | 本机模式：[修改账号](local/drive.md#修改账号)，`{config}`，写法同 `PUT`。文件夹里要是正在同步的这一代，否则返回 400 `invalid`，`field` 为 `folder`；没在同步或正在开启时返回 409。成功返回 204 |
| DELETE | `/local/sync` | 本机模式：停止同步，先下载在用的附件里本机还没有的文件。下载不了时返回 409 `files_not_here`，带 `?force=true` 不下载、直接停止。成功返回 204 |

MCP 端点是 `/mcp`（不在 `/api/v1` 下），见 [agent 接入](agent.md#mcp)。[一句话接入](design/agent-setup.md#给-agent-读的说明)的说明 `/agent.md`、`/agent.en.md`，安装脚本 `/install.sh`、`/install.ps1` 和命令行 `/cli/*` 也不在 `/api/v1` 下，不用登录。

`seq` 是这个用户能看到的最新改动序号；`/snapshot` 和 `/changes` 返回的数据都截止到这个序号。

### 跟着账号的设置

`prefs` 只有设过的项，没有的是默认值（[界面](ui/settings.md#跟着账号的设置)）。`accent`、`theme`、`plugin_theme`、`time_grid`、`task_colors` 每台设备各存一份，这里是最近一次在哪台设备上选的，供还没有自己的设备照着设好：

| 字段 | 值 | 默认 |
|---|---|---|
| `language` | 界面的[语言](design/languages.md#用哪种)：`zh`、`en` | 没有：各台设备跟随系统 |
| `reminders` | `{timed, dated, timed_from?, dated_from?, timed_start?, dated_start?}`：截止有具体时间的事项默认带的提醒 `[{before}]`，只有日期的 `[{days, time}]`；`timed_from`、`dated_from` 是按时段的开始算的，`timed_start`、`dated_start` 是按可做时间算的（沿用旧名，同事项的 `start`），同样按它们有没有几点分，空的不写；写法同事项的[提醒](data-model.md#tasks)，怎么带上见[默认提醒](design/dates.md#提醒) | 都不带 |
| `accent` | 预设的 `emerald`、`lime`、`cyan`、`blue`、`indigo`、`purple`、`pink`、`gray`，或 `#rrggbb` | `emerald` |
| `theme` | [主题](ui/themes.md)：`default`、`plain`（简洁）、`paper`（纸张）、`glass`（玻璃） | `default` |
| `plugin_theme` | 选的[插件的主题](design/plugins/theme.md) `{plugin, theme}`，插件 ID 和主题 ID；用不了它的设备上用 `theme`，选它时 `theme` 是它的 `base` | 不用 |
| `week_start` | 日历里一周从哪天开始：`monday`、`sunday` | `monday` |
| `time_grid` | 日历有没有时间轴视图 | `true` |
| `holiday_region` | 标哪里的[节假日](design/repeat.md#其他地区)，也是之后设的每个法定工作日按的地区：`CN`（中国大陆）、`HK`、`MO`、`TW`、`SG`、`MY`、`JP`、`KR`、`TH`、`VN`、`ID`、`PH`、`IN`、`AE`、`US`、`CA`、`MX`、`BR`、`GB`、`IE`、`FR`、`DE`、`IT`、`ES`、`NL`、`CH`、`SE`、`RU`、`AU`、`NZ` | `CN` |
| `task_colors` | 事项的勾选圆圈和日历里的事项块用不用所在文件夹的颜色 | `true` |
| `countdown_all` | [倒数日](ui.md#事项行)插件开着时，所有事项的截止都写成还有几天；否则只有开了倒数日的[标签](design/tags.md#颜色和日历标记)上的 | `false` |
| `keep_done` | 0–20 | 0 |
| `keep_chains` | 文件夹里和还没结束的事项有先后关系的已结束事项留不留在原处，见[设置](ui/settings.md) | `false` |
| `add_to` | `{folder}`：快速添加固定放进的文件夹，`folder` 为 `null` 是根目录 | 不固定，用上次选的 |
| `new_tasks` | 没给 `sort_key` 的新事项排在所在文件夹的最前 `top` 还是最后 `bottom`；同一个改动里的几项按新建的顺序 | `top` |
| `hidden_from_next` | 文件夹的 ID：它们和里面的子文件夹的事项不在[接下来](design.md#接下来)里，筛选时选了它或它里面的文件夹的除外；删了的留着也不碍事 | `[]` |
| `root_sort_by` | 根目录里事项的[排序方式](design.md#排序)，取值同文件夹的 [`sort_by`](data-model.md#folders) | 没有：自定义 |
| `calendar_only_mine` | 共享的文件夹的 ID：日历、日程等小组件和 `agenda` 里只列这些文件夹里我的事项，见[共享](design/sharing.md)；退出了或停止共享的留着也不碍事 | `[]`，都列出别人的事项 |
| `time_zone` | 最后打开的设备的时区，IANA 名（如 `Asia/Shanghai`），用来按时发[邮件提醒](design/push.md#什么时候发)；设备打开时和这里不同就写 | 没有 |
| `system_language` | 最后打开的设备的系统语言，`language` 没设时服务端替用户写的内容用它（见[语言](design/languages.md#用哪种)）；设备打开时和这里不同就写 | 没有 |
| `tag_styles` | 标签的[分组、顺序](design/tags.md#分组和顺序)、[颜色和日历标记](design/tags.md#颜色和日历标记) `[{name, group?, color?, mark?, countdown?}]`，按标签的顺序，`group` 是分组名（最多 20 字，没有的是未分组），`color` 写法同 `accent` 和文件夹的颜色，`mark` 为 `true` 时在月历上标出，`countdown` 为 `true` 时带它的事项截止写还有几天；只有在设置里建的和设过的标签，都没有的是建了还没设 | `[]` |
| `filters` | [保存的筛选](design/tags.md#保存的筛选) `[{name, folders?, tags?, badges?}]`，按显示的顺序，最多 20 个；`name` 不超过 20 字、不重名，`folders` 是文件夹 ID，没有是全部文件夹，`tags` 是标签名，`badges` 是插件的小标签 `{插件 ID: [文字…]}`（[筛选和排序](design/plugins/runtime.md)），三样至少有一样 | `[]` |
| `tidy_prompts` | “AI 整理事项”的[快捷指令](ai.md#整理文件夹) `[{name, text}]`，按显示的顺序，最多 50 条；`name` 不超过 20 字，`text` 不能为空；`[]` 是一条不留 | 自带的“整理标题和描述” |
| `ai_pictures` | AI 整理[识别过的图片](ai.md#附件)整理后留不留：`keep`、`drop`，`auto` 由模型判断 | `auto` |

## 共享

一个用户看得到的是自己的数据，加上别人[共享](design/sharing.md)给自己的文件夹和其中的一切。共享的文件夹里的东西属于共享人，事项编号也是共享人的。

- `/snapshot` 的 `shares` 是这个用户共享出去的和共享给这个用户的文件夹，`people` 是这个用户自己、这些文件夹里的人，和这个用户看得到的事项的添加人、最后修改人（可能已经离开）。
- 别人共享的文件夹在这个用户的数据里没有上级：`parent_id` 为空，共享人把它放在哪里都一样，也不会暴露共享人别的文件夹。
- 共享的文件夹在共享人插件 `view` 的文件夹里时，带着那个文件夹的 `plugin`：成员同共享人一样只能看，显示在哪里也一样（[插件的文件夹](design/plugins/folders.md)）。插件删掉了或改了 `show`，成员收到 `resync`。
- 加入、退出或被移出共享的人，设备收到 `resync`，重新下载完整数据。

## 附件

[附件](design/attachments.md)分两步加：先上传文件，再用改动 `attachment.add` 把它加为附件。[电脑上改了存回](design/attachments.md#电脑上改了自动存回)也一样：先上传新内容，再用 `attachment.save` 换上。网页端在文件上传完以前不发这些改动，见[网页端](web.md#附件)。接口里的附件带着它现在用的文件的 ID `file`：加附件时和附件的 ID 相同，存回以后是新内容的。

- `PUT /files/{id}`：请求体是文件，`Content-Type` 是它的类型（`类型/子类型`，最长 100 字；不知道的用 `application/octet-stream`）。`id` 是客户端生成的 UUIDv7，文件的 ID；加附件时也用它作附件的 ID。最多 20 MB，超过时返回 413。服务端边收边写进 `files/` 下的临时文件，收完以后在数据库的锁里再查一次这个 ID：没人用过就改名换上、记下这个文件，返回 `{id, size}`；同一个人已经传过（断线重传）就丢掉这份，直接返回原来的；别人用过返回 409。已经记下的文件不会被覆盖。只读令牌返回 403。
- `PUT /files/{id}?from=<文件 ID>`：不带请求体，把文件 `from` 复制一份，作为 `id` 的文件记下，之后和上传的一样。`from` 要是看得到的附件现在的文件，或它存回前留着的旧内容，否则返回 404；旧版本的 App 写的是附件 ID，那时就是它第一个文件的 ID。[复制文件夹](design.md#文件夹)和[事项](design.md#事项)时用，文件不经过客户端。
- `GET /files/{id}`：文件。看得到用着它的附件所属的事项或请求的人能下载，存回以后留着的旧内容按它原来的附件算；没有附件用它时（还没加为附件，附件删除后文件还留着），上传的人也能。其余返回 404。响应头 `Content-Type` 是这个文件的类型，并且总有 `Content-Disposition: attachment; filename*=UTF-8''<名称>`、`X-Content-Type-Options: nosniff` 和 `Content-Security-Policy: sandbox`：上传的 HTML、SVG 即使在浏览器里被直接打开，也不会在这个网址下执行脚本、借用登录状态。谁能读、叫什么名字会变，所以 `Cache-Control: no-store`，每次都问服务端；App 自己存着下载过的文件，见[网页端](web.md#附件)。
- 跨域：这两个接口和 `GET /export`（[导出](local/backup.md#导出)）允许来源 `https://localhost`（Android App 的页面）和 `capacitor://localhost`（iOS App 的页面），方法 GET、PUT，请求头只允许 `Authorization` 和 `Content-Type`，不带 Cookie，页面读得到响应头 `Content-Disposition`（导出的文件名）；预检请求不要求登录。手机 App 的其他请求走原生 HTTP，附件的文件和导出的备份大，经原生和网页之间的桥传会出问题，见 [Android](android.md#附件)。
- `GET /attachments/{id}`：附件 `id` 现在用的文件，看得到它所属的事项或请求的人能下载，响应同上。命令行的 `download` 只知道附件的 ID，用它。
- 日志只记文件 ID、大小和结果，不记文件名。

## 插件

[安装插件](design/plugins/install.md)分两步：服务端取来包、检查，再装上。

1. `POST /plugins/check`，二选一：
   - `{file}`：从文件安装，先 `PUT /files/{id}` 上传 `plugin.zip`，同[附件](#附件)。
   - `{repo}`：从 GitHub 安装，`repo` 是 `所有者/仓库名` 或仓库的地址（`https://github.com/所有者/仓库名`），服务端下载它最新的 Release 里的 `plugin.zip`。

   服务端按 [`plugin.json`](design/plugins/package.md#插件包) 的规定检查：是 zip，没有同名的文件，不超过 1000 个文件（文件夹和 `__MACOSX` 不算），压缩包、解开后和重新打包后都不超过 20 MB，路径都在包里，根目录有合规定的 `plugin.json`，里面写到的文件都在；从 GitHub 下载的，`version` 还要同 Release 的标签（可带 `v`），不在[停用名单](design/plugins/install.md)上。合规定的重新打成一个文件都不压缩的 zip，另存为一个新文件（`application/zip`），回复 `{plugin, manifest, file, size, release?}`：插件 ID（从文件的是 `file/` 加英文名的小写字母、数字和短横线，从 GitHub 的是小写的 `所有者/仓库名`）、读出的 `plugin.json`、新文件的 ID 和大小；`release` 是从 GitHub 下载的 Release `{published_at?, notes}`，发布的时间（毫秒）和更新说明（Markdown，可为空，最多 1 万字，多的截掉）；GitHub 的 API 限制访问次数时改从网站取，没有发布时间，更新说明为空。不合的返回 400（`field` 是 `file` 或 `repo`），错误信息写哪里不对；文件不是自己的返回 404；仓库不存在或还没有发布版本返回 404；连不上 GitHub、GitHub 出错返回 502；网页端的本机模式不能从 GitHub 安装，返回 400；只读令牌返回 403。新文件还没人用，不装就按时清理；上传的原文件也一样。
2. 提交改动 [`plugin.install`](#改动)，照回复填。

服务端访问 GitHub 一律匿名，社区列表和仓库信息缓存多久见[安装和更新](design/plugins/install.md)；检查从 GitHub 安装时总是重新取最新的 Release 和停用名单。另外两个接口给“添加插件”页和详情页，网页端的本机模式没有：

- `GET /plugins/listed`：社区列表 `{plugins: [{id, name, description, author, categories, screens, added, stats?, icon?, repository?}]}`，字段见[社区列表](design/plugins/install.md)，照列表里的顺序；`stats` 是这个服务端自己统计的 `{stars, downloads, released}`（`released` 是最近 100 个 Release 里最新一个不是预发布的发布时间，毫秒），一天内数过的不再数，插件多时隔得更久，还没统计到的不给；`icon` 是最新的 Release 里图标的 SVG，`repository` 是仓库名在 GitHub 上的写法（`Oahgnoh/nexttodo-pixel-blocks`，`id` 是它的小写），同样统计到以后才有。
- `GET /plugins/repository?plugin=所有者/仓库名`：仓库在 GitHub 上的写法、星标数、主页和许可证 `{name, stars, homepage?, license?}`，GitHub 上没写的不给。

都要登录，只读令牌也行；GitHub 的错误同检查。

`POST /plugins/manifest` 读一份 `plugin.json`（请求体就是它），规定同安装时检查包里的那一份，只是不看包里的文件，什么都不存：合规定的回复读出的 `manifest`，不合的返回 400 写明原因。给[开发者模式](design/plugins/develop.md#文档模板和工具)读开发服务器上的主题用；要登录，只读令牌也行。

设备读包里的文件不用解压：每个文件原样存着，`GET /files/{id}` 下载后按本地文件头逐个取出。包也在 `files` 表里，上传的人能下载，备份和借网盘同步都同附件的文件。

## 实体

```jsonc
// 文件夹
{ "id": "…", "parent_id": null, "name": "毕业论文", "sort_key": "a0", "color": "blue", "icon": "graduation-cap", "created_at": 1730000000000, "updated_at": 1730000000000 }
// color、icon 没选时为 null，取值见 data-model.md 的 folders
// 插件的文件夹另有 "plugin": { "id": "所有者/仓库名", "access": "view", "show": ["calendar", "reminders"] }，没选 show 的不带它，见 design/plugins.md#插件的文件夹
// 事项
{ "id": "…", "number": 5, "folder_id": "…", "title": "设计问卷", "description": "…", "done_at": null, "dropped": false, "start": "2026-10-30", "start_time": "09:00",
  // done_at 是结束的时间，待办为 null；dropped 是[放弃](design.md#放弃)了，这时 done_at 是放弃的时间
  // 重复的事项[暂停](design/repeat.md#暂停)了时另有 "paused": true
  // 可做时间（原来叫开始时间，字段名沿用）的日期和几点几分：没设时 start 为 null，只有日期时没有 start_time，见 design/dates.md#可做时间。
  // start 不是时段的开始，时段的开始是 due.from；沿用旧名是为了不改已有字段的意思，旧版本的 App、插件和脚本照旧读写它
  "start_reminders": [{ "before": 30 }], "remind_at": [{ "date": "2026-11-28", "time": "15:00" }],
  // 按可做时间算的提醒，写法同 due 的 reminders（提前多久的要有 start_time），只能在有 start 时设；排法不同：按日子的在前、提前多久的在后，各自按到点的先后排，不随 start_time 变；remind_at 是指定时间的提醒，
  // 按时刻先后排、不重复，只响一次，按设备上的钟点算（同 due），服务端不检查是否已过。都可省略，没有时不写出。它们和 due（连同 due.from）或 due_after 的 reminders 加起来最多 100 个，见 design/dates.md#提醒
  "due": { "date": "2026-11-02", "time": "18:00", "reminders": [{ "days": 1, "time": "20:00" }, { "before": 60 }], "repeat": { "every": 1, "unit": "week", "from": "due" } },
  // 没有截止时间时为 null；time、reminders、repeat 可省略；reminders 是按截止时间算的提醒：{"before": 分钟} 提前多久（0 是截止时，要有 time，最多 43200），{"days": 天数, "time": "20:00"} 截止那天（0）或提前几天（最多 30）的几点，按到点的先后排、不重复，最多 100 个；旧版本写的 remind_before（提前多少分钟）读入时换成一个提前多久的提醒，不再写出；设了[时段](design/dates.md#时段)的另有 "from": { "date": "2026-11-02", "time": "17:00", "reminders": [{ "before": 15 }] }：时段的开始，早于截止，date 和 time 同截止的有没有几点（截止有 time 的它也要有，没有的它也没有），reminders 是按开始算的提醒，写法同截止的；前置完成后的截止（due_after）没有它；按周的 repeat 可以带 "days": [1, 3, 5]，在周几（1 是周一，7 是周日）；每个法定工作日是 every 1、unit week、days [1, 2, 3, 4, 5]、不按农历，再带 "legal": true，别的组合带它报错；不是的不写 legal；按中国大陆以外的[地区](design/repeat.md#其他地区)的再带 "region": "HK"（地区代码同[跟着账号的设置](#跟着账号的设置)的 `holiday_region`），中国大陆的不写，没有 legal 时带它报错；按月的 days 是几号（1–31）。每年是 every 12、unit month。repeat 可以带 "until": "2026-12-19"，重复到哪天（含这天）。from 是 due 的 repeat 可以带 "moved_from": "2026-12-15"，这一次[仅修改本次](design/repeat.md#重复)以前的日子，下一次从它往后推；from 是 done 时带它报错。按农历的按月 repeat 带 "lunar": true，这时一定有 days，是农历的几号（1–30，初一到三十），见[重复](design/repeat.md#重复)
  "due_after": { "days": 30, "time": "18:00", "reminders": [{ "before": 60 }] }, "unlocked_on": "2026-11-24",
  // 前置完成后几天内截止的才有，见下面的[前置完成后的截止](#前置完成后的截止)：due_after 同 due 去掉 date、repeat 和 from，days 是 0–365；
  // unlocked_on 是前置都完成的那天，没完成时没有这一项，这时 due 为 null
  "completions": { "count": 12, "last": "2026-11-01" },
  // 重复的事项完成过几次、最近一次的日期；没完成过时没有这一项。只随完成改变，改动里不能直接写
  "sort_key": "a1", "assignees": ["<用户 id>"],
  // 负责人，只有共享的文件夹里的事项能有
  "tags": ["早上", "出门"],
  // 标签，按加上的先后排，最多 10 个，没有时不写出，见 design/tags.md
  "created_at": …, "updated_at": …, "created_by": "<用户 id>", "updated_by": "<用户 id>", "created_via": "Claude Code", "updated_via": null }
// 附件：task_id 和 job_id 正好一个有值
{ "id": "…", "task_id": "…", "job_id": null, "name": "图片 1.png", "type": "image/png", "size": 182044, "created_at": … }
// 依赖
{ "before": "<前置 id>", "after": "<后续 id>", "created_at": … }
// AI 整理请求：从日历提交时还可能有 day、time（见 AI 整理的接口）
{ "id": "…", "folder_id": "…", "text": "…", "local_time": "2026-11-04 16:30 星期三", "state": "failed", "error": "API 密钥无效（接口返回 401：…）",
  "created_at": …, "updated_at": … }
// 共享的文件夹：共享人和成员的用户 id，viewers 是成员中只读的
{ "folder_id": "…", "owner": "<用户 id>", "members": ["<用户 id>"], "viewers": [] }
// 人：自己，和共享的文件夹里的其他人
{ "id": "…", "username": "bob", "display_name": "Bob" }
// 用户
{ "id": "…", "username": "alice", "display_name": "Alice", "is_admin": true, "local": false }  // local：本机模式的[本机用户](local.md#本机用户)，连进来的设备也拿到 true
// 邀请码
{ "code": "Kx7Pq2Lm9AbC", "created_at": …, "used_by": "friend", "used_at": … }  // used_by 是注册者的用户名
// 令牌（不含明文）
{ "id": "…", "kind": "api", "name": "Claude Code", "scope": "write", "created_at": …, "last_used_at": …, "current": false }
```

## 改动

`POST /mutations` 的请求体，也是同步协议里 `mutate` 消息的内容。一个改动包含一个或多个操作，在一个事务里全部生效或全部不生效。可选的 `today`、`time` 是发出改动的设备上的日期和时间，见[前置完成后的截止](#前置完成后的截止)；给了 `time` 就要给 `today`。可选的 `plugin` 是插件用 `nt.apply` 做的改动的[插件](design/plugins/data.md) ID，由 App 填：在改动记录里写明来源，也定下谁能改[插件的文件夹](design/plugins/folders.md)。它要是这个用户装着的插件，只有登录的会话能带，API 令牌带了返回 403。插件的文件夹里，`plugin` 不是它的改动：`view` 的同只读的成员，返回 403；`hidden` 的同不存在，返回 404。可选的 `run` 是插件给 agent 的[动作](design/plugins/agent.md)运行时做的改动的运行 ID（同步协议的 `run` 消息的 `id`），由 App 填，要和 `plugin` 一起：来源写成插件和让它运行的令牌。运行不是这个用户的、这个插件的，或者已经结束（设备回答过）的，返回 409。

```json
{ "id": "<uuidv7>", "today": "2026-11-24", "time": "23:30", "ops": [
  { "op": "task.create", "id": "<uuidv7>", "folder_id": "<id>", "title": "写初稿" },
  { "op": "dep.add", "before": "<id>", "after": "<上面新建的 id>" }
] }
```

| 操作 | 字段 | 说明 |
|---|---|---|
| `folder.create` | `id`、`name`，可选 `parent_id`、`sort_key`、`sort_by`、`color`、`icon`、`description`、`access`、`show` | 不给 `sort_key` 时排在同一层最后。带 `access`（`edit`、`view`、`hidden`）的是[插件的文件夹](design/plugins/folders.md)，只有插件能建，`plugin` 记为改动的插件，`access` 之后不能改；`show` 是里面的事项出现在哪里，`tree`、`next`、`calendar`、`reminders` 里的几个，不给是全部，要和 `access` 一起，`hidden` 的不能带；`view`、`hidden` 和 `show` 里没有 `tree` 的只能在根目录 |
| `folder.update` | `id`，可选 `name`、`parent_id`、`sort_key`、`sort_by`、`color`、`icon`、`description`、`show` | `parent_id: null` 表示移到根目录；`sort_by`、`color`、`icon`、`show` 给 `null` 表示改回默认（`sort_by` 的默认是自定义，`show` 的是全部）；`description` 给空字符串表示清除。共享的文件夹本身，可编辑的成员只能改 `description` 和 `sort_by`。`show` 只有插件能改它自己的文件夹的，有没有 `tree` 建好就不能改。插件 `view`、`hidden` 和 `show` 里没有 `tree` 的文件夹不能移动，里面的事项和文件夹不能移出去，外面的也不能移进来（[插件的文件夹](design/plugins/folders.md)） |
| `folder.delete` | `id` | 连同子文件夹、事项和相关依赖 |
| `task.create` | `id`、`title`，可选 `folder_id`、`description`、`start`、`start_time`、`start_reminders`、`remind_at`、`due` 或 `due_after`、`sort_key`、`done`、`done_at`、`assignees`、`tags` | `assignees` 是负责人的用户 ID；不给 `sort_key` 时按改的人的 `new_tasks` 排在最前或最后 |
| `task.update` | `id`，可选 `folder_id`、`title`、`description`、`start`、`start_time`、`start_reminders`、`remind_at`、`due` 或 `due_after`、`sort_key`、`done`、`done_at`、`today`、`occurrence`、`paused`、`assign`、`unassign`、`tag`、`untag` | 只带要改的字段；`tag`、`untag` 在当时的标签上加、减（已有的再加不挪位置），超过 10 个时整个改动不生效；`start: null` 清除可做时间（连同几点和按它算的提醒）；只给 `start` 时几点和提醒不变，`start_time: null` 只清除几点，按它算的提前多久的提醒一起去掉；`start_reminders`、`remind_at` 整个换掉原来的，`[]` 清除；有 `start_time` 就要有可做时间的日期；`due: null` 清除截止时间（连同时段的开始、重复和 `due_after`），给了日期就不再是前置完成后的；`due` 是整个换掉的，没带 `from` 就没有时段；`due_after: null` 清除它和它给的截止日期；`done: true/false` 完成或重新打开，放弃了的完成时改成完成，没指定 `done_at` 时结束的时间不变；`assign`、`unassign` 是要加上、去掉的负责人，两个人同时指派时都算数 |
| `task.drop` | `id` | [放弃](design.md#放弃)：结束并标为放弃，重复的事项去掉重复，不记完成；已完成的改成放弃、结束的时间不变，已经放弃的不变。连同后续一起放弃是一个改动里的几个 `task.drop` |
| `completion.update` | `task_id`、`due`、`again`、`done` | 改一条[完成记录](design/repeat.md#重复)完成的那天；找不到记录返回 404；`done` 晚于“今天”（见下）返回 400。改的是修改前最晚做完的那次（按 `done`、`due`、`again` 依次比较）、事项还在重复、下一次从完成那天算的，截止（连同时段的开始）和可做时间换成从新的日子算出的下一次；超过 `until` 则结束重复，截止改为这条记录的 `due`，时段的开始和可做时间随之平移，`done_at` 记为现在。修改后 `completions.last` 取所有记录中最大的 `done`。`done` 不能早于 `1970-01-01`，见[完成时间](design.md#完成时间)。已删除的记录返回 404 |
| `completion.delete` | `task_id`、`due`、`again` | 删除一条[完成记录](design/repeat.md#重复)：记录留着、标为 `deleted`，不再算数；事项不变，`completions` 照旧是做过几次，显示时减去删除了的（见链接）。找不到记录返回 404，已删除的不变 |
| `completion.restore` | `task_id`、`due`、`again` | 恢复删除了的完成记录；找不到记录返回 404，没删除的不变 |
| `completion.undo` | `task_id` | 撤销这个事项最近一次完成，同详情里的[“撤销上一次完成”](ui/dialogs.md)：撤销做那次完成的批次，同 `undo`。那个批次要只改了这个事项（连同它的完成记录和处理提醒的记录），按撤销的规则还是算数的最后一次，不是新建这个事项的；找不到这样的批次返回 409。改动记录里记作撤销那个批次的 `undo` |
| `task.delete` | `id` | 连同相关依赖 |
| `dep.add` | `before`、`after` | |
| `dep.remove` | `before`、`after` | |
| `attachment.add` | `id`、`name`、`type`、`size`，`task_id` 或 `job_id` | 把上传了的文件加为事项或 AI 整理请求的附件，规则见[数据模型](data-model.md#规则) |
| `attachment.update` | `id`，可选 `name`、`task_id`、`job_id`（`task_id`、`job_id` 最多给一个） | 改名，或改属另一个事项（AI 整理完成时、按原文添加时从请求改到事项），或改属一条 AI 整理请求（[AI 重新添加](ai.md#重新添加)时从事项改到请求；正在整理的不收） |
| `attachment.save` | `file`、`was`、`type`、`size`、`task_id`、`name` | 把[电脑上改过的内容](design/attachments.md#电脑上改了自动存回)（上传为 `file`）存进现在用着 `was`（打开时的文件，或上次存回成的文件）的附件，换上新的；没有附件用着它（换过内容、撤销过或删了）时，另存为事项 `task_id` 的新附件，名为 `name`，ID 用 `file`。事项删了的返回 404，只能查看的返回 403 |
| `attachment.delete` | `id` | |
| `ai_job.create`、`ai_job.retry`、`ai_job.delete` | | 提交、重试、删除 AI 整理请求，见 [AI 整理](ai.md#接口) |
| `share.add` | `folder_id`、`username`、`role?` | 共享人按用户名添加成员，`role` 见 `share.role`，不写是 `edit` |
| `share.remove` | `folder_id`、`user_id` | 共享人移除成员，或成员自己退出。最后一个成员离开时文件夹回到私人的 |
| `share.role` | `folder_id`、`user_id`、`role` | 共享人改成员的[权限](design/sharing.md)：`edit` 或 `view`。改成 `view` 时从他负责的事项上去掉他 |
| `tag.rename` | `from`、`to` | 把我能编辑的事项上的标签 `from` 改成 `to`，`to` 已有时合并；连同我的 `tag_styles`、`filters` 里的这个名字，见[标签](design/tags.md#颜色和日历标记) |
| `tag.delete` | `name` | 从我能编辑的事项上去掉这个标签，连同我的 `tag_styles` 里它的一项 |
| `prefs.set` | 要改的几项[设置](#跟着账号的设置)；`if_unset?` | 只带要改的项，`null` 回到默认；`if_unset` 为 true 时只填还没设的项（设备升级后把自己的设置写进账号）。旧版本的 App 给的 `lunar`、`holidays` 换成这个[内置插件](design/plugins.md#内置插件)的启用：`false` 是不启用，其余是所有设备；`countdown` 是 `countdown_all`，为 `true` 时倒数日插件也在所有设备上启用；带 `if_unset` 时改过启用的插件不变。给了 `theme` 没给 `plugin_theme`（不带 `if_unset`）时去掉 `plugin_theme`，即换回自带的主题。不进改动记录，不能撤销，只有和别的改动同一批改的 `root_sort_by`（如在根目录拖动事项时）随这一批撤销而退回，此后又改过的不动；冲突时以服务端（或网盘）实际执行的顺序为准，后执行的为准 |
| `plugin.enable` | `plugin`、`on` | 设插件 `plugin`（内置的或装上的，ID 见[插件](data-model.md#plugins)）在哪里启用：`all`、`phones`、`computers`、`none`，或设备 ID 的列表（至少一台，都要在[设备列表](data-model.md#devices)里，不在返回 404）。日历订阅（`ical`）、邮件和推送（`push`）由服务端运行，只能是 `all` 或 `none`。没有这个插件返回 404；在[停用名单](design/plugins/install.md)上的不能启用，返回 400。不进改动记录，不能撤销 |
| `plugin.auto_update` | `plugin`、`on` | 设从 GitHub 装的插件 `plugin` 是否每天自动换上新版本（[安装和更新](design/plugins/install.md)）：`false` 时新版本都记为等同意的，停用名单照常检查。内置插件和从文件装的返回 400，没装返回 404。换版本时不变。不进改动记录，不能撤销 |
| `plugin.scope` | `plugin`、`folders` | 设装上的插件 `plugin` 能读写哪些文件夹（[范围](design/plugins/permissions.md)）：文件夹 ID 的列表，连同子文件夹；`null` 是所有事项。只对要了 `read`、`write` 的插件有用，由各设备照着限制。内置插件返回 400，没装返回 404。换版本时不变。不进改动记录，不能撤销 |
| `plugin.install` | `plugin`、`manifest`、`file`、`size`、`on?` | 装上插件，或给装上的换一个版本：`file` 是 `POST /plugins/check` 留下的包，`plugin`、`manifest`、`size` 照它的回复填，见[插件](#插件)；插件 ID 是 GitHub 仓库的，包要是服务端从这个仓库下载的，不是的返回 400，装上时记下它的 Release。新装的按 `on` 启用，不给时按 `manifest` 适配的设备（`screens` 两种都有是 `all`，只有一种是 `phones` 或 `computers`），`one_device` 的是 `none`；换版本的不给 `on` 时启用范围不变。内置插件返回 400；包不是自己的返回 404，已被附件或别的插件用着返回 409（这个插件等同意的新版本 `pending` 的包除外，用它就是同意更新）。换了版本的，原来的包、数据、小标签和日历上的标记记为上一个版本（`previous`，见[插件](data-model.md#plugins)），更早的包没人用了，同删掉的附件的文件按时清理；同时清掉等同意的新版本、退掉的版本和停用的原因。[导入](local/backup.md#导入)的插件，装上后启用了才算同意了权限，还停着的照旧等启用时确认。不进改动记录，不能撤销 |
| `plugin.rollback` | `plugin`、`generation` | 把插件 `plugin` [退回上一个版本](design/plugins/install.md)：换回 `previous` 的包，插件的数据、小标签和日历上的标记换成更新前的（小标签只回到还看得到的事项上），数据的代换成 `generation`（客户端新生成的 ID，同现在的代返回 400），之后不再自动更新到退掉的版本。没装返回 404，没有上一个版本返回 409。不进改动记录，不能撤销 |
| `plugin.remove` | `plugin`、`keep_data?` | 删掉装上的插件和它的小标签、日历上的标记，包没人用了，按时清理；它的数据一起删掉，`keep_data` 为 `true` 时留着，重新安装后接着用。没装的只删留着的数据（`keep_data` 时什么都不做），内置插件返回 400。不进改动记录，不能撤销 |
| `plugin.set` | `plugin`、`generation`、`key`、`value` | 在装上的插件 `plugin` 的数据里把键 `key`（1 到 200 个字）设为 JSON 值 `value`，`null` 删掉这个键。`generation` 是写的时候插件的[数据的代](design/plugins/data.md)（包的 `generation`），不对的返回 409；没装返回 404；键和值合起来超过 1 MB 返回 400。不进改动记录，不能撤销 |
| `plugin.badge` | `plugin`、`generation`、`task`、`badge` | 给看得到的事项 `task` 加插件 `plugin` 的小标签 `{text, color, place?, rank?}`，`text` 1 到 8 个字、一行，`color` 是 `primary`、`error`、`warn`、`neutral`，`place` 为 `title` 时显示在事项行的标题后面，不给是同标签一起（较旧的服务端不认识 `place`，存下的小标签同标签一起），`rank` 是用户按这个插件排序时用的整数（32 位），小的在前（[筛选和排序](design/plugins/runtime.md)）；`badge` 为 `null` 时去掉。`generation` 同 `plugin.set`。事项看不到返回 404。不进改动记录，不能撤销；撤销删除事项时它的小标签不跟着回来 |
| `plugin.mark` | `plugin`、`generation`、`day`、`mark` | 在日历的 `day`（`YYYY-MM-DD`）上加插件 `plugin` 的标记 `{text, color}`，`text` 1 到 4 个字、一行，`color` 同小标签；`mark` 为 `null` 时去掉。每个插件最多 2000 天，再多的拒绝。`generation` 同 `plugin.set`。不进改动记录，不能撤销 |
| `reminder.handle` | `task`、`at`、`until?` | 记下这个用户处理了看得到的事项 `task` 上时刻为 `at`（毫秒）的提醒：有 `until`（毫秒，晚于 `at`）是稍后提醒到那时，没有是“知道了”；换掉这个用户在这个事项上原来的记录，见[处理跟着账号](design/dates.md#提醒)。事项看不到返回 404，已结束的不记（照样成功）。不进改动记录，不能撤销 |
| `device.set` | `id`、`name`、`app`、`kind`、`pin?`、`locked`、`answered?` | App 或浏览器把自己写进[设备列表](data-model.md#devices)或更新：名称、哪种 App（`browser`、`desktop`、`android`、`ios`、`harmony`）、手机还是电脑（`phone`、`computer`）、开没开隐私锁（`pin`，不给是开了；较旧的服务端不认识它，所以开着时不给）、现在锁着没有；`answered` 是它回应的[锁定请求](design.md#远程锁定和解锁)的 `at`，列表里的请求还是那一个时去掉。旧版本的 App 不给 `app` 和 `kind`，给 `desktop`（是不是桌面 App），算作网页或桌面 App、电脑。不进改动记录，不能撤销 |
| `device.alias` | `id`、`alias` | 给列表里的设备起名 `alias`，`null` 改回它自己的名称；在[已登录的设备](ui/settings.md)里给会话改名时，服务端对它登记过的设备发出；反过来，它登记时用的会话跟着改名，两处的名字一样。设备不在列表里返回 404。不进改动记录，不能撤销 |
| `device.note` | `id`、`note` | 给列表里的设备写备注 `note`（1–100 字），`null` 去掉。设备不在列表里返回 404。不进改动记录，不能撤销 |
| `device.request` | `id`、`lock`、`by`、`at` | 请另一台设备锁定（`lock` 为 true）或解锁，`by` 是请求方的名称，`at` 是点的时间（毫秒），在待发队列里等过的也是。设备不在列表里返回 404。同上 |
| `device.remove` | `id` | 从列表去掉一台设备，已经不在的什么也不做。同上 |
| `undo` | `mutation` | 撤销一个改动：按相反顺序把它的变化恢复回去，恢复时同样要通过所有规则。要改回去的东西已经不存在的跳过；要恢复的事项或文件夹原来所在的文件夹、要恢复的依赖连着的事项已经被删除时，整个撤销不生效 |

`task.update` 把有[重复](design/repeat.md#重复)的事项标为完成（`done: true`）时不记完成时间，而是按 `today`（发出改动的设备上的当天，`YYYY-MM-DD`）把截止日期顺延到下一次，`completions` 的次数加一、日期记为 `today`；这时缺了 `today` 返回 400。顺延出的下一次晚于重复的 `until` 时，这次就是最后一次：次数同样加一、日期记为 `today`，然后去掉重复、记完成时间。同一个改动里的 `due` 先生效，所以去掉重复的同时 `done: true` 就是结束重复并完成：记完成时间，不动 `completions`，也不看 `today`。别的事项只用 `today` 定下[前置完成后的截止](#前置完成后的截止)。带上 `occurrence`（要完成的那一次：`{due, completions}`，它的截止日期和那时完成过的次数）时，用操作前的事项判断是哪一次，匹配后按操作给的截止和重复完成。操作前的重复事项已经不是这一次的，这次完成不生效，改动照样成功：那一次已经在别处完成、跳过或改了日期，再完成就会把下一次也完成掉。只看日期不够：从完成那天算的提前完成了，下一次可能还是同一天截止。App 和网页上勾选完成（包括批量完成）、手机的通知、提醒卡片和小组件上的“完成”都给重复的事项带着它：列表可能过时，几台设备也可能离线时各自完成了同一次；结束重复并完成不带；不重复的事项不看 `occurrence`。[放弃](design.md#放弃)了的事项不再有下一次，带 `occurrence` 的完成对它不生效，不带的把它改成完成。已结束（完成或放弃）的事项不能有重复，截止日期不能晚于重复的 `until`，新建或修改出这样的事项返回 400。

`paused: true/false` [暂停](design/repeat.md#暂停)或恢复重复的事项，只改这个标记；恢复时从今天接着算的截止（连同时段的开始）和可做时间由客户端算好，在同一个操作里用 `due`、`start` 给出。同一个操作里先改截止，再看 `paused`，最后看 `done`：暂停没有重复或已结束的事项返回 400；改完以后没有重复了的（清除了截止、去掉了重复、做完了最后一次、放弃），暂停一起去掉。暂停中的事项，带 `occurrence` 的完成不生效，同那一次已经过时；不带的返回 400。

`done_at` 是[完成时间](design.md#完成时间)（毫秒）：和 `done: true` 一起给时代替收到时的时间；单独给时改已结束的事项的完成（放弃）时间。不能与 `done: false` 一起给；新建时必须给 `done: true`。早于 `1970-01-01`（小于 0）、晚于服务端当前时间、不满足上述条件或给重复中的事项时返回 400（`field` 是 `done_at`）。重复的事项补记哪天的完成，`today` 给那天。

### 前置完成后的截止

事项可以用 `due_after` 代替 `due`：前置都完成后几天内截止（[设计](design/dates.md#前置完成后的截止)）。`due` 由服务端算出，改动里不能同时给两个，同时给返回 400（`field` 是 `due_after`）：

- 每个改动的操作都生效以后，服务端看这个改动涉及的有 `due_after` 的事项：新建或改了 `due_after`、`start` 的，前置完成、重新打开或删除的，连上或去掉前置的。前置都不挡着它（同[状态](design.md#派生状态)，重复的前置这一次没开始也算）、又还没定下的，`unlocked_on` 记为这个改动的“今天”；定下了、而这个改动让某个前置变成挡着它的（重新打开、连上没完成的，包括撤销时恢复的连线），去掉 `unlocked_on`；做过的重复前置（有 `completions`）不算，它挡着只是又到了它的一次。别的时候不动，重复的前置到了下一次不去掉。
- 定下以后 `due` 是 `unlocked_on` 和 `start` 里晚的那天加 `days`，几点和提醒照 `due_after`；没定下时 `due` 为 `null`。这些变化是同一个改动的效果，一起撤销。
- “今天”依次看：改动的 `today`；改动里 `task.update` 带的 `today`（网页和 App 上勾选完成都带着它，离线时完成、联网后补发的也按完成那天算）；都没有时按 UTC。网页和 App 只在这台设备上有 `due_after` 的事项、或这个改动设了它时才带 `today`、`time`，免得不认它们的旧服务端拒收所有改动。
- `days` 是 0 的，可做时间和 `due_after` 都有几点时，可做时间的几点不能晚于截止的，否则返回 400。不能设重复和时段：要设就给 `due`。

成功返回 `{seq, effects}`。同一个 `id` 再次提交时直接返回第一次的结果，不会重复生效；超过保留期的只返回 `seq`，`effects` 为空。

## 变化

`effects` 是一个改动实际产生的实体变化，按发生顺序排列：

```json
[ { "kind": "task", "before": null, "after": { …新事项… } },
  { "kind": "dependency", "before": null, "after": { "before": "…", "after": "…", "created_at": … } } ]
```

`kind` 是 `folder`、`task`、`dependency`、`completion`、`attachment`、`ai_job`、`share`、`person`、`prefs`（这个用户[跟着账号的设置](ui/settings.md#跟着账号的设置)，只有修改）、`plugin`（这个用户的一个插件在哪里启用 `{id, on, package?, scope?}`，`package` 是装上的插件的包，`scope` 是它能读写的文件夹，同[插件](data-model.md#plugins)；只有这个用户收到）、`plugin_data`（插件存的一个键 `{plugin, key, value}`；只有这个用户收到）、`plugin_badge`（插件在一个事项上的小标签 `{plugin, task, text, color, place?}`，事项删掉时随之删除；只有加它的用户收到）、`plugin_mark`（插件在日历上一天的标记 `{plugin, day, text, color}`；只有加它的用户收到）、`reminder_handle`（这个用户在一个事项上处理提醒的记录 `{task, at, until?}`，事项完成或删掉时随之删除；只有这个用户收到）或 `device`（这个用户的一个 App 或浏览器 `{id, name, app, kind, pin, alias?, note?, locked, request?}`，字段见[设备](data-model.md#devices)，`alias` 是用户起的名字，显示时用它，`note` 是用户写的备注；只有网页和桌面 App 能[远程锁定](design.md#远程锁定和解锁)）。`before` 为空表示新建，`after` 为空表示删除，都不为空表示修改。`completion` 是重复事项的一条[完成记录](design/repeat.md#重复) `{task_id, due, done, again, deleted?}`，`again` 是同一次（同一个 `due`）在这一回以前完成过几回，通常是 0；`deleted` 为 `true` 是删除了的记录，不再算数、不显示，没删除的不写；和 `dependency` 一样只有新建和删除，由完成重复的事项、删除事项和撤销带来；`completion.update`、`completion.delete`、`completion.restore` 先删除原记录，再添加同一 `(task_id, due, again)` 的新记录。客户端按顺序应用 `after` 就能得到最新状态。`share` 是一个文件夹的共享人和成员，有了成员是新建，最后一个成员离开是删除；`person` 是这个用户的数据里新出现的人（新建：加入了共享的文件夹，或者添加、修改过一个刚看得到的事项）或改了显示名、用户名的人（修改）。

每个人收到的是自己看得到的那部分：事项移出共享的文件夹，留下的成员收到的是它被删除，移进来时是新建，它的附件、依赖也一样。`/changes` 和同步推送里的每条记录是 `{seq, id, user, actor, plugin, effects, created_at}`，`id` 是改动 ID，`user` 是提交改动的用户 ID，`actor` 是 API 令牌名（会话为空，AI 整理是“AI 整理”，每天[检查插件的更新](design/plugins/install.md)是“自动更新”），`plugin` 是做这个改动的插件 ID，不是插件做的为空。`hidden` 是 `effects` 里插件 `hidden` 的[文件夹](design/plugins/folders.md)里那些变化的位置，没有就不带：App 照样用它们更新本机的副本给插件用，只是不提示。

## 错误

非 2xx 响应的格式是 `{code, message, details?}`，`message` 是给用户看的说明，按[账号的语言](design/languages.md#用哪种)写：账号设了语言用它；跟随系统的用请求头 `Accept-Language` 里的第一种（没有它的译文用英文），请求没带的用最近一次连上的设备的语言。登录前只看请求头，没带时是中文。

| 状态 | code | 情况 |
|---|---|---|
| 400 | `invalid` | 字段格式、长度不对，`details.field` 指出哪一项；改动里的操作只定位到第几个，如 `ops[2]` |
| 401 | `unauthenticated` | 没有令牌、令牌无效，或用户名密码不对 |
| 403 | `forbidden` | 只读令牌提交改动或上传文件，非管理员管理邀请码、升级服务端、改服务器的设置，成员改名、移动、删除共享的文件夹或管理成员，或撤销看不全的改动 |
| 404 | `not_found` | 引用的实体不存在或当前用户看不到 |
| 409 | `cycle` | 依赖会成环，`details.path` 是环上的事项 ID，首尾相同 |
| 409 | `folder_cycle` | 文件夹移到了自己的子孙下面 |
| 404 | `file_missing` | 加附件时服务器上没有这个文件：还没上传，或者上传后一直没加为附件、已被清理。客户端重新上传后再发 |
| 409 | `conflict` | 用户名已被占用、邀请码已用过、依赖已存在、同一层已有同名文件夹、附件 ID 已被别人用过 |
| 409 | `setup_needed` | 登录时服务器还没有任何账号，要先[创建管理员](deploy.md#第一个管理员) |
| 409 | `pairing_needed` | 登录时连的是一台[让其他设备连接](local/lan.md)的电脑，要用配对码 |
| 409 | `has_data` | 开启借网盘同步时，网盘的这个文件夹里已有数据 |
| 409 | `files_not_here` | 停止借网盘同步时，在用的附件有文件还没能从网盘下载下来 |
| 413 | `too_large` | 上传的文件超过 20 MB |
| 429 | `too_many` | 发[邮件提醒](design/push.md#邮箱)的验证码太频繁：1 分钟内发过，或 24 小时内发满 10 次 |
| 502 | `upstream` | 外部的服务出错：取 AI 整理的模型列表时模型接口出错，发验证码或测试邮件时发信服务器出错 |
| 410 | `resync` | `since` 早于保留期，或者服务端恢复过快照，需要重新下载 `/snapshot` |
| 503 | `unavailable` | 本机模式借网盘同步时连不上网盘：改动还没发出，没有生效，见[排定先后](local/drive.md#排定先后)；开启时连不上网盘 |
| 503 | `outcome_unknown` | 本机模式借网盘同步时，改动已经发出，网盘没有及时回应，可能已经生效；`details.mutation_id` 是改动 ID，用它原样重发不会重复生效，见[重试](agent.md#重试)；保存 AI 整理的说明没有改动 ID，再保存一次即可 |

## 同步协议

`GET /sync` 升级为 WebSocket，消息都是 JSON。网页不能给 WebSocket 加请求头，界面的语言写在查询参数里：`/sync?language=en`。消息是小的增量，不压缩；完整数据走 `/snapshot`。客户端的用法见[网页端](web.md#同步)。

| 方向 | 消息 | 说明 |
|---|---|---|
| 客户端 → 服务端 | `{type: "hello", token?, since, user}` | 连接后 10 秒内必须发的第一条。网页靠 Cookie 认证可以不带 `token`；App 的 WebView 不能给 WebSocket 加请求头，所以带在这里。`user` 是本地副本所属的用户 ID：登录的已经是别人（比如在另一个标签页换了账号）时，连接以 `unauthenticated` 失败，这份副本不会收到别人的数据，也不会把改动提交到别人名下 |
| 服务端 → 客户端 | `{type: "changes", seq, changes, prefs?, devices?, plugins?}` | 收到 `hello` 后先补发 `since` 之后的变化（没有也发一条空的，表示已经同步到最新），之后每有新改动就推送，包括本连接自己提交的。`seq` 是这批之后的最新序号，每条变化的格式同 `/changes`。补发的这一条还带 `prefs`、`devices` 和 `plugins`，是到 `seq` 为止的[跟着账号的设置](#跟着账号的设置)、设备的列表和内置插件的启用：服务端还不能存它们时下载的副本里没有，升级时迁移出来的也不在改动里，连上就有了 |
| 服务端 → 客户端 | `{type: "resync"}` | `since` 超出保留期或服务端恢复过快照，客户端重新下载 `/snapshot` |
| 客户端 → 服务端 | `{type: "mutate", mutation}` | 提交改动，格式同 `POST /mutations` |
| 服务端 → 客户端 | `{type: "ack", id, seq}` | 改动已生效，`seq` 是它的序号（重复提交时是第一次生效时的序号） |
| 服务端 → 客户端 | `{type: "reject", id, code, message, details?}` | 改动本身不成立（格式不对、冲突、事项不存在、只读令牌等），客户端撤回它的本地效果，不再重发。`file_missing` 例外：附件的文件不在服务器上，客户端重新上传后再发同一个改动，见[网页端](web.md#附件) |
| 客户端 → 服务端 | `{type: "runs", plugins}` | 这台设备现在能运行哪些插件给 agent 的[动作](design/plugins/agent.md)：插件启用着、后台载入了、没锁定的，它们的 ID；有了才发，变了再发，不发等于没有。只有登录的会话能发 |
| 服务端 → 客户端 | `{type: "run", id, plugin, action, args, agent}` | 运行插件 `plugin` 的动作 `action`，参数 `args`；`id` 是这次运行的 ID；经 API 令牌运行的带 `agent`，是令牌名。只发给说过能运行这个插件的连接 |
| 客户端 → 服务端 | `{type: "ran", id, result}` 或 `{type: "ran", id, error: {code, message}}` | 动作的结果，或它抛出的错误；`result` 最多 100 KB。在这次运行做的改动之后发：回答以后，运行就结束了 |
| 服务端 → 客户端 | `{type: "error", code, message}` | 认证失败、消息无法识别或服务端出错（`internal`），随后服务端关闭连接。提交改动时会话已失效或服务端出错，也是这样而不是 `reject`：错不在改动，客户端留着它，重新登录或重连后再发 |

- 每次 `mutate` 和每次推送前都重新检查令牌：令牌删除、会话退出或改密码登出其他设备后，已有的连接马上收到 `unauthenticated` 错误并关闭，不再收到数据；只读令牌的提交被拒绝。
- Cookie 只在页面是这个服务端的时候有效，以免同一站点下的其他页面借用 Cookie 建立连接：请求的 `Origin` 和这个会话登录时页面的 `Origin`（[tokens](data-model.md#tokens) 的 `origin`）完全一样，或 `Origin` 里的主机和端口与 `Host`、`X-Forwarded-Host` 之一一致（不区分大小写）。前一条不看反向代理传过来的 `Host`，代理换掉或丢了端口也认得出；`origin` 为空的会话（升级前登录的）只能靠后一条，代理要把用户访问的地址作为 `Host` 或 `X-Forwarded-Host` 传过来。浏览器总会带 `Origin`；没有 `Origin` 的连接不认 Cookie，App 用 `hello` 里的 `token`。不认时服务端记一条警告日志，写着 `Origin`、`Host` 和 `X-Forwarded-Host`。
- 服务端每 30 秒发一次 ping，反向代理不会因为空闲断开连接；75 秒内没有收到客户端的任何消息（包括 pong）就关闭连接。
