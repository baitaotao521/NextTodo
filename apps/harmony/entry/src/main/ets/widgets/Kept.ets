import { Files, named, read, remove, write } from './Files';

/** What the widgets keep (docs/harmonyos.md#实现), each file written by one process: the app's
 * (`AppKept`, the page's lists), or the extension's (each card's `Card`, its fetched lists); `Listed` by
 * both, each its own. */

/** A due date, as the web app's `Due`: `2026-11-20`, with `18:00` or not; with `repeat` should it repeat, and the
 * start of its span, `from`, should it have one (docs/design/dates.md#时段). */
export interface Due extends DueBy {
  repeat?: Object;
  from?: SpanStart;
}

/** Where a span starts: `2026-11-20`, with `14:00` or not, as its due date has one or not. */
export interface SpanStart {
  date: string;
  time?: string;
}

/** The deadline of a task after one that it is to make (docs/design/dates.md#后续的截止), and that task's tags. */
export interface DueBy {
  date: string;
  time?: string;
  tags?: string[];
}

/** A task as the `next` tool's data has it, and the page's `widgetTasks`. */
export interface Task {
  id: string;
  title: string;
  /** Its folder's path, `/` for the top level. */
  folder: string;
  due?: Due;
  due_by?: DueBy;
  completions?: Completions;
  /** Which step it is along its dependencies, `[2, 5]`. */
  step?: number[];
  tags?: string[];
  badges?: TitleBadge[];
}

/** What a plugin puts right after a task's title (docs/design/plugins/runtime.md), as the tools give it: its text, in its
 * `color`, `primary`, `error`, `warn` or `neutral`. */
export interface TitleBadge {
  plugin: string;
  text: string;
  color: string;
}

/** A plugin's mark on a day of the month, the first plugin's, as the `agenda` tool gives it. */
export interface PluginMark {
  date: string;
  plugin: string;
  text: string;
  color: string;
}

export interface Completions {
  count: number;
  /** The last day it was done. */
  last: string;
}

/** A time of a repeating task, as `Occurrence` in `apps/web/src/api/types`: the one due on `due` after it
 * was done `completions` times. */
export interface Occurrence {
  due: string;
  completions: number;
}

/** The time a task due `due`, done as `completions` say, is due now, should it repeat. */
export function occurrence(due?: Due, completions?: Completions): Occurrence | undefined {
  return due?.repeat !== undefined ? { due: due.date, completions: completions?.count ?? 0 } : undefined;
}

/** A task on a day of the agenda, as the `agenda` tool's data and the page's `widgetAgenda` have it
 * (docs/agent.md#工具): due then, or `later`, a time a repeating one is due after the one due now, its
 * `due` still that one's; `status` `ready` to do now. Not `mine` in a shared folder, someone else's
 * (docs/design/sharing.md); not `editable` there, only to view. Of those ended, `done_on` the day that
 * time of it was done. */
export interface Entry {
  id: string;
  title: string;
  folder: string;
  due: Due;
  completions?: Completions;
  status?: string;
  tags?: string[];
  mine?: boolean;
  editable?: boolean;
  later?: boolean;
  done_on?: string;
  badges?: TitleBadge[];
  /** Of a later time of a repeating one, the day it is due and where its span starts, should it have one. */
  later_due?: string;
  later_from?: SpanStart;
}

/** The due date of this time of `e`, as it is listed: a later time's own, its span moved with it. */
export function timeDue(e: Entry): Due {
  return e.later === true ? { date: e.later_due ?? e.due.date, time: e.due.time, from: e.later_from } : e.due;
}

/** What is due on `date`, and what was and has ended (`done`). */
export interface AgendaDay {
  date: string;
  tasks: Entry[];
  done?: EndedEntry[];
}

/** A task that has ended on a day of the agenda, as it is now: no longer due, a repeating one, should its
 * time due have been taken away since. */
export interface EndedEntry {
  id: string;
  title: string;
  folder: string;
  due?: Due | null;
  status?: string;
  tags?: string[];
  mine?: boolean;
  done_on?: string;
}

/** What is overdue, and what is due each day that has some; the plugins' marks on the days. */
export interface Agenda {
  overdue: Entry[];
  days: AgendaDay[];
  plugin_marks?: PluginMark[];
}

/** A task to complete, as a card's circle asks the app to: at its time `occurrence` should it repeat. */
export class Completing {
  task: string;
  title: string;
  occurrence?: Occurrence;

  constructor(task: string, title: string, occurrence?: Occurrence) {
    this.task = task;
    this.title = title;
    this.occurrence = occurrence;
  }
}

/** How the widgets look, as `WidgetLook` in `apps/web/src/domain/widget-look.ts`. */
export interface Look {
  background: string;
  opacity: number;
  text: string;
  title: boolean;
  refresh: boolean;
  add: boolean;
  size: string;
  week: string;
  folders: string;
  due: string;
}

export const LOOK: Look = {
  background: 'system',
  opacity: 100,
  text: 'auto',
  title: true,
  refresh: true,
  add: true,
  size: 'standard',
  week: 'today',
  folders: 'auto',
  due: 'follow',
};

/** The server and the session's token, as the app keeps them; in local mode, the epoch of the database
 * (docs/local.md#数据代号). */
export interface Session {
  server: string;
  token: string;
  epoch?: string;
}

/** Whose data the lists in `s` are of, as their changes' numbers go on within it: the session's, by its
 * token; in local mode the database's, by its epoch, which outlasts the app's sessions, a new one each time
 * it starts. */
export const dataOf = (s: Session): string => s.epoch === undefined ? s.token : `local ${s.epoch}`;

/** What a card lists, as the page picked it: `chosen` as `chosenFilter` gives it, none for all; the paths
 * of its folders and its tags, and for a “接下来” card `within`, as the `next` tool takes them. */
export interface Chosen {
  chosen?: string;
  folders?: string[];
  tags?: string[];
  within?: number;
}

/** The app's: written by the app's process alone, as the page hands things over. */
export interface AppKept {
  session?: Session;
  /** The page's language, `zh`; empty for the system's. */
  language: string;
  look: Look;
  /** The palettes as the page gives them (`nativeColors`); emerald's till then. */
  colors?: Object;
  /** Whether the app writes every task's due date as the days left (“倒数日”). */
  countdown: boolean;
  /** The tags whose tasks' due dates the app writes as the days left; none before the app said. */
  countdownTags?: string[];
  /** Each card's, by its id. */
  filters: Record<string, Chosen>;
  /** The plugins whose badges and marks the cards draw, which they fetch with: those on the device that have some. */
  plugins?: string[];
  /** Tasks done from a card, which lists from before the change that did each still have: hidden from
   * them, by the change's `seq`, or by none while it waits to be sent (docs/android.md#原生发出的改动). A
   * repeating task's by its time, `<id> 2026-11-25 3`. */
  done: Record<string, number | null>;
}

export function app(): AppKept {
  return read<AppKept>('app') ?? { language: '', look: LOOK, countdown: false, filters: {}, done: {} };
}

/** Changes the app's file: the app's process alone. */
export function updateApp(change: (kept: AppKept) => void): void {
  const kept = app();
  change(kept);
  write('app', kept);
}

/** A card on the home screen: which kind (`next`, …), how big, as `formInfo.FormDimension` has it, and when
 * it was put there; how high, in vp, as the system said then, which the “月历” card's lines go by. */
export interface Card {
  kind: string;
  dimension: number;
  placed: number;
  height: number;
}

export const card = (id: string): Card | undefined => read<Card>(`card-${id}`);

/** The cards on the home screen, by id. */
export const cards = (): string[] => named('card-');

/** A card's list as one process last had it: of the filter `chosen`, of the `data` a session has, as of the
 * server's change `seq`, written at `at`; a “接下来” card's `tasks`, with how many `more` tasks there are
 * past them, and when the next task starts, `2026-11-16 20:05`, as `next_start` has it; the other cards'
 * `agenda`. */
export interface Listed {
  chosen?: string;
  data: string;
  seq?: number;
  at: number;
  tasks?: Task[];
  more?: number;
  nextStart?: string;
  agenda?: Agenda;
}

const listFile = (owner: string, id: string): string => `list-${owner}-${id}`;

/** Keeps `list` as the card `id`'s, unless the one this process has of the same filter and data is as of
 * a later change: the page's copy can be behind the server's. Whether it did. */
export function keepList(id: string, list: Listed): boolean {
  const had = read<Listed>(listFile(Files.owner, id));
  if (had !== undefined && had.data === list.data && had.chosen === list.chosen && had.seq !== undefined &&
    list.seq !== undefined && list.seq < had.seq) {
    return false;
  }
  write(listFile(Files.owner, id), list);
  return true;
}

export const forgetList = (id: string): void => remove(listFile(Files.owner, id));

/** The list the card `id` shows of the two processes': of the session's data, and of the filter it has should
 * one be, the one as of the later change, the later written of two as of the same. */
export function listOf(id: string, kept: AppKept): Listed | undefined {
  const data = kept.session === undefined ? undefined : dataOf(kept.session);
  const chosen = kept.filters[id]?.chosen;
  const lists = [read<Listed>(listFile('app', id)), read<Listed>(listFile('card', id))]
    .filter((l) => l !== undefined && l.data === data) as Listed[];
  // Another filter chosen, it shows the one before until a list of this one comes.
  const of = lists.some((l) => l.chosen === chosen) ? lists.filter((l) => l.chosen === chosen) : lists;
  return of.sort((a, b) => (b.seq ?? -1) - (a.seq ?? -1) || b.at - a.at)[0];
}

const doneKey = (task: string, at?: Occurrence): string => at === undefined ? task : `${task} ${at.due} ${at.completions}`;

/** Whether the tasks done from a card hide `task`, at its time `at`, from a list as of the change `seq`. */
export function hidden(done: Record<string, number | null>, task: string, at: Occurrence | undefined, seq?: number): boolean {
  return [task, doneKey(task, at)].some((key) => {
    const by = done[key];
    return by === null || by !== undefined && (seq === undefined || seq < by);
  });
}

/** `done` with `task` at its time `at` hidden, done by the change `seq`, or by one not sent yet without it. */
export function hide(done: Record<string, number | null>, task: string, at: Occurrence | undefined, seq: number | null): Record<string, number | null> {
  const key = doneKey(task, at);
  const was = done[key];
  // The latest of its completions, should it be completed twice.
  done[key] = seq === null || was === undefined || was === null ? seq : Math.max(seq, was);
  return done;
}

/** `done` but those `gone` says. */
function without(done: Record<string, number | null>, gone: (key: string, by: number | null) => boolean): Record<string, number | null> {
  const kept: Record<string, number | null> = {};
  for (const key of Object.keys(done)) {
    if (!gone(key, done[key])) {
      kept[key] = done[key];
    }
  }
  return kept;
}

/** `done` with `task` at its time `at` shown again, the server having turned its completion down. */
export const unhide = (done: Record<string, number | null>, task: string, at: Occurrence | undefined): Record<string, number | null> =>
  without(done, (key) => key === doneKey(task, at));

/** `done` but those done by a change no later than `seq`: the lists are as of it. */
export const settle = (done: Record<string, number | null>, seq: number): Record<string, number | null> =>
  without(done, (key, by) => by !== null && by <= seq);

/** What the page writes with each day (`widgetDays` in `apps/web/src/mobile.ts`), from `from` on, and the day
 * the weeks start on, `monday` or `sunday`. */
export interface Days {
  from: string;
  week_start: string;
  days: DayLabel[];
  /** The tags marked on the month, in order. */
  marks?: string[];
}

/** A day's holiday, festival, solar term or lunar day (docs/design/repeat.md#节日和放假): `note` in the colour
 * of a festival; with the holiday's full `name` for screen readers; a day `off` or a made up `work` day. */
export interface DayLabel {
  text: string;
  note?: boolean;
  name?: string;
  holiday?: string;
}

export const writtenDays = (): Days | undefined => read<Days>('days');

/** The session the extension's fetch found ended, until the app signs in again: written by the extension. */
export interface Ended {
  token: string;
}

export const ended = (): Ended | undefined => read<Ended>('ended');
