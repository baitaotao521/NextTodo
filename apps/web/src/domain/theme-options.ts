// A plugin's theme with the choices it leaves to the user picked (docs/design/plugins/theme.md), as
// PluginTheme::picked has it: both are tested on the same cases (fixtures/theme-options.json).

import type { PluginTheme } from "../api/types/PluginTheme";

/** What a theme gives that its options change. */
export type ThemeLook = Pick<PluginTheme, "light" | "dark" | "style" | "images" | "folders">;

/** An option's ID to the ID of the choice picked, or to `on` for a switch on; the first choice, or off, for those
 * not in it. */
export type Picks = Record<string, string>;

const plain = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** `given` over `values`: objects key by key, anything else in its place. */
function over(values: unknown, given: unknown): unknown {
  if (given === undefined) return values;
  if (!plain(values) || !plain(given)) return given;
  const merged = { ...values };
  for (const [key, value] of Object.entries(given)) merged[key] = over(merged[key], value);
  return merged;
}

/** Theme `t` as the user sees it with `picks`. */
export function picked(t: PluginTheme, picks: Picks): ThemeLook {
  let look: unknown = { light: t.light, dark: t.dark, style: t.style, images: t.images, folders: t.folders };
  for (const o of t.options ?? []) {
    const given = o.choices ? (o.choices.find((c) => c.id === picks[o.id]) ?? o.choices[0]) : picks[o.id] === "on" ? o.on : undefined;
    if (given) look = over(look, { light: given.light, dark: given.dark, style: given.style, images: given.images, folders: given.folders });
  }
  // Each combination of the choices was checked with the package (PluginTheme::check_combinations): it makes one.
  return look as ThemeLook;
}
