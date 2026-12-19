import { type RefObject, useEffect, useRef, useState } from "react";

/** Brings `ref`'s element into sight, scrolling what it is in the least there is, once what the user just opened in
 * it has shown and its animations have ended: the repeat's settings, opening under it, would else open out of sight
 * below (docs/ui/dialogs.md). With `from`, what opened it above it too, on top where they don't both fit. */
export function useReveal<T extends Element>(from?: (el: T) => Element | null): [RefObject<T | null>, () => void] {
  const ref = useRef<T>(null);
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!asked || !el) return;
    void Promise.allSettled(el.getAnimations({ subtree: true }).map((a) => a.finished)).then(() => {
      el.scrollIntoView({ block: "nearest" });
      from?.(el)?.scrollIntoView({ block: "nearest" });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as asked
  }, [asked]);
  return [ref, () => setAsked((n) => n + 1)];
}
