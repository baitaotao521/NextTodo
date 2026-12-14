import { Shell } from '../shell/Shell';
import { Args, Plugin } from './Plugin';

class State {
  isActive: boolean;

  constructor(isActive: boolean) {
    this.isActive = isActive;
  }
}

/** What the page uses of Capacitor's App plugin: its events come from `Shell.emit`. */
export const appPlugin: Plugin = {
  'addListener': async (args: Args) => {
    Shell.listen(args['eventName'] as string);
    return undefined;
  },
  'getState': async () => new State(Shell.active),
  'minimizeApp': async () => {
    await Shell.context.moveAbilityToBackground();
    return undefined;
  },
};
