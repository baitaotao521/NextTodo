import { BusinessError } from '@kit.BasicServicesKit';
import { resourceManager } from '@kit.LocalizationKit';
import { http } from '@kit.NetworkKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { isoDay } from './Due';
import { Files } from './Files';
import { span, Span } from './AgendaList';
import { Agenda, app, card, cards, Chosen, dataOf, keepList, Listed, Session, Task, writtenDays } from './Kept';
import { MOST } from './NextList';
import { languageOf, speaking } from './Say';

/** The server turned a request down: `message` its words for the user. */
export class HttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }

  /** Whether it may pass, asked again later: a timeout, a limit, or the server failing. */
  get passing(): boolean {
    return this.status === 408 || this.status === 429 || this.status >= 500;
  }
}

class Refusal {
  message?: string;
}

/** The system's codes for a request that did not reach the server: its name not found, no connection, no
 * answer in time. */
const OFFLINE = [2300006, 2300007, 2300028];

/** Whether `e` says the server was out of reach. */
export const offline = (e: Error): boolean => OFFLINE.includes((e as BusinessError).code);

/** What to tell the user of `e`, which made `what` fail, as docs/ui.md#文案 has it: why, in the server's
 * words, or as out of reach; else to try again later, the cause going to the log. */
export function forUser(say: resourceManager.ResourceManager, what: string, e: Error): string {
  hilog.warn(0, 'NextTodo', '%{public}s failed: %{public}s', what, `${(e as BusinessError).code} ${e.message}`);
  if (e instanceof HttpError) {
    return say.getStringSync($r('app.string.failed_because').id, what, e.message);
  }
  return say.getStringSync(offline(e) ? $r('app.string.failed_offline').id : $r('app.string.failed_retry').id, what);
}

/** Posts `body` to the server's `path` in `session`, the server writing for the user in the app's
 * language: its answer. A request that does not reach it fails as the system says. */
export async function post(session: Session, path: string, body: Object): Promise<string> {
  const say = speaking(Files.context.resourceManager, app().language);
  const header: Record<string, string> = {
    'Authorization': `Bearer ${session.token}`,
    'Accept-Language': languageOf(say),
    'Content-Type': 'application/json',
  };
  const request = http.createHttp();
  try {
    const answer = await request.request(`${session.server}/api/v1${path}`, {
      method: http.RequestMethod.POST,
      header: header,
      extraData: JSON.stringify(body),
      connectTimeout: 10_000,
      readTimeout: 10_000,
      expectDataType: http.HttpDataType.STRING,
      // Local mode's server is in the app: the system's proxy would get the token (docs/local.md#页面直连).
      usingProxy: session.epoch === undefined,
    });
    const text = answer.result as string;
    if (answer.responseCode < 200 || answer.responseCode > 299) {
      let message: string | undefined = undefined;
      try {
        message = (JSON.parse(text) as Refusal).message;
      } catch (e) {
        // Not the server's own answer: a proxy's, say.
      }
      throw new HttpError(answer.responseCode, message ?? say.getStringSync($r('app.string.server_error').id, answer.responseCode));
    }
    return text;
  } finally {
    request.destroy();
  }
}

/** What the tools take of every card: what `filter` lets through, the day and the time here, which starts go
 * by (docs/design/dates.md#可做时间). */
class ToolArgs {
  today: string;
  time: string;
  folders?: string[];
  tags?: string[];
  /** Only with some: servers before it turn down arguments they don't know. */
  plugins?: string[];

  constructor(filter: Chosen, now: Date, plugins: string[]) {
    this.today = isoDay(now);
    this.time = `${now.getHours()}`.padStart(2, '0') + ':' + `${now.getMinutes()}`.padStart(2, '0');
    this.folders = filter.folders;
    this.tags = filter.tags;
    this.plugins = plugins.length > 0 ? plugins : undefined;
  }
}

class NextArgs extends ToolArgs {
  within?: number;
  limit: number;

  constructor(filter: Chosen, now: Date, limit: number, plugins: string[]) {
    super(filter, now, plugins);
    this.within = filter.within;
    this.limit = limit;
  }
}

/** The agenda the cards keep (`span`), with what has ended, for the “月历” card. */
class AgendaArgs extends ToolArgs {
  from: string;
  days: number;
  done: boolean = true;

  constructor(filter: Chosen, now: Date, kept: Span, plugins: string[]) {
    super(filter, now, plugins);
    this.from = kept.from;
    this.days = kept.days;
  }
}

interface Read<T> {
  data: T;
  seq: number;
}

interface NextData {
  tasks: Task[];
  total: number;
  next_start?: string;
}

/** The list of the cards of the filter `filter`, “接下来” ones or not (`next`), as the server has it now, with the
 * badges and marks of `plugins`. */
async function fetchList(session: Session, next: boolean, filter: Chosen, plugins: string[]): Promise<Listed> {
  const now = new Date();
  if (next) {
    const read = JSON.parse(await post(session, '/tools/next', new NextArgs(filter, now, MOST, plugins))) as Read<NextData>;
    return {
      chosen: filter.chosen,
      data: dataOf(session),
      seq: read.seq,
      at: Date.now(),
      tasks: read.data.tasks,
      more: read.data.total - read.data.tasks.length,
      nextStart: read.data.next_start,
    };
  }
  const sunday = writtenDays()?.week_start === 'sunday';
  const read = JSON.parse(await post(session, '/tools/agenda', new AgendaArgs(filter, now, span(now, sunday), plugins))) as Read<Agenda>;
  return { chosen: filter.chosen, data: dataOf(session), seq: read.seq, at: Date.now(), agenda: read.data };
}

/** When the next task starts, of all, for the cards that tick tasks off or show which can be: the `next`
 * tool's, which the agenda has not. */
async function nextStart(session: Session): Promise<string | undefined> {
  const empty: Chosen = {};
  return (JSON.parse(await post(session, '/tools/next', new NextArgs(empty, new Date(), 1, []))) as Read<NextData>).data.next_start;
}

/** Fetches the lists of the cards `ids`, all by default, from the server when signed in: one for each kind
 * of list and filter they have, kept by this process as each card's. A folder listed that has been renamed
 * or deleted elsewhere leaves the list as it is until the app hands over the paths as they are now. */
export async function fetchLists(ids: string[] = cards()): Promise<void> {
  const kept = app();
  const session = kept.session;
  if (session === undefined) {
    return;
  }
  // The session's, not another's handed over meanwhile.
  const plugins = kept.plugins ?? [];
  // By the kind of list and the filter, as JSON: the same for those with none.
  const lists = new Map<string, string[]>();
  for (const id of ids) {
    const c = card(id);
    if (c !== undefined) {
      const key = `${c.kind === 'next'} ${JSON.stringify(kept.filters[id] ?? new Object())}`;
      lists.set(key, [...(lists.get(key) ?? []), id]);
    }
  }
  // Those that tick tasks off, or show which can be.
  const start = ids.map((id) => card(id)?.kind).some((k) => k === 'week' || k === 'timeline' || k === 'month') ? await nextStart(session) : undefined;
  for (const by of lists.values()) {
    const filter: Chosen = kept.filters[by[0]] ?? {};
    const next = card(by[0])?.kind === 'next';
    let list: Listed;
    try {
      list = await fetchList(session, next, filter, plugins);
    } catch (e) {
      if (e instanceof HttpError && e.status === 404 && filter.folders !== undefined) {
        continue;
      }
      throw e as Error;
    }
    if (!next) {
      list.nextStart = start;
    }
    // Other plugins handed over meanwhile, it has the badges and marks of those before.
    const handed = app().plugins ?? [];
    if (handed.length !== plugins.length || handed.some((p, i) => p !== plugins[i])) {
      return;
    }
    by.forEach((id) => keepList(id, list));
  }
}
