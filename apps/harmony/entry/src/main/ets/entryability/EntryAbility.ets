import { UIAbility, Want } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';
import { rpc } from '@kit.IPCKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { forgetAttachments } from '../bridge/Attachments';
import { openLocal, writeOut } from '../bridge/Local';
import { localOn, migrateSession } from '../bridge/Preferences';
import { watching } from '../bridge/Safety';
import { pull } from '../bridge/Server';
import { keepShared } from '../bridge/Shared';
import { completeFromCard } from '../bridge/Widgets';
import { Shell } from '../shell/Shell';
import { Files } from '../widgets/Files';
import { Completing } from '../widgets/Kept';

class State {
  isActive: boolean;

  constructor(isActive: boolean) {
    this.isActive = isActive;
  }
}

class Opened {
  url: string;

  constructor(url: string) {
    this.url = url;
  }
}

/** What a card's event comes with, as its page posts it: a link to open (`router`), or a task to complete
 * (`call`), as JSON. */
interface CardParams {
  url?: string;
  complete?: string;
}

/** The answer to a card's call, which the card does not read. */
class Answered implements rpc.Parcelable {
  marshalling(out: rpc.MessageSequence): boolean {
    return true;
  }

  unmarshalling(from: rpc.MessageSequence): boolean {
    return true;
  }
}

export default class EntryAbility extends UIAbility {
  onCreate(want: Want): void {
    Shell.context = this.context;
    // In effect in this process at once; written to the disk meanwhile.
    migrateSession().catch((e: Error) => hilog.error(0, 'NextTodo', 'session not saved: %{public}s', e.message));
    Files.use(this.context, 'app');
    // A card's circle, the process started in the background should it not be running.
    this.callee.on('complete', (data: rpc.MessageSequence) => {
      const params = JSON.parse(data.readString()) as CardParams;
      completeFromCard(JSON.parse(params.complete!) as Completing)
        .catch((e: Error) => hilog.error(0, 'NextTodo', 'not completed from a card: %{public}s', e.message));
      return new Answered();
    });
    forgetAttachments();
    if (localOn()) {
      // The page asks again, and says why it failed.
      openLocal().catch((e: Error) => hilog.warn(0, 'NextTodo', 'local mode did not start: %{public}s', e.message));
    }
    this.opened(want);
  }

  onNewWant(want: Want): void {
    this.opened(want);
  }

  onDestroy(): void {
    this.callee.off('complete');
  }

  onWindowStageCreate(stage: window.WindowStage): void {
    Shell.window = stage.getMainWindowSync();
    // The page runs under the system's bars, keeping clear of them by what `Shell.writeInsets` gives it.
    Shell.window.setWindowLayoutFullScreen(true);
    stage.loadContent('pages/Index');
  }

  onForeground(): void {
    Shell.active = true;
    watching(true);
    Shell.emit('appStateChange', new State(true));
    Shell.emit('resume');
    if (localOn()) {
      // Syncing through a drive, what other devices did comes now, not within half a minute.
      pull(0);
    }
  }

  onBackground(): void {
    Shell.active = false;
    watching(false);
    Shell.emit('appStateChange', new State(false));
    Shell.emit('pause');
    if (localOn()) {
      writeOut();
    }
  }

  /** A link the app was opened at, `nexttodo://…`, by another app or a card; or another app's share, which
   * the page takes into the add box (docs/harmonyos.md#分享到-nexttodo). */
  private opened(want: Want): void {
    const card = want.parameters?.['params'];
    const url = card === undefined ? want.uri : (JSON.parse(card as string) as CardParams).url;
    if (want.action === 'ohos.want.action.sendData') {
      keepShared(want);
      Shell.keep('appUrlOpen', new Opened('nexttodo://shared'));
    } else if (url?.startsWith('nexttodo://')) {
      Shell.keep('appUrlOpen', new Opened(url));
    }
  }
}
