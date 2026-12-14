import { Shell } from '../shell/Shell';
import { appPlugin } from './App';
import { httpPlugin } from './Http';
import { nextTodoPlugin } from './NextTodo';
import { Args, Plugin } from './Plugin';
import { preferencesPlugin } from './Preferences';
import { Said } from './Server';

const PLUGINS: Record<string, Plugin> = {
  'App': appPlugin,
  'Http': httpPlugin,
  'NextTodo': nextTodoPlugin,
  'Preferences': preferencesPlugin,
};

/** What a call is answered with: `apps/web/src/capacitor.ts` settles its promise by it. */
class Answer {
  value?: Object;
  error?: string;
  code?: string;
}

/** Answers the call `id` of the `page`: if loaded again since, its calls are gone and a new one's may have
 * the same id. */
function settle(page: number, id: number, answer: Answer): void {
  if (page === Shell.page) {
    Shell.run(`window.nextTodoHarmony.settle(${id}, ${JSON.stringify(answer)})`);
  }
}

/** The object in the page as `NextTodoHarmony` (docs/harmonyos.md#和网页端的桥): `call` runs a plugin's
 * method and answers through `settle`, without holding the page up. */
export class Bridge {
  call(id: number, plugin: string, method: string, args: string): void {
    const page = Shell.page;
    const run = PLUGINS[plugin]?.[method];
    const done = run === undefined ? Promise.reject(new Error(`${plugin}.${method} is not there on HarmonyOS`)) : run(JSON.parse(args) as Args);
    done.then((value) => {
      const answer = new Answer();
      answer.value = value;
      settle(page, id, answer);
    }, (e: Error) => {
      const answer = new Answer();
      answer.error = e.message;
      if (e instanceof Said) {
        answer.code = e.code;
      }
      settle(page, id, answer);
    });
  }
}
