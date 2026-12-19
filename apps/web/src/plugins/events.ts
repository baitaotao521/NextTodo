// What the user does to tasks in this device's interface, in any of its pages, which the plugins running
// hear of (docs/design/plugins/runtime.md): not what comes from other devices, agents or plugins, so that
// devices don't each do the same and plugins don't answer each other without end.

import type { Effect } from "../api/types/Effect";
import type { MutationId } from "../api/types/MutationId";
import type { Task } from "../api/types/Task";
import { completionKey } from "../domain/apply";
import type { Store } from "../sync/store";
import type { Events } from "./api";

export type TaskEvent = [keyof Events & `task.${string}`, Task];

const listeners = new Set<{ store: Store; user: string; f(events: TaskEvent[]): void }>();

/** What a page tells the others of a change the user made in it, once the server has it: everything up to
 * `since` has it. */
export interface Made {
  user: string;
  since: number;
  events: TaskEvent[];
}

/** The other pages: the one plugins run in the background in may not be the one the user is in. It tells its
 * plugins once it has from the server as much as the page that made the change had as the server took it,
 * so that what they read then has it; till then, offline say, they wait. */
const pages = new BroadcastChannel("nexttodo.taskEvents");
pages.onmessage = ({ data }: MessageEvent<Made>) => madeElsewhere(data);

export function madeElsewhere(made: Made) {
  for (const store of new Set([...listeners].filter((l) => l.user === made.user).map((l) => l.store))) {
    const tell = () => {
      for (const l of listeners) if (l.store === store && l.user === made.user) l.f(made.events);
    };
    if (store.since >= made.since) tell();
    else {
      const stop = store.subscribe(() => {
        if (store.since < made.since) return;
        stop();
        tell();
      });
    }
  }
}

/** Calls `f` with what user `user`, whose data `store` holds, does. */
export function onTaskEvents(store: Store, user: string, f: (events: TaskEvent[]) => void): () => void {
  const l = { store, user, f };
  listeners.add(l);
  return () => void listeners.delete(l);
}

/** Tells the plugins of change `id` the user just made in `store`, by its effects: those of this page at once,
 * the other pages' once the server has it, and never if it turns it down. A repeating task done once more is
 * done too, not one whose completion only changed, taken out and put back as it is. */
export function madeByUser(store: Store, user: string, id: MutationId, effects: Effect[]) {
  const gone = new Set(effects.flatMap((e) => (e.kind === "completion" && e.before ? [completionKey(e.before)] : [])));
  const done = new Set(effects.flatMap((e) => (e.kind === "completion" && e.after && !gone.has(completionKey(e.after)) ? [e.after.task_id] : [])));
  const events = effects.flatMap((e): TaskEvent[] => {
    if (e.kind !== "task") return [];
    if (!e.before) return [["task.created", e.after!]];
    if (!e.after) return [["task.deleted", e.before]];
    const completed = done.has(e.after.id) || (e.before.done_at === null && e.after.done_at !== null && !e.after.dropped);
    return [[completed ? "task.completed" : "task.updated", e.after]];
  });
  if (!events.length) return;
  for (const l of listeners) if (l.store === store && l.user === user) l.f(events);
  const stop = store.subscribe(() => {
    const standing = store.standing(id);
    if (standing === "waiting") return;
    stop();
    if (standing === "confirmed") pages.postMessage({ user, since: store.since, events } satisfies Made);
  });
}
