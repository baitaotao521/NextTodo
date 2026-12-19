# 权限

| 权限 | 能做什么 | 安装时写 |
|---|---|---|
| 无需权限 | 自己的界面、数据、[文件夹](folders.md)、小标签和主题 | |
| `read` | `nt.data()`，事项的事件 | 读取事项、文件夹和共享 |
| `write` | `nt.apply` 里的 `folder.*`、`task.*`、`completion.*`、`dep.*`、`tag.*`，含 `read` | 修改事项和文件夹 |
| `network` | 连 `network` 写明的网站 | 连接 api.example.com、…（`*` 写“连接任意网站”），下面是作者写的 `network_reason` |
| `notify` | `nt.notify` | 发送通知 |
| `undo` | `nt.undo` | 撤销改动 |
| `attach` | `nt.files.attach`，`nt.apply` 里的 `attachment.update`、`attachment.delete` | 添加和删除附件 |
| `settings` | `nt.apply` 里的 `prefs.set` | 修改设置 |
| `share` | `nt.apply` 里的 `share.add`、`share.remove`、`share.role` | 管理共享：把文件夹共享给别人、移除成员 |
| `ai` | `nt.ai`；`nt.apply` 里的 `ai_job.create`、`ai_job.retry`、`ai_job.delete`，以及把附件交给请求的 `attachment.update`（带 `job_id`，同时要 `attach`） | 使用 AI：插件交给它的内容（可能包括事项）会发给你设置的 AI 服务，按你的服务商计费 |
| `clipboard` | `nt.device.paste` | 读取剪贴板里的文字 |
| `backup` | `nt.backup` | 读取完整的备份：所有事项、附件、设置和其他插件的数据 |
| `location` | `nt.device.location` | 获取大致位置 |

- 安装时还列出：在后台运行，加了哪些页面、视图、面板、菜单项和主题，适配的设备。
- `undo`、`attach`、`settings`、`share`、`ai`、`clipboard` 从接口 1.2 起，`backup`、`location` 从 1.3 起（`backup` 比 `read` 多：备份里还有别的插件的数据，其中可能有它们存的令牌）；同一个改动里有几种的，要的权限都要有。只有 `write` 的那几种操作在插件自己的文件夹里不要权限，附件、设置、共享和 AI 整理的在哪里都要。AI 整理的操作（`ai_job.*` 和带 `job_id` 的 `attachment.update`）还要 `write`：AI 整理会读、改事项，只用 `nt.ai` 的不用；`undo` 的也是：撤销会改事项，批次从改动记录里找；`share` 的要 `read` 或 `write`：管理共享要看到文件夹和成员。`ai_job.*` 还要这台设备上开着 AI 整理，没开的报 `forbidden`。`attachment.update` 把附件移到别的事项的，要读得到这个附件。`share.*` 同界面里的共享一样要联网，单独提交，不和别的操作放在一起：直接交给服务端，等它存下才返回，离线时报错；这台设备上的副本随后同步更新，还没同步上去的改动服务端还不知道，比如共享刚建的文件夹报 `not_found`。别的操作插件一概不能提交：设备和插件的，`attachment.add`（用 `nt.files.attach`）和 `undo`（用 `nt.undo`）。主体先按上表检查，再按服务端读改动的同一份格式（由 Rust 类型生成的 JSON Schema）检查每个操作，标题、名称、描述、标签、日期和时间同输入框里一样查，不对的写明是第几个操作的哪一项，然后交给改动管线。`plugin.set` 只经 `nt.storage` 写插件自己的数据，插件 ID 和改动的来源由主体填。
- 共享的文件夹照常按成员的权限检查，`write` 不多给权限：只读的文件夹，插件也改不了。
- 范围：要了 `read` 或 `write` 的，安装确认和详情页里选它能碰的事项：所有事项（默认），或选定的文件夹。选了文件夹的，插件只碰这些文件夹（连同子文件夹）和它自己的文件夹里的：
  - `nt.data()`、`data` 事件、`nt.files.read` 只有这些，上级文件夹读不到的，`parent_id` 写成 `null`；选择面板只列这些；它的面板、菜单项和文件夹视图只出现在这些事项和文件夹上；小标签只能加在这些事项上。
  - `nt.apply`、`nt.files.attach` 只能改这些，别处只跟着变它的改动带来的：等它的事项完成的事项变得可做；删掉的事项，移进或移出共享文件夹的事项和文件夹，它们和别处事项的依赖随之去掉。`completion.undo` 不能用，因为那次完成可能连带改了别处，没有 `write` 的也是；`completion.delete` 只删完成记录，事项的状态和截止不变；全局的 `tag.*` 不能用，要改标签用 `task.update` 逐个事项改。附件的操作只对这些事项上的附件；`share.*` 不能用，因为共享直接交给服务端，按服务端那时的文件夹算，同这台设备上的范围可能对不上；`ai_job.*` 也不能用，因为 AI 整理会把事项加到、移到它选的文件夹里；`prefs.set` 不在哪个文件夹里，照常能用。
  - 改动记录、撤销和别的插件公开的数据（`nt.history`、`nt.undo`、`nt.plugins`）读得到范围以外的，报 `forbidden`。`task.*` 和 `changed` 事件也收不到：它们说的是过去的改动，当时在不在范围里、范围是哪些，同现在分不清；按 `data` 事件重读 `nt.data()`。依赖成环的错误不写它读不到的事项的标题，没有 `read` 的也是。
  - 范围同同意了的权限记在插件的记录上，各设备一样，用 `plugin.scope` 改，不进改动记录，导入备份时换成新的文件夹 ID；删掉的文件夹留着不碍事，一个都不剩时只有插件自己的文件夹。同别的权限一样由各设备执行：还没更新的设备不认得范围，更新前照旧运行插件。改了范围，插件开着的界面和后台同换了版本一样重新加载，旧的那份不再收到回复和事件。
- 没给的权限，对应的接口直接报错。更新后能力多了（多要了权限、`network` 多了网站、第一次有了后台），先在“插件”里问，同意后才用新版本；只多了页面、视图、菜单项、主题这类看得见的，直接换上。
- 要了 `read`（或 `write`、`backup`）、没要 `network` 的，安装时还写：“NextTodo 将拦截插件的网络连接，但无法完全保证其读取的内容不被传出。请仅安装可信作者的插件。”要了 `read` 和 `network` 的写：“插件读取的事项可能被发送到上述网站。请仅安装可信作者的插件。”，要了 `backup` 和 `network` 的写“插件读取的备份可能被发送到上述网站。请仅安装可信作者的插件。”
