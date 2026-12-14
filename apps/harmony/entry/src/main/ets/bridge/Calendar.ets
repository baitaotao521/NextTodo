import { calendarManager } from '@kit.CalendarKit';
import { allowed, deleteCalendar, makeCalendar, ownCalendar, writeEvents } from './Calendars';
import { Args } from './Plugin';
import { prefs } from './Preferences';
import { GREEN } from './Reminders';

/** The tasks with a deadline, written in a calendar of the app's own (docs/harmonyos.md#写入系统日历): the
 * one place to write them, the system giving apps no other. Found by this name, shown by it too. */
const ACCOUNT = 'NextTodo';

/** Whether writing it is on. */
const ON = 'systemCalendar';

const on = (): boolean => prefs().getSync(ON, false) as boolean;

/** A task with a deadline, as `calendarEvents` in `apps/web/src/mobile.ts` gives it. */
interface Deadline {
  task: string;
  title: string;
  description: string;
  due: Due;
}

/** `2026-12-10`, with `09:00` or not. */
interface Due {
  date: string;
  time?: string;
}

/** A date alone is the day's, all day; with a time, the moment, as on Android. No alarm: the reminders are
 * the app's. */
function event(d: Deadline): calendarManager.Event {
  const day = d.due.date.split('-').map(Number);
  const at = (d.due.time ?? '00:00').split(':').map(Number);
  const start = new Date(day[0], day[1] - 1, day[2], at[0], at[1]).getTime();
  return {
    type: calendarManager.EventType.NORMAL,
    identifier: d.task,
    title: d.title,
    description: d.description,
    startTime: start,
    endTime: d.due.time === undefined ? new Date(day[0], day[1] - 1, day[2] + 1).getTime() : start,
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
  }
  prefs().putSync(ON, args['target'] !== undefined);
  await prefs().flush();
  return undefined;
}

/** Makes the calendar show `events`, while writing it is on and allowed: what differs from what is there. */
export async function updateCalendar(args: Args): Promise<undefined> {
  if (on() && allowed()) {
    const wanted = (JSON.parse(args['events'] as string) as Deadline[]).map(event);
    const calendar = await ownCalendar(ACCOUNT) ?? await makeCalendar(ACCOUNT, ACCOUNT, GREEN, false);
    await writeEvents(calendar, wanted, () => true);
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
