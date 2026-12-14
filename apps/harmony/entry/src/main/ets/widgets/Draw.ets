import { BusinessError } from '@kit.BasicServicesKit';
import { formBindingData, formProvider } from '@kit.FormKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { Files } from './Files';
import { app, AppKept, Card, card, cards } from './Kept';
import { agendaChangesAt, agendaView } from './AgendaList';
import { changesAt, nextView, Ticked } from './NextList';
import { monthView } from './MonthList';
import { timelineView } from './TimelineList';
import { weekView } from './WeekList';
import { speaking } from './Say';

/** Drawing the cards, by the app's process or the extension's, whichever has something new
 * (docs/harmonyos.md#实现): from the files, both alike. */

/** The tasks being completed, by id: the app's process's, which completes them. */
export const ticking = new Map<string, Ticked>();

/** What went wrong, for the next drawing alone. */
let telling: string | undefined = undefined;

/** Has the next drawing say `message` at the bottom: a completion turned down, a refresh that failed. No
 * toast shows from the background. */
export function tell(message: string): void {
  telling = message;
}

/** A card that has gone, its file left behind as the extension was not told. */
const GONE = 16501001;

/** What the card `id`, of `c`, shows now. */
export function shown(id: string, c: Card, kept: AppKept = app(), told?: string): formBindingData.FormBindingData {
  const say = speaking(Files.context.resourceManager, kept.language);
  const now = new Date();
  const view = c.kind === 'next' ? nextView(id, c, kept, say, now, ticking, told) : c.kind === 'week' ?
    weekView(id, c, kept, say, now, ticking, told) : c.kind === 'timeline' ? timelineView(id, c, kept, say, now, ticking, told) :
    c.kind === 'month' ? monthView(id, c, kept, say, now, ticking, told) : agendaView(id, c, kept, say, now, told);
  const data: Record<string, string> = { 'view': JSON.stringify(view) };
  return formBindingData.createFormBindingData(data);
}

/** Draws the cards `ids`, all by default, as the files have them now, and has the system wake the extension
 * as what they say of the time changes, or a task starts. */
export async function draw(ids: string[] = cards()): Promise<void> {
  const kept = app();
  const told = telling;
  telling = undefined;
  const now = new Date();
  for (const id of ids) {
    const c = card(id);
    if (c === undefined) {
      continue;
    }
    try {
      await formProvider.updateForm(id, shown(id, c, kept, told));
      const changes = c.kind === 'next' ? changesAt(id, kept, now, ticking) : agendaChangesAt(id, kept, now, c.kind !== 'agenda');
      // The time grid has the hour now in the primary colour.
      const hour = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() + 1);
      const at = c.kind === 'timeline' && (changes === undefined || hour.getTime() < changes.getTime()) ? hour : changes;
      if (at !== undefined) {
        // In whole minutes, five at least.
        await formProvider.setFormNextRefreshTime(id, Math.max(5, Math.ceil((at.getTime() - now.getTime()) / 60_000)));
      }
    } catch (e) {
      if ((e as BusinessError).code !== GONE) {
        throw e as Error;
      }
      hilog.info(0, 'NextTodo', 'card %{public}s is gone', id);
    }
  }
}
