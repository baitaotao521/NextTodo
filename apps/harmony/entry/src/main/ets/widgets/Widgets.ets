import { Want } from '@kit.AbilityKit';
import { display } from '@kit.ArkUI';
import { formBindingData, FormExtensionAbility, formInfo } from '@kit.FormKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { draw, shown, tell } from './Draw';
import { fetchLists, forUser, HttpError } from './Fetch';
import { Files, remove, write } from './Files';
import { app, Card, card, Ended, forgetList } from './Kept';
import { speaking } from './Say';

/** The cards' extension, in a process of its own (docs/harmonyos.md#实现): it keeps which cards are on the
 * home screen, and fetches their lists itself as the system wakes it, the app's process not running. */
export default class Widgets extends FormExtensionAbility {
  /** Set up for this process, before anything else: the extension has no `onCreate`. */
  private here(): void {
    Files.use(this.context, 'card');
  }

  onAddForm(want: Want): formBindingData.FormBindingData {
    this.here();
    const params = want.parameters!;
    const id = params[formInfo.FormParam.IDENTITY_KEY] as string;
    const c: Card = {
      kind: params[formInfo.FormParam.NAME_KEY] as string,
      dimension: params[formInfo.FormParam.DIMENSION_KEY] as number,
      // Added again by the system, at times, as the app is installed anew (measured): first placed then.
      placed: card(id)?.placed ?? Date.now(),
      // In px, as measured.
      height: (params[formInfo.FormParam.HEIGHT_KEY] as number) / display.getDefaultDisplaySync().densityPixels,
    };
    write(`card-${id}`, c);
    this.refresh([id], false);
    return shown(id, c);
  }

  /** As the system has it: every half hour, and at the time `draw` set. */
  onUpdateForm(id: string): void {
    this.here();
    this.refresh([id], false);
  }

  /** The refresh button. */
  onFormEvent(id: string, message: string): void {
    this.here();
    this.refresh(undefined, true);
  }

  onSizeChanged(id: string, dimension: formInfo.FormDimension): void {
    this.here();
    const c = card(id);
    if (c !== undefined) {
      const resized: Card = { kind: c.kind, dimension: dimension, placed: c.placed, height: c.height };
      write(`card-${id}`, resized);
      this.drawn(draw([id]));
    }
  }

  onRemoveForm(id: string): void {
    this.here();
    remove(`card-${id}`);
    forgetList(id);
  }

  /** Fetches the lists of the cards `ids`, all by default, and draws them; a refresh `asked` for that fails
   * says so on the cards. A session the server says has ended shows as signed out, till the app signs in
   * again. */
  private refresh(ids: string[] | undefined, asked: boolean): void {
    // The session asked in: should the app sign in again meanwhile, the new one has not ended.
    const token = app().session?.token;
    this.drawn(fetchLists(ids).catch((e: Error) => {
      const kept = app();
      if (e instanceof HttpError && e.status === 401 && token !== undefined) {
        const gone: Ended = { token: token };
        write('ended', gone);
      } else if (asked) {
        const say = speaking(Files.context.resourceManager, kept.language);
        tell(forUser(say, say.getStringSync($r('app.string.refreshing').id), e));
      } else {
        hilog.warn(0, 'NextTodo', 'cards not refreshed: %{public}s', e.message);
      }
    }).then(() => draw(ids)));
  }

  private drawn(drawing: Promise<void>): void {
    drawing.catch((e: Error) => hilog.error(0, 'NextTodo', 'cards not drawn: %{public}s', e.message));
  }
}
