// What NextTodo promises plugins (docs/design/plugins.md#接口和版本): the API of the global `nt` in their pages
// and the data it gives, the very types of the app (apps/web/src/plugins/api.ts), emitted into types/.

import type { Nt } from "./types/plugins/api.js";

export type * from "./types/plugins/api.js";
export type { Completion } from "./types/api/types/Completion.js";
export type { Dependency } from "./types/api/types/Dependency.js";
export type { Due } from "./types/api/types/Due.js";
export type { Folder } from "./types/api/types/Folder.js";
export type { FolderId } from "./types/api/types/FolderId.js";
export type { Person } from "./types/api/types/Person.js";
export type { Share } from "./types/api/types/Share.js";
export type { Task } from "./types/api/types/Task.js";
export type { TaskId } from "./types/api/types/TaskId.js";
export type { User } from "./types/api/types/User.js";

declare global {
  const nt: Nt;
}
