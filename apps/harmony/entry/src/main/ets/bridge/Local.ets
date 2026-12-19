import { Want } from '@kit.AbilityKit';
import { backgroundTaskManager } from '@kit.BackgroundTasksKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { fileIo as fs, picker } from '@kit.CoreFileKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { Shell } from '../shell/Shell';
import { Args } from './Plugin';
import { updateApp } from '../widgets/Kept';
import { forget as forgetChanges } from './Changes';
import { EPOCH, keepSession, KeptSession, LOCAL, localOn, MODE, prefs } from './Preferences';
import { clearReminders } from './Reminders';
import { backup, commit, prepare, pull, session, start } from './Server';

/** How long the server may take to write into the drive what it has as the app goes to the background, as
 * on iOS. */
const WRITING_MS = 15_000;

const dir = (): string => `${Shell.context.filesDir}/local`;

/** What the page needs: where the server listens, the session's token, the local user and the epoch. */
class Opened {
  url: string;
  token: string;
  user: string;
  epoch: string;

  constructor(url: string, token: string, user: string, epoch: string) {
    this.url = url;
    this.token = token;
    this.user = user;
    this.epoch = epoch;
  }
}

let opening: Promise<Opened> | undefined;

/** Starts the server and signs the app in (docs/harmonyos.md#本机模式), as the app starts: once started,
 * the same each time; until then, each call tries again. */
export function openLocal(): Promise<Opened> {
  if (opening === undefined) {
    opening = open();
    opening.catch(() => {
      opening = undefined;
    });
  }
  return opening;
}

async function open(): Promise<Opened> {
  // The last run's, at a port no longer this app's: should the server not start, nothing goes there.
  keepSession(undefined);
  await prefs().flush();
  const started = await start(dir());
  if (prefs().getSync(EPOCH, '') !== started.epoch) {
    // The reminders, the changes the cards made and the tasks done there are of data that is not there any more.
    await clearReminders();
    await forgetChanges();
    updateApp((k) => {
      k.done = {};
    });
    prefs().putSync(EPOCH, started.epoch);
  }
  const token = await session();
  const signedIn: KeptSession = { server: started.url, token: token };
  keepSession(signedIn);
  await prefs().flush();
  return new Opened(started.url, token, started.user, started.epoch);
}

class User {
  user: string;

  constructor(user: string) {
    this.user = user;
  }
}

/** Starts the server here, to enter local mode: the local user, whose data it has. */
export const startLocal = async (): Promise<User> => new User((await start(dir())).user);

/** Enters local mode, from the next start; or leaves it, and the session with it. */
export async function setLocalMode(args: Args): Promise<undefined> {
  if (args['on'] as boolean) {
    prefs().putSync(MODE, LOCAL);
  } else {
    [MODE, EPOCH].forEach((key) => prefs().deleteSync(key));
    keepSession(undefined);
  }
  await prefs().flush();
  return undefined;
}

/** Ends the app's process and opens the app again: the server starts afresh (docs/local.md#选择和切换). */
export async function restart(): Promise<undefined> {
  const want: Want = { bundleName: Shell.context.abilityInfo.bundleName, abilityName: Shell.context.abilityInfo.name };
  Shell.context.getApplicationContext().restartApp(want);
  return undefined;
}

class Saved {
  saved?: string;

  constructor(saved?: string) {
    this.saved = saved;
  }
}

/** Asks where to save a backup, offering `name`, and writes it there: `saved`, the file's name, or nothing
 * when the user cancelled. Through a file in the cache, which the server writes. */
export async function backupLocal(args: Args): Promise<Saved> {
  const options = new picker.DocumentSaveOptions();
  options.newFileNames = [args['name'] as string];
  const picked = await new picker.DocumentViewPicker(Shell.context).save(options);
  if (picked.length === 0) {
    return new Saved();
  }
  const file = `${Shell.context.cacheDir}/backup.tar`;
  try {
    await backup(file);
    const out = fs.openSync(picked[0], fs.OpenMode.WRITE_ONLY | fs.OpenMode.TRUNC);
    try {
      await fs.copyFile(file, out.fd);
    } finally {
      fs.closeSync(out);
    }
  } finally {
    forget(file);
  }
  return new Saved(decodeURIComponent(picked[0].substring(picked[0].lastIndexOf('/') + 1)));
}

class Picked {
  picked: boolean;

  constructor(picked: boolean) {
    this.picked = picked;
  }
}

/** Asks for a backup and prepares it to replace the data: `picked`, whether the user picked one. Through a
 * file in the cache, which the server reads. Works without the server, which may have failed to start. */
export async function prepareRestore(): Promise<Picked> {
  const options = new picker.DocumentSelectOptions();
  options.maxSelectNumber = 1;
  const picked = await new picker.DocumentViewPicker(Shell.context).select(options);
  if (picked.length === 0) {
    return new Picked(false);
  }
  const file = `${Shell.context.cacheDir}/restore`;
  try {
    const from = fs.openSync(picked[0], fs.OpenMode.READ_ONLY);
    try {
      await fs.copyFile(from.fd, file);
    } finally {
      fs.closeSync(from);
    }
    await prepare(dir(), file);
  } finally {
    forget(file);
  }
  return new Picked(true);
}

/** Deletes the file in the cache a backup went through, if written: one that failed may not have been. */
function forget(file: string): void {
  if (fs.accessSync(file)) {
    fs.unlinkSync(file);
  }
}

/** The user's go-ahead: the backup prepared replaces the data when the app starts next. */
export async function commitRestore(): Promise<undefined> {
  commit(dir());
  return undefined;
}

/** Has what the server has written into the drive as the app goes to the background, asking the system for
 * the time it takes (docs/local/drive.md#运行); without it, the app is frozen first. */
export function writeOut(): void {
  let delay: number | undefined;
  const end = (): void => {
    if (delay !== undefined) {
      backgroundTaskManager.cancelSuspendDelay(delay);
      delay = undefined;
    }
  };
  try {
    delay = backgroundTaskManager.requestSuspendDelay('drive', end).requestId;
  } catch (e) {
    // Out of the day's time, say: what waits is written when the app is back.
    hilog.warn(0, 'NextTodo', 'no time to write the drive: %{public}d %{public}s', (e as BusinessError).code, (e as BusinessError).message);
    return;
  }
  pull(WRITING_MS).finally(end);
}
