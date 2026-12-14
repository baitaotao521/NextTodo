---
name: nexttodo-plugin
description: 写、改和发布 NextTodo 插件：从模板开始，写 plugin.json 和页面，用全局 nt 接口、NextTodo 的组件和主题变量，打包、检查、发布和加进社区列表。用户要给 NextTodo 写插件、改插件、问插件能做什么，或者仓库里有 plugin.json 和 @nexttodo/plugin 时使用。
---

# 写 NextTodo 插件

NextTodo 是以先后关系为核心的待办应用。插件给它加页面、文件夹视图、面板、菜单项、事项的小标签、设置页、后台和主题，在手机和电脑的各端运行。

一个插件是一个 GitHub 仓库，每个版本是一个 Release，附件 `plugin.zip` 里根目录是 `plugin.json`，加上它写到的 HTML 页面、图标和截图。每个页面运行在一个沙箱 iframe 里，只能通过全局的 `nt` 和 NextTodo 打交道。

## 开始

- 新插件从模板开始：`https://github.com/JunieXD/nexttodo-plugin-template`（TypeScript 和 Vite），可以参考两个例子 `JunieXD/nexttodo-pomodoro`（番茄钟）和 `JunieXD/nexttodo-habits`（习惯打卡）。
- 要 Node.js 22.12 或更新的版本。`npm install`，`npm run build` 打出 `dist/plugin.zip`，`npm run check` 检查它。
- 试插件：在 NextTodo 的“设置 → 插件 → 添加插件 → 从文件安装”里选 `dist/plugin.zip`。之后 `npm run dev`，在网页版或桌面 App 的“设置 → 插件”里打开“开发者模式”，改了页面几秒内重新加载；改了 `plugin.json` 要重新打包、从文件安装。手机上每次改完重新打包、从文件安装。
- 写给开发者的文档在官网“开发插件”：https://juniexd.github.io/NextTodo/guide/plugins

## 去哪里查

以装好的 `@nexttodo/plugin` 为准，不凭印象写：

| 要查的 | 文件 |
|---|---|
| `nt` 的每个接口、事件和数据的类型 | `node_modules/@nexttodo/plugin/types/plugins/api.d.ts` |
| 事项、文件夹等实体的字段 | `node_modules/@nexttodo/plugin/types/api/types/*.d.ts` |
| `plugin.json` 的全部字段 | `node_modules/@nexttodo/plugin/plugin.schema.json` |

## plugin.json

- 必填：`name`、`description`（都写中文和英文，`{"zh": "番茄钟", "en": "Pomodoro"}`）、`author`、`version`（语义化版本，和 Release 的标签一致）、`api`（如 `"1.0"`）、`categories`（1 到 3 个：`view` `focus` `habit` `stats` `reminder` `integration` `theme` `tool`）、`icon`（SVG）、`screens`（`phone`、`computer`，只写试过的）。
- 扩展点，各指向一个 HTML 文件：`pages`、`views`（文件夹视图）`{id, title, icon, file}`，`panels` `{id, at: "detail" | "next", file}`，`menus` `{id, on: "task" | "folder", title, file}`，`settings`、`background`。
- 不能有 Schema 以外的字段，所以不写 `$schema`。
- 介绍写在 `README.md`（英文 `README.en.md`），显示在安装的确认框和详情页，一开始只显示前 4 行：开头先写清插件做什么，开发说明放后面。
- 插件 ID 是 GitHub 仓库 `所有者/仓库名`；从文件安装的是 `file/` 加英文名。

## 权限

只要用得上的；没要的接口直接报错。

| 权限 | 能做什么 |
|---|---|
| 不要权限 | 自己的界面、`nt.storage`、`nt.badges`、主题 |
| `read` | `nt.data()`，事项的事件 `task.*` |
| `write` | `nt.apply` 改事项、文件夹、依赖和标签，含 `read` |
| `network` | 连 `network` 写明的网站，同时写 `network_reason` |
| `notify` | `nt.notify` |

## 页面怎么写

- 每个页面一个 HTML 文件，脚本、样式和图片都打进页面（模板的 build 会做），不从网上加载脚本。
- 联网只能用 HTTPS，连 `network` 写明的网站。
- 页面里的表单提交不了：用按钮的点击和输入框的回车（回车时看 `e.isComposing`，别打断输入法）。
- 界面用 NextTodo 放进页面的组件，不自己画：`<nt-button variant="tonal|text|danger">`、`<nt-row clickable chevron>`（插槽 `sub`、`end`）、`<nt-switch checked>`、`<nt-segmented value>`（里面放 `<option>`）、`<nt-badge color="primary|error|warn|neutral">`、`<nt-icon name>`、`<nt-empty icon>`（插槽 `sub`）、`<nt-task task="事项 ID">`（要 `read`）、`<nt-markdown text="…" checkable>`（显示事项描述这类 Markdown，不要自己转 HTML；`checkable` 时点勾选框发出 `change`，`detail.text` 是改后的文字，插件自己存）、`<nt-select value>`（下拉框，里面放 `<option>`）、`<nt-stepper value min max step>`（数字）；`<nt-switch>`、`<nt-segmented>`、`<nt-select>`、`<nt-stepper>` 改了都发出 `change`。普通的 `button`、`input`、`textarea` 也已经是 NextTodo 的样子；下拉框用 `<nt-select>`，普通的 `select` 点开是系统的列表。
- 颜色、字号、圆角和间距只用主题变量，不写死颜色：`--nt-surface`、`--nt-surface-container`、`--nt-group`、`--nt-text`、`--nt-text-variant`、`--nt-outline`、`--nt-outline-variant`、`--nt-primary`、`--nt-on-primary`、`--nt-primary-container`、`--nt-on-primary-container`、`--nt-success`、`--nt-warn`、`--nt-on-warn`、`--nt-error`、`--nt-error-container`、`--nt-press`，图表用 `--nt-chart-1` 到 `--nt-chart-5`，还有 `--nt-font`、`--nt-font-size`、`--nt-line-height`、`--nt-radius`、`--nt-radius-small`、`--nt-space`。这样换主题、深浅色和字号时跟着变。
- 先按手机单手操作设计，点按的地方不小于 44 px；`nt.context.layout` 是 `narrow` 还是 `wide`，窄的和宽的都要能用。这台设备做不到的（`nt.context.can`），把入口藏起来。
- 界面文字跟着 `nt.context.language`（`zh`、`en`），用 NextTodo 的叫法：事项、文件夹、截止、开始、完成。提示、确认、选事项、文件夹和日子用 `nt.ui`，日期用 `nt.format` 写。

## 通知

`nt.notify.schedule({id, at, title, body})` 到点在这台设备上发通知，要 `notify` 权限：同一个 `id` 再排一次换掉前一条，`at` 最晚 30 天后，早于现在的现在就发（鸿蒙上现在就发的发不出来），`title` 最多 100 字、`body` 最多 500 字，每个插件最多排着 20 条；`cancel(id)` 连已经弹出的一起收回（桌面上已经弹出的收不回）。在各端的 App 上能发，网页上不能（桌面 App 退出后不发，再打开时补上），先看 `nt.context.can.notify`，不能发的把入口藏起来。

## 数据

- `nt.storage` 是插件自己的数据，最多 1 MB，同步到用户的各台设备；按 key 存 JSON，值不能是 `null`，删除用 `remove`。
- 引用事项和文件夹存 ID。新建的事项、文件夹的 ID 用 `nt.id()` 生成：服务端只收 UUIDv7，`crypto.randomUUID()` 生成的会被拒绝。一次操作的改动放进一个 `nt.apply`，用户撤销时是一步。
- 写入（`nt.apply`、`nt.storage`、`nt.badges`、`nt.notify`）每个插件每台设备每分钟最多 60 次，一次调用算一次。给很多事项加小标签用 `nt.badges.set({事项 ID: 标签或 null, …})` 一次给完，不要逐个 `set`。
- `data` 事件只用来重画，不在里面写数据；按数据算，不轮询。有 `read` 的事项、文件夹这些变了时收到（别的设备和 agent 改的也算），没有的只在 `nt.storage` 变了时收到；自己写 `nt.storage` 也会引来它，处理时别又写一遍。后台收不到 `data`。
- `task.created`、`task.completed`、`task.updated`、`task.deleted` 只来自用户在这台设备界面里的改动，别的设备、agent 和插件改的不来，错过的不补：只当提示，按 `nt.data()` 算。
- “今天”按这台设备的时区算，用 `getFullYear()`、`getMonth()`、`getDate()` 拼出 `YYYY-MM-DD`；`toISOString()` 是 UTC 的日期，北京时间早上 8 点前会差一天。显示“今天”的页面自己在午夜重画：数据没变，`data` 不会来。
- 小标签不会自己消失：事项不再符合时传 `null` 去掉；先 `nt.badges.list()` 看加过哪些。
- 后台少做事，定时器不短于 1 分钟；只该在一台设备上跑的写 `"one_device": true`。
- `nt.storage` 的同一个键，几台设备都写时以后到服务端的为准，离线时写的联网后才到。所以一个键存一件事，不把一整份列表或计数放进一个键：两台设备各打一次卡，后到的整份会盖掉先到的。
- 一件事只该记一次时（比如一个番茄结束），给它一个开始时就定下的 ID，用 ID 作键写一条记录：几台设备、几个页面都写，也只是同一个键的同一个值；计数从记录算，不另存。

## 主题

`plugin.json` 的 `themes` 里每个主题 `{id, name, base, light, dark}`：`base` 是 `default`、`plain`、`paper` 之一，圆角、间距和动效跟着它；`light`、`dark` 给同样的变量，要么只给字体，要么连颜色一起给，颜色一个不少：

- 颜色：`surface`、`surface-low`、`surface-container`、`surface-high`、`group`、`text`、`text-variant`、`outline`、`outline-variant`、`warn`、`on-warn`、`error`、`error-container`，写 `#RRGGBB`
- 字体：`font`，逗号隔开的 1 到 5 个字体名，不加引号

对比度不够的 `nexttodo-plugin check` 直接报错、装不上：`text` 在五层底色上、`text-variant` 在 `surface` 和 `group` 上、`on-warn` 在 `warn` 上、`error` 在 `error-container` 上至少 4.5:1；`text-variant` 在另外三层上、`error` 和 `warn` 在五层底色上、`outline` 在 `surface` 和 `group` 上至少 3:1。主色跟着用户选的主题色，主题不给，但它也要看得清：主色在五层底色上至少 4.5:1，文字在主题色的容器色（月历里有完成记录的日子）上 `text` 至少 4.5:1、`text-variant` 至少 3:1。所以浅色的底色要够浅，深色的底色够深、文字够浅。

## 发布前自查

1. `npm run build` 没有类型错误，`npm run check -- --strict` 没有一条提示。仓库要公开，别人才能从 GitHub 安装。
2. 在手机和电脑上、浅色和深色、中文和英文下各看一遍；没有数据、数据很多时也看一遍。
3. 改 `plugin.json` 的 `version`，提交（`package-lock.json` 也要提交，发布的 Actions 用 `npm ci` 按它装依赖）；打带说明的标签并推送（`git tag -a v1.0.1 -m "更新说明"`），模板的 GitHub Actions 检查后发 Release。
4. 要进社区列表，给 `JunieXD/nexttodo-plugins` 提 PR，在 `plugins.json` 里加一项，见那个仓库的 README。用了 `nt.experimental` 的不收。
