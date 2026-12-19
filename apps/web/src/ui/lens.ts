// With the glass theme's controls, the marker of what is picked among a row of buttons, a segmented control's or the
// tab bar's where the theme leaves its marker to them, is a lens a finger can drag across them, which lets go onto the
// nearest (docs/ui/themes.md#玻璃): the row's `--drag` is where it is meanwhile. The theme is the page's, as the CSS
// has it.

/** How far a finger goes before it drags rather than taps. */
const SLOP = 6;

/** Whether a finger drags the lens of row `el` now. */
export const lensDragged = (el: HTMLElement) => el.classList.contains("dragging");

/** The row's ref: makes a lens of its marker for as long as it is on the page. */
export function lens(el: HTMLElement | null) {
  if (!el) return;
  const buttons = () => [...el.querySelectorAll<HTMLButtonElement>(":scope > button")];
  // Where the lens is with its middle at `x`, from where it starts to where it ends, inside the row's
  // edges as the CSS places it; and which button that is.
  const at = (x: number) => {
    const lens = getComputedStyle(el, "::before");
    const width = parseFloat(lens.width);
    const left = Math.min(Math.max(x - el.getBoundingClientRect().left - parseFloat(lens.left) - width / 2, 0), (buttons().length - 1) * width);
    return { left, i: Math.round(left / width) };
  };
  let pressed: { x: number; id: number } | undefined;
  let dragging = false;
  const end = () => {
    pressed = undefined;
    dragging = false;
    el.classList.remove("dragging");
    el.style.removeProperty("--drag");
  };
  const down = (e: PointerEvent) => {
    const root = document.documentElement.dataset;
    if (e.button === 0 && (el.classList.contains("tabbar") ? root.barMarker === "lens" : root.controls === "glass")) pressed = { x: e.clientX, id: e.pointerId };
  };
  const move = (e: PointerEvent) => {
    if (pressed?.id !== e.pointerId || (!dragging && Math.abs(e.clientX - pressed.x) < SLOP)) return;
    if (!dragging) {
      dragging = true;
      el.setPointerCapture(e.pointerId);
      el.classList.add("dragging");
    }
    el.style.setProperty("--drag", `${at(e.clientX).left}px`);
  };
  const up = (e: PointerEvent) => {
    if (pressed?.id !== e.pointerId) return;
    const picked = dragging && buttons()[at(e.clientX).i];
    end();
    if (!picked) return;
    // The keys go on from where the lens let go.
    picked.focus({ preventScroll: true });
    picked.click();
  };
  el.addEventListener("pointerdown", down);
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", end);
  return () => {
    end();
    el.removeEventListener("pointerdown", down);
    el.removeEventListener("pointermove", move);
    el.removeEventListener("pointerup", up);
    el.removeEventListener("pointercancel", end);
  };
}
