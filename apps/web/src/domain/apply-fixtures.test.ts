// The rules of changes as `fixtures/apply.json` has them; the server is checked against the same
// cases (crates/server/tests/it/apply.rs). Names stand for ids, and things are called by their ids.

import { readFileSync, writeFileSync } from "node:fs";
import { expect, test } from "vitest";
import type { Effect } from "../api/types/Effect";
import type { Mutation } from "../api/types/Mutation";
import type { JobState } from "../api/types/JobState";
import type { Access } from "../api/types/Access";
import type { Manifest } from "../api/types/Manifest";
import type { Op } from "../api/types/Op";
import cases from "../../../../fixtures/apply.json";
import { type Data, Rejected, apply, fromSnapshot, hiddenIn, lastDone, lastKeys, localOf } from "./apply";

// The local times of the cases are UTC's, as the server's tests take them.
process.env.TZ = "UTC";

/** What a case starts from. */
type Given = {
  name: string;
  me?: string;
  /** Folder, parent, and what others can do in it when it is the plugin's own. */
  folders?: [string, string | null, Access?][];
  /** Whether the plugin makes the changes, `prior` and `ops`. */
  by_plugin?: boolean;
  /** Who installed the plugin: the user the case is about, when it has the plugin's folders or changes. */
  installed?: string[];
  /** Folder, owner, members, those of them who can only view it. */
  shares?: [string, string, string[], string[]?][];
  tasks?: ([string, string | null] | [string, string | null, string[]])[];
  deps?: [string, string][];
  attachments?: [string, string][];
  jobs?: [string, string | null, JobState][];
  /** As the API takes them (docs/api.md#改动); `by_plugin` as the case's, for the one. */
  prior?: (Mutation & { by_plugin?: boolean })[];
};

type Case = Given & {
  no_effects?: boolean;
  ops: Op[];
  /** The day on the device the change is made on. */
  today?: string;
} & ({ error: { code: string; message: string; /** The server's `details.field`: refusals here have none. */ field?: string } } | { expect: Partial<Seen> });

/** A random case (docs/random-tests.md), all its batches compared with the server's. */
type Random = Given & { batches: Mutation[] };

/** The plugin the cases' own folders and changes are of, as the server's side installs it from a file. */
const PLUGIN = "file/pomodoro";
const PLUGIN_FILE = "019a4b2c-0000-7000-8000-00000000f11e";
const manifest: Manifest = { name: { en: "Pomodoro" }, description: { en: "Focus" }, author: { name: "A" }, version: "1.0.0", api: "1.0", categories: ["focus"], icon: "icon.svg", screens: ["phone"], pages: [] };

/** The data as the user sees it, made as the case says. */
function given(c: Given): Data {
  const keys = lastKeys([], Math.max(c.folders?.length ?? 0, c.tasks?.length ?? 0));
  const jobs = new Set(c.jobs?.map(([id]) => id));
  return fromSnapshot({
    folders: (c.folders ?? []).map(([id, parent_id, access], i) => ({
      id,
      parent_id,
      name: id,
      sort_key: keys[i],
      color: null,
      icon: null,
      description: "",
      created_at: 0,
      updated_at: 0,
      ...(access && { plugin: { id: PLUGIN, access } }),
    })),
    tasks: (c.tasks ?? []).map(([id, folder_id, assignees = [], tags = []], i) => ({
      id,
      number: i + 1,
      folder_id,
      title: id,
      description: "",
      done_at: null,
      dropped: false,
      start: null,
      due: null,
      sort_key: keys[i],
      assignees: assignees.toSorted(),
      ...(tags.length ? { tags } : {}),
      created_at: 0,
      updated_at: 0,
      created_by: c.me ?? "alice",
      updated_by: c.me ?? "alice",
      created_via: null,
      updated_via: null,
    })),
    dependencies: (c.deps ?? []).map(([before, after]) => ({ before, after, created_at: 0 })),
    completions: [],
    attachments: (c.attachments ?? []).map(([id, of]) => ({
      id,
      task_id: jobs.has(of) ? null : of,
      job_id: jobs.has(of) ? of : null,
      name: `${id}.txt`,
      type: "text/plain",
      size: 1,
      created_at: 0,
      file: id,
    })),
    ai_jobs: (c.jobs ?? []).map(([id, folder_id, state]) => ({
      id,
      folder_id,
      kind: "organize",
      text: "整理",
      local_time: "2026-11-23 10:00 星期一",
      state,
      error: state === "failed" ? "模型接口出错" : null,
      suggestions: null,
      created_at: 0,
      updated_at: 0,
    })),
    shares: (c.shares ?? []).map(([folder_id, owner, members, viewers = []]) => ({ folder_id, owner, members: members.toSorted(), viewers: viewers.toSorted() })),
    people: ["alice", "bob", "carol"].map((id) => ({ id, username: id, display_name: id })),
    prefs: {},
    devices: [],
    plugins: [], plugin_data: [], plugin_badges: [], plugin_marks: [], reminder_handles: [],
  });
}

type Seen = ReturnType<typeof seen>;

/** Sorted as the server's side has them, by their JSON. */
const byJson = <T,>(list: T[]) => list.toSorted((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));

/** What the case looks at of the data. */
const seen = (d: Data) => ({
  folders: Object.fromEntries([...d.folders.values()].map((f) => [f.id, f.parent_id])),
  folder_names: Object.fromEntries([...d.folders.values()].map((f) => [f.id, f.name])),
  sorts: Object.fromEntries([...d.folders.values()].map((f) => [f.id, f.sort_by ?? null])),
  descriptions: Object.fromEntries([...d.folders.values()].flatMap((f) => (f.description ? [[f.id, f.description]] : []))),
  tasks: Object.fromEntries([...d.tasks.values()].map((t) => [t.id, t.folder_id])),
  titles: Object.fromEntries([...d.tasks.values()].map((t) => [t.id, t.title])),
  dues: Object.fromEntries([...d.tasks.values()].map((t) => [t.id, t.due ?? null])),
  deps: byJson([...d.deps.values()].map((dep) => [dep.before, dep.after])),
  assignees: Object.fromEntries([...d.tasks.values()].filter((t) => t.assignees.length).map((t) => [t.id, t.assignees.toSorted()])),
  tags: Object.fromEntries([...d.tasks.values()].flatMap((t) => (t.tags ? [[t.id, t.tags]] : []))),
  attachments: Object.fromEntries([...d.attachments.values()].map((a) => [a.id, a.task_id ?? a.job_id])),
  jobs: Object.fromEntries([...d.jobs.values()].map((j) => [j.id, j.state])),
  job_folders: Object.fromEntries([...d.jobs.values()].map((j) => [j.id, j.folder_id])),
  access: Object.fromEntries([...d.folders.values()].flatMap((f) => (f.plugin ? [[f.id, f.plugin.access]] : []))),
  due: Object.fromEntries([...d.tasks.values()].flatMap((t) => (t.due ? [[t.id, t.due.date]] : []))),
  start_reminders: Object.fromEntries([...d.tasks.values()].flatMap((t) => (t.start_reminders ? [[t.id, t.start_reminders]] : []))),
  ended: Object.fromEntries([...d.tasks.values()].flatMap((t) => (t.done_at === null ? [] : [[t.id, t.dropped ? "dropped" : "done"]]))),
  dropped: [...d.tasks.values()].filter((t) => t.dropped).map((t) => t.id).toSorted(),
  done_at: Object.fromEntries([...d.tasks.values()].map((t) => [t.id, t.done_at])),
  start: Object.fromEntries([...d.tasks.values()].map((t) => [t.id, t.start])),
  completions: Object.fromEntries([...d.tasks.values()].map((t) => [t.id, t.completions ?? null])),
  records: byJson([...d.completions.values()].map((c) => [c.task_id, c.due, c.again, c.done, ...(c.deleted ? ["deleted"] : [])])),
  repeating: [...d.tasks.values()].filter((t) => t.due?.repeat).map((t) => t.id).toSorted(),
  paused: [...d.tasks.values()].filter((t) => t.paused).map((t) => t.id).toSorted(),
  order: [...d.tasks.values()].map((t) => [t.sort_key, t.id]).toSorted().map(([, id]) => id),
  sort_keys: Object.fromEntries([...d.tasks.values()].map((t) => [t.id, t.sort_key])),
  prefs: { tag_styles: d.prefs?.tag_styles ?? [], filters: d.prefs?.filters ?? [] },
  theme: { theme: d.prefs?.theme ?? null, plugin_theme: d.prefs?.plugin_theme ?? null },
  devices: Object.fromEntries(
    [...d.devices!.values()].map((v) => [v.id, { app: v.app, kind: v.kind, locked: v.locked, request: v.request ? { lock: v.request.lock, by: v.request.by } : null }]),
  ),
  plugins: Object.fromEntries([...d.plugins.values()].map((p) => [p.id, Array.isArray(p.on) ? p.on.toSorted() : p.on])),
  shares: Object.fromEntries([...d.shares.values()].map((sh) => [sh.folder_id, { owner: sh.owner, members: sh.members.toSorted(), viewers: sh.viewers.toSorted() }])),
});

/** The server's clock in its tests (crates/server/tests/it/common). */
const NOW = 1_762_000_000_000;

/** The data `c` gives, its plugin installed and `prior` made; `run` makes a batch on it as the server
 * would, `make` one kept to be undone. */
function world(c: Given) {
  const d = given(c);
  const me = c.me ?? "alice";
  const log = new Map<string, Effect[]>();
  const byPlugins = new Map<string, number[]>();
  const run = (m: Mutation, byPlugin = c.by_plugin) => apply(d, m.ops, {
    me, plugin: byPlugin ? PLUGIN : undefined, now: NOW, local: localOf(m, NOW),
    effectsOf: (id) => log.get(id),
    effectsAfter: (id) => [...log.values()].slice([...log.keys()].indexOf(id) + 1),
    pluginOf: (id) => {
      const hidden = byPlugins.get(id);
      return hidden ? { plugin: PLUGIN, hidden } : null;
    },
    // One plugin makes all its changes here: undoing them by it leaves nothing.
    lastDone: (t, record) => lastDone([...log], t, (id) => (byPlugin ? [] : (byPlugins.get(id) ?? [])), record),
  });
  const make = (m: Mutation & { by_plugin?: boolean }) => {
    const byPlugin = c.by_plugin || m.by_plugin;
    const effects = run(m, byPlugin);
    log.set(m.id, effects);
    if (byPlugin) byPlugins.set(m.id, hiddenIn(d, effects));
  };
  // Installed, as the server's side has it, for the cases with its folders or changes.
  if ((c.by_plugin || c.folders?.some((f) => f[2])) && (c.installed ?? [me]).includes(me)) run({ id: "install", ops: [{ op: "plugin.install", plugin: PLUGIN, manifest, file: PLUGIN_FILE, size: 10 }] }, false);
  for (const m of c.prior ?? []) make(m);
  return { d, run, make };
}

test.each(cases as Case[])("changes go as the fixtures say: $name", (c) => {
  const { d, run } = world(c);
  const m: Mutation = { id: "case", ops: c.ops, ...(c.today && { today: c.today }) };
  const before = structuredClone(d);
  if ("error" in c) {
    let thrown: unknown;
    try {
      run(m);
    } catch (e) {
      thrown = e;
    }
    // A `Rejected` is what the outbox holds back as stuck, rather than breaking the view.
    expect(thrown).toBeInstanceOf(Rejected);
    expect(thrown).toMatchObject({ code: c.error.code, message: c.error.message });
    // Turned down, the batch leaves nothing behind, what came before the refused operation included.
    expect(d).toEqual(before);
    return;
  }
  expect(Object.keys(c.expect)).not.toHaveLength(0);
  const effects = run(m);
  if (c.no_effects) expect(effects).toEqual([]);
  const now = seen(d);
  for (const what of Object.keys(c.expect) as (keyof Seen)[]) {
    const sorted = (v: unknown) => (what === "deps" ? (v as string[][]).toSorted() : v);
    expect(sorted(now[what]), what).toEqual(sorted(c.expect[what]));
  }
});

test("random changes come to what the server's do (docs/random-tests.md)", () => {
  const dir = process.env.RANDOM_INPUT_DIR;
  const file = dir ? `${dir}/apply.jsonl` : new URL("../../../../fixtures/random/apply.jsonl", import.meta.url);
  const random: Random[] = readFileSync(file, "utf8").trimEnd().split("\n").map((line) => JSON.parse(line));
  const results = random.map((c) => {
    const { d, make } = world(c);
    const batches = c.batches.map((m) => {
      const before = structuredClone(d);
      try {
        make(m);
        return { seen: seen(d) };
      } catch (e) {
        if (!(e instanceof Rejected)) throw new Error(`${c.name}, ${m.id}`, { cause: e });
        expect(d, `${c.name}, ${m.id}`).toEqual(before);
        // Of cycles as long, either side may name another.
        return { error: e.code === "cycle" ? { code: e.code } : { code: e.code, message: e.message } };
      }
    });
    return { name: c.name, batches };
  });
  const out = process.env.RANDOM_OUTPUT_DIR;
  if (out) writeFileSync(`${out}/apply-web.jsonl`, results.map((r) => `${JSON.stringify(r)}\n`).join(""));
});
