# 开发插件

插件给 NextTodo 加页面、文件夹视图、面板、菜单项、事项的小标签、设置页、后台和主题，在网页和各端 App 里运行。插件是网页代码：每个页面运行在一个沙箱 iframe 里，只能通过全局的 `nt` 读写数据、调用 NextTodo 的界面。

一个插件是一个公开的 GitHub 仓库，每个版本是一个 Release，附件 `plugin.zip` 中是 `plugin.json` 和它用到的页面、图标、截图和介绍。用户在“添加插件”中填写仓库地址即可安装，此后每天自动更新，见[使用插件](./using-plugins)。

## 五分钟上手

须安装 Node.js 22.12 或更新的版本。还没有 NextTodo 时，安装桌面 App 并选择“在本机使用”即可开发。

1. 打开模板 [nexttodo-plugin-template](https://github.com/JunieXD/nexttodo-plugin-template)，点“Use this template”建自己的仓库，克隆下来。它本身就是一个插件“今天截止”。
2. `npm install`，再 `npm run build`，打出 `dist/plugin.zip`。
3. 在 NextTodo 的“设置 → 插件 → 添加插件 → 从文件安装”里选它，左栏（手机上是底部栏的“插件”）多了“今天截止”。
4. `npm run dev`，再在网页版或桌面 App 的“设置 → 插件”最下面打开“开发者模式”：改了代码几秒内就重新加载，不用再打包安装。

开发者模式按 `plugin.json` 的英文名找装着的插件，只换它的页面；改了 `plugin.json`（名字、权限、页面）要重新 `npm run build`、从文件安装。手机上没有开发者模式，每次改完重新打包、从文件安装。

番茄钟 [nexttodo-pomodoro](https://github.com/JunieXD/nexttodo-pomodoro) 和习惯打卡 [nexttodo-habits](https://github.com/JunieXD/nexttodo-habits) 是两个完整的例子：番茄钟用到了面板、菜单项、设置页、小标签和通知，习惯打卡用到了面板和 `nt.storage`。

用 Claude Code、Codex 等 agent 写插件时，运行 `nexttodo skill install` 为它安装写插件的 skill；命令行的安装见[接入 agent](./agent)。

## plugin.json

在 VS Code 里打开时有字段的提示和校验（Schema 在 `@nexttodo/plugin` 里）。

| 字段 | 说明 |
|---|---|
| `name`、`description` | 名字和一句话介绍，写中文和英文：`{"zh": "番茄钟", "en": "Pomodoro"}`。详细的介绍写在 `README.md`（英文写在 `README.en.md`），显示在安装的确认框和插件的详情页。一开始只显示前 4 行，开头先写清插件做什么；开头的一级标题和其他语言 README 的链接不显示 |
| `author` | `{name, url}`，`url` 可以不写 |
| `version` | 语义化版本，和 Release 的标签一致 |
| `api` | 要的接口版本，如 `"1.0"`：要 1.0 及以后的 1.x |
| `categories` | 1 到 3 个分类：`view` `focus` `habit` `stats` `reminder` `integration` `theme` `tool` |
| `icon`、`screenshots` | 图标（SVG 线条图标，只取形状，按界面的文字颜色显示）和最多 5 张截图（PNG 或 JPEG） |
| `screens` | 适配了哪种设备：`phone` 是手机和平板，`computer` 是电脑，只写试过的 |
| `one_device` | `true` 时只应在一台设备上启用，比如往别的服务同步的后台 |
| `permissions` | 要的权限，见[权限](#权限) |
| `network`、`network_reason` | 要连的网站（`["api.example.com", "*.example.org"]`，`["*"]` 是任意网站）和写给用户看的原因 |
| `pages`、`views`、`panels`、`menus`、`settings`、`background` | 各扩展点的页面，见下面 |
| `themes` | 主题，见[主题](#主题) |

从 GitHub 安装的插件 ID 是 `所有者/仓库名`，从文件安装的是 `file/` 加英文名。

## 扩展点

每个扩展点指向一个 HTML 文件。插件的界面只在显示时加载，后台随 NextTodo 打开时加载。

<img src="../../../docs/images/guide-plugin-places.webp" width="560" alt="“接下来”上方是番茄钟和习惯打卡的面板，事项的行上有番茄数的小标签，底部栏的“插件”里是插件的页面；事项详情右上角的“…”里有菜单项“开始专注”">

| 扩展点 | 写法 | 在哪 |
|---|---|---|
| 页面 | `pages: [{id, title, icon, file}]` | 电脑左栏，手机底部栏的“插件” |
| 文件夹视图 | `views: [{id, title, icon, file}]` | 文件夹页“列表、关系图”的切换里，`nt.context.folder` 是这个文件夹 |
| 面板 | `panels: [{id, at, file}]`，`at` 是 `detail` 或 `next` | 事项详情里描述下面，或“接下来”的列表上面 |
| 菜单项 | `menus: [{id, on, title, file}]`，`on` 是 `task` 或 `folder` | 事项、文件夹的菜单里，点了打开插件的对话框 |
| 小标签 | `nt.badges.set(事项 ID, {text, color})` | 事项的行上和详情里，最多 8 个字，由 NextTodo 画 |
| 设置页 | `settings: "settings.html"` | 设置“插件”里这个插件的详情页，和它的页面标题旁的“设置” |
| 后台 | `background: "background.html"` | 不显示，NextTodo 开着时运行，每台设备上同时只在一个页面里（经 HTTP 打开的网页上每个标签页各运行一份）；手机上 App 退到后台时暂停 |

面板的高度跟着内容，最高半屏。对话框的标题栏和关闭按钮是 NextTodo 的。

## 接口

页面里有全局的 `nt`，完整的类型和说明在 `@nexttodo/plugin` 里（`types/plugins/api.d.ts`），编辑器里有提示。调用失败时抛出带 `code` 的错误：`forbidden`（没有权限）、`invalid`、`not_found`、`conflict`、`too_fast`、`unsupported`（这台设备做不到）、`failed`。

| 接口 | 做什么 |
|---|---|
| `nt.context` | 在哪个位置、哪个事项或文件夹、当前用户、界面语言（`zh`、`en`）、主题和深浅色、布局（`narrow`、`wide`）、这台设备能做什么（`can.notify`）；变了时收到 `context` 事件 |
| `nt.data()` | 这台设备上的数据：事项（带“可做”“等待中”这些状态）、文件夹、依赖、完成记录、共享和成员；要 `read` |
| `nt.on(事件, 函数)` | 监听[事件](#事件)，返回取消监听的函数 |
| `nt.apply(ops)` | 提交一组改动，同 API 的[改动](https://github.com/JunieXD/NextTodo/blob/main/docs/api.md#改动)：一起生效，算一步撤销；要 `write` |
| `nt.id()` | 新建事项、文件夹用的 ID（UUIDv7，服务端只收这种），别用 `crypto.randomUUID()` |
| `nt.storage` | 插件自己的数据：`get`、`set`、`remove`、`keys`，值是 JSON（不能是 `null`，删除用 `remove`），最多 1 MB，同步到用户的各台设备 |
| `nt.badges` | `set(事项 ID, {text, color})` 加小标签，`color` 是 `primary`、`error`、`warn`、`neutral`；`null` 去掉；`set({事项 ID: 标签或 null, …})` 一次给多个事项；`list()` 列出加过的 |
| `nt.notify` | `schedule({id, at, title, body})` 在这台设备上到点发通知，`cancel(id)` 取消；要 `notify`，见[通知](#通知) |
| `nt.ui` | `open(ID)` 打开事项或文件夹，`toast` 提示条，`confirm` 确认框，`pickTask`、`pickFolder`、`pickDate` 选择面板，`choose` 挂在元素下面的下拉菜单，`openUrl` 先请用户确认再用浏览器打开，`close` 关掉自己的对话框 |
| `nt.format` | 按 NextTodo 的写法写日期和截止：`date("2026-11-27")` 是“11月27日”，`due(截止, true)` 是“还剩 5 天”；`markdown(文字)` 按事项描述的写法转成 HTML |

每个插件在每台设备上的写入（`nt.apply`、`nt.storage`、`nt.badges`、`nt.notify`）合起来每分钟最多 60 次，一次调用算一次：给很多事项加小标签时一次给完。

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

日期按这台设备的时区计算，不用 `toISOString()`：它是 UTC 的日期。

### 事件

| 事件 | 何时发出 | 谁收到 |
|---|---|---|
| `context` | `nt.context` 变化：位置、语言、主题、布局等 | 运行中的页面，含后台 |
| `data` | 可读取的数据变化，含其他设备和 agent 的改动；没有 `read` 时仅插件自己的数据 | 显示中的界面，后台收不到 |
| `task.created`、`task.completed`、`task.updated`、`task.deleted` | 用户在这台设备的界面中添加、完成、修改、删除事项；要 `read` | 运行中的页面，含后台 |

`data` 仅用于重画，不在其中写数据。`task.*` 不含其他设备、agent 和插件的改动，错过的也不补发：按数据计算的，读 `nt.data()`，事件只当提示。

### 通知

`nt.notify.schedule({id, at, title, body})`：`id` 是你定的，同一个 `id` 再排一次就换掉前一条；`at` 是 Unix 毫秒，最晚 30 天后，早于现在的（比如 `Date.now()`）现在就发；`title` 最多 100 字，`body` 最多 500 字，纯文本。每个插件在一台设备上最多排着 20 条。通知写明是哪个插件的，点开打开插件的第一个页面；用户打开了“隐藏通知内容”时只写插件的名字。

在各端的 App 上能发，网页上不能，先看 `nt.context.can.notify`，不能发的把入口藏起来。插件在这台设备上停用、删除或退出登录时，排着的和已经弹出的一起收回。

## 权限

只要用得上的；没要的接口直接报错。安装和更新时，用户看到插件要的权限；新版本多要了权限、网站或第一次有了后台，用户同意后才更新。

| 权限 | 能做什么 | 安装时写 |
|---|---|---|
| 无需权限 | 自己的界面、`nt.storage`、`nt.badges`、主题 | |
| `read` | `nt.data()`，事项的事件 | 读取事项、文件夹和共享 |
| `write` | `nt.apply` 改事项、文件夹、依赖和标签，含 `read` | 修改事项和文件夹 |
| `network` | 连 `network` 写明的网站，只能用 HTTPS | 连接 api.example.com，和 `network_reason` |
| `notify` | `nt.notify` | 发送通知 |

共享的文件夹照常按成员的权限：只读的文件夹，插件也改不了。

## 页面怎么写

- 脚本、样式和图片都打进页面（`npm run build` 会做），不从网上加载脚本。
- 页面里的表单提交不了：用按钮的点击和输入框的回车（看 `e.isComposing`，别打断输入法）。
- 界面用 NextTodo 放入页面的组件，外观和操作同 NextTodo 一致。普通的 `button`、`input`、`textarea` 也已是 NextTodo 的样式；下拉框用 `<nt-select>`，普通的 `select` 打开的是系统的列表。

  | 组件 | 用途 | 属性、插槽和事件 |
  |---|---|---|
  | `<nt-button>` | 按钮 | `variant`：`tonal`、`text`、`danger` |
  | `<nt-row>` | 列表的一行 | `clickable`、`chevron`；插槽 `sub`、`end` |
  | `<nt-switch>` | 开关 | `checked`；`change` |
  | `<nt-segmented>` | 分段选择，其中放 `<option>` | `value`；`change` |
  | `<nt-select>` | 下拉框，其中放 `<option>` | `value`；`change` |
  | `<nt-stepper>` | 数字 | `value`、`min`、`max`、`step`；`change` |
  | `<nt-badge>` | 小标签 | `color` |
  | `<nt-icon>` | 图标 | `name` |
  | `<nt-empty>` | 空状态 | `icon`；插槽 `sub` |
  | `<nt-task>` | 同列表中的事项行，要 `read` | `task`：事项 ID |
  | `<nt-markdown>` | 同事项描述显示 Markdown | `text`；带 `checkable` 时可点按勾选框，`change` 的 `detail.text` 是修改后的文字，由插件保存 |
- 颜色、字号、圆角和间距用 `--nt-` 开头的主题变量：`--nt-surface`、`--nt-surface-container`、`--nt-group`、`--nt-text`、`--nt-text-variant`、`--nt-outline`、`--nt-outline-variant`、`--nt-primary`、`--nt-on-primary`、`--nt-primary-container`、`--nt-on-primary-container`、`--nt-success`、`--nt-warn`、`--nt-on-warn`、`--nt-error`、`--nt-error-container`、`--nt-press`，图表用 `--nt-chart-1` 到 `--nt-chart-5`，还有 `--nt-font`、`--nt-font-size`、`--nt-line-height`、`--nt-radius`、`--nt-radius-small`、`--nt-space`。换主题、深浅色和字号时，页面跟着变。

## 主题

`plugin.json` 的 `themes` 里每个主题是 `{id, name, base, light, dark}`：`base` 是自带的 `default`、`plain`、`paper` 之一，圆角、间距和动效跟着它；主色跟着用户选的主题色。`light`、`dark` 给同样的变量，要么只给字体，要么连颜色一起给，颜色一个不少：

- 颜色：`surface`、`surface-low`、`surface-container`、`surface-high`、`group`、`text`、`text-variant`、`outline`、`outline-variant`、`warn`、`on-warn`、`error`、`error-container`，写 `#RRGGBB`
- 字体：`font`，逗号隔开的 1 到 5 个字体名，排在 `base` 的字体前面

文字在底色上看不清的主题无法安装，`npm run check` 写明是哪一对、差多少：`text` 在五层底色上、`text-variant` 在 `surface` 和 `group` 上、`on-warn` 在 `warn` 上、`error` 在 `error-container` 上至少 4.5:1；`text-variant` 在另外三层上、`error` 和 `warn` 在五层底色上、`outline` 在 `surface` 和 `group` 上至少 3:1；各个主题色的主色在五层底色上也要至少 4.5:1。所以浅色的底色要够浅，深色的底色够深、文字够浅。

## 数据怎么存

- 引用事项和文件夹存 ID。一次操作的改动放进一个 `nt.apply`，用户撤销时是一步。
- `data` 只用于重画，不在其中写数据；按数据计算的，事件只当提示，见[事件](#事件)。
- `nt.storage` 的同一个键，几台设备都写时以后到服务器的为准。一个键存一件事，不把整份列表或计数放进一个键；一件事只该记一次时，用它开始时定下的 ID 作键。
- 后台少做事，定时器不短于 1 分钟；只该在一台设备上跑的写 `"one_device": true`。

## 各端的差别

插件在网页和 Android、iOS、鸿蒙、macOS、Windows、Linux 的 App 里都能运行，写的是同一份代码，差别在：

- 通知：网页上不能发；桌面 App 退出后不发，再打开时补上，已经弹出的收不回；鸿蒙上由系统日历发出，点开的是日历里的日程，现在就发的发不出来。
- 后台：手机上 App 退到后台时暂停，回到前台再接着跑。
- 开发者模式：只在网页版和桌面 App 上有。
- 桌面的菜单栏小窗、桌面小组件和 Android 的快速添加卡片里不运行插件。

## 规范

照着写，插件才像 NextTodo 的一部分。`npm run check -- --strict` 能查的会查出来。

- 先为手机单手操作设计，点按的地方不小于 44 px；窄的和宽的窗口里都要能用（看 `nt.context.layout`）。
- 不自带颜色和字体；深浅色、主题、系统字号和界面语言都要跟着变。提示、确认、选事项、文件夹和日子用 `nt.ui`，日期用 `nt.format`。
- 文案用 NextTodo 的叫法：事项、文件夹、截止、开始、完成；名字、介绍和界面至少有中文和英文。
- 权限只要用得上的，联网写明网站，确实要任意网站才写 `*`。

## 版本

- 接口有版本，`api` 写要哪个。同一个大版本里只加不改；不兼容的改动攒到下一个大版本，一年最多一次，旧的插件再能用 12 个月。
- 新接口先放在 `nt.experimental` 下试用，只在开发者模式和从文件安装的插件里能用。
- 插件更新后改了数据的格式，自己在读到旧格式时迁移。用户退回上一个版本时，插件的数据回到更新前。

## 发布

仓库须公开，其他人才能从 GitHub 安装；不公开的插件，请让用户从文件安装。

1. `npm run build` 没有错误，`npm run check -- --strict` 没有提示；在手机和电脑、浅色和深色、中文和英文下各看一遍。
2. 改 `plugin.json` 的 `version`，提交（含 `package-lock.json`，发布时按它安装依赖）；打带说明的标签并推送：`git tag -a v1.0.1 -m "更新说明"`，`git push origin v1.0.1`。模板的 GitHub Actions 检查后发 Release，标签的说明就是更新说明。
3. 想进“添加插件”里的社区插件列表，给 [nexttodo-plugins](https://github.com/JunieXD/nexttodo-plugins) 提 PR，在 `plugins.json` 里加一项。列表只查格式和规范，不审核。

用户遇到插件出问题时如何处理，见[使用插件](./using-plugins#出问题时)。
