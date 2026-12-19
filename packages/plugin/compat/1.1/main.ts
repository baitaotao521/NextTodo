// Every call and event of `nt`, as a plugin makes them (docs/design/plugins/package.md#接口和版本): what changes in the
// API so that plugins written for it no longer build fails here first.

import type { Badge, Data, Json, NtError, PluginOp, Task } from "@nexttodo/plugin";

const { plugin, place, id, task, folder, user, language, theme, layout, can } = nt.context;
console.log(plugin, place, id, task, folder, user, language, theme.base, theme.dark, layout, can.notify);

const off = [
  nt.on("context", (c) => console.log(c.place)),
  nt.on("data", () => void draw()),
  nt.on("task.created", (t: Task) => console.log(t.title)),
  nt.on("task.completed", (t) => console.log(t.done_at)),
  nt.on("task.updated", (t) => console.log(t.id)),
  nt.on("task.deleted", (t) => console.log(t.id)),
];

async function draw() {
  const data: Data = await nt.data();
  const { user, folders, tasks, dependencies, completions, shares, people } = data;
  console.log(user.id, folders.length, dependencies.length, completions.length, shares.length, people.length);
  const ready = tasks.filter((t) => t.status === "ready");
  const ops: PluginOp[] = ready.slice(0, 1).map((t) => ({ op: "task.update", id: t.id, title: `${t.title}!` }));
  await nt.apply(ops);
  await nt.apply([{ op: "task.create", id: nt.id(), title: "写初稿" }]);
  const habits = nt.id();
  await nt.apply([
    { op: "folder.create", id: habits, name: "习惯", access: "hidden" },
    { op: "task.create", id: nt.id(), title: "跑步", folder_id: habits },
  ]);

  nt.actions.handle("today", async ({ day }) => ({ day, minutes: 50 }));

  const count: Json | undefined = await nt.storage.get("count");
  await nt.storage.set("count", typeof count === "number" ? count + 1 : 1);
  await nt.storage.remove("old");
  const keys: string[] = await nt.storage.keys();
  console.log(keys);

  const badge: Badge = { text: "3", color: "primary" };
  await nt.badges.set(Object.fromEntries(ready.map((t) => [t.id, badge])));
  if (ready[0]) await nt.badges.set(ready[0].id, null);
  const shown: Badge[] = (await nt.badges.list()).filter(({ task }) => task !== ready[0]?.id).map(({ badge }) => badge);
  console.log(shown);

  if (nt.context.can.notify) {
    await nt.notify.schedule({ id: "break", at: Date.now() + 5 * 60_000, title: "休息一下", body: "5 分钟" });
    await nt.notify.cancel("break");
  }

  const picked = await nt.ui.pickTask();
  if (picked) await nt.ui.open(picked);
  const where = await nt.ui.pickFolder();
  if (where) await nt.ui.open(where);
  const day = await nt.ui.pickDate();
  const written: string | null = day && (await nt.format.date(day));
  if (written) await nt.ui.toast(written);
  const due = ready.find((t) => t.due)?.due;
  const dues: string[] = due ? [await nt.format.due(due), await nt.format.due(due, true)] : [];
  console.log(dues);
  const notes = document.querySelector("nt-markdown")!;
  notes.setAttribute("text", ready[0]?.description || "- [ ] 写初稿");
  const html: string = await nt.format.markdown("**粗体**");
  console.log(html);
  notes.addEventListener("change", (e) => console.log((e as CustomEvent<{ text: string }>).detail.text));
  const sure: boolean = await nt.ui.confirm("打开主页？");
  if (sure) await nt.ui.openUrl("https://example.com");
  await nt.ui.close();
}

draw().catch((e: NtError) => console.log(e.code, e.message));
off.forEach((stop) => stop());
