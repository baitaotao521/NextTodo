import { preferences } from '@kit.ArkData';
import { Shell } from '../shell/Shell';
import { Session } from '../widgets/Kept';
import { Args, Plugin } from './Plugin';

let store: preferences.Preferences | undefined = undefined;

/** The page's keys and values, as Capacitor Preferences keeps them: the session among them, which the native side
 * reads too. Private to the app. */
export function prefs(): preferences.Preferences {
  if (store === undefined) {
    store = preferences.getPreferencesSync(Shell.context, { name: 'NextTodo' });
  }
  return store;
}

/** The page's `mode`: `local` while the app is in local mode. Writing or removing it is the switch. */
export const MODE = 'mode';
export const LOCAL = 'local';

/** The epoch of the database local mode's server has, as it last started (docs/local.md#数据代号). */
export const EPOCH = 'localEpoch';

export const localOn = (): boolean => prefs().getSync(MODE, '') === LOCAL;

/** The session as the page keeps it, in one entry it writes whole (docs/harmonyos.md#和网页端的桥). */
export interface KeptSession {
  server: string;
  token?: string;
  computer?: string;
}

const SESSION = 'session';

/** Moves the session from where versions before kept it, an entry each, into its one entry, before anything of the
 * app reads it: the address and the token, not the computer, which may be the session's before; the page learns it
 * again. Not over one moved before, should the app have ended before the entries were removed. */
export function migrateSession(): Promise<void> {
  const before = ['token', 'computer', 'server'];
  if (!before.some((key) => prefs().hasSync(key))) {
    return Promise.resolve();
  }
  if (prefs().hasSync('server') && !prefs().hasSync(SESSION)) {
    const moved: KeptSession = { server: prefs().getSync('server', '') as string };
    if (prefs().hasSync('token')) {
      moved.token = prefs().getSync('token', '') as string;
    }
    keepSession(moved);
  }
  before.forEach((key) => prefs().deleteSync(key));
  return prefs().flush();
}

/** The session kept, signed in or not. */
export function keptSession(): KeptSession | undefined {
  return prefs().hasSync(SESSION) ? JSON.parse(prefs().getSync(SESSION, '') as string) as KeptSession : undefined;
}

/** Keeps `session` in place of any before; to be flushed. */
export function keepSession(session: KeptSession | undefined): void {
  if (session === undefined) {
    prefs().deleteSync(SESSION);
  } else {
    prefs().putSync(SESSION, JSON.stringify(session));
  }
}

/** The server and the session's token the app keeps, while signed in; in local mode, with the epoch. */
export function session(): Session | undefined {
  const k = keptSession();
  if (k?.token === undefined) {
    return undefined;
  }
  return localOn() ? { server: k.server, token: k.token, epoch: prefs().getSync(EPOCH, '') as string } : { server: k.server, token: k.token };
}

class Got {
  value: string | null;

  constructor(value: string | null) {
    this.value = value;
  }
}

export const preferencesPlugin: Plugin = {
  'get': async (args: Args) => {
    const key = args['key'] as string;
    return new Got(prefs().hasSync(key) ? prefs().getSync(key, '') as string : null);
  },
  'set': async (args: Args) => {
    prefs().putSync(args['key'] as string, args['value'] as string);
    await prefs().flush();
    return undefined;
  },
  'remove': async (args: Args) => {
    prefs().deleteSync(args['key'] as string);
    await prefs().flush();
    return undefined;
  },
};
