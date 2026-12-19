#!/usr/bin/env node
// The command line of @nexttodo/plugin (docs/design/plugins/develop.md#文档模板和工具): `build` makes a plugin's package from its
// plugin.json and pages, `dev` builds it again as its files change for NextTodo's developer mode, `check` says
// what keeps a package from being installed or goes against the rules for plugins, with the server's own checks
// (crates/plugin-check).

import { existsSync, mkdirSync, readFileSync, rmSync, statSync, watch, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, normalize, resolve, sep } from "node:path";
import { crc32 } from "node:zlib";

const zh = /^zh/i.test(process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || "");
/** @param {string} chinese @param {string} english */
const say = (chinese, english) => (zh ? chinese : english);

/** @typedef {import("../types/api/types/Manifest.js").Manifest} Manifest */

/** The browsers NextTodo runs on, the oldest of each, as the app is built for (apps/web/vite.config.ts). */
const TARGET = ["chrome99", "edge111", "firefox114", "safari16.4", "ios16.4"];

/** Builds each page plugin.json names into one HTML file with its scripts, styles and pictures, and packs them
 * with the other files it names into dist/plugin.zip, unpacked in dist/plugin/ too. */
async function build() {
  /** @type {Manifest} */
  const manifest = JSON.parse(readFileSync("plugin.json", "utf8"));
  const { build: vite } = await import("vite");
  rmSync("dist", { recursive: true, force: true });
  const files = new Map([["plugin.json", readFileSync("plugin.json")]]);
  for (const page of new Set(pages(manifest))) {
    const out = join("dist", ".pages");
    await vite({
      root: process.cwd(),
      base: "./",
      logLevel: "warn",
      publicDir: false,
      plugins: [inline()],
      build: {
        target: TARGET,
        outDir: out,
        emptyOutDir: true,
        modulePreload: false,
        assetsInlineLimit: () => true,
        rolldownOptions: { input: resolve(page), output: { codeSplitting: false } },
      },
    });
    files.set(page, readFileSync(join(out, page)));
  }
  for (const file of [...named(manifest), ...["README.md", "README.en.md"].filter((f) => existsSync(f))]) {
    if (!files.has(file)) files.set(file, readFileSync(file));
  }
  rmSync(join("dist", ".pages"), { recursive: true, force: true });
  for (const [file, data] of files) {
    mkdirSync(dirname(join("dist", "plugin", file)), { recursive: true });
    writeFileSync(join("dist", "plugin", file), data);
  }
  writeFileSync(join("dist", "plugin.zip"), zip(files));
  console.log(say("已打包 dist/plugin.zip", "Built dist/plugin.zip"));
}

/** The HTML files of plugin.json `m`: its pages, views, panels, menu items, dialogs, settings and background.
 * @param {Manifest} m */
function pages(m) {
  return [
    ...[...(m.pages ?? []), ...(m.views ?? [])].map((p) => p.file),
    ...(m.panels ?? []).map((p) => p.file),
    ...[...(m.menus ?? []), ...(m.dialogs ?? [])].map((p) => p.file),
    ...[m.settings, m.background].filter((f) => f != null),
  ];
}

/** The other files plugin.json `m` names: its icons, its screenshots, and its themes' pictures, fonts, sounds and
 * icons.
 * @param {Manifest} m */
function named(m) {
  return [
    m.icon,
    ...(m.screenshots ?? []),
    ...[...(m.pages ?? []), ...(m.views ?? [])].map((p) => p.icon),
    ...(m.themes ?? []).flatMap((t) => [
      ...[t.images, t.empty, t.header].flatMap((i) => (i ? [i.light, i.dark] : [])),
      ...(t.options ?? []).flatMap((o) => [o.on, ...(o.choices ?? [])]).flatMap((v) => (v?.images ? [v.images.light, v.images.dark] : [])),
      ...(t.fonts ?? []).map((f) => f.file),
      ...(t.sound ? [t.sound] : []),
      ...Object.values(t.sounds ?? {}),
      ...Object.values(t.icons ?? {}),
    ]),
  ];
}

/** Puts a page's scripts and styles in it, as each page of a plugin is one file (docs/design/plugins/package.md#插件包).
 * @returns {import("vite").Plugin} */
function inline() {
  /** The `name` tag whose `attribute` is `file`, its value quoted either way or not, as HTML has it.
   * @param {string} name @param {string} attribute @param {string} file */
  const tag = (name, attribute, file) => {
    const path = `[^"'\\s>]*${file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`;
    return new RegExp(`<${name}\\b[^>]*\\b${attribute}=(?:"${path}"|'${path}'|${path}(?=[\\s>]))[^>]*>(</${name}>)?`);
  };
  return {
    name: "nexttodo-plugin-inline",
    // After Vite's own, which fill in what the chunks import.
    generateBundle: {
      order: "post",
      handler(_, bundle) {
        for (const page of Object.values(bundle)) {
          if (page.type !== "asset" || !page.fileName.endsWith(".html")) continue;
          let html = String(page.source);
          for (const [name, item] of Object.entries(bundle)) {
            const [pattern, written] =
              item.type === "chunk"
                ? [tag("script", "src", name), `<script type="module">${item.code.replaceAll("</script", "<\\/script")}</script>`]
                : name.endsWith(".css")
                  ? [tag("link", "href", name), `<style>${String(item.source).replaceAll("</style", "<\\/style")}</style>`]
                  : [];
            if (!pattern || !written) continue;
            if (!pattern.test(html)) {
              this.error(say(`没能把 ${name} 放进 ${page.fileName}：页面里找不到对它的引用`, `Couldn't put ${name} into ${page.fileName}: the page doesn't refer to it`));
            }
            html = html.replace(pattern, () => written);
            delete bundle[name];
          }
          // Vite leaves these to the browser, as a `data:` address the plugin's frame doesn't load.
          // A tag ends at the first `>` outside quotes, as HTML reads it.
          const links = html.match(/<link\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi) ?? [];
          if (links.some((link) => /\bstylesheet\b/i.test(link) && /\bhref\s*=\s*["']?data:/i.test(link))) {
            this.error(say(`${page.fileName} 里带 media 或 disabled 的样式表放不进页面：请改用 CSS 里的 @media`, `${page.fileName}: a stylesheet with media or disabled can't be put into the page; use @media in the CSS instead`));
          }
          page.source = html;
        }
      },
    },
  };
}

/** A zip of `files`, stored as they are, as NextTodo keeps packages; without dates, so the same files make the
 * same zip.
 * @param {Map<string, Buffer>} files */
function zip(files) {
  /** @type {Buffer[]} */
  const parts = [];
  /** @type {Buffer[]} */
  const central = [];
  let offset = 0;
  for (const [name, data] of files) {
    const path = Buffer.from(name);
    const sum = crc32(data);
    // Version 2.0, names in UTF-8, stored, 1980-01-01.
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(sum, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(path.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt16LE(0x21, 14);
    entry.writeUInt32LE(sum, 16);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(path.length, 28);
    entry.writeUInt32LE(offset, 42);
    parts.push(local, path, data);
    central.push(entry, path);
    offset += local.length + path.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.size, 8);
  end.writeUInt16LE(files.size, 10);
  end.writeUInt32LE(central.reduce((n, b) => n + b.length, 0), 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...central, end]);
}

/** The types of the files a package has, by extension (crates/plugin-check). */
const TYPES = { ".html": "text/html", ".json": "application/json", ".md": "text/markdown", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };

/** Builds the plugin, and again as its files change, serving dist/plugin/ to NextTodo's developer mode at
 * 127.0.0.1 on `--port`, 5174 unless said; `/version` is when it started and how many times it has built since:
 * restarted, another plugin built as often is still told apart.
 * @param {string[]} args */
async function dev(args) {
  const at = args.indexOf("--port");
  const port = at < 0 ? 5174 : Number(args[at + 1]);
  const started = Date.now();
  let version = 0;
  /** Whether files changed while building: it builds once more after. */
  let changed = false;
  let building = false;
  const again = async () => {
    if (building) return void (changed = true);
    building = true;
    try {
      await build();
      version += 1;
    } catch (e) {
      console.error(e instanceof Error ? e.message : e);
    }
    building = false;
    if (changed) {
      changed = false;
      await again();
    }
  };
  createServer((req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    // Asked first by a page on the internet, as Chrome does of one on this computer.
    res.setHeader("Access-Control-Allow-Private-Network", "true");
    res.setHeader("Cache-Control", "no-store");
    const path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
    if (path === "/version") return res.end(`${started}.${version}`);
    const file = normalize(join("dist", "plugin", path));
    if (req.method !== "GET" || !file.startsWith(join("dist", "plugin") + sep) || !existsSync(file) || !statSync(file).isFile()) {
      res.statusCode = req.method === "OPTIONS" ? 204 : 404;
      return res.end();
    }
    res.setHeader("Content-Type", TYPES[/** @type {keyof typeof TYPES} */ (extname(file).toLowerCase())] ?? "application/octet-stream");
    res.end(readFileSync(file));
  }).listen(port, "127.0.0.1", () =>
    console.log(say(`开发服务器：http://127.0.0.1:${port}，在 NextTodo 的设置“插件”里打开开发者模式`, `Dev server: http://127.0.0.1:${port}; turn on developer mode in NextTodo's Settings → Plugins`)),
  );
  await again();
  /** @type {NodeJS.Timeout | undefined} */
  let timer;
  watch(".", { recursive: true }, (_, name) => {
    if (!name || /^(dist|node_modules|\.git)([\\/]|$)/.test(name)) return;
    clearTimeout(timer);
    timer = setTimeout(() => void again(), 100);
  });
}

/** Checks a package, dist/plugin.zip unless said; with `--strict`, against the rules too, as the community list
 * does (docs/design/plugins/install.md).
 * @param {string[]} args */
async function check(args) {
  const file = args.find((a) => !a.startsWith("--")) ?? join("dist", "plugin.zip");
  const { check } = await import("../wasm/nexttodo_plugin_check.js");
  const report = JSON.parse(check(readFileSync(file), zh ? "zh" : "en"));
  if (report.error) {
    console.error(say(`✗ 装不上：${report.error}`, `✗ Can't be installed: ${report.error}`));
    process.exit(1);
  }
  const { name, version } = report.manifest;
  const plugin = `${(zh ? name.zh : name.en) ?? Object.values(name)[0]} ${version}`;
  for (const w of report.warnings) console.warn(`- ${w}`);
  const n = report.warnings.length;
  if (!n) console.log(say(`✓ ${plugin} 可以安装，符合开发规范`, `✓ ${plugin} can be installed and keeps to the rules`));
  else console.log(say(`${plugin} 可以安装，有 ${n} 处不符合开发规范`, `${plugin} can be installed, but goes against the rules in ${n} places`));
  if (args.includes("--strict") && n) process.exit(1);
}

const [command, ...args] = process.argv.slice(2);
if (command === "build") await build();
else if (command === "dev") await dev(args);
else if (command === "check") await check(args);
else {
  console.error(say("用法：nexttodo-plugin build | dev [--port 5174] | check [plugin.zip] [--strict]", "Usage: nexttodo-plugin build | dev [--port 5174] | check [plugin.zip] [--strict]"));
  process.exit(2);
}
