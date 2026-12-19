// How plugins' frames look like NextTodo (docs/design/plugins/theme.md): the public theme variables,
// `--nt-` and the name, their values those of NextTodo's own as its theme, scheme and accent make them now; and
// the components' parts, drawn as NextTodo's own elements are.

import { Hct, TonalPalette, argbFromHex } from "@material/material-color-utilities";
import type { Status } from "../domain/board";
import { hexOfArgb, roles } from "../domain/color";
import { FOLDER_COLORS, folderColors } from "../domain/folder-color";
import { controls, folderPalette, isDark, motion, pluginLook, theme, themePicture } from "../theme";
import type { Place } from "./api";
import type { Backdrop, Look } from "./protocol";
import { OWN } from "./variables";

/** Lengths, the same in every theme. */
const LENGTHS = { space: "16px", "font-size": "16px" };

/** The hues of the data in charts, apart and in order: of the folders' colours. */
const CHART = ["blue", "orange", "green", "purple", "pink"].map((key) => FOLDER_COLORS.find(([k]) => k === key)![2]);

/** A chart colour in `hex`'s hue, as light or dark as text on the surface needs. */
const chartTone = (hex: string, dark: boolean) => {
  const hct = Hct.fromInt(argbFromHex(hex));
  return hexOfArgb(TonalPalette.fromHueAndChroma(hct.hue, Math.max(hct.chroma, 48)).tone(dark ? 75 : 50));
};

const STATUSES: Status[] = ["ready", "waiting", "paused", "done", "dropped"];
/** The colours of `nt-badge`, as those of plugins' badges on tasks. */
const BADGES = ["primary", "error", "warn", "neutral"];

/** NextTodo's own elements, which its theme draws: put in the page out of sight a moment to be measured. */
const SAMPLES = `<div class="large-title">A</div>
<div class="group-title">A</div>
<div class="group settings"><div class="row"><div class="row-inner">A</div></div><div class="row"><div class="row-inner">A</div></div></div><div class="group"></div>
<div class="group-note">A</div>
<button class="filled-btn">A</button><button class="tonal-btn">A</button>
<div class="field"><input></div>
<button class="select">A</button>
<div class="seg" style="--n: 2; --i: 0"><button data-state="checked">A</button><button>A</button></div>
<button class="switch"><span></span></button><button class="switch" data-state="checked"><span data-state="checked"></span></button>
<button class="chip">A</button><button class="chip on">A</button>
${STATUSES.map((s) => `<button class="check ${s}"><svg class="lucide" stroke-width="2.6"></svg></button>`).join("")}
<div class="group"><div class="row task done"><div class="row-inner"><span class="task-title">A</span></div></div></div>
<div class="group tasks"><div class="row task"><div class="row-inner">A</div></div><div class="row task pressed"><div class="row-inner">A</div></div></div>
${BADGES.map((c) => `<span class="m-tag badge-${c}">A</span>`).join("")}
<svg class="lucide" stroke-width="1.8"></svg>`;

/** Measured on one side or corner: alike all round on the samples. */
const SIDE: Record<string, string> = {
  "border-radius": "border-top-left-radius",
  "border-width": "border-top-width",
  "border-style": "border-top-style",
  "border-color": "border-top-color",
  padding: "padding-top",
};
const BOX = ["width", "height", "border-radius", "border-width", "border-style", "border-color", "background-color", "background-image", "box-shadow"];
/** A field's box: its edge side by side, a line under it alone say, its corners and its background. */
const FIELD = [
  "border-top-width", "border-right-width", "border-bottom-width", "border-left-width",
  "border-top-color", "border-right-color", "border-bottom-color", "border-left-color",
  "border-top-left-radius", "border-top-right-radius", "border-bottom-right-radius", "border-bottom-left-radius",
  "background-color",
];
const MOTION = ["transition-property", "transition-duration", "transition-timing-function", "transition-delay"];

/** A part of the components as a sample is drawn: the rule in the components, the sample (`::` and its
 * pseudo-element), and what of it. */
type Part = [rule: string, sample: string, properties: string[]];
const PARTS: Part[] = [
  [".label", ".group-title", ["font-size", "font-weight", "letter-spacing", "text-transform", "color", "margin-top", "margin-bottom"]],
  [".note", ".group-note", ["font-size", "line-height", "color", "margin-top"]],
  [".apart", ".group + .group", ["margin-top"]],
  [".filled", ".filled-btn", ["background-color", "color", "box-shadow"]],
  [".tonal", ".tonal-btn", ["background-color", "color", "box-shadow"]],
  [".press", ".filled-btn", MOTION],
  [".seg", ".seg", ["border-radius", "background-color", "padding"]],
  [".seg button", ".seg button:not([data-state])", ["border-radius", "min-height", "font-weight", "color", ...MOTION]],
  [".seg::before", ".seg::before", ["top", "bottom", "left", "border-radius", "background-color", "background-image", "background-size", "background-position", "background-repeat", "box-shadow", ...MOTION]],
  [".seg .on", ".seg button[data-state]", ["color"]],
  [".switch", ".switch:not([data-state])", [...BOX, ...MOTION]],
  [".switch.on", ".switch[data-state]", [...BOX, ...MOTION]],
  [".thumb", ".switch:not([data-state]) span", ["top", "left", ...BOX, "transform", ...MOTION]],
  [".on .thumb", ".switch[data-state] span", ["top", "left", ...BOX, "transform", ...MOTION]],
  [".chip", ".chip:not(.on)", ["min-height", "padding-left", "padding-right", "border-radius", "border-width", "border-style", "border-color", "background-color", "color", "font-size", "font-weight", ...MOTION]],
  [".chip.on", ".chip.on", ["border-color", "background-color", "color"]],
  ...STATUSES.flatMap((s): Part[] => [
    [`.check.${s}`, `.check.${s}`, [...BOX, "color"]],
    [`.check.${s} svg`, `.check.${s} svg`, ["transform", "stroke-width"]],
  ]),
  ["[role=combobox]", ".select", FIELD],
  [":host(nt-task)", ".row.task > .row-inner", ["min-height", "padding-top", "padding-bottom"]],
  [".done ~ .title, .dropped ~ .title", ".task.done .task-title", ["color", "text-decoration-line", "text-decoration-color"]],
  [".badge", ".m-tag", ["min-height", "padding-left", "padding-right", "border-radius", "font-size", "font-weight"]],
  ...BADGES.flatMap((c): Part[] => [
    [`.badge.${c}`, `.m-tag.badge-${c}`, ["color", "background-color"]],
    [`.badge.${c}::before`, `.m-tag.badge-${c}::before`, ["content", "background-color", "opacity", "box-shadow"]],
  ]),
];

/** Whether a frame in `place` fills a place of its own, its page scrolled inside it: NextTodo paints what is behind
 * it under its page, for its cards to frost (`backdrop`). Not one as tall as what it shows, which moves as NextTodo's
 * page scrolls, faster than it could follow; nor one in the background, unseen. */
export const paintedBehind = (place: Place) => place === "page" || place === "view";

/** How NextTodo looks now, for frames to look the same: one in `place`, in `panel` when it is one. */
export function look(place: Place, panel?: Element): Look {
  const css = getComputedStyle(document.documentElement);
  const dark = isDark();
  const variables: Record<string, string> = {};
  for (const [name, own] of Object.entries(OWN)) variables[`--nt-${name}`] = css.getPropertyValue(own).trim();
  for (const [name, value] of Object.entries(LENGTHS)) variables[`--nt-${name}`] = value;
  // Of the plugin's theme where it gives them.
  const given = pluginLook()?.[dark ? "dark" : "light"];
  CHART.forEach((hex, i) => (variables[`--nt-chart-${i + 1}`] = given?.[`chart-${i + 1}`] ?? chartTone(hex, dark)));
  // As folders' icons have them, `nt-glyph` too, the plugin's theme's where it gives them.
  for (const [key, , hex] of folderColors(folderPalette())) variables[`--nt-color-${key}`] = roles(hex)[dark ? "dark" : "light"];

  const samples = document.createElement("div");
  samples.inert = true;
  samples.style.cssText = "position: fixed; top: 0; left: 0; width: 400px; visibility: hidden; pointer-events: none";
  samples.innerHTML = SAMPLES;
  document.body.append(samples);
  const at = (selector: string) => samples.querySelector(selector)!;
  const read = (selector: string) => {
    const [, element, pseudo] = /^(.+?)(::.+)?$/.exec(selector)!;
    return getComputedStyle(at(element), pseudo);
  };
  const card = read(".group");
  const title = read(".large-title");
  const left = (selector: string) => at(selector).getBoundingClientRect().left - at(".group").getBoundingClientRect().left;
  Object.assign(variables, {
    "--nt-radius": card.borderTopLeftRadius,
    "--nt-card-edge": card.boxShadow,
    "--nt-card-margin": card.marginLeft,
    "--nt-separator-inset": read(".row + .row::before").left,
    "--nt-radius-small": read(".field input").borderTopLeftRadius,
    "--nt-radius-button": read(".filled-btn").borderTopLeftRadius,
    "--nt-title-font": title.fontFamily,
    "--nt-title-weight": title.fontWeight,
    // In ems, for titles of any size.
    "--nt-title-tracking": title.letterSpacing === "normal" ? "normal" : `${Number((parseFloat(title.letterSpacing) / parseFloat(title.fontSize)).toFixed(4))}em`,
    "--nt-icon-stroke": read("svg.lucide[stroke-width='1.8']").strokeWidth,
    // Unprefixed in WebKit from Safari 18 on.
    "--nt-card-backdrop": (paintedBehind(place) && paintable() && (card.getPropertyValue("backdrop-filter") || card.getPropertyValue("-webkit-backdrop-filter"))) || "none",
  });
  const rule = (rule: string, selector: string, properties: string[]) => {
    const style = read(selector);
    return `${rule} { ${properties.map((p) => `${p}: ${style.getPropertyValue(SIDE[p] ?? p)};`).join(" ")} }`;
  };
  const parts = PARTS.map((part) => rule(...part));
  // The page's plain buttons and fields as NextTodo's main buttons and fields, of no weight: the plugin's own styles win.
  // Buttons without the edges and shadows: plugins draw their own cells and circles with them, giving their own
  // background and nothing else.
  const plain = [rule(":where(button)", ".filled-btn", ["background-color", "color"]), rule(":where(input, select, textarea)", ".field input", FIELD)];
  // A field typed in with its line as much thicker as the theme's fields have it (themes.css).
  const ring = read(".field input").getPropertyValue("--field-ring").trim();
  if (ring) {
    plain.push(`:where(input:not([type="checkbox"], [type="radio"], [type="range"]):focus, textarea:focus) { box-shadow: inset ${ring} var(--nt-primary); }`);
    parts.push(`[role=combobox]:focus-visible { box-shadow: inset ${ring} var(--nt-primary); }`);
  }
  // Where the card's title and note start in it.
  parts.push(`.label { padding-inline: ${left(".group-title")}px; }`, `.note { padding-inline: ${left(".group-note")}px; }`);
  // The segmented control's mark as wide as an option, across the room on its sides.
  parts.push(`.seg::before { width: calc((100% - 2 * ${read(".seg::before").left}) / var(--n)); }`);
  // The tasks each a card, in a card of tasks alone, as the theme's rows have them: apart by the bands NextTodo's
  // keep clear above and below each, as tall as they leave them, never less than a finger takes.
  if (document.documentElement.dataset.rows === "cards") {
    const [row, lift] = [read(".tasks .row-inner"), read(".tasks .row::after")];
    const band = parseFloat(row.borderTopWidth);
    const shadows = [row.boxShadow, lift.boxShadow].filter((s) => s !== "none").join(", ") || "none";
    parts.push(
      `.card.tasks { display: grid; grid-template-columns: minmax(0, 1fr); gap: ${2 * band}px; padding-block: ${band}px; overflow: visible; border-radius: 0; background: none; box-shadow: none; }`,
      `.card.tasks ::slotted(nt-task) { min-height: max(44px, calc(${row.minHeight} - ${2 * band}px)); padding-block: ${row.paddingTop}; border-radius: ${lift.borderTopLeftRadius}; background-color: ${row.backgroundColor}; box-shadow: ${shadows}; }`,
      `.card.tasks ::slotted(nt-task:active) { background-color: ${read(".tasks .pressed > .row-inner").backgroundColor}; }`,
    );
  }
  // What is pressed swelling, with the glass's controls.
  const [swell, wide] = [css.getPropertyValue("--swell").trim(), css.getPropertyValue("--swell-wide").trim()];
  if (swell) parts.push(`.switch:not(:disabled):active { scale: ${swell}; }`, `.press:not(:disabled):active { scale: ${wide}; }`);
  samples.remove();
  let room = "";
  if (place === "panel" && panel) {
    // Its sides as far from the edges as cards are, cards edge to edge out to the panel's; above and below, room
    // for their edges and shadows.
    const own = getComputedStyle(panel);
    const x = own.getPropertyValue("--panel-x").trim();
    room = `${own.getPropertyValue("--panel-y").trim()} ${x}`;
    variables["--nt-card-margin"] = parseFloat(variables["--nt-card-margin"]) ? "0px" : `-${x}`;
  }
  return { dark, theme: theme(), controls: controls(), motion: motion(), variables, parts: parts.join("\n"), plain: plain.join("\n"), room };
}

/** What of the window's background a frame can paint under its page, and the pictures in it by their address: none
 * while the cards aren't frosted, nothing is drawn behind them, the desktop showing through, or a picture in it is not
 * the plugin's theme's (the user's own, theirs alone). */
function paintable(): { css: CSSStyleDeclaration; pictures: Record<string, Blob> } | null {
  const frosted = getComputedStyle(document.documentElement).getPropertyValue("--card-glass").trim();
  const css = getComputedStyle(document.body);
  if (!frosted || frosted === "none" || (css.backgroundImage === "none" && css.backgroundColor === "rgba(0, 0, 0, 0)")) return null;
  const pictures: Record<string, Blob> = {};
  for (const [, url] of css.backgroundImage.matchAll(/url\("?([^")]*)"?\)/g)) {
    const blob = themePicture(url);
    if (!blob) return null;
    pictures[url] = blob;
  }
  return { css, pictures };
}

/** What is behind `frame` in the window, painted under its page for its cards to frost as NextTodo's do
 * (docs/design/plugins/theme.md): the window's background as drawn, and where the frame is in it. */
export function backdrop(frame: Element): Backdrop | null {
  const painted = paintable();
  if (!painted) return null;
  const { css, pictures } = painted;
  const root = document.documentElement;
  // Across from a phone's screen as it slides in or out: where it comes to rest.
  const [page, at, across] = [root.getBoundingClientRect(), frame.getBoundingClientRect(), (frame.closest(".screen") ?? root).getBoundingClientRect()];
  return {
    image: css.backgroundImage,
    color: css.backgroundColor,
    size: css.backgroundSize,
    position: css.backgroundPosition,
    repeat: css.backgroundRepeat,
    x: at.left - across.left,
    y: at.top - page.top,
    width: page.width,
    height: page.height,
    pictures,
  };
}
