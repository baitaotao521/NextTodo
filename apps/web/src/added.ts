// Which tasks a change of an agent's or AI organizing added, kept on this device for the page listing them
// (docs/ui/dialogs.md): by user, the latest few, gone as the user signs out.

import type { MutationId } from "./api/types/MutationId";
import type { TaskId } from "./api/types/TaskId";
import { forgetOthers } from "./kept";

const PREFIX = "added:";
/** How many changes' tasks are kept. */
const KEEP = 20;

const all = (user: string): Record<MutationId, TaskId[]> => JSON.parse(localStorage.getItem(PREFIX + user) ?? "{}");

/** Keeps `tasks`, added in `change`, for `user`. */
export function keepAdded(user: string, change: MutationId, tasks: TaskId[]) {
  const latest = Object.entries({ ...all(user), [change]: tasks }).slice(-KEEP);
  localStorage.setItem(PREFIX + user, JSON.stringify(Object.fromEntries(latest)));
}

/** The tasks kept for `user` as added in `change`, in the order they were added. */
export const keptAdded = (user: string, change: MutationId): TaskId[] | undefined => all(user)[change];

export const forgetAdded = (user: string) => localStorage.removeItem(PREFIX + user);

export const forgetOtherAdded = (users: string[]) => forgetOthers(PREFIX, users);
