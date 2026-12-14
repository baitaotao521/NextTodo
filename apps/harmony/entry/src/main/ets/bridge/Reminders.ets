import { calendarManager } from '@kit.CalendarKit';
import { Occurrence } from '../widgets/Kept';
import { allowed, ask, deleteCalendar, deleteEvents, makeCalendar, ownCalendar, writeEvents } from './Calendars';
import { words } from './Words';

/** A reminder as `deviceReminders` in `apps/web/src/mobile.ts` gives it, `at` in ms. The rest of it is
 * for marking the task done from the reminder, which the calendar can't offer (docs/harmonyos.md#提醒). */
interface Reminder {
  task: string;
  at: number;
  occurrence?: Occurrence;
  title: string;
  body: string;
  note?: string;
}

/** The daily digests as `apps/web/src/mobile.ts` gives them, and whether they hide what they are of. */
interface Digests {
  hide: boolean;
  list: Digest[];
}

interface Digest {
  at: number;
  tasks: Left[];
}

interface Left {
  title: string;
}

/** A plugin's notification as `deviceNotices` in `apps/web/src/plugins/here.ts` gives it: `key`, which it is;
 * `from`, the plugin's name, none where the content is hidden. Tapping it opens the calendar, not `open`. */
interface Notice {
  key: string;
  at: number;
  title: string;
  body: string;
  from?: string;
}

/** The name the reminders' calendar is found by; the user sees its display name. */
const ACCOUNT = 'NextTodo reminders';

/** The app icon's green. */
export const GREEN = '#2E8E6C';

/** A reminder as an event in the reminders' calendar: at its time, the calendar reminding then. */
function event(identifier: string, at: number, title: string, description: string): calendarManager.Event {
  return {
    type: calendarManager.EventType.NORMAL,
    identifier,
    title,
    description,
    startTime: at,
    endTime: at,
    reminderTime: [0],
  };
}

/** Writes the reminders, daily digests and plugins' notifications in the reminders' calendar, which shows
 * them as they come (docs/harmonyos.md#提醒): those to come; those no longer listed go. The first time there are
 * some, asks for the calendar. */
export async function setReminders(list: Reminder[], digests: Digests, notices: Notice[]): Promise<void> {
  const say = words();
  const wanted = new Map<string, calendarManager.Event>();
  for (const r of list) {
    const id = `${of(r.task, r.occurrence)}${r.at}`;
    wanted.set(id, event(id, r.at, r.title, r.note === undefined ? r.body : `${r.body}\n${r.note}`));
  }
  for (const d of digests.list) {
    const id = `digest ${d.at}`;
    // Not getIntPluralStringValueSync, which HarmonyOS 5 has not.
    const title = say.getPluralStringValueSync($r('app.plural.digest_title').id, d.tasks.length);
    const titles = digests.hide ? '' : d.tasks.map((t) => t.title).join(say.getStringSync($r('app.string.list_separator').id));
    wanted.set(id, event(id, d.at, title, titles));
  }
  for (const n of notices) {
    const id = `notice ${n.at} ${n.key}`;
    wanted.set(id, event(id, n.at, n.title, n.from === undefined ? n.body : `${n.from}\n${n.body}`.trim()));
  }
  if (wanted.size > 0 && !allowed()) {
    await ask();
  }
  if (!allowed()) {
    return;
  }
  const found = await ownCalendar(ACCOUNT);
  if (found === undefined && wanted.size === 0) {
    return;
  }
  const calendar = found ?? await makeCalendar(ACCOUNT, say.getStringSync($r('app.string.reminders_calendar').id), GREEN, true);
  // One past its time comes too late; one written before stays, rewritten should it change: its content
  // hidden since, say.
  const now = Date.now();
  await writeEvents(calendar, Array.from(wanted.values()), (w) => w.startTime > now);
}

/** How the identifiers of the reminders of `task` start, of its time `at` should it repeat: those of its
 * next time differ, though they may come at the same time. */
const of = (task: string, at?: Occurrence): string => at === undefined ? `${task} ` : `${task} ${at.due} ${at.completions} `;

/** Takes away the reminders of `task` done from a card (docs/android.md#原生发出的改动), of its time `at`
 * should it repeat: not those of its next time, which the app may have written meanwhile. */
export async function forgetReminders(task: string, at?: Occurrence): Promise<void> {
  const calendar = allowed() ? await ownCalendar(ACCOUNT) : undefined;
  if (calendar !== undefined) {
    await deleteEvents(calendar, (e) => e.identifier?.startsWith(of(task, at)) === true);
  }
}

/** Takes away the reminders' calendar and every reminder in it; while the calendar is not allowed, the
 * next session's first update does. */
export async function clearReminders(): Promise<void> {
  if (allowed()) {
    await deleteCalendar(ACCOUNT);
  }
}
