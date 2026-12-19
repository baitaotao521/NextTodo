import { abilityAccessCtrl, Permissions } from '@kit.AbilityKit';
import { calendarManager } from '@kit.CalendarKit';
import { Shell } from '../shell/Shell';

/** The app's calendars in the system's (Calendar Kit): the reminders' and the tasks with a deadline
 * (docs/harmonyos.md#提醒, docs/harmonyos.md#写入系统日历). An app writes in none but its own. */

const PERMISSIONS: Permissions[] = ['ohos.permission.READ_CALENDAR', 'ohos.permission.WRITE_CALENDAR'];

/** All the events: fields come only with a filter. They are named, as before API 20 the identifier comes
 * only when asked for; a field left empty does not come. */
const ALL = calendarManager.EventFilter.filterByTime(0, Number.MAX_SAFE_INTEGER);

/** Whether the app may write its calendars. */
export function allowed(): boolean {
  const atManager = abilityAccessCtrl.createAtManager();
  const token = Shell.context.applicationInfo.accessTokenId;
  return PERMISSIONS.every((p) => atManager.checkAccessTokenSync(token, p) === abilityAccessCtrl.GrantStatus.PERMISSION_GRANTED);
}

/** Asks for the calendar, unless the system no longer does, having been turned down: whether it is allowed. */
export async function ask(): Promise<boolean> {
  await abilityAccessCtrl.createAtManager().requestPermissionsFromUser(Shell.context, PERMISSIONS);
  return allowed();
}

/** The app's calendars `account`, the name Calendar Kit finds them by: one once made, but for copies, such as
 * one made by a process started in the background, which reads no calendars. */
export async function ownCalendars(account: string): Promise<calendarManager.Calendar[]> {
  return (await calendarManager.getCalendarManager(Shell.context).getAllCalendars()).filter((c) => c.getAccount().name === account);
}

/** Deletes `calendars`, their events with them. */
export async function deleteCalendars(calendars: calendarManager.Calendar[]): Promise<void> {
  for (const c of calendars) {
    await calendarManager.getCalendarManager(Shell.context).deleteCalendar(c);
  }
}

/** Makes the app's calendar `account`, shown as `name` in `color`; it reminds of its events if `reminding`. */
export async function makeCalendar(account: string, name: string, color: string, reminding: boolean): Promise<calendarManager.Calendar> {
  const calendars = calendarManager.getCalendarManager(Shell.context);
  const calendar = await calendars.createCalendar({ name: account, type: calendarManager.CalendarType.LOCAL, displayName: name });
  await calendar.setConfig({ enableReminder: reminding, color });
  return calendar;
}

/** Deletes the app's calendar `account`, and any copies of it, their events with them. */
export async function deleteCalendar(account: string): Promise<void> {
  await deleteCalendars(await ownCalendars(account));
}

/** The identifiers of the events in `calendar`. */
export async function identifiers(calendar: calendarManager.Calendar): Promise<Set<string>> {
  const ids = new Set<string>();
  for (const e of await calendar.getEvents(ALL, ['identifier'])) {
    // One the user added by hand has none.
    if (e.identifier !== undefined) {
      ids.add(e.identifier);
    }
  }
  return ids;
}

/** Deletes the events of `calendar` that `gone` picks by their identifiers. */
export async function deleteEvents(calendar: calendarManager.Calendar, gone: (e: calendarManager.Event) => boolean): Promise<void> {
  const ids = (await calendar.getEvents(ALL, ['id', 'identifier'])).filter(gone).map((e) => e.id as number);
  // Calendar Kit turns down an empty list.
  if (ids.length > 0) {
    await calendar.deleteEvents(ids);
  }
}

/** Has `calendar` hold `wanted`, each event known by its identifier: those no longer wanted go, those
 * changed are written again, and new ones are written if `adding` them. */
export async function writeEvents(calendar: calendarManager.Calendar, wanted: calendarManager.Event[], adding: (e: calendarManager.Event) => boolean): Promise<void> {
  const written = await calendar.getEvents(ALL, ['id', 'identifier', 'title', 'description', 'startTime', 'endTime', 'isAllDay', 'reminderTime']);
  const ids = new Set(wanted.map((w) => w.identifier));
  // Calendar Kit turns down an empty list.
  const gone = written.filter((e) => !ids.has(e.identifier)).map((e) => e.id as number);
  if (gone.length > 0) {
    await calendar.deleteEvents(gone);
  }
  const added: calendarManager.Event[] = [];
  for (const w of wanted) {
    const e = written.find((e) => e.identifier === w.identifier);
    if (e === undefined) {
      if (adding(w)) {
        added.push(w);
      }
    } else if (changed(e, w)) {
      w.id = e.id;
      await calendar.updateEvent(w);
    }
  }
  if (added.length > 0) {
    await calendar.addEvents(added);
  }
}

function changed(e: calendarManager.Event, w: calendarManager.Event): boolean {
  return (e.title ?? '') !== (w.title ?? '') || (e.description ?? '') !== (w.description ?? '') || e.startTime !== w.startTime ||
    e.endTime !== w.endTime || (e.isAllDay ?? false) !== (w.isAllDay ?? false) || times(e) !== times(w);
}

function times(e: calendarManager.Event): string {
  return (e.reminderTime ?? []).slice().sort((a, b) => a - b).join();
}
