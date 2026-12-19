// What a plugin keeps on this device alone, `nt.device.storage` (docs/design/plugins/data.md): an entry of
// localStorage a key, for windows writing different keys at once not to undo each other; under the generation of the
// plugin's data it was written in, for a window still showing another not to touch it. Another's stays till sign-out.

import type { PluginId } from "../api/types/PluginId";
import { dataSize } from "../domain/apply";
import type { Json } from "./api";

const PREFIX = "nexttodo.pluginDevice:";

/** The most each plugin keeps on a device for each user, counted as its data is: what NextTodo keeps there has room left. */
export const DEVICE_DATA_MAX = 20 * 1024;

const names = () => Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!);

/** Plugin `plugin`'s, kept for `user` in its data's `generation`. */
export function deviceData(user: string, plugin: PluginId, generation: string) {
  // Neither plugin ids nor generations have colons.
  const prefix = `${PREFIX}${user}:${plugin}:${generation}:`;
  // None for one another window has just taken away.
  const read = (name: string): Json | undefined => {
    const item = localStorage.getItem(name);
    return item === null ? undefined : JSON.parse(item);
  };
  const own = () => names().filter((n) => n.startsWith(prefix));
  return {
    get: (key: string) => read(prefix + key),
    keys: () => own().map((n) => n.slice(prefix.length)),
    /** How much it keeps with `key` set to `value`. */
    sizeWith: (key: string, value: Json) =>
      own().reduce((n, name) => {
        const kept = name === prefix + key ? undefined : read(name);
        return kept === undefined ? n : n + dataSize({ key: name.slice(prefix.length), value: kept });
      }, dataSize({ key, value })),
    set: (key: string, value: Json) => localStorage.setItem(prefix + key, JSON.stringify(value)),
    remove: (key: string) => localStorage.removeItem(prefix + key),
  };
}

export function forgetDeviceData(user: string) {
  for (const name of names()) if (name.startsWith(`${PREFIX}${user}:`)) localStorage.removeItem(name);
}

/** Everyone's but `users`'. */
export function forgetOtherDeviceData(users: string[]) {
  for (const name of names()) if (name.startsWith(PREFIX) && !users.includes(name.slice(PREFIX.length, name.indexOf(":", PREFIX.length)))) localStorage.removeItem(name);
}
