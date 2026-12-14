// Work that one tab does at a time, under a Web Lock.

/** The Web Locks, which browsers give secure pages only: none on a page on plain HTTP
 * (docs/web.md#经-http-打开). */
// eslint-disable-next-line no-restricted-properties -- read here only, as maybe missing
export const webLocks: LockManager | null = "locks" in navigator ? navigator.locks : null;

const held = new Map<string, Promise<unknown>>();

/** Runs `f` holding the lock `name`: one at a time across the tabs. Without Web Locks it is one at a
 * time in this tab, and the tabs go on their own. */
export function exclusive<T>(name: string, f: () => Promise<T>): Promise<T> {
  if (webLocks) return webLocks.request(name, f);
  const done = (held.get(name) ?? Promise.resolve()).then(f);
  // The next waits for this one, however it ends; its caller hears how.
  // eslint-disable-next-line no-restricted-syntax -- the caller hears of the failure from `done`
  held.set(name, done.then(() => undefined, () => undefined));
  return done;
}
