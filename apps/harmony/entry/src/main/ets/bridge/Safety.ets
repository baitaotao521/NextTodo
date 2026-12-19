import { preferences } from '@kit.ArkData';
import { Shell } from '../shell/Shell';
import { Args } from './Plugin';

/** For the plugins' safe mode (docs/design/plugins/fallback.md#出错和安全模式), as `Safety.kt` on Android: the app's pages
 * that got stuck or whose renderer went, by the ids they go by. The page notes the plugins it runs while in front,
 * and a note its page didn't take away pauses them at the next start; but swiped away from the recent tasks, where
 * it runs on, visible and unaware, a page is ended with its note left. So the app watches its page, and the pages
 * take such a note only from a page found in trouble. */

/** How often the page is asked while in front, and how long it may not answer before it counts as stuck. */
const ASK_EVERY = 2000;
const STUCK = 6000;
const PAGES = 'troubled';

/** The page shown, by the id it goes by, as it said: watched from then on. */
let shown: string | undefined = undefined;
/** When the page last answered, and the page found stuck since, if it was. */
let answered = 0;
let stuck: string | undefined = undefined;
let asking = -1;

/** Written at once, when changed: the app may be ended the next moment. `how` only adds or only takes away. */
async function change(how: (pages: string[]) => string[]): Promise<string[]> {
  const store = preferences.getPreferencesSync(Shell.context, { name: 'safety' });
  const was = store.getSync(PAGES, []) as string[];
  const pages = how(was);
  if (pages.length !== was.length) {
    store.putSync(PAGES, pages);
    await store.flush();
  }
  return pages;
}

function troubled(page: string): void {
  change((pages) => pages.includes(page) ? pages : pages.concat([page]));
}

class Troubled {
  pages: string[];

  constructor(pages: string[]) {
    this.pages = pages;
  }
}

/** The bridge's `watch`: the page, by the id `page` it goes by, watched from now on. */
export async function watch(args: Args): Promise<undefined> {
  shown = args['page'] as string;
  answered = Date.now();
  stuck = undefined;
  return undefined;
}

/** The bridge's `troubled`: of `pages`, those found in trouble; the others are forgotten, no note being left of them. */
export async function troubledOf(args: Args): Promise<Troubled> {
  const of = args['pages'] as string[];
  return new Troubled(await change((pages) => pages.filter((page) => of.includes(page))));
}

/** In front or not: in front, the page is asked whether it answers, which a plugin's endless loop holds up. */
export function watching(front: boolean): void {
  clearInterval(asking);
  if (!front) {
    return;
  }
  answered = Date.now();
  asking = setInterval(() => {
    const asked = shown;
    if (asked === undefined) {
      return;
    }
    // Null when it could not run, as in a page whose renderer went; one that fails doesn't answer either.
    Shell.run('0')?.then((answer) => {
      if (answer !== '0' || asked !== shown) {
        return;
      }
      answered = Date.now();
      const was = stuck;
      if (was !== undefined) {
        change((pages) => pages.filter((page) => page !== was));
      }
      stuck = undefined;
    }).catch(() => undefined);
    if (stuck === undefined && Date.now() - answered > STUCK) {
      stuck = asked;
      troubled(asked);
    }
  }, ASK_EVERY);
}

/** The page's renderer went: noted, and no longer watched, until the page loaded again says it is there. */
export function rendererGone(): void {
  if (shown !== undefined) {
    troubled(shown);
  }
  shown = undefined;
  stuck = undefined;
}
