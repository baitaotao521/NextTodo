import { describe, expect, it } from "vitest";
import type { Device } from "../api/types/Device";
import type { Effect } from "../api/types/Effect";
import type { Manifest } from "../api/types/Manifest";
import type { Op } from "../api/types/Op";
import type { Permission } from "../api/types/Permission";
import type { PluginId } from "../api/types/PluginId";
import { type Base, apply, fromSnapshot, toSnapshot } from "./apply";
import { type Enabling, seenBy, touched, turned, within } from "./plugins";

const on = (on: Enabling["on"]): Enabling => ({ on });

const device = (id: string, kind: Device["kind"]): Device => ({ id, name: id, app: kind === "phone" ? "ios" : "browser", kind, pin: false, locked: false });
const [phone, tablet, mac, pc] = [device("1", "phone"), device("2", "phone"), device("3", "computer"), device("4", "computer")];
const devices = [phone, tablet, mac];

describe("turning a plugin on or off on this device", () => {
  it("adds this one to those it was on, whose kind may not be this one's", () => {
    expect(turned(on("phones"), mac.id, "computer", [...devices, pc], true)).toEqual(["1", "2", "3"]);
    expect(turned(on(["2"]), phone.id, "phone", devices, true)).toEqual(["1", "2"]);
  });

  it("turns one back on for all devices, those to come too, once it is on every one", () => {
    expect(turned(on(["1", "2"]), mac.id, "computer", devices, true)).toBe("all");
    expect(turned(on("phones"), mac.id, "computer", devices, true)).toBe("all");
  });

  it("turns one off nowhere on for all devices, and one for a single device for this one alone", () => {
    expect(turned(on("none"), mac.id, "computer", devices, true)).toBe("all");
    expect(turned({ on: "none", single: true }, mac.id, "computer", devices, true)).toEqual(["3"]);
  });

  it("leaves the others on, as they were, as it turns off here", () => {
    expect(turned(on("all"), tablet.id, "phone", devices, false)).toEqual(["1", "3"]);
    expect(turned(on("phones"), tablet.id, "phone", devices, false)).toEqual(["1"]);
    expect(turned(on(["2"]), tablet.id, "phone", devices, false)).toBe("none");
    expect(turned(on("all"), mac.id, "computer", [mac], false)).toBe("none");
  });

  it("changes nothing where it is so already, and what the server runs everywhere or nowhere", () => {
    expect(turned(on("phones"), phone.id, "phone", devices, true)).toBe("phones");
    expect(turned({ on: "all", server: true }, mac.id, "computer", devices, false)).toBe("none");
    expect(turned({ on: "none", server: true }, phone.id, "phone", devices, true)).toBe("all");
  });
});

describe("what a plugin sees and changes of the user's todos", () => {
  const ME = "019a4b2c-0000-7000-8000-0000000000ee";
  const id = (n: number) => `019a4b2c-0000-7000-8000-${String(n).padStart(12, "0")}`;
  const [POMODORO, MOOD] = ["file/pomodoro", "file/mood"];
  const [work, code, inbox, habits, run, weekly, sum, mood, happy] = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(id);

  /** The user's 工作 and a task at the root; Pomodoro's hidden 习惯 and view-only 周报; Mood's hidden 心情. */
  function world(): Base {
    const d = fromSnapshot({ folders: [], tasks: [], dependencies: [], completions: [], attachments: [], ai_jobs: [], shares: [], people: [], prefs: {}, plugins: [], plugin_data: [], plugin_badges: [], plugin_marks: [], reminder_handles: [] });
    const by = (plugin: PluginId | undefined, ops: Op[]) =>
      apply(d, ops, { me: ME, plugin, now: 1000, local: { today: "2026-11-20" }, effectsOf: () => undefined, effectsAfter: () => [], pluginOf: () => null, lastDone: () => undefined });
    by(undefined, [
      { op: "folder.create", id: work, name: "工作" },
      { op: "task.create", id: code, title: "写代码", folder_id: work },
      { op: "task.create", id: inbox, title: "买菜" },
    ]);
    by(POMODORO, [
      { op: "folder.create", id: habits, name: "习惯", access: "hidden" },
      { op: "task.create", id: run, title: "跑步", folder_id: habits, due: { date: "2026-11-20", repeat: { every: 1, unit: "day", from: "due" } } },
      { op: "folder.create", id: weekly, name: "周报", access: "view" },
      { op: "task.create", id: sum, title: "总结", folder_id: weekly },
    ]);
    by(MOOD, [
      { op: "folder.create", id: mood, name: "心情", access: "hidden" },
      { op: "task.create", id: happy, title: "开心", folder_id: mood },
    ]);
    return toSnapshot(d);
  }
  const names = (s: Base) => [s.folders.map((f) => f.name), s.tasks.map((t) => t.title)];

  it("sees its own folders without read, and with it all but other plugins' hidden ones", () => {
    const s = world();
    expect(names(seenBy(s, POMODORO, false))).toEqual([["习惯", "周报"], ["跑步", "总结"]]);
    expect(names(seenBy(s, POMODORO, true))).toEqual([["工作", "习惯", "周报"], ["写代码", "买菜", "跑步", "总结"]]);
    expect(names(seenBy(s, MOOD, false))).toEqual([["心情"], ["开心"]]);
  });

  it("changes its own folders and what is in them without write, those it makes on the way too", () => {
    const s = world();
    const own: Op[] = [
      { op: "task.update", id: run, done: true },
      { op: "completion.update", task_id: run, due: "2026-11-20", again: 0, done: "2026-11-19" },
      { op: "folder.create", id: id(10), name: "读书", access: "hidden" },
      { op: "task.create", id: id(11), title: "三体", folder_id: id(10) },
      { op: "dep.add", before: id(11), after: sum },
      { op: "folder.create", id: id(12), name: "周记", parent_id: id(10), access: "view" },
      { op: "folder.update", id: id(12), parent_id: null },
    ];
    expect(within(own, s, POMODORO)).toBe(true);
    expect(within(own, s, MOOD)).toBe(false);
  });

  it("needs write for anything reaching out of its folders", () => {
    const s = world();
    const out: Op[][] = [
      [{ op: "task.update", id: code, title: "改了" }],
      [{ op: "task.create", id: id(10), title: "新的" }],
      [{ op: "task.update", id: run, folder_id: work }],
      [{ op: "folder.update", id: weekly, parent_id: work }],
      [{ op: "dep.add", before: run, after: code }],
      [{ op: "folder.create", id: id(10), name: "读书" }],
    ];
    for (const ops of out) expect(within(ops, s, POMODORO), JSON.stringify(ops)).toBe(false);
  });

  it("with a scope, reads and changes the folders chosen and its own alone, not the top", () => {
    const s = world();
    expect(names(seenBy(s, POMODORO, true, [work]))).toEqual([["工作", "习惯", "周报"], ["写代码", "跑步", "总结"]]);
    expect(names(seenBy(s, POMODORO, true, []))).toEqual([["习惯", "周报"], ["跑步", "总结"]]);
    const inside: Op[] = [
      { op: "task.update", id: code, title: "改了" },
      { op: "folder.create", id: id(10), name: "子", parent_id: work },
      { op: "task.create", id: id(11), title: "新的", folder_id: id(10) },
      { op: "task.update", id: run, done: true },
    ];
    expect(within(inside, s, POMODORO, [work])).toBe(true);
    const out: Op[][] = [
      [{ op: "task.update", id: inbox, title: "改了" }],
      [{ op: "task.create", id: id(10), title: "新的" }],
      [{ op: "folder.update", id: work, parent_id: null }],
      [{ op: "tag.rename", from: "工作", to: "上班" }],
    ];
    for (const ops of out) expect(within(ops, s, POMODORO, [work]), JSON.stringify(ops)).toBe(false);
    // An id made again, going round, which the change turns down after.
    const again: Op[] = [
      { op: "folder.create", id: id(10), name: "子", parent_id: work },
      { op: "folder.create", id: id(10), name: "子", parent_id: id(10) },
      { op: "task.create", id: id(11), title: "新的", folder_id: id(10) },
    ];
    expect(within(again, s, POMODORO, [work])).toBe(false);
  });

  it("with a scope, changes the attachments of its tasks and the sharing of its folders, and the settings", () => {
    const s = world();
    const [atWork, atTop] = [id(20), id(21)];
    s.attachments = [
      { id: atWork, task_id: code, name: "稿.png", type: "image/png", size: 1 },
      { id: atTop, task_id: inbox, name: "单.png", type: "image/png", size: 1 },
    ].map((a) => ({ ...a, file: a.id, job_id: null, created_at: 0 }));
    const inside: Op[] = [
      { op: "attachment.update", id: atWork, name: "终稿.png" },
      { op: "prefs.set", accent: null },
      { op: "attachment.delete", id: atWork },
    ];
    expect(within(inside, s, POMODORO, [work])).toBe(true);
    const out: Op[][] = [
      [{ op: "attachment.delete", id: atTop }],
      [{ op: "attachment.update", id: atWork, task_id: inbox }],
      [{ op: "share.add", folder_id: work, username: "bob" }],
      [{ op: "ai_job.create", id: id(22), text: "整理", local_time: "2026-11-20T09:00", folder_id: work }],
    ];
    for (const ops of out) expect(within(ops, s, POMODORO, [work]), JSON.stringify(ops)).toBe(false);
  });

  const manifest: Manifest = { name: { en: "Pomodoro" }, description: { en: "Focus" }, author: { name: "A" }, version: "1.0.0", api: "1.2", categories: ["focus"], icon: "icon.svg", screens: ["phone"], pages: [] };
  /** `s` with Pomodoro installed, with `permissions`, its scope `scope`. */
  const installed = (s: Base, scope?: string[], permissions: Permission[] = ["read"]): Base => ({
    ...s,
    plugins: [{ id: POMODORO, on: "all", ...(scope && { scope }), package: { manifest: { ...manifest, permissions }, file: id(40), size: 1, installed_at: 0, updated_at: 0, generation: id(40) } }],
  });

  it("tells of the tasks and folders each change heard touched of those it read before or reads after", () => {
    const s = world();
    const [was, top] = [code, inbox].map((t) => s.tasks.find((x) => x.id === t)!);
    const workFolder = s.folders.find((f) => f.id === work)!;
    const one = (effects: Effect[], b = installed(s, [work])) => touched([effects], b, b, POMODORO)[0];
    expect(
      one([
        { kind: "task", before: was, after: { ...was, title: "改了" } },
        { kind: "task", before: top, after: { ...top, title: "改了" } },
        { kind: "folder", before: workFolder, after: { ...workFolder, name: "上班" } },
        { kind: "dependency", before: null, after: { before: inbox, after: run, created_at: 0 } },
      ]),
    ).toEqual({ tasks: [code, run], folders: [work] });
    // Without a scope, those at the top too; not installed, none.
    expect(one([{ kind: "task", before: top, after: null }], installed(s)).tasks).toEqual([inbox]);
    expect(one([{ kind: "task", before: was, after: null }], s).tasks).toEqual([]);
    // An attachment moved off a task it reads, and the folder shared.
    const file = { id: id(20), job_id: null, name: "a.png", type: "image/png", size: 3, created_at: 0, file: id(21) };
    expect(one([{ kind: "attachment", before: { ...file, task_id: code }, after: { ...file, task_id: inbox } }]).tasks).toEqual([code]);
    expect(one([{ kind: "share", before: null, after: { folder_id: work, owner: ME, members: ["bob"], viewers: [] } }]).folders).toEqual([work]);
  });

  it("tells of changes heard together by what it read before them or reads after, not what it read only on the way", () => {
    const s = world();
    const [was, top] = [code, inbox].map((t) => s.tasks.find((x) => x.id === t)!);
    const before = installed(s, [work]);
    // Changed, then moved out: read before.
    const out = installed({ ...s, tasks: s.tasks.map((t) => (t.id === code ? { ...t, folder_id: null } : t)) }, [work]);
    const changedThenOut: Effect[][] = [[{ kind: "task", before: was, after: { ...was, title: "改了" } }], [{ kind: "task", before: was, after: { ...was, folder_id: null } }]];
    expect(touched(changedThenOut, before, out, POMODORO).map((d) => d.tasks)).toEqual([[code], [code]]);
    // Made at the top, moved in and out again on the way: never told of.
    const made = { ...top, id: id(30) };
    const through: Effect[][] = [
      [{ kind: "task", before: null, after: made }],
      [{ kind: "task", before: made, after: { ...made, folder_id: work } }],
      [{ kind: "task", before: { ...made, folder_id: work }, after: made }],
    ];
    expect(touched(through, before, installed({ ...s, tasks: [...s.tasks, made] }, [work]), POMODORO).map((d) => d.tasks)).toEqual([[], [], []]);
    // The scope narrowed with them: made in the folder after, not told of.
    const later = { ...was, id: id(31) };
    const narrowed = installed({ ...s, tasks: [...s.tasks, later] }, []);
    expect(touched([[{ kind: "task", before: null, after: later }]], before, narrowed, POMODORO)[0].tasks).toEqual([]);
    // Let read only with them: what it could not read before and is gone after, not told of.
    const gone: Effect[][] = [[{ kind: "task", before: top, after: null }]];
    const after = installed({ ...s, tasks: s.tasks.filter((t) => t.id !== inbox) });
    expect(touched(gone, installed(s, undefined, []), after, POMODORO)[0].tasks).toEqual([]);
    expect(touched(gone, installed(s), after, POMODORO)[0].tasks).toEqual([inbox]);
  });
});
