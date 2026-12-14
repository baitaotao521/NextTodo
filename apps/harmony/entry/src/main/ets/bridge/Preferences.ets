import { preferences } from '@kit.ArkData';
import { Shell } from '../shell/Shell';
import { Session } from '../widgets/Kept';
import { Args, Plugin } from './Plugin';

let store: preferences.Preferences | undefined = undefined;

/** The page's keys and values, as Capacitor Preferences keeps them: the server and the token among them,
 * which the native side reads too. Private to the app. */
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

/** The server and the session's token the app keeps, while signed in; in local mode, with the epoch. */
export function session(): Session | undefined {
  const token = prefs().getSync('token', '') as string;
  if (token === '') {
    return undefined;
  }
  const server = prefs().getSync('server', '') as string;
  return localOn() ? { server: server, token: token, epoch: prefs().getSync(EPOCH, '') as string } : { server: server, token: token };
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
