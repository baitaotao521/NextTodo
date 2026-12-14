import { expect, test } from "vitest";
import type { Effect } from "../api/types/Effect";
import type { Op } from "../api/types/Op";
import { Store } from "../sync/store";
import { type Made, type TaskEvent, madeByUser, madeElsewhere, onTaskEvents } from "./events";

const ME = "019a4b2c-0000-7000-8000-0000000000ee";
const TASK = "019a4b2c-0000-7000-8000-000000000001";
const OTHER = "019a4b2c-0000-7000-8000-000000000002";

const page = () =>
  new Store(ME, Store.empty(), {
    save: () => Promise.resolve(true),
    send() {},
    uploaded: () => true,
    awaiting() {},
    rejected() {},
    dropped() {},
    arrived() {},
    confirmed() {},
  });

/** The server's record of change `id` that did `effects`, as of `seq`. */
const entry = (id: string, effects: Effect[], seq: number) => ({ seq, id, user: ME, actor: null, plugin: null, effects, created_at: 0 });

test("a repeating task done once more is completed; its completion's day changed is not", () => {
  const store = page();
  const heard: TaskEvent[0][] = [];
  const stop = onTaskEvents(store, ME, (events) => heard.push(...events.map(([event]) => event)));
  const made = (ops: Op[]) => {
    const { id, effects } = store.commit(ops);
    madeByUser(store, ME, id, effects);
  };
  made([{ op: "task.create", id: TASK, title: "浇花", due: { date: "2026-11-20", repeat: { every: 1, unit: "day", from: "due" } } }]);
  made([{ op: "task.update", id: TASK, done: true, today: "2026-11-20" }]);
  made([{ op: "completion.update", task_id: TASK, due: "2026-11-20", again: 0, done: "2026-11-19" }]);
  stop();
  expect(heard).toEqual(["task.created", "task.completed", "task.updated"]);
});

test("the other pages hear of a change once the server has it, not of one it turns down", async () => {
  const store = page();
  const told = new BroadcastChannel("nexttodo.taskEvents");
  const first = new Promise<Made>((resolve) => (told.onmessage = ({ data }: MessageEvent<Made>) => resolve(data)));
  const make = (id: string, title: string) => {
    const made = store.commit([{ op: "task.create", id, title }]);
    madeByUser(store, ME, made.id, made.effects);
    return made;
  };
  const refused = make(TASK, "量尺寸");
  const taken = make(OTHER, "请师傅");
  store.reject(refused.id, { code: "invalid", message: "" });
  store.receive([entry(taken.id, taken.effects, 7)], 7);
  const made = await first;
  told.close();
  expect([made.since, made.events.map(([event, t]) => `${event} ${t.title}`)]).toEqual([7, ["task.created 请师傅"]]);
});

test("another page tells its plugins once it has from the server what the page it was made in had", () => {
  const store = page();
  const heard: string[] = [];
  onTaskEvents(store, ME, (events) => heard.push(...events.map(([event, t]) => `${event} ${t.title}`)));
  const there = page();
  const { id, effects } = there.commit([{ op: "task.create", id: TASK, title: "量尺寸" }]);
  const created = effects.flatMap((e) => (e.kind === "task" && e.after ? [e.after] : []));
  madeElsewhere({ user: ME, since: 5, events: [["task.created", created[0]]] });
  madeElsewhere({ user: ME, since: 5, events: [["task.updated", { ...created[0], title: "量好尺寸" }]] });
  expect(heard).toEqual([]);
  store.receive([entry(id, effects, 5)], 5);
  expect([heard, store.getView().board.snapshot.tasks.map((t) => t.title)]).toEqual([["task.created 量尺寸", "task.updated 量好尺寸"], ["量尺寸"]]);
});
