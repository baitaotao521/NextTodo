// The actions plugins give agents, run on this device as the server asks (docs/design/plugins/agent.md):
// in the backgrounds running in this page, which serve them while they run.

import type { Action } from "../api/types/Action";
import type { PluginId } from "../api/types/PluginId";
import type { RanError } from "../api/types/RanError";
import type { RunId } from "../api/types/RunId";
import { tr } from "../i18n";

/** What a plugin's background did with a run: the handler's result, or what it threw; or none handles it. */
export type FrameRan = { ok: unknown } | { error: string } | { unhandled: true };

/** A background running plugin `plugin`'s `actions`: run `action` with `args`, as run `id`. */
interface Runner {
  plugin: PluginId;
  actions: Action[];
  run(action: Action, args: unknown, id: RunId): Promise<FrameRan>;
}

const runners = new Map<PluginId, Runner>();
const listeners = new Set<() => void>();

/** `runner` serves its plugin's actions until the function given back is called. */
export function serve(runner: Runner): () => void {
  runners.set(runner.plugin, runner);
  for (const listener of listeners) listener();
  return () => {
    if (runners.get(runner.plugin) === runner) runners.delete(runner.plugin);
    for (const listener of listeners) listener();
  };
}

/** The plugins whose actions run here now. */
export const serving = (): PluginId[] => [...runners.keys()];

/** Calls `listener` as the plugins whose actions run here change, until the function given back is called. */
export function onServing(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Runs `action` of `plugin`'s with `args` as run `id`: its result, or why there is none. */
export async function runAction(id: RunId, plugin: PluginId, action: string, args: unknown): Promise<{ result: unknown } | { error: RanError }> {
  const runner = runners.get(plugin);
  const a = runner?.actions.find((x) => x.id === action);
  if (!runner || !a) return { error: { code: "unavailable", message: tr("这台设备上没有运行这个插件的动作") } };
  const { Validator } = await import("@cfworker/json-schema");
  let checked;
  try {
    checked = new Validator(a.params, "2020-12").validate(args);
  } catch (e) {
    // The plugin's own `params` can't be checked against, such as one referring to a definition it lacks.
    return { error: { code: "failed", message: tr("动作的 params 有误：{{why}}", { why: e instanceof Error ? e.message : String(e) }) } };
  }
  if (!checked.valid) return { error: { code: "invalid", message: tr("参数不符合动作的 params：{{why}}", { why: checked.errors.map((e) => e.error.replace(/\.$/, "")).join(tr("；")) }) } };
  const ran = await runner.run(a, args, id);
  if ("unhandled" in ran) return { error: { code: "unavailable", message: tr("插件没有处理动作 {{action}}", { action }) } };
  if ("error" in ran) return { error: { code: "failed", message: ran.error } };
  return { result: ran.ok };
}
