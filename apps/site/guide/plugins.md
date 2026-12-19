# 开发插件

插件给 NextTodo 加页面、文件夹视图、面板、菜单项、事项的小标签、设置页、后台和主题，在网页和各端 App 里运行。插件是网页代码：每个页面运行在一个沙箱 iframe 里，只能通过全局的 `nt` 读写数据、调用 NextTodo 的界面。

一个插件是一个公开的 GitHub 仓库，每个版本是一个 Release，附件 `plugin.zip` 中是 `plugin.json` 和它用到的页面、图标、截图和介绍。用户在“添加插件”中填写仓库地址即可安装，此后每天自动更新，见[使用插件](./using-plugins)。

## 用 AI 写插件

不会写代码也能做插件，用能改电脑上文件的 AI 工具，如 Claude Code、Codex：

1. 把这一页的网址交给它，说清想要什么，比如“做一个记录每天喝水的面板”。写插件要知道的都在这一页，完整的类型在 `@nexttodo/plugin` 里。
2. 让它打包（`npm run build`），在“设置 → 插件 → 添加插件 → 从文件安装”里选打出的 `dist/plugin.zip` 试用。
3. 让它运行 `npm run dev` 并一直开着，再打开[开发者模式](#dev-mode)。之后不满意就告诉它哪里要改，它改完几秒内 NextTodo 里就换上了，不用每次打包、安装。手机上没有开发者模式，每次改完都要打包、安装。
4. 想分享给别人，让它按[发布](#发布)发到 GitHub，再给社区插件列表提 PR，即请列表的仓库收下你加的一项。收下后，别人在“添加插件”里就能找到。

模板里的 `AGENTS.md` 会让它先读这一页；电脑上装着 NextTodo 命令行的，还会让它运行一次 `nexttodo skill install`，装上写插件的 skill，以后的会话也知道这些在哪。命令行的安装见[接入 agent](./agent)。

## 五分钟上手

须安装 Node.js 22.12 或更新的版本。还没有 NextTodo 时，安装桌面 App 并选择“在本机使用”即可开发。

1. 打开模板 [nexttodo-plugin-template](https://github.com/JunieXD/nexttodo-plugin-template)，点“Use this template”建自己的仓库，克隆下来。它本身就是一个插件“今天截止”。
2. `npm install`，再 `npm run build`，打出 `dist/plugin.zip`。
3. 在 NextTodo 的“设置 → 插件 → 添加插件 → 从文件安装”里选它，左栏多了“今天截止”（手机上是底部栏“设置”前面的一项）。
4. 打开[开发者模式](#dev-mode)，改了代码几秒内就重新加载，不用再打包安装。

番茄钟 [nexttodo-pomodoro](https://github.com/JunieXD/nexttodo-pomodoro) 和习惯打卡 [nexttodo-habits](https://github.com/JunieXD/nexttodo-habits) 是两个完整的例子：番茄钟用到了面板、菜单项、设置页、小标签和通知，习惯打卡用到了面板、插件的 `hidden` 文件夹、完成记录和给 agent 的动作。

## 开发者模式 {#dev-mode}

不用每次改完都打包、安装：开发者模式让 NextTodo 直接从你电脑上的插件文件夹取页面，改了文件几秒内就重新加载。只在网页版和桌面 App 上有。

1. 先照上面打包，从文件安装一次。开发者模式只换从文件安装的插件，按 `plugin.json` 的英文名找；从 GitHub 安装的同名插件不换。
2. 在插件的文件夹里运行 `npm run dev`，开着别关。它会一直运行，改了文件就重新打包；关了终端，预览就停了。让 AI 工具运行时，请它放在后台一直开着。
3. 在 NextTodo 的“设置 → 插件”最下面打开“开发者模式”，看开关下面的状态：

| 状态 | 怎么办 |
|---|---|
| 正在预览“今天截止”，修改文件后将自动重新加载 | 好了，去改代码 |
| 无法连接开发服务器 | `npm run dev` 没在运行，或者地址不对：它启动时打出的地址要和“开发服务器”一行的一样，默认 `http://127.0.0.1:5174`。端口被占用时用 `npm run dev -- --port 5175`，再把地址改成这个端口 |
| 未从文件安装“今天截止” | 还没从文件安装，或者装的是从 GitHub 来的：`npm run build` 后从文件安装 |
| 主题未通过检查，仍使用已安装的版本 | 按后面写的原因改主题 |

预览的是页面、视图、面板、对话框、后台和主题，只在这台设备上，关了开发者模式或停了 `npm run dev` 就回到装着的那一版。改了 `plugin.json` 里别的（名字、权限、网站、加了页面或扩展点）要重新 `npm run build`、从文件安装。`npm run dev` 只让这台电脑上的程序连，NextTodo 要开在同一台电脑上：桌面 App，或者在这台电脑的浏览器里打开的网页版。手机上没有开发者模式，每次改完都要打包、从文件安装。

## plugin.json

在 VS Code 里打开时有字段的提示和校验（Schema 在 `@nexttodo/plugin` 里）。

| 字段 | 说明 |
|---|---|
| `name`、`description` | 名字和一句话介绍，写中文和英文：`{"zh": "番茄钟", "en": "Pomodoro"}`。详细的介绍写在 `README.md`（英文写在 `README.en.md`），显示在安装的确认框和插件的详情页。一开始只显示前 4 行，开头先写清插件做什么；开头的一级标题和其他语言 README 的链接不显示 |
| `author` | `{name, url}`，`url` 可以不写 |
| `version` | 语义化版本，和 Release 的标签一致 |
| `api` | 要的接口版本，如 `"1.2"`：要 1.2 及以后的 1.x。插件的文件夹、给 agent 的动作和 `nt.context.plugin` 从 1.1 起，下面写着“1.2 起”“1.3 起”的从那一版起。写用到的最新的那一版：NextTodo 比它旧的设备装不了、也不运行这个插件，服务器比它旧的不让装 |
| `categories` | 1 到 3 个分类：`view` `focus` `habit` `stats` `reminder` `integration` `theme` `tool`，接口 1.4 起还有 `entertainment`（娱乐，游戏这类）和 `other`（哪一类都不是的） |
| `icon`、`screenshots` | 图标（SVG 线条图标，只取形状，按界面的文字颜色显示）和最多 5 张截图（PNG 或 JPEG） |
| `screens` | 适配了哪种设备：`phone` 是手机和平板，`computer` 是电脑，只写试过的 |
| `one_device` | `true` 时只应在一台设备上启用，比如往别的服务同步的后台 |
| `permissions` | 要的权限，见[权限](#权限) |
| `network`、`network_reason` | 要连的网站（`["api.example.com", "*.example.org"]`，`["*"]` 是任意网站）和写给用户看的原因 |
| `pages`、`views`、`panels`、`menus`、`dialogs`、`settings`、`background` | 各扩展点的页面，见下面 |
| `themes` | 主题，见[主题](#主题) |
| `badges` | 小标签用来筛选、排序：`{filter, sort}`，`filter: true` 时“接下来”、日历和回顾的筛选里多一组，列出它的小标签；`sort` 是文件夹排序菜单里这一项的名字（`{"zh": "按象限", "en": "By quadrant"}`），选了在这台设备上按小标签的 `rank` 排（接口 1.2 起） |
| `agent` | 写给 agent 的说明和动作，见[给 agent 用](#给-agent-用) |

从 GitHub 安装的插件 ID 是 `所有者/仓库名`，从文件安装的是 `file/` 加英文名改写成的小写字母、数字和短横线（英文名 `API test` 是 `file/api-test`）。插件里用 `nt.context.plugin`，不自己拼。

## 扩展点

每个扩展点指向一个 HTML 文件。插件的界面只在显示时加载，后台随 NextTodo 打开时加载。

<img src="../../../docs/images/guide-plugin-places.webp" width="560" alt="“接下来”上方是番茄钟和习惯打卡的面板，事项的行上有番茄数的小标签，底部栏的“插件”里是插件的页面；事项详情右上角的“…”里有菜单项“开始专注”">

| 扩展点 | 写法 | 在哪 |
|---|---|---|
| 页面 | `pages: [{id, title, icon, file}]` | 电脑左栏，手机底部栏“设置”前面的一项 |
| 文件夹视图 | `views: [{id, title, icon, file}]` | 文件夹页“列表、关系图”的切换里，`nt.context.folder` 是这个文件夹 |
| 面板 | `panels: [{id, at, file}]`，`at` 是 `detail`、`next` 或 `tray`（1.2 起） | 事项详情里描述下面，“接下来”的列表上面，或桌面 App 菜单栏小窗里列表上面（“接下来”、日程和日历三个视图都有，小窗弹出时才加载） |
| 菜单项 | `menus: [{id, on, title, file}]`，`on` 是 `task` 或 `folder` | 事项、文件夹的菜单里，点了打开插件的对话框 |
| 对话框 | `dialogs: [{id, file}]`（1.2 起） | 插件用 `nt.ui.dialog` 打开，盖住整个窗口，同 NextTodo 的对话框（手机上是底部面板）；表单这类放进来，不放在页面的一半里 |
| 小标签 | `nt.badges.set(事项 ID, {text, color, place?})` | 事项的行上和详情里，最多 8 个字，由 NextTodo 画 |
| 日历上的标记 | `nt.marks.set(日子, {text, color})` | 日历里这一天的日期下面，最多 4 个字，由 NextTodo 画（接口 1.2 起） |
| 设置页 | `settings: "settings.html"` | 设置“插件”里这个插件的详情页，和它的页面标题旁的“设置” |
| 后台 | `background: "background.html"` | 不显示，NextTodo 开着时运行，每台设备上同时只在一个页面里（经 HTTP 打开的网页上每个标签页各运行一份）；手机上 App 退到后台时暂停 |

面板的高度跟着内容，最高半屏。对话框的标题栏和关闭按钮是 NextTodo 的。

## 接口

页面里有全局的 `nt`，完整的类型和说明在 `@nexttodo/plugin` 里（`types/plugins/api.d.ts`），编辑器里有提示。调用失败时抛出带 `code` 的错误：`forbidden`（没有权限）、`invalid`、`not_found`、`conflict`、`too_fast`、`unsupported`（这台设备做不到）、`failed`。

| 接口 | 做什么 |
|---|---|
| `nt.context` | 插件自己的 ID（`plugin`）、在哪个位置、哪个事项或文件夹、当前用户、界面语言（`zh`、`en`）、主题和深浅色、布局（`narrow`、`wide`）、这台设备能做什么（`can.notify`，1.2 起还有 `can.notifyActions`、`can.notifyWindow`、`can.paste`、`can.share`、`can.vibrate`、`can.keepAwake`，1.3 起还有 `can.location`），对话框里打开时给的参数（`args`，1.2 起）；变了时收到 `context` 事件 |
| `nt.data()` | 这台设备上的数据：事项（带“可做”“等待中”这些状态）、文件夹、依赖、完成记录（删除了的也在，带 `deleted: true`，不算数；事项的 `completions` 是做过几次，含删除了记录的那几次）、共享和成员，1.2 起还有附件 `attachments`（不含内容，用 `nt.files.read` 读），有 `read` 的还有账号的设置 `prefs`、插件 `plugins`（内置的和装上的，`{id, name, version?, on}`，`on` 是在这台设备上启用没有）和 AI 整理的请求 `ai_jobs`；要 `read`，插件[自己的文件夹](#插件的文件夹)不要；用户选了[范围](#权限)的，只有那些文件夹里的 |
| `nt.on(事件, 函数)` | 监听[事件](#事件)，返回取消监听的函数 |
| `nt.apply(ops)` | 提交一组改动，同 API 的[改动](https://github.com/JunieXD/NextTodo/blob/main/docs/api.md#改动)：事项、文件夹、依赖、标签和完成记录（`task.*`、`folder.*`、`dep.*`、`tag.*`、`completion.*`：完成记录可以改日子、删除和恢复，`completion.undo` 撤销最近一次完成，要 `write`、没选范围），一起生效，算一步撤销；要 `write`，只改自己的文件夹的不要。1.2 起还能改附件（`attachment.update`、`attachment.delete`，要 `attach`）、账号的设置（`prefs.set`，要 `settings`）、共享（`share.*`，要 `share`）和 AI 整理的请求（`ai_job.*`，要 `ai` 和 `write`，还要这台设备上开着 AI 整理），在自己的文件夹里也要这些权限；`share.*` 要单独提交，直接交给服务端，要联网，等服务端存下才返回，这台设备上的数据随后同步过来，还没同步上去的改动服务端还不知道（比如刚建的文件夹） |
| `nt.id()` | 新建事项、文件夹用的 ID（UUIDv7，服务端只收这种），别用 `crypto.randomUUID()` |
| `nt.storage` | 插件自己的数据：`get`、`set`、`remove`、`keys`，值是 JSON（不能是 `null`，删除用 `remove`），最多 1 MB，同步到用户的各台设备 |
| `nt.badges` | `set(事项 ID, {text, color, place?, rank?})` 加小标签，`color` 是 `primary`、`error`、`warn`、`neutral`；`place: "title"` 放在事项行的标题后面，标题长时先省略标题（接口 1.2 起），不给是同标签一起；`rank` 是用户按它排序时用的整数（32 位，可以是负数），小的在前，也决定它在筛选里的先后（接口 1.2 起）；`null` 去掉；`set({事项 ID: 标签或 null, …})` 一次给多个事项；`list()` 列出加过的 |
| `nt.marks` | `set(日子, {text, color})` 在日历的这一天上加标记，日子是 `YYYY-MM-DD`，`color` 同小标签；`null` 去掉；`set({日子: 标记或 null, …})` 一次给多天，最多 1000 天；`list(从, 到)` 列出这几天加过的。每个插件最多 2000 天；一天有标签的日历标记或几个插件的标记时只写一个，标签的在前，再按插件装上的先后（接口 1.2 起） |
| `nt.notify` | `schedule({id, at, title, body, actions, card, window})` 在这台设备上到点发通知，`cancel(id)` 取消，`list()` 还排着的（接口 1.2 起）；要 `notify`，见[通知](#通知) |
| `nt.ui` | `open(ID)` 打开事项或文件夹，`toast` 提示条，`confirm` 确认框，`pickTask`、`pickFolder`、`pickDate` 选择面板，`pickLook` 同文件夹的颜色和图标对话框（1.2 起），`choose` 挂在元素下面的下拉菜单，`openUrl` 先请用户确认再用浏览器打开，`close` 关掉自己的对话框（在 `dialog` 打开的对话框里 `close(结果)` 交回结果），`onBack` 登记一层[返回](#返回)（1.2 起），`dialog(ID, {title, args})` 打开自己的对话框，关掉时得到交回的结果，点外面或返回关掉的是 `null`，参数和结果都是 JSON，各最多 100 KB（1.2 起），`pickTime({at, value, optional})` NextTodo 的时间选择，得到 `HH:MM`，没有 `value` 时从接下来的整 5 分钟开始，`optional` 时能选“不设时间”得到空字符串，还是开始的 `value` 得到 `null`（1.2 起）。选择面板、菜单、`pickTime` 和 `dialog` 每个页面同时只开一个，开着时再要的直接得到 `null` |
| `nt.actions` | `handle(动作 ID, 函数)` 在后台实现给 agent 的动作，见[给 agent 用](#给-agent-用) |
| `nt.format` | 按 NextTodo 的写法写日期和截止：`date("2026-11-27")` 是“11月27日”，`due(截止, true)` 是“还剩 5 天”，1.4 起截止带时段的写成“12月21日 14:00–15:00”；`markdown(文字)` 按事项描述的写法转成 HTML |
| `nt.dates` | NextTodo 自己的日期计算，同列表和日历，不要权限：`next(重复, 截止, 今天)` 这天完成后的下一次截止，没有了是 `null`；`times(截止, 从, 到)` 两天之间（含）每一次截止的日子，同日历；`day(日子)` 这天的农历、节日、节气和放假补班（`holiday` 是 `off` 或 `work`），按设置里放假补班的地区。1.2 起 |
| `nt.files` | `read(附件 ID)` 读附件的内容，得到 `Blob`；要 `read`，自己文件夹里的不要。`attach(事项 ID, 文件, 名字)` 上传并加为附件，得到附件的 ID，名字同界面里添加的一样（照片的系统名和空的名字换成“图片 3”这样的），最大 20 MB，在本机生效后返回，文件随同步上传；要 `attach`。`open({accept, multiple})` 请用户选文件，得到 `File` 的列表，取消时是空的；`save(文件, 名字)` 请用户存下文件，网页上是下载；这两个见下面的[这台设备](#这台设备)。1.2 起 |
| `nt.device` | `copy(文字)` 复制；`paste()` 读剪贴板里的文字，没有时是 `null`，要 `clipboard`；`share({title, text, url, files})` 系统分享；`vibrate(毫秒)` 震动 1 到 5000 毫秒；`keepAwake(开关)` 插件的界面显示着时不熄屏；`location()` 大致位置 `{latitude, longitude}`，保留两位小数（约 1 公里），要 `location`，1.3 起；`storage` 只存在这台设备上的数据，用法同 `nt.storage`，最多 20 KB，不同步，退回上一个版本或删除后再装时清空。见[这台设备](#这台设备)。1.2 起 |
| `nt.history(选项)` | 改动记录，同 agent 的 `log`：新的在前，`{limit, before}` 往前翻，`batch` 取一批的全部，`plugin` 只要某个插件做的，`deleted` 只要有删除的；要 `read`，选了范围的不能用。1.2 起 |
| `nt.undo(批次)` | 撤销 `nt.history` 里的一个批次，同改动记录里的撤销，要联网；得到撤销这一步的批次号，没有可撤销的变化时是 `null`；要 `undo`，选了范围的不能用。同改动记录里的撤销，只是插件的文件夹里，隐藏的留着不动，别的插件只读的改不了。1.2 起 |
| `nt.plugins` | 别的插件公开的数据：`keys(插件 ID)`、`get(插件 ID, 键)`，见[数据怎么设计](#数据怎么设计)；要 `read`，选了范围的不能用。1.2 起 |
| `nt.ai` | `complete({system, messages, images, json, thinking})` 用用户在 AI 整理里正在用的那套模型回答，得到 `{text, json?, usage?}`，`thinking` 是 `off`、`low`、`high`，不写用配置的；`available()` 正在用的模型 `{model, images}`，没有配置时是 `null`。要 `ai`，见[调用 AI](#调用-ai)。1.2 起 |
| `nt.auth` | `signIn(授权地址)` 请用户登录别的网站的账号，得到对方带回的参数；`redirect` 是要在对方网站上登记的回调地址。要 `network`，见[登录别的网站](#登录别的网站)。1.3 起 |
| `nt.backup()` | 得到和设置里“导出备份”一样的文件 `{name, file}`（`.tar`，`file` 是 `Blob`）：这个账号的事项、附件、设置和插件的数据，不含别人共享来的文件夹，给备份到网盘的插件，后台也能用。连不上服务器时报 `failed`，上一个没完时报 `too_fast`。恢复时插件把下载回来的文件经 `nt.files.save` 交给用户，用户在“导入备份”里选它。本机模式里（包括连着本机模式电脑的设备）报 `unsupported`。要 `backup`，选了范围的不能用。1.3 起 |

每个插件在每台设备上的写入（`nt.apply`、`nt.storage`、`nt.badges`、`nt.marks`、`nt.notify`）合起来每分钟最多 60 次，一次调用算一次：给很多事项加小标签时一次给完。

```ts
import type { Badge, TaskId } from "@nexttodo/plugin";

// 给今天截止、尚未完成的事项添加小标签，移除已不是今天截止的，一次完成
const now = new Date();
const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
const badges: Record<TaskId, Badge | null> = {};
for (const { task } of await nt.badges.list()) badges[task] = null;
for (const t of (await nt.data()).tasks) {
  if (t.due?.date === today && (t.status === "ready" || t.status === "waiting")) badges[t.id] = { text: "今天", color: "warn" };
}
await nt.badges.set(badges);
```

“今天”怎么算见[常见的坑](#常见的坑)。

### 事件

| 事件 | 何时发出 | 谁收到 |
|---|---|---|
| `context` | `nt.context` 变化：位置、语言、主题、布局等 | 运行中的页面，含后台 |
| `data` | 可读取的数据变化，含其他设备和 agent 的改动，也含插件自己的 `nt.storage`（别的页面改的也算）；没有 `read` 时仅插件自己的数据 | 显示中的界面，后台收不到 |
| `task.created`、`task.completed`、`task.updated`、`task.deleted` | 用户在这台设备的界面中添加、完成、修改、删除事项；要 `read`，选了范围的收不到 | 运行中的页面，含后台 |
| `changed` | 读得到的数据被改了，不论在哪台设备上、由谁改的，服务端存下、这台设备同步到时发出，带着 `{tasks, folders, by}`：改了的事项和文件夹的 ID（删掉的也在），`by` 是 `user`（用户自己，AI 整理也算）、`agent`（用户的 agent 和命令行）或 `member`（共享文件夹里的别人）；插件做的不算；要 `read`，选了范围的收不到。1.2 起 | 运行中的页面，含后台 |
| `notification` | 用户点了插件的通知或通知上的按钮，带着 `{id, action}`，见[通知](#通知)。1.2 起 | 后台 |

`data` 仅用于重画，不在其中写数据。`task.*` 不含其他设备、agent 和插件的改动，错过的也不补发：按数据计算的，读 `nt.data()`，事件只当提示。`changed` 在每台开着的设备上各发一次，插件没运行时的也不补：要对每个改动做一件只该做一次的事（比如往别的服务同步），写 `one_device`，启动时先按数据补上。整份数据重新下载时（加入或退出共享、离线太久），不逐个发 `changed`，后台重新加载，同样在启动时补上。

### 通知

`nt.notify.schedule({id, at, title, body, actions, card, window})`：`id` 是你定的，同一个 `id` 再排一次就换掉前一条；`at` 是 Unix 毫秒，最晚 30 天后，早于现在的（比如 `Date.now()`）现在就发；`title` 最多 100 字，`body` 最多 500 字，纯文本。每个插件在一台设备上最多排着 20 条。`nt.notify.list()` 列出这台设备上还排着的，后台重新启动时用它对照：之前排的有哪些已经不要了。通知写明是哪个插件的，点开打开插件的第一个页面；用户打开了“隐藏通知内容”时只写插件的名字。

`actions` 是通知上的按钮（1.2 起），最多两个 `{action, title}`：`action` 是你定的，1 到 32 字，同一条里不重复；`title` 1 到 20 字；两个都只写一行，不能全是空白。点按钮打开 NextTodo（电脑的卡片上不打开），后台收到 `notification` 事件 `{id, action}`；点通知本身打开插件的页面，后台也收到，`action` 是 `null`。点过的通知收起，不再在这台设备上弹出。后台没在运行时，等它加载好再交给它；那条通知已经取消或换成了新的一条时不再交。带按钮的插件要有后台。按钮在 Android、iOS 的通知和电脑的弹窗提醒卡片上有，先看 `nt.context.can.notifyActions`，没有的地方通知照常发、不带按钮；“隐藏通知内容”打开时也不带。

用户开着“弹窗提醒”的电脑和 Android 上，通知同 NextTodo 的提醒一样弹出一张卡片，不点不收起，电脑上开着勿扰也看得到：适合番茄钟结束、打卡提醒这类到点就要看到的。“同步完成”这类不用马上看的消息写 `card: false`（1.2 起），只发通知。

要用户停下来的事（番茄钟结束、该起来走走），可以写 `window: true`（1.2 起）：到点时照常发通知，同时把 NextTodo 的主窗口打开到插件的页面，放到最前面，不抢焦点。只有 Mac 和 Windows 的 App 上有，先看 `nt.context.can.notifyWindow`；有应用全屏放演示、玩游戏时、用户正在用 NextTodo 时（它的窗口有焦点）和晚了一分钟以上的（电脑睡着时到点的）不打开。主窗口里正在输入或开着对话框时，窗口照样到前面，但停在原来的页面。打开窗口不算点开通知，后台收不到 `notification`。

在各端的 App 上能发，网页上不能，先看 `nt.context.can.notify`，不能发的把入口藏起来。插件在这台设备上停用、删除或退出登录时，排着的和已经弹出的一起收回。

### 返回

页面里有子页面、打开的详情时，用 `nt.ui.onBack(函数, {title})` 登记一层，用户就能同在 NextTodo 里一样返回：手机的返回键和手势、标题栏左上角的返回（电脑上是大标题上面的路径；文件夹视图在电脑上没有，自己放一个返回按钮），对话框里还有 Esc。返回时调最近登记的那层的函数，并去掉这一层；`title` 写在标题栏里。用自己的按钮返回时，调 `onBack` 返回的函数去掉这一层。最多 20 层，标题取前 100 字。1.2 起，页面、文件夹视图、菜单项的对话框和插件自己的对话框里能用。

```js
function openHabit(habit) {
  showDetail(habit);
  const off = nt.ui.onBack(() => showList(), { title: habit.name });
  // 自己的“返回”按钮：去掉这一层，再回到列表
  backButton.onclick = () => {
    off();
    showList();
  };
}
```

插件没处理的 Esc（没调 `preventDefault()`）交给 NextTodo：关掉插件所在的对话框，电脑上还关掉事项详情。

### 这台设备

`nt.files.open`、`nt.files.save`、`nt.device.paste` 和 `nt.device.share` 只能在用户正操作插件时用（点进插件，或用 Tab 键移进去）：在点按的处理函数里直接调，中间不要先 `await` 别的，浏览器只认刚点过的一小会儿；插件的界面要显示着，后台里不能用。不然报 `forbidden`。一次点按只弹一个选择或分享的面板：前一个还没返回时再弹，可能报错，也可能一直不返回；要接着弹的，等它返回后请用户再点一下。

```js
pasteButton.onclick = async () => {
  const text = await nt.device.paste(); // 要 clipboard 权限
  if (text) input.value = text;
};
```

这台设备做不到的，`nt.context.can` 里是 `false`，调用时报 `unsupported`，先看它，把入口藏起来：读剪贴板在鸿蒙和 Linux 上不能，系统分享在 Linux 和没有系统分享的浏览器里不能、在鸿蒙上不能同时分享文字和文件，震动在电脑上不能，不熄屏要浏览器支持。`copy`、`open`、`save` 哪里都能用；`copy` 在有的浏览器上也要在点按时调。没有震动马达的设备（iPad）上 `vibrate` 什么也不做。

### 调用 AI

`nt.ai.complete` 用用户在设置的“AI 整理”里正在用的那套模型回答，密钥和接口地址插件拿不到。`messages` 是对话，最后一条是 `user` 的，把之前的回答放进去就能接着问；`images` 是图片（PNG、JPEG、WebP、GIF，单张不超过 5 MB，最多 10 张，合起来不超过 20 MB），模型没开“识别图片”时报 `unsupported`，可以先用 `available()` 看；`json: true` 时在提示词里写明 JSON 的格式，回答是 JSON 的放在 `json` 里，不是的只有 `text`。

```js
const { json } = await nt.ai.complete({
  system: '给这件事想三个下一步，只输出 JSON：{"steps": ["……"]}',
  messages: [{ role: "user", content: task.title }],
  json: true,
});
```

每个插件同时只能有一个请求，上一个没回答完时再调用报 `too_fast`；每小时最多 60 次、每天最多 300 次，超了也报 `too_fast`；一次最多等 5 分钟。这台设备停用了 AI 整理时报 `forbidden`；没有配置、离线、接口出错或超时报 `failed`。调用按用户自己的服务商计费，每次都记进用量，用户在插件的详情页能看到它用了多少 token：不要在后台里反复调用。

### 登录别的网站

`nt.auth.signIn` 请用户登录别的网站的账号（OAuth 2.0 的授权码加 PKCE），给导入别的待办应用、备份到网盘这类插件。主体只打开对方的登录页、接住登录后的结果；换令牌、刷新和调对方的接口由插件自己连，要 `network`。

- 在对方网站上登记应用，回调地址填 `nt.auth.redirect`（`https://juniexd.github.io/NextTodo/oauth/`），各端、各服务器都是这一个。微软登记成“单页应用”（刷新令牌 24 小时）；Dropbox 要长期用的加 `token_access_type=offline`。Google 不行：用网页地址回调的只能登记成“Web 应用”，换令牌要带 client secret，Google 要求保密，不能写在公开的插件里。
- 授权地址带上 `client_id`、`scope`、`response_type=code`、PKCE 的 `code_challenge`（`S256`）和 `redirect_uri`；`state` 由 NextTodo 填。地址要是 HTTPS，网站在 `network` 里，`redirect_uri` 是 `nt.auth.redirect`，不然报 `invalid`。
- 用户确认后，NextTodo 在系统浏览器（网页上是新标签页）里打开登录页，用户登录、同意后回到 NextTodo，插件得到对方带回的参数：`{code}`，或 `{error, error_description}`。用户取消、10 分钟内没回来、插件又调了一次 `signIn` 时是 `null`。用户在浏览器里取消时插件不知道，所以等待时不要禁用登录按钮：再点一次就结束上一次。
- 拿 `code` 和 PKCE 的校验码换令牌。几台设备都要用的令牌存 `nt.storage`（随账号同步，不加密），只在这台设备上用的存 `nt.device.storage`。
- 只能在插件的页面、面板和对话框里用；后台里、桌面的菜单栏小窗里报 `unsupported`。`crypto.subtle` 只在 HTTPS 的网页和 App 里有：服务器用 HTTP 时，网页上算不出 `code_challenge`，请用户用 App 或 HTTPS 的网址。

```js
// 登录个人微软账号（consumers；工作或学校账号用 organizations，登记时选相应的账号类型），得到令牌；取消时是 null，失败时抛出
async function signInToMicrosoft() {
  const CLIENT_ID = "在微软登记的应用 ID";
  const verifier = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  const challenge = btoa(String.fromCharCode(...digest)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const site = "https://login.microsoftonline.com/consumers/oauth2/v2.0";
  const url = new URL(`${site}/authorize`);
  url.search = new URLSearchParams({
    client_id: CLIENT_ID, response_type: "code", redirect_uri: nt.auth.redirect,
    scope: "Tasks.Read offline_access", code_challenge: challenge, code_challenge_method: "S256",
  }).toString();
  const back = await nt.auth.signIn(url.href);
  if (!back) return null;
  if (!back.code) throw new Error(back.error_description ?? back.error);
  const res = await fetch(`${site}/token`, {
    method: "POST",
    body: new URLSearchParams({ client_id: CLIENT_ID, grant_type: "authorization_code", code: back.code, redirect_uri: nt.auth.redirect, code_verifier: verifier }),
  });
  if (!res.ok) throw new Error(`换令牌失败：${res.status}`);
  return res.json(); // { access_token, refresh_token, expires_in }
}

// 等待时不禁用按钮，再点一次就重新登录，只留最后一次的结果
let latest = 0;
document.querySelector("#sign-in").addEventListener("click", async () => {
  const mine = ++latest;
  try {
    const tokens = await signInToMicrosoft();
    if (tokens && mine === latest) await nt.storage.set("microsoft", tokens);
  } catch (e) {
    if (mine === latest) nt.ui.toast("登录失败，请重试");
  }
});
```

## 权限

只要用得上的；没要的接口直接报错。安装和更新时，用户看到插件要的权限；新版本多要了权限、网站或第一次有了后台，用户同意后才更新。

| 权限 | 能做什么 | 安装时写 |
|---|---|---|
| 无需权限 | 自己的界面、`nt.storage`、`nt.badges`、`nt.marks`、[自己的文件夹](#插件的文件夹)、主题 | |
| `read` | `nt.data()`，事项的事件 | 读取事项、文件夹和共享 |
| `write` | `nt.apply` 改事项、文件夹、依赖和标签，含 `read` | 修改事项和文件夹 |
| `network` | 连 `network` 写明的网站，只能用 HTTPS | 连接 api.example.com，和 `network_reason` |
| `notify` | `nt.notify` | 发送通知 |
| `undo` | `nt.undo`，要同时要 `write`，1.2 起 | 撤销改动 |
| `attach` | `nt.files.attach`，`nt.apply` 里的 `attachment.update`、`attachment.delete`（移到别的事项的，要读得到这个附件），1.2 起 | 添加和删除附件 |
| `settings` | `nt.apply` 里的 `prefs.set`，1.2 起 | 修改设置 |
| `share` | `nt.apply` 里的 `share.*`，要同时要 `read` 或 `write`，1.2 起 | 管理共享：把文件夹共享给别人、移除成员 |
| `ai` | `nt.ai`；`nt.apply` 里的 `ai_job.*`，以及把附件交给请求的 `attachment.update`（带 `job_id`，同时要 `attach`），这两样要同时要 `write`，1.2 起 | 使用 AI：插件交给它的内容（可能包括事项）会发给你设置的 AI 服务，按你的服务商计费 |
| `clipboard` | `nt.device.paste`，1.2 起 | 读取剪贴板里的文字 |
| `backup` | `nt.backup`，1.3 起 | 读取完整的备份：所有事项、附件、设置和其他插件的数据 |
| `location` | `nt.device.location`，1.3 起 | 获取大致位置 |

共享的文件夹照常按成员的权限：只读的文件夹，插件也改不了。

要了 `read` 或 `write` 的，用户可以在安装时和详情页里选**范围**：所有事项，或几个文件夹（连同子文件夹）。选了文件夹的：

- `nt.data()`、`data` 事件和 `nt.files.read` 只有这些文件夹和插件自己的文件夹里的，根目录的事项不在，上级文件夹读不到的写成在根目录（`parent_id` 为 `null`）；选择面板只列这些，面板、菜单项和文件夹视图只出现在这些事项和文件夹上，小标签只能加在这些事项上；没有 `ai_jobs`。
- `nt.apply` 只能改这些，别处只跟着变它带来的：等它完成的事项变得可做；删掉的事项，移进或移出共享文件夹的事项和文件夹，它们和别处事项的依赖随之去掉。全局的 `tag.*` 不能用，改标签用 `task.update`；`completion.undo` 也不能用，`completion.delete` 只删完成记录，事项的状态和截止不变。附件的操作和 `nt.files.attach` 只对这些事项；`share.*` 不能用，因为共享直接交给服务端，按服务端那时的文件夹算；`ai_job.*` 也不能用，因为 AI 整理会把事项加到、移到它选的文件夹里；`prefs.set` 照常能用。
- `nt.history`、`nt.undo`、`nt.plugins` 报 `forbidden`，也收不到 `task.*` 和 `changed`：按 `data` 事件重读 `nt.data()`。

插件照常运行，只是看到的少：不假定根目录或某个文件夹一定在。

## 数据怎么设计

动手之前先想清楚数据放在哪，后面就少返工。

**先用本体的数据。** 事项、文件夹、标签、先后关系、开始和截止、重复、完成记录、描述（Markdown，能有勾选框），本体都有。写得成这些的，用 `nt.apply` 写成这些，不在 `nt.storage` 里另起一套：用户的各台设备、撤销、改动记录、agent、共享的人和别的插件都看得到、用得上，插件删了数据也还在。本体没有的含义记在插件这边，挂在本体的数据上：比如读书进度，书是一个事项，读到第几页存进 `nt.storage`，用事项 ID 作键。

| 要存的 | 存在哪 | 例子 |
|---|---|---|
| 用户自己的事项，插件只给一种新的看法或更快的做法 | 用户的文件夹，`nt.data()` 读、`nt.apply` 写，要 `read`、`write` | 看板、四象限 |
| 插件替用户建、之后由用户自己管的事项 | 插件的 `edit` [文件夹](#插件的文件夹) | 复习计划一键建出的一串事项 |
| 插件生成、只给用户看的事项 | 插件的 `view` 文件夹 | 周报、统计 |
| 插件内部的、写得成事项的数据 | 插件的 `hidden` 文件夹 | 习惯和每次打卡 |
| 写不成事项的 | `nt.storage` | 插件的设置、专注记录、读到第几页 |
| 只属于这台设备的 | `nt.device.storage` | 分栏拖成的宽度、在这台设备上选的视图 |
| 事项上给人看的一点状态 | `nt.badges` | 番茄数、“今天” |
| 某一天给人看的一点状态 | `nt.marks` | 打卡的“✓”、这天的番茄数 |

**ID**

- 新建事项和文件夹的 ID 用 `nt.id()` 生成（UUIDv7，服务端只收这种），不用 `crypto.randomUUID()`。
- 删掉的 ID 不再用：删除能撤销，同一个 ID 再用一次，撤销、同步和改动记录就对不上了。要换掉一个事项，新建一个。
- 引用事项和文件夹存 ID，不存编号和标题，也不把 ID 拼进别的文字：数据导入到别的账号时，原样存着的 ID 会换成新的。

**一次操作，一个 `nt.apply`。** 一组改动一起生效、一起失败，用户撤销时是一步。拆成几个 `nt.apply`，中途出错会留下一半，撤销也要点几次。`nt.apply` 在这台设备上生效后就返回，同步在后面；`share.*` 除外，见上面的表。

**几台设备同时写**

- `nt.storage` 的同一个键，几台设备都写时以后到服务端的为准，离线时写的联网后才到。所以一个键存一件事，不把整份列表或计数放进一个键：两台设备各记一次，后到的整份会盖掉先到的。
- 一件事只该记一次时（比如一个番茄结束），给它一个开始时就定下的 ID，用 ID 作键写一条记录：几台设备、几个页面都写，也只是同一个键的同一个值。计数从记录算，不另存。
- 只该在一台设备上做的事（比如往别的服务同步），在 `plugin.json` 写 `"one_device": true`。

**给别的插件用的数据**

- `nt.storage` 里键以 `public:` 开头的，别的插件用 `nt.plugins.get(插件 ID, 键)` 读得到，写不了。1.2 起。
- 给别的插件用的写成这样的键，比如每天专注了多久、每周打卡的完成情况，格式写进 README，改格式时换个键名。
- 读的一方：别的插件没装或还没写，读到的是 `undefined`，照常运行；在这台设备上停用了的照样读得到。

## 插件的文件夹

插件可以有自己的文件夹，存它的事项。本体照常管这些事项（重复、完成记录、撤销），插件决定用户和 agent 看不看得到、能不能改。从接口 1.1 起。

```ts
import type { PluginOp } from "@nexttodo/plugin";

/** 加一个习惯，放进插件存习惯的 hidden 文件夹：建过的就用，没有就在同一次改动里建 */
export async function addHabit(title: string) {
  const { folders } = await nt.data();
  const mine = folders.find((f) => f.plugin?.id === nt.context.plugin && f.plugin.access === "hidden" && f.name === "习惯");
  const folder = mine?.id ?? nt.id();
  const ops: PluginOp[] = mine ? [] : [{ op: "folder.create", id: folder, name: "习惯", access: "hidden" }];
  await nt.apply([...ops, { op: "task.create", id: nt.id(), title, folder_id: folder }]);
}
```

- `folder.create` 带上 `access`，就是这个插件的文件夹，`access` 以后不能改；里面的子文件夹和事项都算这个插件的，用户放进去的也算。`nt.data()` 里这样的文件夹带着 `plugin: {id, access}`，`nt.context.plugin` 是自己的 ID：`folders.filter((f) => f.plugin?.id === nt.context.plugin)`。
- `access` 是插件以外的人（用户、agent、别的插件）能做什么：

  | `access` | 本体里 | 别人能做的 | 例子 |
  |---|---|---|---|
  | `edit` | 照常显示 | 同普通的文件夹 | 复习计划插件建出的一串事项，之后用户自己调 |
  | `view` | 照常显示 | 只能看，同共享里只读的成员 | 周报、统计 |
  | `hidden` | 不显示 | 什么也做不了 | 习惯和打卡记录 |

- 读写自己的文件夹不要权限：`nt.data()` 里总有它们和里面的一切，没有 `read` 时只有这些；`nt.apply` 只改它们的，不要 `write`。
- `edit`、`view` 的可以用 `show` 选里面的事项出现在本体的哪些地方（1.2 起），不写是全部：

  | `show` 里的 | 出现在 |
  |---|---|
  | `tree` | 文件夹树和文件夹页、附件页、搜索、已完成和回顾、选文件夹的面板和筛选里的文件夹、快速添加的 `@`；agent 的 `tree`、`ls`、`search` |
  | `next` | 接下来、“接下来”小组件和托盘面板、应用图标上的数字；agent 的 `next` |
  | `calendar` | 日历和日历小组件、日历订阅、写入系统日历；agent 的 `agenda` |
  | `reminders` | 提醒和每日汇总、邮件和推送 |

  `folder.create`、`folder.update` 都能带，只有插件自己能改，`null` 改回全部；有没有 `tree` 建好就不能改。比如课程表把课建成 `view`、`show: ["calendar", "reminders"]` 的事项：日历上看得到，到点在用户的各台设备上提醒，文件夹树和接下来里没有。`view` 的事项用户完成不了：有没有 `next` 都不进接下来，提醒上也没有“完成”。点开这样的事项照常打开详情，要在详情里多显示些的，用 `detail` 的面板；没有 `tree` 的文件夹没有文件夹页，`nt.ui.open` 打不开它。
- `hidden` 的，本体当它不存在：文件夹列表、接下来、日历、搜索、小组件、每日汇总、提醒、应用图标上的数字和改动记录里都没有，agent 的工具也看不到，别的插件有 `read` 也读不到。它不能共享，AI 整理的结果也不能放进去。要提醒用户的，另建 `show` 带 `reminders` 的文件夹放提醒用的事项，或者用只在这台设备上响的 `nt.notify`。
- `hidden` 里的事项整个归插件，描述也由插件用：本体没有的那点含义（比如习惯每周几次）写进描述，同事项一起建、同步和导入，退回上一个版本时也不变。描述里不放别的事项和文件夹的 ID：导入时它们换了新 ID，描述里的不跟着换。
- `view`、`hidden` 和 `show` 里没有 `tree` 的只能建在根目录，不能移走，里面不能再建插件的文件夹；里面的事项和文件夹不能移出去，外面的也不能移进来，只能在这个插件 `access`、`show` 都一样的文件夹之间移。没有 `tree` 的同 `hidden` 的一样不能共享。要换 `access` 或有没有 `tree`，新建一个文件夹，把事项重建过去，用新的 ID。`edit` 的用户能移到别处，还是这个插件的。
- 同一层的文件夹不能重名，重名时 `nt.apply` 报 `conflict`：`edit`、`view` 的和用户在根目录的文件夹比，`hidden` 和 `show` 里没有 `tree` 的只和这个插件这样的文件夹比。
- 先后关系不跨过 `hidden`：`hidden` 里的事项只能和这个插件 `hidden` 里的事项连。
- 用户撤销插件的改动时照 `access`：`view` 的撤销不了，`hidden` 的不在改动记录里。
- 删除插件时，`hidden` 的和插件的数据一起删（用户选了保留数据的留着，重新装上接着用）；`edit`、`view` 的留下，变成普通的文件夹，没有 `tree` 的和用户的重名时改名为“名字 副本”。
- 数据仍是用户的：备份、导出和 API 都带着插件的文件夹。

## 给 agent 用

agent（Claude Code、Codex 等，经 NextTodo 的 API、命令行或 MCP）不直接改插件的数据和 `hidden` 的文件夹，而是运行插件给的动作，同人在插件的界面里操作。想让 agent 能用的功能，写成动作。从接口 1.1 起，要有后台。

```json
"permissions": ["read"],
"background": "background.html",
"agent": {
  "about": { "zh": "记录每本书读到第几页。书是带“读书”标签的事项。", "en": "Keeps the page each book is read up to. Books are the tasks tagged Reading." },
  "actions": [
    {
      "id": "read_to",
      "description": { "zh": "记下一本书读到了第几页", "en": "Logs the page a book is read up to" },
      "params": {
        "type": "object",
        "properties": { "book": { "type": "string", "description": "书的事项 ID" }, "page": { "type": "integer", "minimum": 1 } },
        "required": ["book", "page"]
      }
    },
    { "id": "books", "description": { "zh": "列出所有的书、它们的 ID 和读到第几页", "en": "Lists every book, its ID and the page read up to" }, "params": { "type": "object" }, "changes": false }
  ]
}
```

```ts
// background.ts
// 书是带“读书”标签的事项；进度按书的事项 ID 存，导入到别的账号时 ID 换了，键跟着换
const books = async () => (await nt.data()).tasks.filter((t) => t.tags?.includes("读书"));

nt.actions.handle("read_to", async (args) => {
  const { book, page } = args as { book: string; page: number }; // args 已按 params 查过
  if (!(await books()).some((t) => t.id === book)) throw new Error(`没有 ID 为 ${book} 的书，先用 books 查`);
  await nt.storage.set(book, page);
  return { book, page };
});

nt.actions.handle("books", async () =>
  Promise.all((await books()).map(async (t) => ({ book: t.id, title: t.title, page: (await nt.storage.get(t.id)) ?? null }))),
);
```

- `about` 告诉 agent 插件做什么、它看得见的数据怎么用，可以不写。`actions` 里每个动作 `{id, description, params, changes?, queue?}`：`id` 是 1 到 32 个小写字母、数字和 `_`；`description` 写做什么、什么时候用，中英文；`params` 是参数的 JSON Schema，一个 object，NextTodo 先按它查过 `args` 再交给你。
- `changes: false` 是只读的动作，只读的令牌也能运行；它运行时插件后台的写入和排、取消通知一概报错，插件的其他页面照常。
- `queue: true` 的，用户没有开着 NextTodo 的设备时，排在服务端等有设备打开时运行，最多等 7 天，agent 只得到“已排队”；只读的不能排队。不排队的这时报错，请用户打开 NextTodo。
- 动作在用户开着 NextTodo、启用了这个插件、没锁定的一台设备上运行，agent 最多等 30 秒。同一个插件的动作一次运行一个；30 秒没返回的，后台重新载入。
- 返回的结果是 JSON，最多 100 KB，交给 agent；抛出的错误，`message` 交给 agent，写清哪里不对、怎么改。
- 改动在返回之前做完：从开始运行到返回，后台做的改动（`nt.apply`、`nt.storage`、`nt.badges`、`nt.marks`）都算在这次运行里，返回以后做的不算。NextTodo 等这些改动在服务端有了结果再回答 agent，有没生效的就告诉 agent 没做成。其中 `nt.apply` 的改动，改动记录写“插件“读书”（Claude Code）”。
- 动作和界面用同一份代码做同一件事：界面上不让做的，动作也不做。

## 常见的坑

- “今天”按这台设备的时区算，用 `getFullYear()`、`getMonth()`、`getDate()` 拼出 `YYYY-MM-DD`；`toISOString()` 是 UTC 的日期，北京时间早上 8 点前会差一天。显示“今天”的页面换了一天时自己重画：数据没变，`data` 不会来。手机上 App 在后台时定时器可能停着，所以不定午夜的定时器，每分钟和回到前台（`visibilitychange`）时比一下日期。
- `data` 只用来重画，不在里面写数据：插件自己写数据也会引来它，再写一遍就停不下来。`task.*` 只当提示，见[事件](#事件)。
- 不轮询：重画等 `data`；设置页改了 `nt.storage`，开着的别的页面也收到 `data`，在里面重读。后台的定时器不短于 1 分钟。
- 圆角不写死：一块块的内容放进 `<nt-card>`，进度条和筛选那样的小块用 `<nt-progress>`、`<nt-chip>`（1.4 起），自己画的用 `--nt-radius`（卡片）、`--nt-radius-button`（按钮）、`--nt-radius-small`（输入框）。写死的 `border-radius` 在简洁、纸张主题下和 NextTodo 对不上；圆点、圆圈这类不跟主题变的才写死。
- 打开 App 时要做的（比如取天气）：后台加载时做一次，再听 `visibilitychange`，`document.visibilityState` 变成 `visible` 时就是回到了前台；手机上 App 从后台切回来时后台一般不重新加载。开着时断网又联网会收到 `online`，也再做一次。上次请求的时间记在 `nt.device.storage` 里，隔一段时间（比如 30 分钟）才再请求。
- 小标签不会自己消失：事项不再符合时传 `null` 去掉；先用 `nt.badges.list()` 看加过哪些。给很多事项加小标签时一次给完，不逐个 `set`；一次最多 1000 项，`nt.apply` 一次也最多 1000 个操作。
- 写入（`nt.apply`、`nt.storage`、`nt.badges`、`nt.marks`、`nt.notify`）每个插件每台设备每分钟最多 60 次，一次调用算一次。

## 页面怎么写

- 脚本、样式和图片都打进页面（`npm run build` 会做），不从网上加载脚本。
- 页面里的表单提交不了：用按钮的点击和输入框的回车（看 `e.isComposing`，别打断输入法）。
- 界面用 NextTodo 放入页面的组件，外观和操作同 NextTodo 一致，跟着用户当前的主题画（圆角、边和投影、勾选框和开关的样子），按下、悬停和切换的动效也同 NextTodo，不用按主题分别写。普通的 `input`、`textarea` 也已是 NextTodo 的样式，普通的 `button` 有 NextTodo 主要按钮的颜色和圆角，没有边和投影，自己画格子、圆圈时换个底色就行，要和 NextTodo 一样的按钮用 `<nt-button>`；下拉框用 `<nt-select>`，普通的 `select` 打开的是系统的列表。

  | 组件 | 用途 | 属性、插槽和事件 |
  |---|---|---|
  | `<nt-card>` | 一组（1.2 起）：上面一行小标题，一张卡片，下面的小字；里面放 `<nt-row>`；只放 `<nt-task>` 时，主题的事项行是一项一张小卡片的，这里也是（1.3 起） | `label`；插槽 `note` |
  | `<nt-button>` | 按钮 | `variant`：`tonal`、`text`、`danger` |
  | `<nt-row>` | 列表的一行 | `clickable`、`chevron`；插槽 `sub`、`end` |
  | `<nt-switch>` | 开关 | `checked`；`change` |
  | `<nt-segmented>` | 分段选择，其中放 `<option>` | `value`；`change` |
  | `<nt-select>` | 下拉框，其中放 `<option>` | `value`；`change` |
  | `<nt-stepper>` | 数字 | `value`、`min`、`max`、`step`；`change` |
  | `<nt-time>` | 时间，点开是 NextTodo 的时间选择（1.2 起） | `value`（`HH:MM`）、`optional`、`disabled`；`change` |
  | `<nt-wheel>` | 滚轮，其中放 `<option>`，几个并排就是一组，如“每 [周] [3] 天”（1.2 起） | `value`；`change` |
  | `<nt-badge>` | 小标签 | `color` |
  | `<nt-chip>` | 同筛选里的小块（1.4 起），点了由插件改 `selected`，单选、多选都行 | `selected`、`disabled`；`click` |
  | `<nt-progress>` | 进度条（1.4 起），高默认 6px，可以改 | `value`、`max`（默认 1）、`color`：同 `<nt-badge>` 或文件夹的颜色，默认主色 |
  | `<nt-icon>` | 图标 | `name` |
  | `<nt-glyph>` | 同文件夹的图标（1.2 起） | `icon`：`briefcase`、`graduation-cap`、`book`、`pen`、`file`、`laptop`、`code`、`flask`、`calculator`、`lightbulb`、`target`、`house`、`cart`、`utensils`、`coffee`、`shirt`、`baby`、`paw`、`heart`、`gift`、`dumbbell`、`bike`、`heart-pulse`、`pill`、`wallet`、`piggy-bank`、`plane`、`car`、`map-pin`、`music`、`camera`、`palette`、`gamepad`、`star`、`flag`、`rocket`、`trophy`、`wrench`、`leaf`、`users`；`color`：`red`、`orange`、`amber`、`yellow`、`lime`、`green`、`teal`、`cyan`、`blue`、`indigo`、`purple`、`pink`、`brown`、`gray` 或 `#rrggbb`；`size` |
  | `<nt-empty>` | 空状态 | `icon`；插槽 `sub` |
  | `<nt-task>` | 同列表中的事项行，要 `read` | `task`：事项 ID |
  | `<nt-markdown>` | 同事项描述显示 Markdown | `text`；带 `checkable` 时可点按勾选框，`change` 的 `detail.text` 是修改后的文字，由插件保存 |
- 同 NextTodo 一样，拖动和双击不选中文字，输入框、可编辑的地方和 `<nt-markdown>` 里能选；别的文字要能选、能复制的，给它写 `user-select: text`。
- 颜色、字号、圆角和间距用 `--nt-` 开头的主题变量：`--nt-surface`、`--nt-surface-low`、`--nt-surface-container`、`--nt-surface-high`、`--nt-group`、`--nt-text`、`--nt-text-variant`、`--nt-outline`、`--nt-outline-variant`、`--nt-primary`、`--nt-on-primary`、`--nt-primary-container`、`--nt-on-primary-container`、`--nt-success`、`--nt-warn`、`--nt-on-warn`、`--nt-error`、`--nt-error-container`、`--nt-press`，图表用 `--nt-chart-1` 到 `--nt-chart-5`，文件夹的预设颜色用 `--nt-color-red` 这样的 14 个（1.2 起），选中的底和字 `--nt-selection`、`--nt-on-selection`，提示条的底、字和按钮 `--nt-inverse-surface`、`--nt-on-inverse-surface`、`--nt-inverse-primary`，轨道 `--nt-rail`，关系图的节点和连线 `--nt-graph-ready`、`--nt-graph-waiting`、`--nt-graph-done`、`--nt-graph-edge`（1.3 起），还有 `--nt-font`、`--nt-font-size`、`--nt-font-weight`（接口 1.3 起）、`--nt-line-height`、`--nt-space`；形状同当前的主题（1.2 起）：卡片的圆角 `--nt-radius`、边和投影 `--nt-card-edge`（`box-shadow` 的值）、离页边的距离 `--nt-card-margin`（面板里页面的根元素带着面板四周的留白，别改它的 `padding`；`100vw` 含左右的留白，铺满内容用 `100%`；面板跟着内容长高，别用 `100vh` 这类跟着页面高度的写法，不然越长越高），卡片里分隔线的起点 `--nt-separator-inset`，输入框的圆角 `--nt-radius-small`，按钮的圆角 `--nt-radius-button`，大标题的 `--nt-title-font`、`--nt-title-weight`、`--nt-title-tracking`，图标的线宽 `--nt-icon-stroke`，卡片的磨砂 `--nt-card-backdrop`（`backdrop-filter` 的值）。换主题、深浅色和字号时，页面跟着变。
- 页面不涂底色：NextTodo 的底色、玻璃和主题的背景会透进来；要一块底的用 `<nt-card>` 或 `--nt-group`。玻璃主题下，插件的页面和文件夹视图里由 NextTodo 在页面底下画上同一块背景，`<nt-card>` 同 NextTodo 的卡片一样磨砂，自己画的卡片写 `-webkit-backdrop-filter: var(--nt-card-backdrop); backdrop-filter: var(--nt-card-backdrop)`（Safari 18 以前要前缀）；面板、设置页和菜单里，还有背景是用户自己选的照片时，卡片半透明、不模糊。
- 组件和变量做不到的，才按主题写样式（1.2 起）：页面的根元素带 `data-nt-theme`（`default`、`plain`、`paper`、`glass`，用着插件的主题时是它的 `base`）、`data-nt-controls`（控件是哪一套，插件的主题可以借别的）、`data-nt-motion`（弹窗和菜单的动效是哪一套，1.3 起）和 `data-nt-scheme`（`light`、`dark`），`nt.context.theme` 同样是 `{base, controls, motion, dark}`。

## 主题

`plugin.json` 的 `themes` 里每个主题是 `{id, name, base, light, dark, images, style, fonts, sound, folders, sounds, icons, empty, header, options}`。主题不写 CSS，只给 NextTodo 定好的几样东西的值，在 `base` 那套自带的主题（`default`、`plain`、`paper`、`glass`）上改，没给的都跟着它。基于玻璃，`images`、`style`、`fonts` 和下面的标题字体、主题色、渐变背景是接口 1.2 起的，主色、选中、提示条、轨道、图表、关系图，`folders`、`sounds`、`icons`、`empty`、`header`、`options` 和 `style` 里标了的几项是 1.3 起的。

只有主题的插件不用写页面。下面是一个完整、能直接装上的例子，浅色、深色各一套暖色。从模板开始的，把 `plugin.json` 换成它（模板的 `index.html` 和 `src/` 没写进 `plugin.json`，不会打进包里），`npm run build` 后从文件安装，再到“设置 → 外观”里选它：

```json
{
  "name": { "zh": "暖纸", "en": "Warm paper" },
  "description": { "zh": "米色的底，暖色的字", "en": "Cream backgrounds with warm text" },
  "author": { "name": "你的名字" },
  "version": "1.0.0",
  "api": "1.0",
  "categories": ["theme"],
  "icon": "icon.svg",
  "screens": ["phone", "computer"],
  "themes": [
    {
      "id": "warm",
      "name": { "zh": "暖纸", "en": "Warm paper" },
      "base": "default",
      "light": {
        "surface": "#FBF8F2", "surface-low": "#F5F1EA", "surface-container": "#EFEAE2", "surface-high": "#E9E4DC", "group": "#FFFFFF",
        "text": "#1F1B16", "text-variant": "#4D463C", "outline": "#7F7667", "outline-variant": "#D0C5B4",
        "warn": "#8A5100", "on-warn": "#FFFFFF", "error": "#BA1A1A", "error-container": "#FFDAD6"
      },
      "dark": {
        "surface": "#16130F", "surface-low": "#1E1A16", "surface-container": "#25211C", "surface-high": "#2D2924", "group": "#221E1A",
        "text": "#ECE1D4", "text-variant": "#D0C5B4", "outline": "#99907F", "outline-variant": "#4D463C",
        "warn": "#FFB870", "on-warn": "#4A2800", "error": "#FFB4AB", "error-container": "#93000A"
      }
    }
  ]
}
```

`light`、`dark` 给同样的几项，每组要么全给、要么不给：

- 颜色：`surface`、`surface-low`、`surface-container`、`surface-high`、`group`、`text`、`text-variant`、`outline`、`outline-variant`、`warn`、`on-warn`、`error`、`error-container`，写 `#RRGGBB`
- 字体：`font`，逗号隔开的 1 到 5 个字体名，排在 `base` 的字体前面；`title-font` 同样写法，只用在页面的大标题上
- 主题色：`accent`，用着这个主题时代替用户选的主题色，主色和容器色照主题色的算法生成
- 渐变背景：`background-1` 到 `background-4`，页面左上、右上、左下、右下四个角的颜色，要连颜色一起给
- 主色：`primary`、`on-primary`、`primary-container`、`on-primary-container`，代替主题色生成的主色、容器色和写在上面的颜色；和 `accent` 只能给一样
- 选中：`selection`、`on-selection`，选中的行、左栏选中的一项、按下的按钮和筛选的底色和字；底部栏选中的一项只在用 `pill` 标出时用它（见 `bar`），选中的行里的字照旧是各自的颜色
- 提示条：`inverse-surface`、`on-inverse-surface`、`inverse-primary`，底部提示条的底、字和按钮
- 轨道：`rail`，轨道线和等待中的虚线圈
- 图表：`chart-1` 到 `chart-5`，插件画图表用的数据色
- 关系图：`graph-ready`、`graph-waiting`、`graph-done`、`graph-edge`，可做、等待中、已完成的节点的底色和连线

主色、选中、提示条、图表和关系图同渐变背景，要连颜色一起给；轨道上不写字，可以单独给。没给的照旧由主题色和颜色算出来。

文件夹的 14 种预设颜色浅深共用，写在 `folders`：`{"red": "#C0392B", "blue": "#2E6DB4"}` 这样，名字是 `red`、`orange`、`amber`、`yellow`、`lime`、`green`、`teal`、`cyan`、`blue`、`indigo`、`purple`、`pink`、`brown`、`gray`，可以只给几种。选了这种颜色的文件夹、事项和标签，选颜色的面板和插件的 `--nt-color-*` 都换成主题的；画法同用户自己调的颜色，看不清的地方自动调深或调浅，所以不查对比度。

背景图写 `images: {light, dark}`：包里的 PNG、JPEG 或 WebP，最大 4 MB，铺满页面，上面蒙一层浅色 30% 的白、深色 35% 的黑；和渐变只能给一样。基于玻璃的，背景就是玻璃的背景。

`style` 浅深共用，每项都可以不写：

| 项 | 值 |
|---|---|
| `radius` | `{card, control, dialog}`：卡片和快速添加栏 0–28，按钮、分段控件、输入框和菜单 0–20（20 是两头全圆），底部面板、对话框和电脑的提醒卡片 0–32 |
| `cards` | `inset` 浮在页边以内的卡片，`flush` 通栏 |
| `edge` | 卡片四周：`none`、`line` 细线、`shadow` 细线加投影；基于玻璃的不能给 |
| `separators` | 行间分隔线：`inset` 从文字下面开始，`full` 贯穿 |
| `controls` | `default`、`plain`、`paper`、`glass`：勾选框、开关、选中标记、按下的样子和动效，整套取自那一套主题 |
| `title` | 大标题 `{weight, tracking}`：字重 400–900 的整百，字距 −4–12（字号的百分之一） |
| `icons` | 图标线宽：`light`、`regular`、`bold` |
| `rows` | 事项行 `{look, density, done}`（这一项和下面几项接口 1.3 起）：`look` 是 `list` 连成一张卡片、行间分隔线，或 `cards` 每项一张小卡片；`density` 是 `compact`、`standard`、`relaxed`，紧凑的也不矮于 44；`done` 是做完和放弃的事项 `strike` 划掉、`fade` 变淡或 `both` |
| `checkbox` | 勾选框 `{shape, stroke, mark}`：`circle`、`rounded`、`square`；线粗 1–3；勾上是 `check` 一个勾、`fill` 填满后打勾或 `dot` 中间一个实心点；没给的跟着 `controls` |
| `badges` | 事项上的标签和小标签：`tonal` 浅底色，`outlined` 一圈细线 |
| `text` | 正文 `{weight, leading}`：字重 400 或 500，行距 `standard` 或 `relaxed`；字号照旧跟着系统 |
| `bar` | 手机的底部栏 `{look, marker}`：`solid` 贴底或 `floating` 悬浮的胶囊；选中的一页是 `pill` 图标下一块底色、`underline` 下面一条短横线或 `icon` 图标和名字换成主色，没给 `marker` 的同 `controls` 那套；给了 `look` 的，玻璃的“悬浮底部栏”开关不再显示 |
| `panels` | 电脑的左栏和详情栏：`solid` 贴着窗口边，`floating` 离开窗口边浮着 |
| `buttons` | 主要的按钮（确定、添加）：`filled` 主色填满、`tonal` 浅底色、`outlined` 一圈细线 |
| `inputs` | 输入框、下拉框和搜索框：`filled` 浅底色、`outlined` 一圈细线、`underlined` 下面一条线 |
| `shadow` | 卡片的投影 `{x, y, blur, opacity}`，要同时把 `edge` 设为 `shadow`：`x` −8–8、`y` 0–16、`blur` 0–32（0 是像素风那样的硬投影）、`opacity` 0–40（百分比），颜色同 `text`；事项一项一张小卡片时，每张下面一道同样浓淡、软硬的小投影，不超过 3 |
| `today` | 日历、月历和时间轴里今天的日期：`circle` 圆（默认）、`square` 方块、`underline` 下面一条线、`outline` 一圈细线；时间轴里本来没有圆，只有 `underline` 多一条线 |
| `graph` | 关系图 `{radius, edges, width}`：节点圆角 0–20；连线 `curved` 曲线（默认）、`straight` 直线或 `elbow` 折线；线宽 1–3 |
| `motion` | 动效 `{look, speed}`：`look` 是弹窗、对话框、底部面板和菜单借 `default`、`plain`、`paper`、`glass` 哪一套的出入方式和缓动，没给的跟着 `controls`，选中标记和开关照旧按 `controls` 的样子动；`speed` 是这些、选中标记、开关和勾上的效果的快慢，50–150（百分比，150 最快）；系统打开了“减少动态效果”时照旧不播放 |
| `done` | 勾上时的效果：`none` 没有、`pop` 弹一下、`burst` 弹一下并迸开一圈小点、`ink` 勾一笔画出来，标题被一笔划掉；没给的跟着 `controls`；勾选框勾上是实心点（`checkbox.mark` 为 `dot`）时，`ink` 只划掉标题 |

`fonts` 是包里的字体文件 `[{family, file, weight, style}]`：WOFF2，最多 4 个，每个最大 4 MB，`weight` 100–900 的整百（默认 400），`style` 是 `normal` 或 `italic`；在 `font`、`title-font` 里按 `family` 用。插件的界面里也用得上；原生的小组件和通知只用颜色；电脑的提醒卡片用颜色、按钮和勾选框的样子、对话框的圆角和 `font` 里排在后面的字体，不用背景图、字体文件和图标。

文字在底色上看不清的主题无法安装，`npm run check` 写明是哪一对、差多少：`text` 在五层底色上、`text-variant` 在 `surface` 和 `group` 上、`on-warn` 在 `warn` 上、`error` 在 `error-container` 上至少 4.5:1；`text-variant` 在另外三层上、`error` 和 `warn` 在五层底色上、`outline` 在 `surface` 和 `group` 上至少 3:1；各个主题色的主色在五层底色上也要至少 4.5:1，文字在主题色的容器色（月历里有完成记录的日子）上 `text` 至少 4.5:1、`text-variant` 至少 3:1；给了主色的，查的是给的这几个，`on-primary` 在 `primary` 上、`on-primary-container` 在 `primary-container` 上也要至少 4.5:1，`primary`、`error`、`warn` 在 `primary-container` 上至少 3:1（月历里那些日子上的圆点）；月历里完成最多的日子（`primary-container` 上透出 24% 的 `primary`，深色 14%）上也要这样，`text` 至少 4.5:1，`text-variant` 和 `on-primary-container`（那几天的节日、节气）至少 3:1。`selection` 同另外三层底色一样查（选中的行上照常写着标题、小字和日期），`outline`（做完的事项）在它上面也要至少 3:1，`on-selection` 至少 4.5:1；`on-inverse-surface` 和 `inverse-primary` 在 `inverse-surface` 上至少 4.5:1；`chart-1` 到 `chart-5` 在五层底色上至少 3:1；关系图里 `on-primary-container`（没给主色的是主题色生成的）在 `graph-ready` 上、`text` 在 `graph-waiting` 上至少 4.5:1，`error`、`warn` 在这两种节点上、`outline` 在 `graph-done` 上、`graph-edge` 在 `surface` 上至少 3:1。渐变的四个颜色同 `surface` 一样算；基于玻璃又给了颜色、没给背景的，`text`、`text-variant` 在主题色生成的渐变上也要至少 4.5:1。所以浅色的底色要够浅，深色的底色够深、文字够浅。

主题还可以带一个完成音效（接口 1.2 起）：`sound` 写包里的 MP3 或 WAV 文件，最大 200 KB，只播前 3 秒。用户用着这个主题时，设置“完成音效”里多一项“主题音效”，选了才响。只给音效、不给颜色和字体的主题也行，`light`、`dark` 写 `{}`。

接口 1.3 起，音效可以写成 `sounds: {done, unlock, clear}`，规格同 `sound`：`done` 就是 `sound`，两个只能给一个；`unlock` 在勾上后解锁了自己的事项时响（同提示条里的“解锁”），`clear` 在“接下来”列出的事项全部做完时响，代替用户选的完成音效。这两种要用户在“完成音效”下面打开“主题的其他音效”才响，默认关。

接口 1.3 起，主题还可以带图标和装饰图：

- `icons`：`{"add": "icons/add.svg"}` 这样，按下表的名字换掉 NextTodo 的图标，没换的照旧。同插件页面的图标，只取 SVG 的形状，用文字的颜色画，线宽照你画的（`style.icons` 只管没换的）。文件夹自己的图标不换。
- `empty`：“接下来”没有可做的事项、文件夹或“已完成”里没有事项、搜索没有结果时，那句话上面的图，最大 160×160。
- `header`：手机上各页大标题上面的一条图，宽同页面，高不超过 120，跟着页面滚走；大标题固定在顶上的（时间轴、带标题的月历）和铺满的页面（关系图、插件的页面）没有，电脑的宽窗口没有大标题，也不显示。

`empty`、`header` 各是 `{light, dark}`，规格同背景图。图标的名字和用在哪里：

| 名字 | 用在 |
|---|---|
| `next` | “接下来”：底部栏、左栏 |
| `calendar` | 日历：底部栏、左栏，选日期 |
| `folder` | 文件夹：底部栏，选文件夹 |
| `done` | “已完成”：左栏，“接下来”右上角 |
| `plugins` | 插件 |
| `search` | 搜索 |
| `settings` | 插件的设置 |
| `add` | 添加 |
| `more` | 更多 |
| `filter` | 筛选 |
| `list` | 列表视图、日程 |
| `graph` | 关系图视图 |
| `back` | 返回上一页 |
| `close` | 关闭、移除 |
| `delete` | 删除 |
| `undo` | 撤销 |
| `reminder` | 提醒 |
| `repeat` | 重复 |
| `due` | 截止时间 |
| `start` | 可做时间 |
| `from` | 时段的开始，1.4 起 |
| `tag` | 标签 |
| `attachment` | 附件 |
| `people` | 负责人、共享 |

名字以后只加不改。

接口 1.3 起，主题还可以给用户留几个选项 `options`，用户在设置“外观”的“主题选项”里选，存在这台设备上：

```json
"options": [
  { "id": "compact", "name": { "zh": "紧凑", "en": "Compact" }, "on": { "style": { "rows": { "density": "compact" } } } },
  { "id": "paper", "name": { "zh": "纸色", "en": "Paper" }, "choices": [
    { "id": "white", "name": { "zh": "白", "en": "White" } },
    { "id": "cream", "name": { "zh": "米黄", "en": "Cream" }, "light": { "surface": "#FBF6EA", "surface-low": "#F6F0E2" } }
  ] }
]
```

最多 8 个，每个是开关或几选一：开关写 `on`，是打开时改的值，默认关；几选一写 `choices`，2 到 8 项，第一项是默认。改的值可以写 `light`、`dark`、`style`、`images`、`folders`，写法同主题本身，选了就盖在主题的值上：对象逐项合并（上面的“紧凑”只改 `density`，`look` 照主题的），别的整个换掉；几个选项改了同一项的，按 `options` 里写的顺序盖，后面的为准。各项合起来最多 256 种组合，主题本身和每种组合都要看得清、成组给全，`npm run check` 每种都查，不合的写明是哪几个选项。

## 各端的差别

插件在网页和 Android、iOS、鸿蒙、macOS、Windows、Linux 的 App 里都能运行，写的是同一份代码，差别在：

- 通知：网页上不能发；桌面 App 退出后不发，再打开时补上，系统通知弹出后收不回，也没有按钮（Mac 和 Windows 的弹窗提醒卡片上有，也收得回），打开窗口只在这两种电脑上有；鸿蒙上由系统日历发出，点开的是日历里的日程，后台收不到，现在就发的发不出来。
- 后台：手机上 App 退到后台时可能暂停，回到前台再接着跑，一般不重新加载。
- 位置：桌面 App 上取不到（`can.location` 是 `false`），可以让用户在插件的设置里选城市。
- 登录别的网站：iPhone 主屏幕上打开的网页收不到登录的结果（它和 Safari 不共用存储），请用户用 App 或在 Safari 里登录。
- 开发者模式：只在网页版和桌面 App 上有。
- 桌面的菜单栏小窗里只运行放在那里的面板（`at: "tray"`）；桌面小组件和 Android 的快速添加卡片里不运行插件，小组件只画小标签和日历上的标记。

## 规范

照着写，插件才像 NextTodo 的一部分。`npm run check -- --strict` 能查的会查出来。

- 先为手机单手操作设计，点按的地方不小于 44 px；窄的和宽的窗口里都要能用（看 `nt.context.layout`）。
- 不自带颜色、字体和形状，一块块的内容放进 `<nt-card>`，页面不涂底色；在每个自带的主题下都看一遍，深浅色、主题、系统字号和界面语言都要跟着变。提示、确认、选事项、文件夹和日子用 `nt.ui`，日期用 `nt.format`。
- 文案用 NextTodo 的叫法：事项、文件夹、截止、开始、完成；名字、介绍和界面至少有中文和英文。
- 介绍（`description`）一句话说清插件做什么，中文不超过 40 字、英文不超过 120 个字符：列表里最多显示两行，详细的写在 `README.md`。
- 权限只要用得上的，联网写明网站，确实要任意网站才写 `*`。
- `window: true` 会打断用户，只在用户自己在插件的设置里打开时用，默认关。

## 版本

- 接口有版本，`api` 写要哪个。同一个大版本里只加不改；不兼容的改动攒到下一个大版本，一年最多一次，旧的插件再能用 12 个月。
- 新接口先放在 `nt.experimental` 下试用，只在开发者模式和从文件安装的插件里能用。
- 插件更新后改了数据的格式，自己在读到旧格式时迁移。用户退回上一个版本时，插件的数据（`nt.storage` 和小标签）回到更新前，事项和文件夹不变。从 `nt.storage` 搬到本体的数据上时，旧的键留着，每次后台启动时只搬还没搬过的：退回后用旧版本新加的、离线的设备用旧版本新加后才同步来的，都还搬得过来，见习惯打卡。

## 发布

仓库须公开，其他人才能从 GitHub 安装；不公开的插件，请让用户从文件安装。

1. 先 `npm i -D @nexttodo/plugin@latest` 升到最新的检查工具（社区列表用最新的查，规则会增加）；`npm run build` 没有错误，`npm run check -- --strict` 没有提示；在手机和电脑、浅色和深色、中文和英文下各看一遍，没有数据、数据很多时也看一遍。
2. 改 `plugin.json` 的 `version`，提交（含 `package-lock.json`，发布时按它安装依赖）；打带说明的标签并推送：`git tag -a v1.0.1 -m "更新说明"`，`git push origin v1.0.1`。模板的 GitHub Actions 检查后发 Release，标签的说明就是更新说明。
3. 想进“添加插件”里的社区插件列表，先自查：`npx --yes --allow-git=root github:JunieXD/nexttodo-plugins check 你的用户名/仓库名`，它给出要加的文件和内容，告诉你能不能通过、会不会自动合并，不能的写着改法。再给 [nexttodo-plugins](https://github.com/JunieXD/nexttodo-plugins) 提 PR，加上这个文件（`plugins/<所有者>/<仓库名>.json`）。之后全程自动：几分钟内机器人在 PR 下回复结果，没过的写着原因和改法，改好再推一次会重新检查；满足条件的自动合并，条件见列表的 README。列表只查格式和规范，不审核。

用户遇到插件出问题时如何处理，见[使用插件](./using-plugins#出问题时)。
