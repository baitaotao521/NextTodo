// Where plugins are turned on (docs/design/plugins.md#启用和设备), as crates/core/src/model/plugin.rs has it.

import type { BuiltIn } from "../api/types/BuiltIn";
import type { Device } from "../api/types/Device";
import type { DeviceId } from "../api/types/DeviceId";
import type { DeviceKind } from "../api/types/DeviceKind";
import type { Enabled } from "../api/types/Enabled";
import type { EnabledKind } from "../api/types/EnabledKind";
import type { Manifest } from "../api/types/Manifest";
import type { Plugin } from "../api/types/Plugin";
import type { PluginId } from "../api/types/PluginId";

/** Where each built-in plugin is on until the user says otherwise, as `BuiltIn::default_on`; those the
 * server runs are on for all devices or none (`BuiltIn::on_server`). In the order the 插件 page lists them. */
export const BUILT_INS: Record<BuiltIn, { on: Enabled; server?: true }> = {
  calendar: { on: "all" },
  lunar: { on: "all" },
  holidays: { on: "all" },
  countdown: { on: "none" },
  ai: { on: "all" },
  daily_summary: { on: "none" },
  attachments: { on: "all" },
  ical: { on: "all", server: true },
  push: { on: "all", server: true },
};

/** Where a plugin is turned on once installed, unless said, as `Manifest::default_on`: on the devices it is
 * made for; nowhere when it should be on one alone, not knowing which. */
export function defaultOn(m: Manifest): EnabledKind {
  if (m.one_device) return "none";
  const [phone, computer] = [m.screens.includes("phone"), m.screens.includes("computer")];
  return phone && !computer ? "phones" : computer && !phone ? "computers" : "all";
}

export const builtIn = (id: PluginId): BuiltIn | undefined => (Object.hasOwn(BUILT_INS, id) ? (id as BuiltIn) : undefined);

/** Where built-in plugin `b` is turned on, of the user's `plugins`. */
export const builtInOn = (plugins: readonly Plugin[], b: BuiltIn): Enabled => plugins.find((p) => p.id === b)?.on ?? BUILT_INS[b].on;

/** How a plugin is turned on: where; whether the server runs it, for all devices or none; whether, turned on
 * from nowhere, it goes on the one turning it on alone. */
export interface Enabling {
  on: Enabled;
  server?: boolean;
  single?: boolean;
}

/** How plugin `id`, built in or one of the user's `plugins`, is turned on. */
export function enabling(plugins: readonly Plugin[], id: PluginId): Enabling {
  const b = builtIn(id);
  if (b) return { on: builtInOn(plugins, b), server: BUILT_INS[b].server, single: b === "daily_summary" };
  const p = plugins.find((p) => p.id === id);
  return { on: p?.on ?? "none", single: p?.package?.manifest.one_device };
}

/** Whether `on` takes in device `id`, a `kind`. */
export function covers(on: Enabled, id: DeviceId, kind: DeviceKind): boolean {
  if (Array.isArray(on)) return on.includes(id);
  return on === "all" || (on === "phones" && kind === "phone") || (on === "computers" && kind === "computer");
}

/** Where a plugin, turned on as `e` says, is on once turned on (`here`) or off on device `me`, a `kind`, of the
 * user's `devices` (docs/ui/settings.md#插件): there too, or not, the others as they were; all devices once it
 * is on every one. */
export function turned({ on, server, single }: Enabling, me: DeviceId, kind: DeviceKind, devices: readonly Device[], here: boolean): Enabled {
  if (server) return here ? "all" : "none";
  if (covers(on, me, kind) === here) return on;
  if (here && on === "none") return single ? [me] : "all";
  const others = devices.filter((d) => d.id !== me && covers(on, d.id, d.kind)).map((d) => d.id);
  const ids = here ? [...others, me] : others;
  if (!ids.length) return "none";
  return here && devices.every((d) => ids.includes(d.id)) ? "all" : ids.sort();
}
