import { calendarManager } from '@kit.CalendarKit';
import { allowed, deleteCalendar, deleteCalendars, makeCalendar, ownCalendars, writeEvents } from './Calendars';
import { Args } from './Plugin';
import { prefs } from './Preferences';
import { GREEN } from './Reminders';

/** The tasks with a deadline, written in a calendar of the app's own (docs/harmonyos.md#写入系统日历): the
 * one place to write them, the system giving apps no other. Found by this name, shown by it too. */
const ACCOUNT = 'NextTodo';

/** Whether writing it is on. */
const ON = 'systemCalendar';

const on = (): boolean => prefs().getSync(ON, false) as boolean;

/** Set as writing was turned off while the calendar was not allowed: it goes once it is. */
const OWED = 'systemCalendarOwed';

/** A task with a deadline, as `calendarEvents` in `apps/web/src/mobile.ts` gives it. */
interface Deadline {
  task: string;
  title: string;
  description: string;
  due: Due;
}

/** `2026-12-10`, with `09:00` or not; a due date with the start of its span, `from`, if it has one. */
interface Due {
  date: string;
  time?: string;
  from?: Due;
}

/** When `date` is at `time`, or starts, here. */
function at(date: string, time?: string): number {
  const day = date.split('-').map(Number);
  const hm = (time ?? '00:00').split(':').map(Number);
  return new Date(day[0], day[1] - 1, day[2], hm[0], hm[1]).getTime();
}

/** A date alone is the day's, all day; with a time, the moment; with a span, from its start, all day from the day
 * it starts for one of dates, as on Android. No alarm: the reminders are the app's. */
function event(d: Deadline): calendarManager.Event {
  const due = at(d.due.date, d.due.time);
  const day = d.due.date.split('-').map(Number);
  const from = d.due.from;
  return {
    type: calendarManager.EventType.NORMAL,
    identifier: d.task,
    title: d.title,
    description: d.description,
    // A start in the hour the clocks skip comes out an hour later, maybe past the end: the moment alone then.
    startTime: from === undefined ? due : Math.min(at(from.date, from.time), due),
    endTime: d.due.time === undefined ? new Date(day[0], day[1] - 1, day[2] + 1).getTime() : due,
    isAllDay: d.due.time === undefined,
  };
}

class Target {
  target?: string;

  constructor(target?: string) {
    this.target = target;
  }
}

/** Where the tasks are written: `own`, the app's calendar, or nowhere. */
export const calendarTarget = async (): Promise<Target> => new Target(on() ? 'own' : undefined);

class Listed {
  calendars: Object[] = [];
}

/** The device's calendars the app may write in besides its own: none. */
export const deviceCalendars = async (): Promise<Listed> => new Listed();

/** Writes the tasks with a deadline from now on, in the app's calendar, or nowhere without a `target`.
 * Either way, what was written before goes. */
export async function setCalendar(args: Args): Promise<undefined> {
  if (allowed()) {
    await deleteCalendar(ACCOUNT);
  } else {
    prefs().putSync(OWED, true);
  }
  prefs().putSync(ON, args['target'] !== undefined);
  await prefs().flush();
  return undefined;
}

/** Makes the calendar show `events`, while writing it is on and allowed: what differs from what is there. */
export async function updateCalendar(args: Args): Promise<undefined> {
  if (!allowed()) {
    return undefined;
  }
  if (prefs().getSync(OWED, false) as boolean) {
    await deleteCalendar(ACCOUNT);
    prefs().deleteSync(OWED);
    await prefs().flush();
  }
  if (on()) {
    const wanted = (JSON.parse(args['events'] as string) as Deadline[]).map(event);
    const calendars = await ownCalendars(ACCOUNT);
    const calendar = calendars.length > 0 ? calendars[0] : await makeCalendar(ACCOUNT, ACCOUNT, GREEN, false);
    await writeEvents(calendar, wanted, () => true);
    // Copies go once the one kept holds all of them.
    await deleteCalendars(calendars.slice(1));
  }
  return undefined;
}

/** Takes away the calendar and what is written in it, writing staying on for the next session; while the
 * calendar is not allowed, the next session's first update rewrites it. */
export async function clearCalendar(): Promise<undefined> {
  if (allowed()) {
    await deleteCalendar(ACCOUNT);
  }
  return undefined;
}
