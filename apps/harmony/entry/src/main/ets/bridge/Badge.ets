import { notificationManager } from '@kit.NotificationKit';
import { preferences } from '@kit.ArkData';
import { BusinessError } from '@kit.BasicServicesKit';
import { Shell } from '../shell/Shell';

/** What `requestEnableNotification` rejects with when turned down. */
const NOT_ENABLED = 1600004;

/** Whether notifications have been asked for, for the number: the system asks once. */
const ASKED = 'asked';

/** A task the number on the icon counts from `at` on, in ms, 0 for already; until `until`, should it stop
 * being counted then. */
export interface Counted {
  task: string;
  at: number;
  until?: number;
}

/** Shows on the app's icon how many of the tasks counted `from`, as `badgeFrom` in apps/web/src/badge.ts
 * gives them, count now (docs/ui.md#应用图标上的数字). The system shows it only with
 * notifications allowed, which the app asks for the first time there is a number; turned down, there is none. */
export async function setBadge(from: Counted[]): Promise<void> {
  const kept = preferences.getPreferencesSync(Shell.context, { name: 'badge' });
  if (countNow(from) > 0 && !notificationManager.isNotificationEnabledSync() && !kept.getSync(ASKED, false)) {
    kept.putSync(ASKED, true);
    await kept.flush();
    try {
      await notificationManager.requestEnableNotification(Shell.context);
    } catch (e) {
      if ((e as BusinessError).code !== NOT_ENABLED) {
        throw e as Error;
      }
    }
  }
  if (notificationManager.isNotificationEnabledSync()) {
    // As of now, after the question, which may have waited past a change.
    await notificationManager.setBadgeNumber(countNow(from));
  }
}

function countNow(from: Counted[]): number {
  const now = Date.now();
  return from.filter((c) => c.at <= now && (c.until === undefined || now < c.until)).length;
}
