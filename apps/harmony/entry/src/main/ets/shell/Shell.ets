import { common } from '@kit.AbilityKit';
import { webview } from '@kit.ArkWeb';
import { display, window } from '@kit.ArkUI';

/** An event for the page, named as Capacitor's App plugin names it. */
interface Event {
  name: string;
  data: Object;
}

/** What the app's parts share: the page's WebView, the window and the ability's context
 * (docs/harmonyos.md#和网页端的桥). */
export class Shell {
  static context: common.UIAbilityContext;
  static window: window.Window;
  /** In the foreground. */
  static active: boolean = false;
  /** The page loaded now, counted from the first. */
  static page: number = 0;
  private static controller: webview.WebviewController | undefined;
  private static listening: Set<string> = new Set();
  private static waiting: Event[] = [];

  static attach(controller: webview.WebviewController): void {
    Shell.controller = controller;
    Shell.window.on('avoidAreaChange', () => Shell.writeInsets());
  }

  /** Runs `script` in the page: done when the page has run it. */
  static run(script: string): Promise<string> | undefined {
    return Shell.controller?.runJavaScript(script);
  }

  /** Tells the page of `name`, if it listens. */
  static emit(name: string, data: Object = new Object()): void {
    if (Shell.listening.has(name)) {
      Shell.run(`window.nextTodoHarmony.emit(${JSON.stringify(name)}, ${JSON.stringify(data)})`);
    }
  }

  /** Tells the page of `name`, or keeps it until the page listens: for what comes before the page has
   * started, as the link a reminder opened the app with. */
  static keep(name: string, data: Object): void {
    if (Shell.listening.has(name)) {
      Shell.emit(name, data);
    } else {
      Shell.waiting.push({ name, data });
    }
  }

  /** The page listens for `name`: what was kept for it goes to it now. */
  static listen(name: string): void {
    Shell.listening.add(name);
    const kept = Shell.waiting.filter((e) => e.name === name);
    Shell.waiting = Shell.waiting.filter((e) => e.name !== name);
    kept.forEach((e) => Shell.emit(e.name, e.data));
  }

  /** A page starts loading: it listens anew. */
  static loading(): void {
    Shell.page++;
    Shell.listening.clear();
  }

  /** Writes how far the system's bars reach into the page as the variables the page keeps clear of them
   * by (`--safe-area-inset-*`), as Capacitor's SystemBars does on Android. */
  static writeInsets(): void {
    const density = display.getDefaultDisplaySync().densityPixels;
    const bars = Shell.window.getWindowAvoidArea(window.AvoidAreaType.TYPE_SYSTEM);
    const indicator = Shell.window.getWindowAvoidArea(window.AvoidAreaType.TYPE_NAVIGATION_INDICATOR);
    const top = bars.topRect.height / density;
    const bottom = Math.max(bars.bottomRect.height, indicator.bottomRect.height) / density;
    Shell.run(`document.documentElement.style.setProperty('--safe-area-inset-top', '${top}px');` +
      `document.documentElement.style.setProperty('--safe-area-inset-bottom', '${bottom}px')`);
  }
}
