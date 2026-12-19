---
name: nexttodo-plugin
description: 写、改和发布 NextTodo 插件：从模板开始，写 plugin.json 和页面，用全局 nt 接口、NextTodo 的组件和主题变量，打包、检查、发布和加进社区列表。用户要给 NextTodo 写插件、改插件、问插件能做什么，或者仓库里有 plugin.json 和 @nexttodo/plugin 时使用。
---

# 写 NextTodo 插件

写插件要知道的都在官网的“开发插件”这一页，动手前从头到尾读一遍：https://juniexd.github.io/NextTodo/guide/plugins （英文版 https://juniexd.github.io/NextTodo/en/guide/plugins）。规则只写在那一页，这里不另抄一份；读不到网页时，看下面的类型和两个例子。

## 去哪里查

以装好的 `@nexttodo/plugin` 为准，不凭印象写：

| 要查的 | 在哪 |
|---|---|
| `nt` 的每个接口、事件和数据的类型 | `node_modules/@nexttodo/plugin/types/plugins/api.d.ts` |
| 事项、文件夹等实体的字段 | `node_modules/@nexttodo/plugin/types/api/types/*.d.ts` |
| `plugin.json` 的全部字段 | `node_modules/@nexttodo/plugin/plugin.schema.json` |
| 新插件从哪开始 | 模板 `https://github.com/JunieXD/nexttodo-plugin-template` |
| 完整的例子 | `JunieXD/nexttodo-pomodoro`（番茄钟）、`JunieXD/nexttodo-habits`（习惯打卡） |

## 最容易写错的

那一页都写了，这几条最常出错，先对一遍：

- 数据先用本体的（事项、文件夹、完成记录），写不成事项的才放 `nt.storage`；插件内部的事项放进插件自己 `hidden` 的文件夹。要按时提醒用户、要上日历的，写成插件文件夹里的事项，用 `show` 选出现在哪里，用本体的提醒和日历，不自己拿 `nt.notify` 定时。见“数据怎么设计”“插件的文件夹”。
- 新建的 ID 用 `nt.id()`，删掉的 ID 不再用；一次操作一个 `nt.apply`。
- 不轮询：设置页改的 `nt.storage` 也会让别的页面收到 `data`，在里面重读；后台的定时器不短于 1 分钟。见“常见的坑”。
- 样子跟着主题，不自带颜色、字体和圆角：一块块的内容放进 `<nt-card>`，按钮、开关、分段选择、下拉框用 NextTodo 的组件；自己画的圆角用 `--nt-radius`（卡片）、`--nt-radius-button`（按钮）、`--nt-radius-small`（输入框），写死的 `border-radius` 在简洁、纸张主题下和 NextTodo 对不上。见“页面怎么写”。
- agent 要能用的功能写成动作（`plugin.json` 的 `agent` 加后台的 `nt.actions.handle`），见“给 agent 用”。
- 给用户试用：第一次打包、请用户从文件安装后，在后台运行 `npm run dev` 并一直开着，请用户在网页版或桌面 App 里打开开发者模式，之后改完不用再让用户安装。见“开发者模式”。
- 发布前按那一页的“发布”自查，`npm run check -- --strict` 不能有一条提示。
