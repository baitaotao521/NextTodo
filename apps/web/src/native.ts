import { invoke as invokeTauri, type InvokeArgs, type InvokeOptions } from "@tauri-apps/api/core";
import { registerPlugin } from "./capacitor";
import { UserError } from "./i18n";
import type { NextTodoPlugin } from "./mobile";

/** A failure of the app's native part, which writes them all for the user (`forUser` there), with the
 * kind as `code` where there is one. */
export class NativeError extends UserError {
  constructor(
    message: string,
    readonly code: string | undefined,
  ) {
    super(message);
  }
}

/** Runs a command of the desktop app's native part (`apps/desktop/src-tauri`), its failures as
 * `NativeError`. */
export const invoke = <T>(command: string, args?: InvokeArgs, options?: InvokeOptions) =>
  invokeTauri<T>(command, args, options).catch((e: string | { message: string; code?: string }) => {
    throw typeof e === "string" ? new NativeError(e, undefined) : new NativeError(e.message, e.code);
  });

const plugin = registerPlugin<NextTodoPlugin>("NextTodo");

/** The phone apps' native part (`NextTodoPlugin` in `apps/android`, `apps/ios` and `apps/harmony`), its failures as `NativeError`.
 * Only what returns a promise: Capacitor's plugin has methods of its own, as `toJSON`. */
export const NextTodo = new Proxy(plugin, {
  get(target, name) {
    const method: unknown = Reflect.get(target, name);
    if (typeof method !== "function") return method;
    return (...args: unknown[]) => {
      const result: unknown = method.apply(target, args);
      if (!(result instanceof Promise)) return result;
      return result.catch((e: { message: string; code?: string }) => {
        throw new NativeError(e.message, e.code);
      });
    };
  },
});
