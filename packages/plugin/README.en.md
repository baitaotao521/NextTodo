# @nexttodo/plugin

[简体中文](README.md)

Types and commands for writing [NextTodo](https://github.com/JunieXD/NextTodo) plugins. The quickest start is the template [nexttodo-plugin-template](https://github.com/JunieXD/nexttodo-plugin-template), which already has this package set up. The full guide is [Write a plugin](https://juniexd.github.io/NextTodo/en/guide/plugins) on the website.

```sh
npm install -D @nexttodo/plugin vite
```

Needs Node.js 22.12 or later.

## Types

The global `nt` and the types of tasks, folders and the other entities, the very ones NextTodo uses. Add to `tsconfig.json`:

```json
{ "compilerOptions": { "types": ["@nexttodo/plugin"] } }
```

```ts
import type { Task } from "@nexttodo/plugin";

const { tasks } = await nt.data();
const ready: Task[] = tasks.filter((t) => t.status === "ready");
```

The JSON Schema of `plugin.json` is `@nexttodo/plugin/plugin.schema.json`. `plugin.json` can't have fields of its own, so don't write `$schema` in it: associate the schema in your editor instead, as in VS Code's `.vscode/settings.json`:

```json
{ "json.schemas": [{ "fileMatch": ["plugin.json"], "url": "./node_modules/@nexttodo/plugin/plugin.schema.json" }] }
```

## Commands

Run them in the plugin's root, where its `plugin.json` is:

| Command | What it does |
|---|---|
| `nexttodo-plugin build` | Builds each page `plugin.json` names, with its scripts, styles and pictures, into one HTML file with Vite, and packs them with the icons, screenshots and `README.md` into `dist/plugin.zip`, unpacked in `dist/plugin/` too |
| `nexttodo-plugin check [plugin.zip]` | Checks a package, `dist/plugin.zip` unless given: why it can't be installed, or each place it goes against the rules for plugins; the same code NextTodo installs plugins with |
| `nexttodo-plugin check --strict` | Also fails on what goes against the rules; the community list checks this way with the newest version, so run `npm i -D @nexttodo/plugin@latest` before opening a pull request |

## License

MIT
