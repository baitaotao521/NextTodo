// The messages between a plugin's frame and NextTodo, over `postMessage` (docs/design/plugins.md#运行).
// NextTodo knows which plugin and place a message is from by the frame it came from, never by what it says.

import type { Context, ErrorCode, Events } from "./api";

/** What a frame asks NextTodo to do, as `nt`'s calls are named. */
export type Call =
  | "data"
  | "apply"
  | "storage.get"
  | "storage.set"
  | "storage.remove"
  | "storage.keys"
  | "badges.set"
  | "badges.list"
  | "notify.schedule"
  | "notify.cancel"
  | "ui.open"
  | "ui.toast"
  | "ui.confirm"
  | "ui.pickTask"
  | "ui.pickFolder"
  | "ui.pickDate"
  | "ui.choose"
  | "ui.openUrl"
  | "ui.close"
  | "format.date"
  | "format.due"
  | "format.markdown";

export type FromFrame =
  | { nt: "call"; id: number; call: Call; args: unknown[] }
  /** Loaded, and listening. */
  | { nt: "ready" }
  /** A key pressed or the pointer down in it: the user is not idle. */
  | { nt: "active" }
  /** How tall what it shows is, for a panel to fit it. */
  | { nt: "height"; px: number }
  /** Thrown and not caught. */
  | { nt: "error"; message: string };

export type ToFrame =
  | { nt: "reply"; id: number; ok: unknown }
  | { nt: "reply"; id: number; error: { code: ErrorCode; message: string } }
  | { nt: "look"; look: Look }
  | { [E in keyof Events]: { nt: "event"; event: E; value: Events[E] } }[keyof Events];

/** How NextTodo looks now, for the frame to look the same: dark or light, and the public theme variables'
 * values (look.ts). */
export interface Look {
  dark: boolean;
  variables: Record<string, string>;
}

/** What a frame starts with, in the `data-nt` attribute of the script that makes `nt`. */
export interface Start {
  context: Context;
  look: Look;
}
