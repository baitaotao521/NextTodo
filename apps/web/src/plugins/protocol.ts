// The messages between a plugin's frame and NextTodo, over `postMessage` (docs/design/plugins/runtime.md).
// NextTodo knows which plugin and place a message is from by the frame it came from, never by what it says.

import type { Theme } from "../api/types/Theme";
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
  | "marks.set"
  | "marks.list"
  | "notify.schedule"
  | "notify.cancel"
  | "notify.list"
  | "ui.open"
  | "ui.toast"
  | "ui.confirm"
  | "ui.pickTask"
  | "ui.pickFolder"
  | "ui.pickDate"
  | "ui.pickLook"
  | "ui.choose"
  | "ui.pickTime"
  | "ui.dialog"
  | "ui.openUrl"
  | "ui.close"
  | "format.date"
  | "format.due"
  | "format.markdown"
  | "history"
  | "files.read"
  | "files.attach"
  | "files.open"
  | "files.save"
  | "device.copy"
  | "device.paste"
  | "device.share"
  | "device.vibrate"
  | "device.keepAwake"
  | "device.location"
  | "device.storage.get"
  | "device.storage.set"
  | "device.storage.remove"
  | "device.storage.keys"
  | "undo"
  | "dates.next"
  | "dates.times"
  | "dates.day"
  | "ai.complete"
  | "ai.available"
  | "plugins.keys"
  | "plugins.get"
  | "auth.signIn"
  | "backup";

export type FromFrame =
  | { nt: "call"; id: number; call: Call; args: unknown[] }
  /** Loaded, and listening. */
  | { nt: "ready" }
  /** A key pressed, the pointer down or the focus moved in it: the user is not idle. */
  | { nt: "active" }
  /** How tall what it shows is, for a panel to fit it. */
  | { nt: "height"; px: number }
  /** The titles of the levels to go back from, the latest last. */
  | { nt: "levels"; titles: (string | null)[] }
  /** Esc pressed in it, and not taken there: as if pressed in NextTodo. */
  | { nt: "escape" }
  /** Thrown and not caught. */
  | { nt: "error"; message: string }
  /** The handler of the action of `run` starts: what the frame asks for from here up to `ran` is in the run, and
   * not what it asked for before, still on its way. */
  | { nt: "running"; id: number }
  /** What the handler of the action of `run` gave, or threw; or, `unhandled`, none handles it. */
  | { nt: "ran"; id: number; ok: unknown }
  | { nt: "ran"; id: number; error: string }
  | { nt: "ran"; id: number; unhandled: true };

export type ToFrame =
  | { nt: "reply"; id: number; ok: unknown }
  | { nt: "reply"; id: number; error: { code: ErrorCode; message: string } }
  | { nt: "look"; look: Look }
  | { nt: "backdrop"; backdrop: Backdrop | null }
  | { nt: "fonts"; fonts: ThemeFontFile[] }
  /** Go back from the latest level. */
  | { nt: "back" }
  /** Run an action for an agent, in the background (docs/design/plugins/agent.md): checked against its
   * `params` already. */
  | { nt: "run"; id: number; action: string; args: unknown }
  | { [E in keyof Events]: { nt: "event"; event: E; value: Events[E] } }[keyof Events];

/** How NextTodo looks now, for the frame to look the same (look.ts): dark or light, the theme, whose controls and motion,
 * the public theme variables' values, the rules of the components' parts, for them alone, and of the page's plain
 * buttons and fields, which the plugin's own styles win over; and the room the page keeps clear around what it shows, a
 * panel's (`padding`'s value), or none. */
export interface Look {
  dark: boolean;
  theme: Theme;
  controls: Theme;
  motion: Theme;
  variables: Record<string, string>;
  parts: string;
  plain: string;
  room: string;
}

/** What is behind a frame in NextTodo's window, for its page to paint under itself (look.ts): the window's
 * `background-*` values as drawn, its size, where the frame is in it, and the pictures it shows by their URL in
 * `image`. */
export interface Backdrop {
  image: string;
  color: string;
  size: string;
  position: string;
  repeat: string;
  x: number;
  y: number;
  width: number;
  height: number;
  pictures: Record<string, Blob>;
}

/** A font of the plugin's theme NextTodo is in (docs/design/plugins/theme.md), for the frame to have the
 * families `--nt-font` names: sent once read, not in what the frame starts with. */
export interface ThemeFontFile {
  family: string;
  weight: string;
  style: string;
  bytes: Uint8Array<ArrayBuffer>;
}

/** What a frame starts with, in the `data-nt` attribute of the script that makes `nt`. */
export interface Start {
  context: Context;
  look: Look;
  /** `nt.auth.redirect`. */
  redirect: string;
}
