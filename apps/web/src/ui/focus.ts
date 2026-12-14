// Focus rings only once a key was pressed (docs/ui.md#交互细节): WebKit rings what a script focuses even
// after a click or a tap, as a menu or a dialog closed with the mouse gives the focus back to its button.

const root = document.documentElement;

/** Marks the page `data-keys` from a key pressed to the next click or tap; a shortcut with ⌘, Ctrl or Alt
 * isn't moving about with the keys. Tab out of a plugin's frame comes down in the frame: only its keyup is
 * the page's. */
export function ringsByKeys() {
  addEventListener(
    "keydown",
    (e) => {
      if (!e.metaKey && !e.ctrlKey && !e.altKey) root.dataset.keys = "";
    },
    true,
  );
  addEventListener(
    "keyup",
    (e) => {
      if (e.key === "Tab") root.dataset.keys = "";
    },
    true,
  );
  addEventListener("pointerdown", () => delete root.dataset.keys, true);
}

/** A ref that focuses its element as it comes, as `autoFocus` does but without scrolling: in a panel still
 * sliding in from below, the app would scroll to where the element is then, and back as it comes in. */
export const focusAtOnce = (el: HTMLElement | null) => el?.focus({ preventScroll: true });

/** Whether `el` shows that it has the focus. */
export const ringed = (el: Element) => "keys" in root.dataset && el.matches(":focus-visible");
