// How much the system enlarges text here (docs/ui.md#字体和字号). Android's font size reaches the page as
// a text zoom: fonts and line heights grow, no other length does.

let scale = 1;

/** The factor, as measured when the page started: on Android a font size change restarts it. */
export const textScale = () => scale;

/** Measures it, and hands it to the styles as `--text-scale` for the heights that stay fixed. */
export function measureTextScale() {
  const probe = document.createElement("span");
  probe.textContent = "字";
  probe.style.cssText = "position: absolute; visibility: hidden; font-size: 100px; line-height: 100px";
  document.body.append(probe);
  scale = probe.getBoundingClientRect().height / 100;
  probe.remove();
  document.documentElement.style.setProperty("--text-scale", String(scale));
}
