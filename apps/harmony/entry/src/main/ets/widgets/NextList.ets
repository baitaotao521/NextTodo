import { formInfo } from '@kit.FormKit';
import { resourceManager } from '@kit.LocalizationKit';
import { Colors } from './Colors';
import { day, deadline, isoDay, label, midnight, overdue, shortLabel, startOf, today, upperFirst } from './Due';
import { badgeViews, countdown, folderName, low, narrow, scaleOf, signedIn, titleOf, toneOf } from './Frame';
import { AppKept, Card, Completing, DueBy, Entry, hidden, Listed, listOf, Occurrence, occurrence, SpanStart, Task } from './Kept';
import { languageOf } from './Say';
import { CardView, RowTone, TaskRow } from './View';

/** The “接下来” card (docs/android/widgets.md#接下来, docs/harmonyos.md#小组件): what can be done now. */

/** The most tasks it lists, the rest only counted, as on Android. */
export const MOST = 20;

/** A task ticked off and being completed in the session `token`, at its time `at` should it repeat, with
 * where it was in each card's list, by the card's id, the “接下来” cards' `rows` and the “一周” cards'
 * `entries`: it stays there, shown done, whatever lists come meanwhile. Kept in the app's process, which
 * completes it. */
export interface Ticked {
  at?: Occurrence;
  token: string;
  rows: Map<string, Placed>;
  entries: Map<string, PlacedEntry>;
}

export interface Placed {
  index: number;
  task: Task;
}

/** A task being completed, and where it was in each of a “一周” card's lists it was in. */
export interface PlacedEntry {
  entry: Entry;
  at: Spot[];
}

/** A place in a “一周” card's list of a day, or of what is overdue (no date). */
export interface Spot {
  date?: string;
  index: number;
}

/** Whether two times of a task are one, none being a task that does not repeat. */
export const same = (a?: Occurrence, b?: Occurrence): boolean => a?.due === b?.due && a?.completions === b?.completions;

/** What the card lists of `list`, the first of its tasks but those done from a card, with those being
 * completed where they were; and how many more there are. */
export function listed(id: string, kept: AppKept, list: Listed | undefined, ticking: Map<string, Ticked>): Placed[] {
  const tasks = (list?.tasks ?? []).filter((t) => !hidden(kept.done, t.id, occurrence(t.due, t.completions), list?.seq));
  const shown = tasks.slice(0, MOST);
  const back = Array.from(ticking.values()).filter((t) => t.token === kept.session?.token && t.rows.has(id))
    .map((t) => t.rows.get(id) as Placed).sort((a, b) => a.index - b.index);
  for (const b of back) {
    if (!shown.some((t) => t.id === b.task.id && same(occurrence(t.due, t.completions), occurrence(b.task.due, b.task.completions)))) {
      shown.splice(Math.min(b.index, shown.length), 0, b.task);
    }
  }
  return shown.map((task, index): Placed => ({ index, task }));
}

/** What the card `id`, of `card`, shows at `now`. */
export function nextView(id: string, card: Card, kept: AppKept, say: resourceManager.ResourceManager, now: Date,
  ticking: Map<string, Ticked>, told?: string): CardView {
  const look = kept.look;
  const token = kept.session?.token;
  const shows = signedIn(kept);
  const list = shows ? listOf(id, kept) : undefined;
  const rows = listed(id, kept, list, ticking).map((p) => p.task);
  const total = (list?.tasks ?? []).filter((t) => !hidden(kept.done, t.id, occurrence(t.due, t.completions), list?.seq)).length;
  const more = Math.max(0, total - rows.length) + (list?.more ?? 0);
  const auto = card.dimension !== formInfo.FormDimension.Dimension_4_4 || new Colors(look, kept.colors, false).byFolder(rows.map((t) => t.folder));
  const oneLine = look.folders === 'show' ? false : look.folders === 'hide' ? true : auto;
  const ticked = Array.from(ticking.entries()).filter((e) => e[1].token === token);
  const language = languageOf(say);
  const light = new Colors(look, kept.colors, false);
  const dark = new Colors(look, kept.colors, true);
  const tones = (t: Task, colors: Colors): RowTone => {
    const due: DueBy | undefined = t.due ?? t.due_by;
    return {
      meta: due !== undefined && overdue(due, now) ? colors.overdue : due !== undefined && today(due, now) ? colors.today : colors.secondary,
      late: colors.today,
      mark: colors.mark(t.folder),
      onMark: colors.onMark(t.folder),
    };
  };
  // Narrow, in a line, the deadline alone and short.
  const short = narrow(card) && oneLine;
  const written = (due: DueBy, counting: boolean, from?: SpanStart): string =>
    short ? shortLabel(due, now, counting, say, language, from) : label(due, now, counting, say, language, from);
  const row = (t: Task): TaskRow => {
    const at = occurrence(t.due, t.completions);
    // Not when catching up left it due today still: today's time is to do (docs/design/repeat.md#重复).
    const doneToday = t.completions?.last === isoDay(now) && t.due !== undefined && day(t.due.date).getTime() > midnight(now).getTime();
    // Its own deadline, or else that of a task after it it is to make (docs/design/dates.md#后续的截止).
    const counting = countdown(kept, t.due !== undefined ? t.tags : t.due_by?.tags);
    const dueText = t.due !== undefined ? upperFirst(written(t.due, counting, t.due.from)) :
      t.due_by !== undefined ? say.getStringSync($r('app.string.follow_up_due').id, written(t.due_by, counting)) : undefined;
    const folder = t.folder !== '/' && !oneLine ? folderName(t.folder) : undefined;
    return {
      task: t.id,
      title: t.title,
      ticked: ticked.some((e) => e[0] === t.id && same(e[1].at, at)),
      doneToday,
      step: t.step === undefined ? undefined : `${t.step[0]}/${t.step[1]}`,
      meta: (short ? [dueText] : [folder, doneToday ? say.getStringSync($r('app.string.done_today').id) : undefined, dueText])
        .filter((s) => s !== undefined).join(' · '),
      late: t.due !== undefined && t.due_by !== undefined ? say.getStringSync($r('app.string.later_than_follow_up').id) : undefined,
      complete: JSON.stringify(new Completing(t.id, t.title, at)),
      badges: badgeViews(t.badges, look, kept.colors),
      light: tones(t, light),
      dark: tones(t, dark),
    };
  };
  let note: string | undefined = undefined;
  if (!shows) {
    note = say.getStringSync($r('app.string.open_to_sign_in').id);
  } else if (rows.length === 0 && more === 0) {
    const within = kept.filters[id]?.within;
    note = say.getStringSync(within === undefined ? $r('app.string.nothing_ready').id :
      within === 0 ? $r('app.string.nothing_due_today').id : $r('app.string.nothing_due_in_week').id);
  }
  return {
    kind: 'next',
    light: toneOf(light),
    dark: toneOf(dark),
    title: titleOf(id, card, kept, $r('app.string.widget_next'), say),
    refresh: look.refresh && !low(card),
    add: look.add && !low(card),
    opens: 'nexttodo://home',
    scale: scaleOf(look),
    oneLine,
    narrow: narrow(card),
    note,
    rows: note === undefined ? rows.map(row) : [],
    more: note === undefined && more > 0 ? say.getPluralStringValueSync($r('app.plural.more').id, more) : undefined,
    told: told,
  };
}

/** When what the card `id` says next comes to be otherwise: as a task it lists falls due, at the next
 * midnight, should it say anything of the time or list some days only, which the next day's come into,
 * or as the next task starts. */
export function changesAt(id: string, kept: AppKept, now: Date, ticking: Map<string, Ticked>): Date | undefined {
  const list = listOf(id, kept);
  const tasks = listed(id, kept, list, ticking).map((p) => p.task);
  const times: Date[] = [];
  for (const t of tasks) {
    const due = t.due ?? t.due_by;
    if (due !== undefined) {
      times.push(deadline(due));
    }
  }
  if (kept.filters[id]?.within !== undefined || tasks.some((t) => t.due !== undefined || t.due_by !== undefined || t.completions !== undefined)) {
    times.push(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  }
  if (list?.nextStart !== undefined) {
    times.push(startOf(list.nextStart));
  }
  const later = times.filter((t) => t.getTime() > now.getTime()).sort((a, b) => a.getTime() - b.getTime());
  return later[0];
}
