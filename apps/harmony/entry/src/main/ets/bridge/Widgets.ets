import { hilog } from '@kit.PerformanceAnalysisKit';
import { draw, tell, ticking } from '../widgets/Draw';
import { fetchLists, forUser } from '../widgets/Fetch';
import { named, remove, write } from '../widgets/Files';
import {
  Agenda, app, card, cards, Chosen, Completing, Completions, dataOf, Due, DueBy, keepList, listOf, Look, occurrence, settle, Task, TitleBadge,
  updateApp, writtenDays,
} from '../widgets/Kept';
import { listed, Placed, PlacedEntry, same } from '../widgets/NextList';
import { placeOf } from '../widgets/WeekList';
import { complete, flush, Refused, Sent, takeOver } from './Changes';
import { openLocal, writeOut } from './Local';
import { localOn, session } from './Preferences';
import { Args } from './Plugin';
import { words } from './Words';

/** The cards on the home screen, as the app's page sees them (docs/harmonyos.md#小组件): it hands their lists,
 * colours and look to them through the files of `widgets/`, and completes the tasks ticked off on them. */

/** As `PlacedWidget` in `apps/web/src/mobile.ts`: its id the system's, a 64-bit number as a string. */
class PlacedWidget {
  id: string;
  kind: string;
  filter?: string;

  constructor(id: string, kind: string, filter?: string) {
    this.id = id;
    this.kind = kind;
    this.filter = filter;
  }
}

class PlacedWidgets {
  widgets: PlacedWidget[];

  constructor(widgets: PlacedWidget[]) {
    this.widgets = widgets;
  }
}

/** The cards on the home screen, in the order they were put there, each with what it lists. */
export async function widgets(): Promise<PlacedWidgets> {
  const kept = app();
  const placed = cards().map((id) => new PlacedWidget(id, card(id)?.kind ?? '', kept.filters[id]?.chosen)).filter((w) => w.kind !== '');
  placed.sort((a, b) => (card(a.id)?.placed ?? 0) - (card(b.id)?.placed ?? 0));
  return new PlacedWidgets(placed);
}

/** Has the card `id` list what `filter` lets through, as `chosenFilter` gives it, its fetches asking for
 * `folders`, `tags` and `within`: the next list the page hands over is of it. */
export async function setWidgetFilter(args: Args): Promise<undefined> {
  const id = `${args['id']}`;
  updateApp((k) => {
    k.filters[id] = {
      chosen: args['filter'] as string | undefined,
      folders: args['folders'] as string[] | undefined,
      tags: args['tags'] as string[] | undefined,
      within: args['within'] as number | undefined,
    };
  });
  // Its title may change.
  await draw([id]);
  return undefined;
}

/** A list the page hands over (`widgetLists`): the tasks of those with the filter `filter`, and the paths,
 * tags and `within` they fetch by. */
interface PageList {
  filter?: string;
  folders?: string[];
  tags?: string[];
  within?: number;
  tasks?: PageTask[];
  agenda?: Agenda;
}

/** A task as the page has it (`widgetTasks`): with no due date, `null`. */
interface PageTask {
  id: string;
  title: string;
  folder: string;
  due: Due | null;
  due_by?: DueBy;
  completions?: Completions;
  step?: number[];
  tags?: string[];
  badges?: TitleBadge[];
}

const taskOf = (t: PageTask): Task => ({
  id: t.id,
  title: t.title,
  folder: t.folder,
  due: t.due ?? undefined,
  due_by: t.due_by,
  completions: t.completions,
  step: t.step,
  tags: t.tags,
  badges: t.badges,
});

/** The page's lists, `lists` as JSON, as of the change `seq` its copy has, and when the next task starts:
 * each card takes that of its filter, unless the one it has is as of a later change. */
export async function updateWidgets(args: Args): Promise<undefined> {
  const lists = JSON.parse(args['lists'] as string) as PageList[];
  const seq = args['seq'] as number | undefined;
  const now = session();
  const ids = cards();
  updateApp((k) => {
    k.session = now;
    k.plugins = args['plugins'] as string[];
    // Those of cards gone go.
    const filters: Record<string, Chosen> = {};
    for (const id of ids) {
      const chosen = k.filters[id];
      const list = lists.find((l) => l.filter === chosen?.chosen);
      // A “接下来” card's tasks, the others' agenda.
      const next = card(id)?.kind === 'next';
      const tasks = next ? list?.tasks : undefined;
      const agenda = next ? undefined : list?.agenda;
      if (now !== undefined && list !== undefined && (tasks !== undefined || agenda !== undefined)) {
        // The paths of its folders as they are now.
        filters[id] = { chosen: list.filter, folders: list.folders, tags: list.tags, within: list.within };
        keepList(id, {
          chosen: list.filter,
          data: dataOf(now),
          seq: seq,
          at: Date.now(),
          tasks: tasks?.map(taskOf),
          more: tasks === undefined ? undefined : 0,
          nextStart: args['nextStart'] as string | undefined,
          agenda: agenda,
        });
      } else if (chosen !== undefined) {
        filters[id] = chosen;
      }
    }
    k.filters = filters;
    if (seq !== undefined) {
      k.done = settle(k.done, seq);
    }
  });
  named('list-app-').filter((id) => !ids.includes(id)).forEach((id) => remove(`list-app-${id}`));
  await draw();
  return undefined;
}

/** Empties the cards: signed out. */
export async function clearWidgets(): Promise<undefined> {
  updateApp((k) => {
    k.session = undefined;
    k.done = {};
    k.plugins = undefined;
  });
  named('list-app-').forEach((id) => remove(`list-app-${id}`));
  await draw();
  return undefined;
}

/** What is written with each day (`widgetDays`), `days` as JSON: for the cards that show days. */
export async function updateDays(args: Args): Promise<undefined> {
  const days = JSON.parse(args['days'] as string) as Object;
  // The app hands them over each time it starts: drawn again only as they change, as on Android.
  if (JSON.stringify(days) === JSON.stringify(writtenDays())) {
    return undefined;
  }
  write('days', days);
  await draw();
  return undefined;
}

export async function updateColors(args: Args): Promise<undefined> {
  updateApp((k) => {
    k.colors = JSON.parse(args['colors'] as string) as Object;
  });
  await draw();
  return undefined;
}

export async function updateCountdown(args: Args): Promise<undefined> {
  updateApp((k) => {
    k.countdown = args['on'] as boolean;
    k.countdownTags = args['tags'] as string[];
  });
  await draw();
  return undefined;
}

export const widgetLook = async (): Promise<Look> => app().look;

export async function setWidgetLook(args: Args): Promise<undefined> {
  const look: Look = {
    background: args['background'] as string,
    opacity: args['opacity'] as number,
    text: args['text'] as string,
    title: args['title'] as boolean,
    refresh: args['refresh'] as boolean,
    add: args['add'] as boolean,
    size: args['size'] as string,
    week: args['week'] as string,
    folders: args['folders'] as string,
    due: args['due'] as string,
  };
  updateApp((k) => {
    k.look = look;
  });
  await draw();
  return undefined;
}

/** The page's language, which the cards speak too. */
export async function speak(language: string): Promise<void> {
  updateApp((k) => {
    k.language = language;
  });
  await draw();
}

/** The changes the cards made for `user` and could not send yet, which the page takes in; sent from here
 * too, as soon as can be. */
export async function takeChanges(args: Args): Promise<Changes> {
  const changes = new Changes(await takeOver(args['user'] as string));
  flush().catch((e: Error) => hilog.warn(0, 'NextTodo', 'changes not sent: %{public}s', e.message));
  return changes;
}

class Changes {
  changes: string;

  constructor(changes: string) {
    this.changes = changes;
  }
}

/** How long a task ticked off stays in the list, as in the app (`apps/web/src/views/marks.tsx`). */
const LINGER_MS = 1200;

/** Completes the task a card's circle was tapped for (docs/android.md#原生发出的改动), the system having
 * started the app's process in the background should it not be running: in local mode, the server first.
 * The task shows done at once, and stays a moment before it goes, as in the app; the lists are fetched
 * again after. Turned down, it shows again, and the cards say why. */
export async function completeFromCard(c: Completing): Promise<void> {
  if (localOn()) {
    await openLocal();
  }
  const now = session();
  if (now === undefined) {
    return;
  }
  updateApp((k) => {
    k.session = now;
  });
  const kept = app();
  const rows = new Map<string, Placed>();
  const entries = new Map<string, PlacedEntry>();
  const start = Date.now();
  for (const id of cards()) {
    const kind = card(id)?.kind;
    const row = kind === 'next' ? listed(id, kept, listOf(id, kept), ticking)
      .find((p) => p.task.id === c.task && same(occurrence(p.task.due, p.task.completions), c.occurrence)) : undefined;
    const entry = kind === 'week' ? placeOf(id, kept, new Date(start), ticking, c) : undefined;
    if (row !== undefined) {
      rows.set(id, row);
    }
    if (entry !== undefined) {
      entries.set(id, entry);
    }
  }
  ticking.set(c.task, { at: c.occurrence, token: now.token, rows: rows, entries: entries });
  await draw();
  let outcome: Sent | Refused | undefined = undefined;
  try {
    const done = await complete(c);
    if (!(done instanceof Refused)) {
      await new Promise<void>((linger) => setTimeout(linger, LINGER_MS - (Date.now() - start)));
    }
    outcome = done instanceof Sent || done instanceof Refused ? done : undefined;
  } finally {
    // Signed in again, the same task may have been ticked off in the new session meanwhile.
    if (ticking.get(c.task)?.token === now.token) {
      ticking.delete(c.task);
    }
  }
  if (outcome instanceof Refused) {
    tell(outcome.message);
  } else if (outcome instanceof Sent) {
    // It goes, or comes back with its next time.
    await fetchLists().catch((e: Error) => tell(forUser(words(), words().getStringSync($r('app.string.refreshing').id), e)));
  }
  await draw();
  if (localOn()) {
    // Syncing through a drive, into it: the app may not come to the front to do so.
    writeOut();
  }
}
