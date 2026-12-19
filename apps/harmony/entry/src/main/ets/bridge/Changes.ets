import { preferences } from '@kit.ArkData';
import { util } from '@kit.ArkTS';
import { isoDay } from '../widgets/Due';
import { forUser, HttpError, post } from '../widgets/Fetch';
import { Completing, hide, Occurrence, unhide, updateApp } from '../widgets/Kept';
import { draw, tell } from '../widgets/Draw';
import { Shell } from '../shell/Shell';
import { keepSession, KeptSession, keptSession, prefs, session } from './Preferences';
import { forgetReminders } from './Reminders';
import { words } from './Words';

/** Changes made natively, without the app's page: ticking a task off on a card
 * (docs/android.md#原生发出的改动, docs/harmonyos.md#实现). They go to the server in the order made; offline
 * they are kept, sent with the next, and taken in by the app as it opens a session. */

/** A change not sent yet: `what` names it for the user, `完成“交房租”`; `user` who was signed in. */
interface Change {
  id: string;
  ops: TaskDone[];
  what: string;
  user?: string;
}

/** Marks `id` done, a repeating one moving on from `today` here, its time `occurrence` as the card showed
 * it: should that be behind, the time done already, the server does not do the next. */
class TaskDone {
  op: string = 'task.update';
  id: string;
  done: boolean = true;
  today: string;
  occurrence?: Occurrence;

  constructor(id: string, today: string, occurrence?: Occurrence) {
    this.id = id;
    this.today = today;
    this.occurrence = occurrence;
  }
}

/** The server has it, as of its change `seq`. */
export class Sent {
  seq: number;

  constructor(seq: number) {
    this.seq = seq;
  }
}

/** Kept, to send later: offline, or signed out meanwhile. */
export class Kept {
}

/** Turned down by the server; `message` says why, for the user. */
export class Refused {
  message: string;

  constructor(message: string) {
    this.message = message;
  }
}

export type Outcome = Sent | Kept | Refused;

/** The changes not sent yet, oldest first, as JSON. */
const KEPT = 'kept';

/** Who is signed in, as the app last said; none before it first has. */
const USER = 'user';

let store: preferences.Preferences | undefined = undefined;

function changes(): preferences.Preferences {
  if (store === undefined) {
    store = preferences.getPreferencesSync(Shell.context, { name: 'changes' });
  }
  return store;
}

const kept = (): Change[] => JSON.parse(changes().getSync(KEPT, '[]') as string) as Change[];

async function keep(list: Change[]): Promise<void> {
  changes().putSync(KEPT, JSON.stringify(list));
  await changes().flush();
}

/** One sending at a time, the order of the changes kept with it. */
let sending: Promise<Object | undefined> = Promise.resolve(undefined);

function inTurn<T>(f: () => Promise<T>): Promise<T> {
  const done = sending.then(f);
  sending = done.then((): undefined => undefined, (): undefined => undefined);
  return done;
}

/** Ids of changes are UUIDv7: the time in milliseconds, then random bits. */
function uuid7(): string {
  const bytes = util.generateRandomBinaryUUID(false);
  const ms = Date.now();
  for (let i = 0; i < 6; i++) {
    bytes[i] = Math.floor(ms / Math.pow(2, 8 * (5 - i))) % 256;
  }
  bytes[6] = bytes[6] & 0x0F | 0x70;
  bytes[8] = bytes[8] & 0x3F | 0x80;
  const hex = Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Marks `c.task` done, after those kept from before. Done or kept, its reminders go, and the cards stop
 * showing it. */
export function complete(c: Completing): Promise<Outcome> {
  return inTurn(async () => {
    const token = session()?.token;
    const what = words().getStringSync($r('app.string.completing').id, c.title);
    const id = uuid7();
    const user = changes().hasSync(USER) ? changes().getSync(USER, '') as string : undefined;
    const change: Change = { id: id, ops: [new TaskDone(c.task, isoDay(new Date()), c.occurrence)], what: what, user: user };
    await keep([...kept(), change]);
    const outcome = await send(id);
    if (outcome instanceof Refused || token === undefined || session()?.token !== token) {
      return outcome;
    }
    if (outcome instanceof Kept) {
      // Till it is sent; hidden here, in turn, so that the change it becomes, once sent from elsewhere,
      // comes after.
      hidden(change, token, null);
    }
    await forgetReminders(c.task, c.occurrence);
    return outcome;
  });
}

/** Hides the tasks `change` marks done from the cards' lists from before the change `seq`, in the session
 * `token` should it still be. */
function hidden(change: Change, token: string, seq: number | null): void {
  if (session()?.token === token) {
    updateApp((k) => {
      for (const op of change.ops) {
        k.done = hide(k.done, op.id, op.occurrence, seq);
      }
    });
  }
}

/** Sends the changes kept, in order, until one cannot go: what became of `mine`. Without a session they
 * wait for the next. */
async function send(mine?: string): Promise<Outcome> {
  let outcome: Outcome = new Kept();
  const now = session();
  if (now === undefined) {
    return outcome;
  }
  for (const change of kept()) {
    try {
      const seq = (JSON.parse(await post(now, '/mutations', new Mutation(change.id, change.ops))) as Mutated).seq;
      // Before it goes from the queue: stopped in between, it is sent again, and the server gives the
      // same `seq`.
      hidden(change, now.token, seq);
      await keep(kept().filter((c) => c.id !== change.id));
      if (change.id === mine) {
        outcome = new Sent(seq);
      }
    } catch (e) {
      const error = e as Error;
      if (!(error instanceof HttpError)) {
        // Out of reach: sent with the next, or by the app.
        return outcome;
      }
      if (error.status === 401) {
        // Kept for when the same user signs in again, as the app keeps its own.
        await ended(now.token);
        return outcome;
      }
      if (error.passing) {
        return outcome;
      }
      await keep(kept().filter((c) => c.id !== change.id));
      const message = forUser(words(), change.what, e as Error);
      if (change.id === mine) {
        outcome = new Refused(message);
      } else {
        // One kept from before: it shows again, and the cards say why.
        updateApp((k) => change.ops.forEach((op) => {
          k.done = unhide(k.done, op.id, op.occurrence);
        }));
        tell(message);
      }
    }
  }
  return outcome;
}

class Mutation {
  id: string;
  ops: TaskDone[];

  constructor(id: string, ops: TaskDone[]) {
    this.id = id;
    this.ops = ops;
  }
}

interface Mutated {
  seq: number;
}

/** The server says the session `token` has ended: unless the app has signed in again since, sign out, and
 * the cards ask to sign in again. */
async function ended(token: string): Promise<void> {
  const k = keptSession();
  if (k === undefined || k.token !== token) {
    return;
  }
  const signedOut: KeptSession = { server: k.server, computer: k.computer };
  keepSession(signedOut);
  await prefs().flush();
  updateApp((k) => {
    k.session = undefined;
  });
  await draw();
}

/** Sends what is kept, the cards drawn again after. */
export const flush = (): Promise<void> => inTurn(async () => {
  await send();
  await draw();
});

/** Signing in as `user`, before the session's token is written: the changes kept of anyone else go, so that
 * none is sent under it. So do those from before the app first said who was signed in: whose they are is
 * not known. */
export const signIn = (user: string): Promise<void> => inTurn(async () => {
  await keep(kept().filter((c) => c.user === user));
  changes().putSync(USER, user);
  await changes().flush();
});

/** The app opened a session of `user`: the changes kept for them, as `[{id, ops}]`, which it takes in, to
 * show and send as its own. They stay kept here, sent from here too, the server taking each once: none is
 * lost should the app be stopped before it has saved them. Those of anyone else go. */
export const takeOver = (user: string): Promise<string> => inTurn(async () => {
  const theirs = kept().filter((c) => (c.user ?? user) === user);
  theirs.forEach((c) => {
    c.user = user;
  });
  await keep(theirs);
  changes().putSync(USER, user);
  await changes().flush();
  return JSON.stringify(theirs.map((c) => new Mutation(c.id, c.ops)));
});

/** Deletes the changes kept, and who is signed in: signed out, or the data is gone. */
export const forget = (): Promise<void> => inTurn(async () => {
  changes().clearSync();
  await changes().flush();
});
