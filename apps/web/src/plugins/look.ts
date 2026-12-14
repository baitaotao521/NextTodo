// How plugins' frames look like NextTodo (docs/design/plugins.md#主题变量和组件): the public theme variables,
// `--nt-` and the name, their values those of NextTodo's own as its theme, scheme and accent make them now.

import { Hct, TonalPalette, argbFromHex } from "@material/material-color-utilities";
import { hexOfArgb } from "../domain/color";
import { FOLDER_COLORS } from "../domain/folder-color";
import { isDark } from "../theme";
import type { Look } from "./protocol";
import { OWN } from "./variables";

/** Lengths, the same in every theme. */
const LENGTHS = { radius: "16px", "radius-small": "10px", space: "16px", "font-size": "16px", "line-height": "1.4" };

/** The hues of the data in charts, apart and in order: of the folders' colours. */
const CHART = ["blue", "orange", "green", "purple", "pink"].map((key) => FOLDER_COLORS.find(([k]) => k === key)![2]);

/** A chart colour in `hex`'s hue, as light or dark as text on the surface needs. */
const chartTone = (hex: string, dark: boolean) => {
  const hct = Hct.fromInt(argbFromHex(hex));
  return hexOfArgb(TonalPalette.fromHueAndChroma(hct.hue, Math.max(hct.chroma, 48)).tone(dark ? 75 : 50));
};

/** How NextTodo looks now, for frames to look the same. */
export function look(): Look {
  const css = getComputedStyle(document.documentElement);
  const dark = isDark();
  const variables: Record<string, string> = {};
  for (const [name, own] of Object.entries(OWN)) variables[`--nt-${name}`] = css.getPropertyValue(own).trim();
  for (const [name, value] of Object.entries(LENGTHS)) variables[`--nt-${name}`] = value;
  CHART.forEach((hex, i) => (variables[`--nt-chart-${i + 1}`] = chartTone(hex, dark)));
  return { dark, variables };
}
