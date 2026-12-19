// The public theme variables (docs/design/plugins/theme.md), `--nt-` and the name: which of
// NextTodo's own each is, for plugins' frames to get and plugins' themes to give. What NextTodo's own are
// called is its business; only the public names are promised.

import { type Hex, hexOf, rgbOf } from "../domain/color";

/** Each public variable of a colour or the font, and NextTodo's own it is. */
export const OWN: Record<string, string> = {
  surface: "--surface",
  "surface-low": "--surface-low",
  "surface-container": "--surface-container",
  "surface-high": "--surface-high",
  group: "--group-bg",
  text: "--on-surface",
  "text-variant": "--on-surface-variant",
  outline: "--outline",
  "outline-variant": "--outline-variant",
  primary: "--primary",
  "on-primary": "--on-primary",
  "primary-container": "--primary-container",
  "on-primary-container": "--on-primary-container",
  success: "--primary",
  warn: "--warn",
  "on-warn": "--on-warn",
  error: "--error",
  "error-container": "--error-container",
  press: "--press",
  selection: "--secondary-container",
  "on-selection": "--on-secondary-container",
  "inverse-surface": "--inverse-surface",
  "on-inverse-surface": "--inverse-on-surface",
  "inverse-primary": "--inverse-primary",
  rail: "--rail",
  "graph-ready": "--graph-ready",
  "graph-waiting": "--graph-waiting",
  "graph-done": "--graph-done",
  "graph-edge": "--graph-edge",
  font: "--font",
  "font-weight": "--text-weight",
  "line-height": "--leading",
};

/** NextTodo's own variables as values `values` of a plugin's theme make them, in light or `dark`
 * (docs/design/plugins/theme.md): its fonts before `font`, the base theme's, its titles' too; and those it
 * can't give, from those it gives, each background one whose text was checked readable on it. The base's own
 * ink, which the accent is mixed with on paper, stays: the accent was checked readable as it is on any base. Its
 * accent and background are theme.ts's. Over `glass`, the layers let what is behind them through as glass's own
 * do, but where the system asks for less transparency, `solid`. */
export function ownOf(values: Record<string, string>, dark: boolean, font: string, glass?: "frosted" | "solid"): Record<string, string> {
  const own: Record<string, string> = {};
  const names = (fonts: string) => fonts.split(",").map((f) => JSON.stringify(f.trim())).join(", ");
  for (const [name, value] of Object.entries(values)) {
    if (name === "font") own["--font"] = `${names(value)}, ${font}`;
    else if (OWN[name]) own[OWN[name]] = value;
  }
  // Before the theme's font for the rest.
  if (values["title-font"]) own["--title-font"] = `${names(values["title-font"])}, ${own["--font"] ?? font}`;
  // The colours are given all or none.
  if (!values.surface) return own;
  const v = (name: string) => values[name]!;
  // Mixed here: color-mix() in a variable is no colour at all in Chromium 99 (docs/web.md#浏览器).
  const rgb = (name: string) => rgbOf(hexOfValue(v(name)));
  const alpha = (name: string, a: number) => `rgba(${rgb(name).join(", ")}, ${a})`;
  const [variant, outline] = [rgb("outline-variant"), rgb("outline")];
  const rail = (i: 0 | 1 | 2) => Math.round(variant[i] * 0.75 + outline[i] * 0.25);
  // Those it gives of what is worked out here, in their place.
  const selection = values.selection ? "selection" : "surface-high";
  Object.assign(own, {
    "--surface-highest": v("surface-high"),
    "--secondary-container": v(selection),
    "--on-secondary-container": values["on-selection"] ?? v("text"),
    "--seg-on": dark ? v("surface-high") : v("group"),
    "--rail": values.rail ?? hexOf([rail(0), rail(1), rail(2)]),
    "--inverse-surface": values["inverse-surface"] ?? v("text"),
    "--inverse-on-surface": values["on-inverse-surface"] ?? v("surface"),
    "--inverse-primary": values["inverse-primary"] ?? v("surface"),
    "--bar-bg": alpha("surface", 0.92),
    "--press": alpha("text", 0.07),
    ...(values["graph-edge"] && { "--graph-edge-opacity": "1" }),
  });
  // As styles/themes.css has glass's own: the cards as opaque as set (`--glass-alpha`), the bars' tint under
  // their blur, and what the list fades to under them.
  if (glass === "solid") Object.assign(own, { "--bar-bg": v("surface-low"), "--bar-tint": v("group"), "--edge-fade": alpha("surface", 0.82) });
  if (glass === "frosted") {
    Object.assign(own, {
      "--group-bg": `rgba(${rgb("group").join(", ")}, var(--glass-alpha))`,
      "--surface-low": alpha("surface-low", dark ? 0.45 : 0.4),
      "--surface-container": alpha("surface-container", 0.5),
      "--surface-high": alpha("surface-high", 0.82),
      "--secondary-container": alpha(selection, 0.8),
      "--seg-on": dark ? alpha("surface-high", 0.9) : alpha("group", 0.95),
      "--bar-bg": alpha("surface", dark ? 0.7 : 0.74),
      "--bar-tint": alpha("surface", dark ? 0.5 : 0.46),
      "--edge-fade": alpha("surface", dark ? 0.78 : 0.82),
    });
  }
  return own;
}

/** A colour as a theme gives it, `#RRGGBB` or `#RGB`, as `#rrggbb`. */
export const hexOfValue = (value: string): Hex =>
  `#${(value.length === 4 ? [...value.slice(1)].map((c) => c + c).join("") : value.slice(1)).toLowerCase()}`;
