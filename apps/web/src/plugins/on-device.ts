// Which of the user's plugins are for this device (docs/design/plugins.md#启用和设备): installed, turned on
// here, asking for a version of the API this NextTodo has. Apart from what runs them, for the lists to go
// by what they keep.

import { API_VERSION } from "../api/types/API_VERSION";
import type { Plugin } from "../api/types/Plugin";
import type { PluginMark } from "../api/types/PluginMark";
import type { PluginId } from "../api/types/PluginId";
import { thisDevice, thisKind } from "../devices";
import type { Board } from "../domain/board";
import { covers, enabling } from "../domain/plugins";
import type { Paused } from "./safety";

/** Whether this NextTodo has API `api`, `1.3` asking for 1.3 or a later 1.x (docs/design/plugins/package.md#接口和版本). */
export function supports(api: string): boolean {
  const [major, minor] = api.split(".").map(Number);
  const [has, upTo] = API_VERSION.split(".").map(Number);
  return major === has && minor <= upTo;
}

/** Whether `id` is on on this device; or where the server runs it, at all. */
export function onHere(board: Board, id: PluginId) {
  const { on, server } = enabling(board.snapshot.plugins, id);
  return server ? on === "all" : covers(on, thisDevice(board.me), thisKind);
}

/** Whether plugin `p` is for this device: installed, turned on here, asking for an API this NextTodo has. */
export const onDevice = (board: Board, p: Plugin) => !!p.package && supports(p.package.manifest.api) && onHere(board, p.id);

/** The plugins for this device, in the order they were installed, as what they add is listed; none while
 * loading them is `paused`. What they keep counts in every window, whether they run in it or not: their
 * badges filter and sort the lists. */
export const pluginsHere = (board: Board, paused: Paused): Plugin[] =>
  paused ? [] : board.snapshot.plugins.filter((p) => onDevice(board, p)).sort((a, b) => a.package!.installed_at - b.package!.installed_at);

/** The marks of `plugins` on the days from `from` to `to`: on each, that of the first of them that marks it. */
export function marksOf(board: Board, plugins: Plugin[], from: string, to: string): Map<string, PluginMark> {
  const marks = new Map<string, PluginMark>();
  for (const p of plugins) for (const m of board.snapshot.plugin_marks) if (m.plugin === p.id && m.day >= from && m.day <= to && !marks.has(m.day)) marks.set(m.day, m);
  return marks;
}
