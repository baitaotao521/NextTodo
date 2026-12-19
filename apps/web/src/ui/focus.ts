// Focus rings only once a key was pressed (docs/ui.md#交互细节): WebKit rings what a script focuses even
// after a click or a tap, as a menu or a dialog closed with the mouse gives the focus back to its button.

import { useState } from "react";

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

/** Where each dialog open gives the focus back, by its content. */
const backs = new WeakMap<Element, Element | null>();

/** For a dialog coming now, `back` for its `onCloseAutoFocus` and `own` for its content's ref: the focus goes back
 * to what has it now; from an item of a menu, to the button that opened the menu (Radix gives it to what had it as
 * the dialog came in, which for one a menu's item opens is nothing: the menu, closing with it, has gone); shown in
 * place of another dialog, to where that one would. Only if it went nowhere: not from what took it as the dialog
 * went, as quick add opened from outside. */
export function useFocusBack(replacing = false) {
  const [to] = useState(() => {
    const at = document.activeElement;
    const was = replacing && at?.closest('[role="dialog"]');
    if (was && backs.has(was)) return backs.get(was) ?? null;
    const menu = at?.closest('[role="menu"]')?.getAttribute("aria-labelledby");
    return menu ? document.getElementById(menu) : at;
  });
  return {
    own: (el: Element | null) => void (el && backs.set(el, to)),
    back: (e: Event) => {
      e.preventDefault();
      if (document.activeElement === document.body && to instanceof HTMLElement) to.focus({ preventScroll: true });
    },
  };
}

/** Whether `el` shows that it has the focus. */
export const ringed = (el: Element) => "keys" in root.dataset && el.matches(":focus-visible");
