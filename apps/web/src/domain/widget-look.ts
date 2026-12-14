// How the Android widgets look (docs/android/widgets.md#小组件的设置), and the colours they are drawn in, worked
// out as the widgets' `Colors` (apps/android/.../widget/Look.kt) does, for the settings' preview; the
// desktop widget takes its colours from the same (docs/desktop.md#桌面小组件).

import { type Hex, luminance, parseHex, rgbOf } from "./color";

export type WidgetTextSize = "small" | "standard" | "large";

/** The “一周” widget's days: today and the six after, or this week, from the day weeks start on. */
export type WidgetWeek = "today" | "week";

/** Whether tasks have a line with their folder: as the widget's size and the folders' colours have it
 * (Android only), always, or never. */
export type WidgetFolders = "auto" | "show" | "hide";

/** Due dates as the app's “倒数日” has them, or always as a date or the days left. */
export type WidgetDue = "follow" | "date" | "countdown";

/** A colour is `white`, `black` or `#rrggbb`. */
export interface WidgetLook {
  /** `system`, or a colour. */
  background: string;
  /** The background's, 0–100. */
  opacity: number;
  /** `auto`, or a colour. */
  text: string;
  /** What the header has. */
  title: boolean;
  refresh: boolean;
  add: boolean;
  size: WidgetTextSize;
  week: WidgetWeek;
  folders: WidgetFolders;
  due: WidgetDue;
}

/** The colours the native parts take (`Palette.kt`): the widgets, and on Android the reminder card; each the
 * page's custom property here, as its theme has it light and dark. The widgets' divider is fainter than the
 * page's lines: the tone of surface-highest in light, of surface-high in dark. */
export const nativeRoles = (dark: boolean) => ({
  primary: "--primary",
  onPrimary: "--on-primary",
  primaryContainer: "--primary-container",
  onPrimaryContainer: "--on-primary-container",
  secondaryContainer: "--secondary-container",
  onSecondaryContainer: "--on-secondary-container",
  surface: "--surface",
  surfaceContainer: "--surface-container",
  surfaceHigh: "--surface-high",
  surfaceHighest: "--surface-highest",
  onSurface: "--on-surface",
  onSurfaceVariant: "--on-surface-variant",
  outline: "--outline",
  rail: "--rail",
  segOn: "--seg-on",
  error: "--error",
  errorContainer: "--error-container",
  warn: "--warn",
  onWarn: "--on-warn",
  divider: dark ? "--surface-high" : "--surface-highest",
});

type NativePalette = Record<keyof ReturnType<typeof nativeRoles>, Hex>;
/** The native parts' colours, light and dark, solid; and whether their text is in a serif font. */
export type NativeLook = { light: NativePalette; dark: NativePalette; serif: boolean };

const colorOf = (s: string): Hex => (s === "white" ? "#ffffff" : s === "black" ? "#000000" : parseHex(s)!);

/** Whether dark text reads better on `c` than light: it is nearer white than black by contrast. */
const light = (c: Hex) => luminance(c) > 0.179;

const alpha = (c: Hex, a: number) => `rgb(${rgbOf(c).join(" ")} / ${a})`;

/** The colours the widgets are drawn in as `look` has them, the system `dark` or not: the text and the
 * marks those of the palette that go on a light background or on a dark one; one's own text colour,
 * fainter for what is less to the fore. */
export function widgetColors(look: Pick<WidgetLook, "background" | "opacity" | "text">, dark: boolean, palettes: NativeLook) {
  const system = palettes[dark ? "dark" : "light"];
  const ground = look.background === "system" ? system.surface : colorOf(look.background);
  const own = look.text === "auto" ? null : colorOf(look.text);
  const tone = own
    ? palettes[light(own) ? "dark" : "light"]
    : // Mostly the wallpaper shows through, light or dark no one knows: as the system is.
      look.background === "system" || look.opacity < 50
      ? system
      : palettes[light(ground) ? "light" : "dark"];
  const faint = (a: number, c: Hex) => (own ? alpha(own, a) : c);
  return {
    background: alpha(ground, look.opacity / 100),
    text: own ?? tone.onSurface,
    secondary: faint(0.7, tone.onSurfaceVariant),
    done: faint(0.5, tone.outline),
    divider: faint(0.15, tone.divider),
    primary: tone.primary,
    onPrimary: tone.onPrimary,
    overdue: tone.error,
    today: tone.warn,
    /** The time grid's blocks of what can be done and what is overdue: solid, the wallpaper under. */
    primaryContainer: tone.primaryContainer,
    onPrimaryContainer: tone.onPrimaryContainer,
    errorContainer: tone.errorContainer,
    /** Under the text where the desktop widget can't be see-through: a row as it is swiped. */
    surface: tone.surface,
    /** Which of the accent's palettes those are of: the folders' colours of tasks go by it too. */
    tone: tone === palettes.dark ? ("dark" as const) : ("light" as const),
  };
}
