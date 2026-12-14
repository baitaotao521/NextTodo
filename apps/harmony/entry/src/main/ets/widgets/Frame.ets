import { formInfo } from '@kit.FormKit';
import { resourceManager } from '@kit.LocalizationKit';
import { Colors } from './Colors';
import { AppKept, Card, ended, Look } from './Kept';
import { Tone } from './View';

/** What the cards of every kind have alike (docs/android/widgets.md): the header, the size, the colours. */

const SCALES: Record<string, number> = { 'small': 0.88, 'standard': 1, 'large': 1.15 };

export const scaleOf = (look: Look): number => SCALES[look.size] ?? 1;

/** A row high, 1×2: no room for the header. */
export const low = (c: Card): boolean => c.dimension === formInfo.FormDimension.Dimension_1_2;

/** 2 cells wide or less: no room right of the title. */
export const narrow = (c: Card): boolean => low(c) || c.dimension === formInfo.FormDimension.Dimension_2_2;

/** Whether the cards can show the session's data: signed in, and the extension has not found it ended. */
export function signedIn(kept: AppKept): boolean {
  const token = kept.session?.token;
  return token !== undefined && ended()?.token !== token;
}

/** Whether the due date of a task with `tags` is written as the days left (“倒数日”), as the look says or as
 * the app does. */
export const countdown = (kept: AppKept, tags: string[] = []): boolean => kept.look.due === 'follow' ?
  kept.countdown || tags.some((t) => (kept.countdownTags ?? []).includes(t)) : kept.look.due === 'countdown';

/** The header's title of the card `id`, of `c`: none when the look leaves it out or there is no room; the
 * one folder it lists, with no tags; or else the name of its kind, `name`. */
export function titleOf(id: string, c: Card, kept: AppKept, name: Resource, say: resourceManager.ResourceManager): string | undefined {
  const folders = kept.filters[id]?.folders;
  return !kept.look.title || low(c) ? undefined : folders?.length === 1 && kept.filters[id]?.tags === undefined ?
    folders[0].slice(folders[0].lastIndexOf('/') + 1) : say.getStringSync(name.id);
}

export function toneOf(colors: Colors): Tone {
  return {
    background: colors.background,
    text: colors.text,
    secondary: colors.secondary,
    divider: colors.divider,
    done: colors.done,
    overdue: colors.overdue,
    primary: colors.primary,
    onPrimary: colors.onPrimary,
    todayColumn: colors.todayColumn,
  };
}

/** A folder's path as a line says it, `学习 / 英语`. */
export const folderName = (path: string): string => path.slice(1).split('/').join(' / ');
