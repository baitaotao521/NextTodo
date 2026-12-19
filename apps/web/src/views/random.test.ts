// Random UI tests (docs/random-tests.md#界面): the built web app from a real server in a real browser, clicked
// about by a seed, with what must never happen checked after every step.

import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, type BrowserContext, type Page, chromium, errors, webkit } from "playwright";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { Due } from "../api/types/Due";
import type { Op } from "../api/types/Op";
import type { Session } from "../api/types/Session";

/** The server and the web app built for it, which random.sh gives: without them this is skipped. */
const SERVER = process.env.UI_SERVER;
const WEB = process.env.UI_WEB;
const BATCH = Number(process.env.RANDOM_SEED ?? 1);
const RUNS = Number(process.env.UI_RUNS ?? 2);
/** Where a failing run leaves its screenshots and steps. */
const OUT = process.env.RANDOM_OUTPUT_DIR ?? tmpdir();
const STEPS = 100;
/** How often the two devices are compared, in steps. */
const COMPARE_EVERY = 20;
const PASSWORD = "random-ui-1";
/** The devices' time zone; their clocks are the computer's, which the data's dates are from. A fixed one
 * (Playwright's `clock.install`) keeps screenshots from ever being taken. */
const ZONE = "Asia/Shanghai";

/** sfc32, from the batch's seed and the run's number. */
function random(a: number, b: number) {
  let c = 0x9e3779b9;
  let d = 1;
  const next = () => {
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 2 ** 32;
  };
  for (let i = 0; i < 15; i++) next();
  const int = (n: number) => Math.floor(next() * n);
  return { next, int, chance: (p: number) => next() < p, pick: <T,>(list: readonly T[]) => list[int(list.length)] };
}
type Random = ReturnType<typeof random>;

let server: ChildProcess | undefined;
let dir = "";
let base = "";
let admin = "";

async function call<T>(method: string, path: string, secret?: string, body?: unknown): Promise<T> {
  const res = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: { "content-type": "application/json", ...(secret && { authorization: `Bearer ${secret}` }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text}`);
  return (text ? JSON.parse(text) : null) as T;
}

/** The day `off` days from today, where the devices are. */
const day = (off: number) => new Date(Date.now() + off * 86_400_000).toLocaleDateString("sv", { timeZone: ZONE });

/** A user of their own, with some folders, tasks and dependencies the seed makes. */
async function user(r: Random, name: string) {
  const { code } = await call<{ code: string }>("POST", "/invites", admin);
  const s = await call<Session>("POST", "/auth/register", undefined, { invite: code, username: name, password: PASSWORD, display_name: name, device: "seed" });
  const folders: string[] = [];
  const ops: Op[] = [];
  for (const title of ["装修", "Thesis", "厨房", "旅行"].slice(0, 1 + r.int(4))) {
    const id = uuidv7();
    ops.push({ op: "folder.create", id, name: title, ...(folders.length && r.chance(0.5) && { parent_id: r.pick(folders) }) });
    folders.push(id);
  }
  const titles = ["量尺寸", "选橱柜", "Order tiles", "下单", "交周报", "Write the abstract", "每天背单词", "买菜", "订机票", "整理照片", "一个很长很长很长很长很长很长很长很长的标题，看看摆不摆得下"];
  const tasks: string[] = [];
  for (const title of titles.slice(0, 6 + r.int(titles.length - 5))) {
    const id = uuidv7();
    const off = r.int(12) - 4;
    const due: Due | undefined = r.chance(0.5)
      ? { date: day(off), ...(r.chance(0.3) && { time: `${String(8 + r.int(12)).padStart(2, "0")}:00` }), ...(r.chance(0.25) && { repeat: { every: 1, unit: r.pick(["day", "week"] as const), from: "due" } }) }
      : undefined;
    // What repeats goes on rather than ends.
    const done = !due?.repeat && r.chance(0.15);
    ops.push({
      op: "task.create",
      id,
      title,
      ...(folders.length && r.chance(0.7) && { folder_id: r.pick(folders) }),
      ...(due && { due }),
      // Not after it is due.
      ...(r.chance(0.2) && { start: day(due ? Math.min(r.int(5), off) : r.int(5)) }),
      ...(r.chance(0.2) && { tags: [r.pick(["生活", "work", "急"])] }),
      ...(done && { done: true }),
    });
    tasks.push(id);
  }
  // Along the order made, so that they make no cycle; between tasks in one place only, the user's own.
  for (let a = 0; a < tasks.length; a++) for (let b = a + 1; b < tasks.length; b++) if (r.chance(0.12)) ops.push({ op: "dep.add", before: tasks[a], after: tasks[b] });
  await call("POST", "/mutations", s.secret, { id: uuidv7(), ops });
  return s.user.username;
}

type Problem = { kind: string; step: number; text: string };

/** What a run is on: the browser, its window and language, light or dark. */
function setting(r: Random) {
  const width = r.pick([320, 390, 768, 1280]);
  return { engine: r.pick(["chromium", "webkit"] as const), width, phone: width < 700, lang: r.pick(["zh-CN", "en"]), scheme: r.pick(["light", "dark"] as const) };
}
type Setting = ReturnType<typeof setting>;

/** A device: its own browser storage, signed in as `name`. */
async function device(browser: Browser, s: Setting, name: string, problems: Problem[], at: () => number) {
  const context = await browser.newContext({
    viewport: { width: s.width, height: s.phone ? 844 : 800 },
    isMobile: s.engine === "chromium" && s.phone,
    hasTouch: s.phone,
    locale: s.lang,
    colorScheme: s.scheme,
    timezoneId: ZONE,
    // As in the apps, whose files are on the device: offline, only the server is out of reach.
    serviceWorkers: "block",
  });
  const said = (kind: string, text: string) => problems.push({ kind, step: at(), text: text.slice(0, 600) });
  const offline = await network(context, said);
  const page = await context.newPage();
  page.on("pageerror", (e) => {
    // Notifications put off to the next frame, which the specification doesn't count as an error.
    if (!e.message.startsWith("ResizeObserver loop")) said("uncaught error", `${e.name}: ${e.message}\n${e.stack ?? ""}`);
  });
  // What the network turned away, outside or offline (`network`), and a 401 before signing in: the browser's
  // own words for a load or a connection that failed.
  const failed = /^(Failed to load resource|WebSocket connection to .* failed)/;
  page.on("console", (m) => m.type() === "error" && !failed.test(m.text()) && said("console error", m.text()));
  // Not 502, the server telling that what it asked outside failed, which here it always does.
  page.on("response", (res) => res.status() >= 500 && res.status() !== 502 && said("server error", `${res.status()} ${res.url()}`));
  page.on("dialog", (d) => void d.dismiss());
  await page.goto(base);
  await signIn(page, name);
  return { page, offline };
}

/** No network but the server's; and a way to cut that off too, as when the device's network is gone: its
 * requests fail, the sync connection drops and no new one opens. Not Playwright's offline, which leaves an
 * open WebSocket working. */
async function network(context: BrowserContext, said: (kind: string, text: string) => void) {
  let off = false;
  const open = new Set<() => void>();
  await context.route((url) => url.origin !== base && url.protocol.startsWith("http"), (route) => route.abort());
  await context.route((url) => url.origin === base && /^\/(api|mcp)([/?]|$)/.test(url.pathname), (route) => (off ? route.abort("internetdisconnected") : route.fallback()));
  await context.routeWebSocket(() => true, (ws) => {
    if (off) return void ws.close();
    const server = ws.connectToServer();
    // Both ends, once: when either closes, or the network goes.
    let closed = false;
    const drop = () => {
      if (closed) return;
      closed = true;
      open.delete(drop);
      void ws.close();
      void server.close();
    };
    open.add(drop);
    ws.onMessage((m) => server.send(m));
    server.onMessage((m) => {
      // What the device let through and the server turned down: the two disagree, or the app offered what it may not.
      if (typeof m === "string" && m.startsWith('{"type":"reject"')) {
        const { code, message } = JSON.parse(m) as { code: string; message: string };
        said("change turned down", `${code}: ${message}`);
      }
      ws.send(m);
    });
    ws.onClose(drop);
    server.onClose(drop);
  });
  return (now: boolean) => {
    off = now;
    if (off) for (const drop of [...open]) drop();
  };
}

async function signIn(page: Page, name: string) {
  await page.locator("input[autocomplete=username]").fill(name);
  await page.locator("input[type=password]").fill(PASSWORD);
  await page.keyboard.press("Enter");
  await page.locator("input[type=password]").waitFor({ state: "detached" });
}

/** Animations and transitions over, those that end; a second at most, for one that takes longer is no
 * fault of its own. */
async function settle(page: Page) {
  await page
    .waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity), null, { timeout: 1000 })
    .catch((e: unknown) => {
      if (!(e instanceof errors.TimeoutError)) throw e;
    });
}

/** What can be clicked: seen in the window, not under something else, not leaving the app or the account. */
function targets(page: Page) {
  return page.evaluate(() => {
    const away = /退出登录|删除账号|切换账号|添加账号|导出|导入|下载|备份|恢复|锁定|本机模式|服务器|Sign out|Delete account|Switch account|Add account|Export|Import|Download|Backup|Restore|Lock|Local mode|Server/i;
    const all = document.querySelectorAll<HTMLElement>('button, a[href], [role="button"], [role="menuitem"], [role="menuitemradio"], [role="tab"], [role="option"], [role="checkbox"], [role="switch"], input, textarea, select, summary, li, [tabindex="0"]');
    const found: { x: number; y: number; text: string; input: boolean }[] = [];
    for (const el of all) {
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4 || r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) continue;
      if (el.closest("[inert]") || (el as HTMLButtonElement).disabled) continue;
      const x = Math.min(Math.max(r.left + r.width / 2, 0), innerWidth - 1);
      const y = Math.min(Math.max(r.top + r.height / 2, 0), innerHeight - 1);
      const top = document.elementFromPoint(x, y);
      if (!top || !el.contains(top)) continue;
      const text = (el.getAttribute("aria-label") || el.textContent || el.getAttribute("placeholder") || "").trim().slice(0, 40);
      if (away.test(text) || (el instanceof HTMLInputElement && el.type === "file")) continue;
      if (el instanceof HTMLAnchorElement && (el.target === "_blank" || el.origin !== location.origin)) continue;
      found.push({ x, y, text, input: el.matches("textarea, [contenteditable=true], input:not([type=checkbox], [type=radio], [type=range], [type=color])") });
    }
    return found;
  });
}

/** What may never be on the screen. */
function misplaced(page: Page) {
  return page.evaluate(() => {
    const found: string[] = [];
    if (document.querySelector(".login-card h1")?.textContent?.match(/页面出错|Something went wrong/)) found.push("the error page");
    if (document.documentElement.scrollWidth > innerWidth + 1) found.push(`the page is wider than the window: ${document.documentElement.scrollWidth} > ${innerWidth}`);
    for (const el of document.querySelectorAll<HTMLElement>('[role="dialog"], [role="menu"], dialog[open]')) {
      const r = el.getBoundingClientRect();
      // Not below: a sheet reaches under the bottom edge, to be dragged up.
      if (r.width && (r.left < -1 || r.right > innerWidth + 1 || r.top < -1)) found.push(`${el.getAttribute("role") ?? "dialog"} out of the window: ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}×${Math.round(r.height)}`);
    }
    for (const el of document.querySelectorAll<HTMLElement>('button, [role="button"], a[href], [role="menuitem"], [role="tab"], input, textarea, select')) {
      if (!el.getBoundingClientRect().width || el.closest("[aria-hidden=true]") || (el instanceof HTMLInputElement && el.type === "hidden")) continue;
      const labelled = el.getAttribute("aria-labelledby")?.split(" ").some((id) => document.getElementById(id)?.textContent?.trim());
      const named = labelled || [el.getAttribute("aria-label"), el.textContent, el.title, el.getAttribute("placeholder")].some((s) => s?.trim()) || (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)) || el.closest("label");
      if (!named) found.push(`no name: ${el.outerHTML.slice(0, 160)}`);
    }
    return found;
  });
}

/** Each task's row on the page, by its id: its title and whether it is done. Nothing else on the row, which
 * also goes by this device's choices (grouping by folder leaves out the path). */
function rows(page: Page) {
  return page.evaluate(() => {
    const found: Record<string, string> = {};
    for (const row of document.querySelectorAll<HTMLElement>("div[data-task]")) {
      const title = row.querySelector(".task-title")?.textContent;
      if (title) found[row.dataset.task!] = `${title} (${row.querySelector(".row-inner [aria-label]")?.getAttribute("aria-label") ?? ""})`;
    }
    return found;
  });
}

const WORDS = ["买牛奶", "明天 10 点开会", "@装修 量尺寸", "#生活 跑步", "Call mom tomorrow 9am", "a", "一句很长很长很长很长很长很长很长很长很长很长很长很长很长的话"];

async function run(n: number) {
  const r = random(BATCH, n);
  const s = setting(r);
  const name = `ui${BATCH}_${n}`;
  await user(r, name);
  const browser = await (s.engine === "webkit" ? webkit : chromium).launch();
  const problems: Problem[] = [];
  const done: string[] = [];
  const at = () => done.length;
  const first = await device(browser, s, name, problems, at);
  const second = await device(browser, s, name, problems, at);
  const page = first.page;
  const seen = new Set<string>();
  let offline = false;
  let compared = 0;
  let shot = 0;
  // Both opened anew, so that neither shows what it was in the middle of, a search for one: from its saved copy
  // the first, from the server the second, which has seen nothing of it.
  const compare = async (url = page.url()) => {
    await page.goto(url);
    await page.waitForTimeout(1200);
    await settle(page);
    const mine = await rows(page);
    if (!Object.keys(mine).length) return;
    await second.page.goto(page.url());
    await second.page.waitForTimeout(1200);
    await settle(second.page);
    const theirs = await rows(second.page);
    const still = await rows(page);
    const both = Object.keys(mine).filter((id) => id in theirs);
    compared += both.length;
    // Not what changed on the first meanwhile.
    const differ = both.filter((id) => still[id] === mine[id] && theirs[id] !== mine[id]);
    if (differ.length) {
      problems.push({ kind: "the devices differ", step: at(), text: `${page.url()}: ${differ.slice(0, 3).map((id) => `“${mine[id]}” and “${theirs[id]}”`).join("; ")}` });
      await second.page.screenshot({ path: join(OUT, `ui-${name}-${at()}-second.png`) });
    }
  };
  // Stopped by what Playwright can't do, such as reach a page, the run still says what it found.
  try {
    for (let step = 0; step < STEPS; step++) {
      const roll = r.next();
      const found = await targets(page);
      if (roll < 0.02) {
        offline = !offline;
        first.offline(offline);
        done.push(offline ? "offline" : "online");
      } else if (roll < 0.07) {
        const key = r.pick(["Escape", "Escape", "Enter", "Tab", "Backspace", "ArrowDown"]);
        await page.keyboard.press(key);
        done.push(`key ${key}`);
      } else if (roll < 0.1) {
        await page.goBack();
        done.push("back");
      } else if (!found.length) {
        await page.keyboard.press("Escape");
        done.push("nothing to click: Escape");
      } else {
        const inputs = found.filter((t) => t.input);
        const t = inputs.length && r.chance(0.25) ? r.pick(inputs) : r.pick(found);
        await page.mouse.click(t.x, t.y);
        if (t.input) {
          const words = r.pick(WORDS);
          await page.keyboard.type(words);
          if (r.chance(0.5)) await page.keyboard.press("Enter");
          done.push(`type “${words}” into “${t.text}”`);
        } else if (s.phone && r.chance(0.1)) {
          await page.mouse.move(t.x, t.y);
          await page.mouse.down();
          await page.mouse.move(t.x - 120, t.y, { steps: 6 });
          await page.mouse.up();
          done.push(`swipe “${t.text}”`);
        } else {
          done.push(`click “${t.text}”`);
        }
      }
      await page.waitForTimeout(100);
      await settle(page);
      // Back past the app's first page, to where the browser started: by going back, or WebKit's Backspace.
      if (page.url() === "about:blank") await page.goForward();
      else if (new URL(page.url()).origin !== base) {
        problems.push({ kind: "left the app", step: at(), text: page.url() });
        await page.goto(base);
      }
      if (await page.locator("input[autocomplete=username]").count()) {
        done.push("signed out: in again");
        await signIn(page, name);
      }
      for (const m of await misplaced(page)) {
        // Each once: the same thing stays on the screen for steps.
        const key = m.replace(/\d+/g, "#");
        if (seen.has(key)) continue;
        seen.add(key);
        problems.push({ kind: "misplaced", step: at(), text: `${page.url()}: ${m}` });
      }
      if (step % COMPARE_EVERY === COMPARE_EVERY - 1 && !offline) await compare();
      if (problems.length > shot) {
        shot = problems.length;
        await page.screenshot({ path: join(OUT, `ui-${name}-${at()}.png`) });
      }
    }
    if (offline) first.offline(false);
    await page.waitForTimeout(2000);
    // On the first page, which lists tasks: the run may have ended, and compared, where none are. Opened once:
    // reloading it as it loads, WebKit tells of the imports it then gives up as failed.
    await compare(base);
  } catch (e) {
    problems.push({ kind: "the run stopped", step: at(), text: String(e) });
  }
  await browser.close();
  writeFileSync(join(OUT, `ui-${name}.txt`), done.map((d, i) => `${i + 1} ${d}`).join("\n"));
  const told = problems.map((p) => `step ${p.step}: ${p.kind}: ${p.text}\n  after: ${done.slice(Math.max(0, p.step - 12), p.step).join(" → ")}`);
  // A run that did nothing, as when signing in broke, would pass unseen.
  if (done.filter((d) => d.startsWith("click")).length <= 20) told.push("hardly anything clicked");
  if (!compared) told.push("no task the two devices both listed");
  return told.length ? [`run ${name} (seed ${BATCH}, ${s.engine} ${s.width}px ${s.lang} ${s.scheme}), its steps in ${OUT}/ui-${name}.txt:`, ...told].join("\n") : "";
}

describe.skipIf(!SERVER || !WEB)("the web app, clicked about", () => {
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "nt-ui-"));
    execFileSync(SERVER!, ["--data", dir, "create-admin", "admin"], { input: `${PASSWORD}\n${PASSWORD}\n`, stdio: ["pipe", "ignore", "inherit"] });
    const port = await new Promise<number>((resolve) => {
      const s = createServer().listen(0, "127.0.0.1", () => {
        const { port } = s.address() as AddressInfo;
        s.close(() => resolve(port));
      });
    });
    base = `http://127.0.0.1:${port}`;
    // At the level that says it is listening, whatever the caller's.
    const env = { ...process.env, RUST_LOG: "info" };
    // Nothing outside for the server either, whatever it is asked to reach: an AI model, a webhook, GitHub.
    const local = '(version 1)(allow default)(deny network-outbound)(allow network-outbound (remote ip "localhost:*"))';
    server = spawn("sandbox-exec", ["-p", local, SERVER!, "--data", dir, "serve", "--listen", `127.0.0.1:${port}`, "--web", WEB!], { env, stdio: ["ignore", "pipe", "inherit"] });
    await new Promise<void>((resolve, reject) => {
      // Read on to the end, so that its log never holds it up.
      server!.stdout!.on("data", (b: Buffer) => b.includes("listening") && resolve());
      server!.on("exit", (code) => reject(new Error(`the server stopped: ${code}`)));
    });
    admin = (await call<Session>("POST", "/auth/login", undefined, { username: "admin", password: PASSWORD, device: "admin" })).secret;
  });
  afterAll(() => {
    server?.removeAllListeners("exit");
    server?.kill();
    rmSync(dir, { recursive: true, force: true });
  });

  test("nothing breaks, whatever is clicked", { timeout: 900_000 }, async () => {
    const told = await Promise.all(Array.from({ length: RUNS }, (_, n) => run(n)));
    expect(told.filter(Boolean).join("\n\n")).toBe("");
  });
});
