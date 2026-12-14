// The public theme variables (docs/design/plugins.md#主题变量和组件), `--nt-` and the name: which of
// NextTodo's own each is, for plugins' frames to get and plugins' themes to give. What NextTodo's own are
// called is its business; only the public names are promised.

import { hexOf, rgbOf } from "../domain/color";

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
  font: "--font",
};

/** NextTodo's own variables as values `values` of a plugin's theme make them, in light or `dark`
 * (docs/design/plugins.md#主题变量和组件): its fonts before `font`, the base theme's; and those it can't give, from
 * those it gives, each background one whose text was checked readable on it. The base's own ink, which the
 * accent is mixed with on paper, stays: the accent was checked readable as it is on any base. */
export function ownOf(values: Record<string, string>, dark: boolean, font: string): Record<string, string> {
  const own: Record<string, string> = {};
  for (const [name, value] of Object.entries(values)) {
    own[OWN[name]!] = name === "font" ? `${value.split(",").map((f) => JSON.stringify(f.trim())).join(", ")}, ${font}` : value;
  }
  // The colours are given all or none.
  if (!values.surface) return own;
  const v = (name: string) => values[name]!;
  // Mixed here: color-mix() in a variable is no colour at all in Chromium 99 (docs/web.md#浏览器).
  const rgb = (name: string) => rgbOf(`#${v(name).length === 4 ? [...v(name).slice(1)].map((c) => c + c).join("") : v(name).slice(1)}`);
  const alpha = (name: string, a: number) => `rgba(${rgb(name).join(", ")}, ${a})`;
  const [variant, outline] = [rgb("outline-variant"), rgb("outline")];
  const rail = (i: 0 | 1 | 2) => Math.round(variant[i] * 0.75 + outline[i] * 0.25);
  return Object.assign(own, {
    "--surface-highest": v("surface-high"),
    "--secondary-container": v("surface-high"),
    "--on-secondary-container": v("text"),
    "--seg-on": dark ? v("surface-high") : v("group"),
    "--rail": hexOf([rail(0), rail(1), rail(2)]),
    "--inverse-surface": v("text"),
    "--inverse-on-surface": v("surface"),
    "--inverse-primary": v("surface"),
    "--bar-bg": alpha("surface", 0.92),
    "--press": alpha("text", 0.07),
  });
}
