// What NextTodo promises plugins (docs/design/plugins/package.md#接口和版本): the API of the global `nt` in their pages
// and the data it gives, the very types of the app (apps/web/src/plugins/api.ts), emitted into types/.

import type { Nt } from "./types/plugins/api.js";

export type * from "./types/plugins/api.js";
export type { AiAnswer } from "./types/api/types/AiAnswer.js";
export type { AiJob } from "./types/api/types/AiJob.js";
export type { AiRole } from "./types/api/types/AiRole.js";
export type { AiSaid } from "./types/api/types/AiSaid.js";
export type { AiThinking } from "./types/api/types/AiThinking.js";
export type { AiTokens } from "./types/api/types/AiTokens.js";
export type { Attachment } from "./types/api/types/Attachment.js";
export type { AttachmentId } from "./types/api/types/AttachmentId.js";
export type { Completion } from "./types/api/types/Completion.js";
export type { Dependency } from "./types/api/types/Dependency.js";
export type { Due } from "./types/api/types/Due.js";
export type { Folder } from "./types/api/types/Folder.js";
export type { FolderColor } from "./types/api/types/FolderColor.js";
export type { FolderIcon } from "./types/api/types/FolderIcon.js";
export type { FolderId } from "./types/api/types/FolderId.js";
export type { LogBatch } from "./types/api/types/LogBatch.js";
export type { Person } from "./types/api/types/Person.js";
export type { PluginId } from "./types/api/types/PluginId.js";
export type { Prefs } from "./types/api/types/Prefs.js";
export type { Repeat } from "./types/api/types/Repeat.js";
export type { Share } from "./types/api/types/Share.js";
export type { Task } from "./types/api/types/Task.js";
export type { TaskId } from "./types/api/types/TaskId.js";
export type { User } from "./types/api/types/User.js";

declare global {
  const nt: Nt;
}
