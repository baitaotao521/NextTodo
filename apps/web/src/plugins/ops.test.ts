import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import type { Nt } from "./api";
import client from "./client.ts?script";
import { readOps, readValue } from "./ops";

/** The `nt` the script NextTodo puts in a plugin's frame makes, the time being `now`. */
function frame(now: number): Nt {
  const start = { context: {}, look: { dark: false, theme: "default", controls: "default", motion: "default", variables: {}, parts: "", plain: "", room: "" } };
  const global = {
    document: {
      currentScript: { dataset: { nt: JSON.stringify(start) } },
      documentElement: { style: {}, dataset: {} },
      head: { appendChild: (element: object) => element },
      createElement: () => ({}),
    },
    parent: { postMessage() {} },
    addEventListener() {},
    crypto,
    Date: { now: () => now },
  };
  runInNewContext(client, global);
  return (global as unknown as { nt: Nt }).nt;
}

const task = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";
const folder = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c";

describe("what a plugin hands nt.apply", () => {
  it("takes ops as the server reads them", async () => {
    const ops = [
      { op: "task.create", id: task, folder_id: folder, title: "写初稿", tags: ["写作"], due: { date: "2026-12-31", time: "18:00" } },
      { op: "task.update", id: task, done: true },
    ];
    expect(await readOps(ops)).toEqual({ ok: true, ops });
  });

  it("takes the ids nt.id() makes, which sort by when they were made", async () => {
    const [early, late] = [frame(0x0190a1b2c3d4), frame(0x0190a1b2c3d5)];
    const id = early.id();
    expect(id.startsWith("0190a1b2-c3d4-7")).toBe(true);
    expect(id < late.id()).toBe(true);
    const ids = Array.from({ length: 300 }, () => late.id());
    expect(await readOps([{ op: "task.create", id, title: "写初稿" }, ...ids.map((id) => ({ op: "task.delete", id }))])).toMatchObject({ ok: true });
  });

  it("turns down the ops plugins may not hand in, and takes those it may with a permission", async () => {
    const off = [
      { op: "attachment.add", id: task, name: "a.png", type: "image/png", size: 1, task_id: task },
      { op: "undo", mutation: task },
      { op: "plugin.set", plugin: "file/x", generation: task, key: "k", value: 1 },
    ];
    for (const op of off) expect(await readOps([op])).toMatchObject({ ok: false, code: "forbidden" });
    const ops = [
      { op: "share.add", folder_id: folder, username: "bob", role: "edit" },
      { op: "attachment.delete", id: task },
      { op: "prefs.set", accent: null },
      { op: "ai_job.delete", id: task },
    ];
    expect(await readOps(ops)).toEqual({ ok: true, ops });
  });

  it("says what is wrong, as the app says it of what is typed", async () => {
    const wrong = async (op: object) => {
      const r = await readOps([{ op: "task.update", id: task }, op]);
      return r.ok ? "" : `${r.code} ${r.message}`;
    };
    expect(await wrong({ op: "task.update", id: task, title: "长".repeat(201) })).toBe("invalid 第 2 个操作 task.update 有误：title 标题不能超过 200 个字");
    expect(await wrong({ op: "task.update", id: task, due: { date: "2026-02-30" } })).toBe("invalid 第 2 个操作 task.update 有误：due.date 日期“2026-02-30”格式错误，应为 YYYY-MM-DD");
    expect(await wrong({ op: "task.update", id: task, colour: "red" })).toMatch(/^invalid 第 2 个操作 task.update 有误：.*colour/);
    expect(await wrong({ op: "task.update", id: "42" })).toMatch(/^invalid 第 2 个操作 task.update 有误：id /);
    // The server takes UUIDv7 only: what crypto.randomUUID() makes is turned down here, not as it syncs.
    expect(await wrong({ op: "task.create", id: "0190a1b2-c3d4-4e5f-8a9b-0c1d2e3f4a5b", title: "写初稿" })).toBe("invalid 第 2 个操作 task.create 有误：id ID 应为 nt.id() 生成的 UUIDv7");
    expect(await wrong({ op: "task.frob", id: task })).toBe("invalid 第 2 个不是操作");
    // What the server would read otherwise: `done: null` as no change, `#写作` as 写作.
    expect(await wrong({ op: "task.update", id: task, done: null })).toMatch(/^invalid 第 2 个操作 task.update 有误：done /);
    expect(await wrong({ op: "task.update", id: task, tag: ["#写作"] })).toBe("invalid 第 2 个操作 task.update 有误：tag.0 应写作“写作”");
    expect(await wrong({ op: "task.update", id: task, due: null })).toBe("");
  });

  it("turns down repeats the server would not read, which would reckon days without end", async () => {
    const repeat = (r: object) => ({ every: 1, unit: "week", from: "due", ...r });
    const ok = async (r: object) => (await readValue("Repeat", repeat(r))).ok && (await readOps([{ op: "task.update", id: task, due: { date: "2026-12-14", repeat: repeat(r) } }])).ok;
    for (const r of [{ days: [1, 3, 5] }, { days: [1, 2, 3, 4, 5], legal: true, region: "HK" }, { days: [5, 4, 3, 2, 1, 1], legal: true }, { unit: "month", days: [1], lunar: true }, { unit: "month", days: [31] }, { moved_from: "2026-12-10" }])
      expect(await ok(r), JSON.stringify(r)).toBe(true);
    for (const r of [
      { every: 0 },
      { days: [] },
      { days: [9] },
      { unit: "day", days: [1] },
      { unit: "month", days: [32] },
      { unit: "month", lunar: true },
      { unit: "month", days: [31], lunar: true },
      { days: [1, 2], legal: true },
      { days: [1, 2, 3, 4, 5, 6], legal: true },
      { days: [1, 2, 3, 4, 5], every: 2, legal: true },
      { region: "HK" },
      { from: "done", moved_from: "2026-12-10" },
    ])
      expect(await ok(r), JSON.stringify(r)).toBe(false);
  });

  it("leaves the standard formats to other checks, such as of an action's params", async () => {
    const v4 = "0190a1b2-c3d4-4e5f-8a9b-0c1d2e3f4a5b";
    expect((await readOps([{ op: "task.create", id: v4, title: "写初稿" }])).ok).toBe(false);
    const { Validator } = await import("@cfworker/json-schema");
    expect(new Validator({ type: "string", format: "uuid" }, "2020-12").validate(v4).valid).toBe(true);
  });
});
