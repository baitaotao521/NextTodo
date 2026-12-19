# @nexttodo/plugin

[English](README.en.md)

写 [NextTodo](https://github.com/JunieXD/NextTodo) 插件用的类型和命令。从模板 [nexttodo-plugin-template](https://github.com/JunieXD/nexttodo-plugin-template) 开始最快，它已经配好了这个包。完整的开发文档见官网[开发插件](https://juniexd.github.io/NextTodo/guide/plugins)。

```sh
npm install -D @nexttodo/plugin vite
```

需要 Node.js 22.12 或更新的版本。

## 类型

全局的 `nt`，以及事项、文件夹这些实体的类型，和 NextTodo 自己用的是同一份。在 `tsconfig.json` 里加上：

```json
{ "compilerOptions": { "types": ["@nexttodo/plugin"] } }
```

```ts
import type { Task } from "@nexttodo/plugin";

const { tasks } = await nt.data();
const ready: Task[] = tasks.filter((t) => t.status === "ready");
```

`plugin.json` 的 JSON Schema 在 `@nexttodo/plugin/plugin.schema.json`。`plugin.json` 不能有多余的字段，所以不要写 `$schema`，在编辑器里关联，比如 VS Code 的 `.vscode/settings.json`：

```json
{ "json.schemas": [{ "fileMatch": ["plugin.json"], "url": "./node_modules/@nexttodo/plugin/plugin.schema.json" }] }
```

## 命令

在插件的根目录（有 `plugin.json` 的地方）运行：

| 命令 | 做什么 |
|---|---|
| `nexttodo-plugin build` | 用 Vite 把 `plugin.json` 写的每个页面连同它的脚本、样式和图片打成一个 HTML 文件，和图标、截图、`README.md` 一起打出 `dist/plugin.zip`，`dist/plugin/` 里是解开的样子 |
| `nexttodo-plugin check [plugin.zip]` | 检查插件包，默认是 `dist/plugin.zip`：装不上的说明原因，不合开发规范的逐条列出；和 NextTodo 安装插件时用的是同一份代码 |
| `nexttodo-plugin check --strict` | 不合开发规范也算不过；社区列表用最新版这样查，提 PR 前先 `npm i -D @nexttodo/plugin@latest` |

## 许可证

MIT
