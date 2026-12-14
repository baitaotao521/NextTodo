import server, { Failed, Started } from 'libnexttodo_harmony.so';
import { language } from './Words';

/** A failure the server's code words for the user (`for_user`): it goes to the page as it is, with the
 * `code` the page knows it by, if any. */
export class Said extends Error {
  code?: string;

  constructor(message: string, code?: string) {
    super(message);
    this.code = code;
  }
}

/** `f`, which calls the server's code, speaking the app's language first: what it throws is `Said`. */
function said<T>(f: () => T): T {
  server.speak(language());
  try {
    return f();
  } catch (e) {
    throw new Said((e as Error).message);
  }
}

/** `said` for what answers later. */
async function saidLater<T>(f: () => Promise<T>): Promise<T> {
  server.speak(language());
  try {
    return await f();
  } catch (e) {
    throw new Said((e as Error).message);
  }
}

/** Starts local mode's server on the data directory `dir`, the first time (docs/harmonyos.md#本机模式):
 * where it listens, whose data it has and the database's epoch. Fails with code `locked` while an earlier
 * process of the app still has the data. */
export async function start(dir: string): Promise<Started> {
  server.speak(language());
  const started = await server.start(dir);
  if (started.kind === 'Failed') {
    const failed = started as Failed;
    throw new Said(failed.error, failed.locked ? 'locked' : undefined);
  }
  return started as Started;
}

/** Signs the app in to the server started: the new session's token. */
export const session = (): Promise<string> => saidLater(() => server.session());

/** Has the server sync through the drive now, when it does, waiting up to `waitMs` (docs/local/drive.md#运行). */
export const pull = (waitMs: number): Promise<void> => server.pull(waitMs);

/** Writes a backup of the data to the file `to`. */
export const backup = (to: string): Promise<void> => saidLater(() => server.backup(to));

/** Prepares the backup in the file `from` to replace the data in `dir`. */
export const prepare = (dir: string, from: string): Promise<void> => saidLater(() => server.prepare(dir, from));

/** The backup prepared replaces the data in `dir` when the app starts next. */
export const commit = (dir: string): void => said(() => server.commit(dir));

/** What an attachment called `name` is called as a file. */
export const fileName = (name: string): string => said(() => server.fileName(name));
