// Light, dark, or following the system; the theme, the whole look (docs/ui/themes.md); and the accent
// colour (docs/ui.md#颜色), each device's own (`prefs.ts`). Switching cross-fades the whole page instead of
// letting every element run its own transition.

import { SystemBars, SystemBarsStyle } from "@capacitor/core";
import { useSyncExternalStore } from "react";
import { app, inCard } from "./api/http";
import type { Density } from "./api/types/Density";
import type { GraphEdges } from "./api/types/GraphEdges";
import type { PlaceId } from "./api/types/PlaceId";
import type { PluginId } from "./api/types/PluginId";
import type { PluginTheme } from "./api/types/PluginTheme";
import type { Theme } from "./api/types/Theme";
import type { ThemeImages } from "./api/types/ThemeImages";
import type { ThemeStyle } from "./api/types/ThemeStyle";
import { type Accent, backdrop, colors, corners, hueOf } from "./domain/accent";
import { type Hex, hexOf, parseHex } from "./domain/color";
import type { FolderPalette } from "./domain/folder-color";
import { type NativeLook, nativeRoles } from "./domain/widget-look";
import { onKept } from "./kept";
import { onPaused, pausedHere } from "./plugins/safety";
import { hexOfValue, ownOf } from "./plugins/variables";
import { keptPicture } from "./backdrop";
import { inPanel, inReminderCard, showDesktop } from "./desktop";
import { ACCENT, PLUGIN_THEME, THEME, accent } from "./prefs";
import { NextTodo } from "./native";

export type Scheme = "system" | "light" | "dark";

const SCHEME = "nexttodo.scheme";
const dark = matchMedia("(prefers-color-scheme: dark)");
const lessTransparent = matchMedia("(prefers-reduced-transparency: reduce)");
const listeners = new Set<() => void>();

const THEMES: readonly Theme[] = ["default", "plain", "paper", "glass"];

/** A plugin's theme picked and usable on this device, kept for every page by plugins/theme.ts: its values,
 * light and dark, and its choices of the look, over its `base`; whether it has pictures, read for each page
 * (`setThemePictures`). */
export type PluginLook = {
  plugin: PluginId;
  theme: PlaceId;
  base: Theme;
  light: Record<string, string>;
  dark: Record<string, string>;
  style?: ThemeStyle;
  images?: ThemeImages;
  folders?: PluginTheme["folders"];
};
let lookKept: [string | null, PluginLook | null] = [null, null];
/** The plugin's theme picked as a dev server has it (plugins/theme.ts), as `look` writes it: for this page
 * alone and as long as it runs, never kept for the next (docs/design/plugins/develop.md#文档模板和工具). */
let devLook: [string | null, PluginLook | null] = [null, null];
const keptLook = (): PluginLook | null => {
  const kept = localStorage.getItem(PLUGIN_THEME);
  if (kept !== lookKept[0]) lookKept = [kept, kept === null ? null : (JSON.parse(kept) as PluginLook)];
  return lookKept[1];
};
/** The plugin's theme this page is in: none where loading plugins is paused. The one a dev server has, in
 * developer mode, before the one kept. */
export const pluginLook = (): PluginLook | null => (pausedHere() ? null : (devLook[1] ?? keptLook()));

const scheme = (): Scheme => (localStorage.getItem(SCHEME) as Scheme | null) ?? "system";
const keptTheme = (): Theme => {
  const kept = localStorage.getItem(THEME);
  return THEMES.find((t) => t === kept) ?? "default";
};
export const theme = (): Theme => pluginLook()?.base ?? keptTheme();

let palette: [PluginLook | null, FolderPalette] = [null, new Map()];
/** The colours the plugin's theme this page is in gives the folders' presets, in place of NextTodo's own. */
export const folderPalette = (): FolderPalette => {
  const look = pluginLook();
  if (look !== palette[0]) palette = [look, new Map(Object.entries(look?.folders ?? {}).map(([preset, value]) => [preset, hexOfValue(value)]))];
  return palette[1];
};
/** Whose controls, and how they move: the theme's own, or another's a plugin's theme takes. */
export const controls = (): Theme => pluginLook()?.style?.controls ?? theme();
/** As which theme dialogs and menus move: a plugin's theme's choice, or as its controls. */
export const motion = (): Theme => pluginLook()?.style?.motion?.look ?? controls();
/** How much longer than NextTodo's own the motion of dialogs, menus, markers and switches takes, with `look`. */
const paceOf = (look: PluginLook | null) => 100 / (look?.style?.motion?.speed ?? 100);
export const pace = () => paceOf(pluginLook());
export const isDark = () => scheme() === "dark" || (scheme() === "system" && dark.matches);

/** What is behind the glass: a gradient of the accent, a picture, or in the desktop app the desktop. */
export type Backdrop = "gradient" | "picture" | "desktop";

/** The glass theme's look on this device (docs/ui/themes.md#玻璃): what is behind it, and when the picture
 * was `picked`, for each window to read it anew; how much its cards blur what is behind them and how
 * opaque they are, in percent; and whether the tab bar floats. */
export type Glass = { backdrop: Backdrop; picked?: number; blur: number; opacity: number; floating: boolean };
const GLASS = "nexttodo.glass";
const GLASS_DEFAULT: Glass = { backdrop: "gradient", blur: 60, opacity: 56, floating: true };
let glassKept: [string | null, Glass] = [null, GLASS_DEFAULT];
export const glass = (): Glass => {
  const kept = localStorage.getItem(GLASS);
  if (kept !== glassKept[0]) glassKept = [kept, { ...GLASS_DEFAULT, ...(kept && (JSON.parse(kept) as Partial<Glass>)) }];
  return glassKept[1];
};

/** What the other themes take of the accent's colours; the rest are their own. */
const ACCENTED = new Set(["--primary", "--on-primary", "--primary-container", "--on-primary-container", "--inverse-primary"]);

/** Where a colour of the user's own starts, to change a little: the accent's primary now. */
export function startOwn(): Hex {
  const primary = getComputedStyle(document.documentElement).getPropertyValue("--accent");
  const hex = parseHex(primary);
  if (!hex) throw new Error(`--accent is not a colour: ${primary}`);
  return hex;
}

/** A picture read, and its address. */
type Read = { blob: Blob; url: string };
/** The pictures of the plugin's theme this page is in, light and dark, once read (plugins/theme.ts): none of one
 * missing from its package. */
let themePictures: { light?: Read; dark?: Read } | undefined;
const readPictures = () => [themePictures?.light, themePictures?.dark].filter((p) => p !== undefined);
export function setThemePictures(pictures: { light?: Read; dark?: Read } | undefined) {
  for (const p of new Set(readPictures())) URL.revokeObjectURL(p.url);
  themePictures = pictures;
  changed();
}
/** The picture of the plugin's theme at `url`; none for any other, the user's own say, theirs alone. */
export const themePicture = (url: string) => readPictures().find((p) => p.url === url)?.blob;

/** The picture behind the glass, as picked then, once read. */
type Picture = { picked?: number; url?: string };
let picture: Picture | undefined;

function showPicture(picked: number | undefined) {
  if (picture?.url) URL.revokeObjectURL(picture.url);
  const reading: Picture = (picture = { picked });
  void keptPicture().then((blob) => {
    if (picture !== reading || !blob) return;
    reading.url = URL.createObjectURL(blob);
    changed();
  });
}

/** The picture at `url` on `surface`, toned down for what is written on it between the cards, in light or
 * `night`; the surface alone until it is read. */
export function veiled(url: string | undefined, night: boolean, surface: string) {
  const veil = night ? "rgba(0, 0, 0, .35)" : "rgba(255, 255, 255, .3)";
  return url ? `linear-gradient(${veil}, ${veil}), url("${url}") center / cover no-repeat, ${surface}` : surface;
}

/** The glass's background of `kind`, with the colour under it, the `surface`, in light or `night`; a
 * picture at `url`, none until it is read. */
function behind(a: Accent, kind: Backdrop, night: boolean, url?: string): { surface: string; backdrop: string } {
  const { surface, image } = backdrop(a, night);
  if (kind === "desktop") return { surface, backdrop: "transparent" };
  if (kind === "gradient") return { surface, backdrop: `${image}, ${surface}` };
  return { surface, backdrop: veiled(url, night, surface) };
}

/** What plugin's theme `look` puts behind the page in light or `night`, over its surface: its gradient, or its
 * picture, as read for this page if `read`; none if it gives neither. */
function background(look: PluginLook, night: boolean, read: boolean): string | undefined {
  const values = look[night ? "dark" : "light"];
  const surface = values.surface ?? "var(--surface)";
  if (values["background-1"]) return `${corners([1, 2, 3, 4].map((n) => values[`background-${n}`]!))}, ${surface}`;
  if (look.images) return veiled(read ? themePictures?.[night ? "dark" : "light"]?.url : undefined, night, surface);
}

/** The accent a page is in, light or `night`: plugin's theme `look`'s own, if it has one, in place of the one
 * chosen. */
const accentOf = (chosen: Accent, look: PluginLook | null, night: boolean): Accent => {
  const own = look?.[night ? "dark" : "light"].accent;
  return own ? hexOfValue(own) : chosen;
};

/** The accent the pages are in, in light: what the app icon follows (docs/ui.md#换图标). Not a dev server's
 * theme's, which is never kept. */
export const accentShown = () => accentOf(accent(), pausedHere() ? null : keptLook(), false);

/** How round plugin's theme `style` has the corners, the others' worked out from the three it can give. */
function corneredBy(style: ThemeStyle | undefined): Record<string, string> {
  const px = (n: number) => `${Math.max(n, 0)}px`;
  const { card, control, dialog } = style?.radius ?? {};
  const out: Record<string, string> = {};
  // A bar of the cards' corners, its field inside its padding.
  if (card !== undefined) Object.assign(out, { "--r-card": px(card), "--r-bar": px(card), "--r-bar-in": px(card - 5) });
  if (control !== undefined) {
    const [seg, menu] = [Math.min(control, 12), Math.min(control, 16)];
    // 20 is round at the ends, whatever a button's height.
    Object.assign(out, {
      "--r-btn": control >= 20 ? "999px" : px(control),
      "--r-seg": px(seg),
      "--r-seg-on": px(seg - 2),
      "--r-field": px(Math.min(control, 14)),
      "--r-menu": px(menu),
      "--r-menu-item": px(menu - 4),
    });
  }
  if (dialog !== undefined) out["--r-dialog"] = px(dialog);
  return out;
}

const STROKES = { light: "1.4", regular: "1.8", bold: "2.2" } as const;
/** What marks the page the tab bar is on, as each of NextTodo's own controls has it (styles/themes.css). */
const MARKERS = { default: "pill", plain: "icon", paper: "underline", glass: "lens" } as const;
/** What ticking a task does, as each of NextTodo's own controls has it (styles/themes.css). */
const TICKS = { default: "pop", plain: "none", paper: "ink", glass: "pop" } as const;

/** What plugin's theme `look` chooses of the look, as `root`'s data attributes, those it leaves to its base taken
 * off or as theme `t` has them (styles/themes.css); returns the variables they go with. */
function choose(root: HTMLElement, look: PluginLook | null, night: boolean, t: Theme): Record<string, string> {
  const style = look?.style;
  const title = style?.title;
  const titleFont = look?.[night ? "dark" : "light"]["title-font"];
  const values: Record<string, string | undefined> = {
    cards: style?.cards,
    edge: style?.edge,
    separators: style?.separators,
    icons: style?.icons,
    rCard: style?.radius?.card === undefined ? undefined : "",
    rControl: style?.radius?.control === undefined ? undefined : "",
    rDialog: style?.radius?.dialog === undefined ? undefined : "",
    titleWeight: title?.weight === undefined ? undefined : "",
    titleTracking: title?.tracking === undefined ? undefined : "",
    titleFont: titleFont === undefined ? undefined : "",
    rows: style?.rows?.look,
    density: style?.rows?.density,
    doneLook: style?.rows?.done,
    checkShape: style?.checkbox?.shape,
    checkStroke: style?.checkbox?.stroke === undefined ? undefined : "",
    checkMark: style?.checkbox?.mark,
    badges: style?.badges,
    barMarker: style?.bar?.marker ?? MARKERS[controls()],
    panels: style?.panels ?? (t === "glass" ? "floating" : "solid"),
    buttons: style?.buttons,
    inputs: style?.inputs,
    shadow: style?.shadow === undefined ? undefined : "",
    today: style?.today,
    motion: motion(),
    doneEffect: style?.done ?? TICKS[controls()],
  };
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete root.dataset[key];
    else root.dataset[key] = value;
  }
  return {
    ...corneredBy(style),
    ...(title?.weight !== undefined && { "--title-weight": String(title.weight) }),
    ...(title?.tracking !== undefined && { "--title-tracking": `${title.tracking / 100}em` }),
    ...(style?.icons && { "--icon-stroke": STROKES[style.icons] }),
    ...(style?.checkbox?.stroke !== undefined && { "--check-stroke": `${style.checkbox.stroke}px` }),
    ...(style?.text?.weight !== undefined && { "--text-weight": String(style.text.weight) }),
    ...(style?.text?.leading === "relaxed" && { "--leading": "1.6" }),
    ...(style?.shadow && {
      "--shadow-x": `${style.shadow.x}px`,
      "--shadow-y": `${style.shadow.y}px`,
      "--shadow-blur": `${style.shadow.blur}px`,
      "--shadow-opacity": `${style.shadow.opacity}%`,
    }),
    ...(style?.graph?.radius !== undefined && { "--node-r": `${style.graph.radius}px` }),
    ...(style?.graph?.width !== undefined && { "--edge-w": String(style.graph.width) }),
    ...(style?.motion?.speed !== undefined && { "--pace": String(paceOf(look)) }),
  };
}

/** What is behind the glass here: the desktop shows through the main window alone, the gradient through
 * the others. */
const kindHere = (g: Glass): Backdrop => (g.backdrop === "desktop" && (app !== "desktop" || inPanel || inReminderCard) ? "gradient" : g.backdrop);

/** How the desktop shows through this window now, light, dark or as the system; not at all if undefined. */
let showing: Scheme | undefined;

/** Whether the cards are frosted, as the bars and the dialogs are: not where the system asks for less transparency;
 * not on Android and HarmonyOS over a gradient, where their blur hardly shows, and frosting each card as the list
 * scrolls took half its frames (docs/ui/themes.md#玻璃); over a plugin's theme's picture in its place, as over one
 * picked. */
const frostedCards = (g: Glass) =>
  !lessTransparent.matches && (kindHere(g) !== "gradient" || !!pluginLook()?.images || !/Android|HarmonyOS|OpenHarmony/.test(navigator.userAgent));


/** How much the glass blurs, the cards' too, and how opaque the cards are. */
function glassLook(g: Glass) {
  const glass = g.blur ? `blur(${(g.blur * 0.44).toFixed(1)}px) saturate(1.8)` : "none";
  return { "--glass": glass, "--card-glass": frostedCards(g) ? glass : "none", "--glass-alpha": String(g.opacity / 100) };
}

/** What index.html paints a load with before the app's code runs, in light or `night`: the surface where
 * the accent makes it, and the glass's background, but for a picture, which is read later. */
function firstPaint(chosen: Accent, night: boolean): { surface?: string; backdrop?: string } {
  // The other pages', where this one has paused plugins or shows a dev server's theme.
  const look = keptLook();
  const t = look?.base ?? keptTheme();
  const a = accentOf(chosen, look, night);
  const surface = look?.[night ? "dark" : "light"].surface;
  // Not the picture, read anew by each page.
  const theirs = look ? background(look, night, false) : undefined;
  if (t === "glass") {
    const kind = kindHere(glass());
    const shown = kind === "gradient" && theirs !== undefined ? { surface: backdrop(a, night).surface, backdrop: theirs } : behind(a, kind, night);
    return { ...shown, ...(surface && { surface }) };
  }
  if (surface) return { surface, backdrop: theirs };
  return t === "default" && a !== "emerald" ? { surface: colors(hueOf(a), night)["--surface"] } : {};
}

/** The colours put on the page for the accent and the theme, to take off for others; at first those
 * index.html put there before the first paint. */
let applied = ["--surface", "--backdrop"];

/** Dresses `root` in the accent `chosen`, theme `t`, light or `night`, glass `g` if it is glass's, taking off
 * the colours put on it before, `worn`: returns those it puts on. */
function dress(root: HTMLElement, chosen: Accent, t: Theme, night: boolean, g: Glass | undefined, worn: string[]): string[] {
  const look = pluginLook();
  const a = accentOf(chosen, look, night);
  const theirs = look ? background(look, night, true) : undefined;
  // The accent's primary as `--accent`, which each theme makes its own primary of.
  const made: Record<string, string> = Object.fromEntries(
    a === "emerald"
      ? []
      : Object.entries(colors(hueOf(a), night)).flatMap(([name, value]) => (t === "default" || ACCENTED.has(name) ? [[name === "--primary" ? "--accent" : name, value]] : [])),
  );
  if (g) {
    // The plugin's theme's background in place of the accent's gradient.
    const kind = kindHere(g);
    const shown = kind === "gradient" && theirs !== undefined ? { surface: backdrop(a, night).surface, backdrop: theirs } : behind(a, kind, night, picture?.url);
    Object.assign(made, { "--surface": shown.surface, "--backdrop": shown.backdrop }, glassLook(g));
    // The desktop widget's, for its preview in the settings: where the desktop shows through this window,
    // the gradient the widget has.
    if (kind === "desktop") made["--widget-backdrop"] = theirs ?? behind(a, "gradient", night).backdrop;
  } else if (theirs !== undefined) made["--backdrop"] = theirs;
  root.dataset.scheme = night ? "dark" : "light";
  for (const [key, value] of [
    ["theme", t],
    ["controls", controls()],
  ]) {
    if (value === "default") delete root.dataset[key];
    else root.dataset[key] = value;
  }
  root.toggleAttribute("data-backdrop", "--backdrop" in made);
  Object.assign(made, choose(root, look, night, t));
  for (const name of worn) root.style.removeProperty(name);
  // Over the base theme's font, read once its own are back.
  const glassy = t === "glass" ? (lessTransparent.matches ? "solid" : "frosted") : undefined;
  if (look) Object.assign(made, ownOf(look[night ? "dark" : "light"], night, getComputedStyle(root).getPropertyValue("--font").trim(), glassy));
  for (const [name, value] of Object.entries(made)) root.style.setProperty(name, value);
  return Object.keys(made);
}

export function applyTheme() {
  const root = document.documentElement;
  const [a, t, night] = [accent(), theme(), isDark()];
  const g = t === "glass" ? glass() : undefined;
  if (g?.backdrop === "picture" && (!picture || picture.picked !== g.picked)) showPicture(g.picked);
  applied = dress(root, a, t, night, g, applied);
  // The tab bar as the plugin's theme has it, or glass's as set.
  const bar = pluginLook()?.style?.bar?.look;
  root.toggleAttribute("data-floating", bar ? bar === "floating" : g?.floating === true);
  const through = g && kindHere(g) === "desktop" ? scheme() : undefined;
  if (through !== showing) {
    showing = through;
    void showDesktop(through);
  }
  // Older engines keep the space before a custom property's value.
  const surface = getComputedStyle(root).getPropertyValue("--surface").trim();
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", surface);
  for (const night of [false, true]) {
    const paint = firstPaint(a, night);
    for (const what of ["surface", "backdrop"] as const) {
      const key = `nexttodo.${what}.${night ? "dark" : "light"}`;
      const value = paint[what];
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
    }
  }
  // Left alone, the apps color the status bar's icons by the system's appearance, not the page's.
  if (app === "ios") void SystemBars.setStyle({ style: night ? SystemBarsStyle.Dark : SystemBarsStyle.Light });
  // The quick add card leaves the bars to the app it is over. As `#rrggbb`, the one form the apps read:
  // the stylesheet, minified, has `#fff`.
  else if ((app === "android" || app === "harmony") && !inCard)
    void NextTodo.setSystemBars({ color: surface.replace(/^#(\w)(\w)(\w)$/, "#$1$1$2$2$3$3"), dark: night });
}

let native: NativeLook | undefined;

/** The colours of the look here, light and dark, for the native parts (docs/android/widgets.md): read off
 * the page's styles in a frame of their own, each as it shows over the surface, the native parts having only
 * solid colours; and whether the theme's font is a serif one. */
export function nativeLook(): NativeLook {
  if (native) return native;
  const frame = document.body.appendChild(document.createElement("iframe"));
  frame.hidden = true;
  const doc = frame.contentDocument!;
  const style = doc.head.appendChild(doc.createElement("style"));
  style.textContent = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules].map((rule) => rule.cssText)).join("\n");
  const pixel = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  const solid = (color: string, under: string): Hex => {
    pixel.fillStyle = under;
    pixel.fillRect(0, 0, 1, 1);
    pixel.fillStyle = color;
    pixel.fillRect(0, 0, 1, 1);
    const [r, g, b] = pixel.getImageData(0, 0, 1, 1).data;
    return hexOf([r, g, b]);
  };
  const [a, t] = [accent(), theme()];
  const of = (night: boolean) => {
    dress(doc.documentElement, a, t, night, t === "glass" ? glass() : undefined, []);
    const color = (name: string) => {
      doc.body.style.color = `var(${name})`;
      return getComputedStyle(doc.body).color;
    };
    const surface = color("--surface");
    return Object.fromEntries(Object.entries(nativeRoles(night)).map(([role, name]) => [role, solid(color(name), surface)])) as NativeLook["light"];
  };
  const [light, dark] = [of(false), of(true)];
  doc.body.style.fontFamily = "var(--font)";
  const serif = getComputedStyle(doc.body).fontFamily.split(",").pop()!.trim() === "serif";
  frame.remove();
  return (native = { light, dark, serif });
}

// Skipped, on a hidden page (the menu bar's panel as it opens) or as the next one starts, the
// cross-fade still makes the change, only at once.
const crossFade = (change: () => void) => {
  if (!document.startViewTransition) return change();
  document.startViewTransition(change).ready.catch((e: unknown) => {
    if (!(e instanceof DOMException)) throw e;
  });
};

const changed = () => {
  native = undefined;
  applyTheme();
  for (const l of listeners) l();
};

export function setDevLook(look: string | null) {
  if (look === devLook[0]) return;
  devLook = [look, look === null ? null : (JSON.parse(look) as PluginLook)];
  crossFade(changed);
}

// Kept at once, in the order chosen; the cross-fade only shows it, as it is by then.
export function setScheme(s: Scheme) {
  localStorage.setItem(SCHEME, s);
  crossFade(changed);
}
/** The glass theme's look changed: shown at once, as a slider is dragged. */
export function setGlass(g: Partial<Glass>) {
  localStorage.setItem(GLASS, JSON.stringify({ ...glass(), ...g }));
  // A step of the blur's or the opacity's slider changes those two alone: the rest of the theme, worked
  // out again, would hold up each step.
  if (theme() !== "glass" || Object.keys(g).some((k) => k !== "blur" && k !== "opacity")) return changed();
  for (const [name, value] of Object.entries(glassLook(glass()))) document.documentElement.style.setProperty(name, value);
  for (const l of listeners) l();
}
/** A colour of the user's own as it is being picked: shown at once, not cross-faded, and kept in the
 * account once the user lets go of it, for devices without their own to start from. */
export function tuneAccent(color: Hex) {
  localStorage.setItem(ACCENT, color);
  changed();
}

dark.addEventListener("change", () => crossFade(changed));
// The glass's colours solid there, which the widgets take too (styles/themes.css).
lessTransparent.addEventListener("change", () => theme() === "glass" && changed());
// Where the last tap was, for the glass's dialogs to grow out of (styles/themes.css).
addEventListener(
  "pointerdown",
  (e) => {
    if (document.documentElement.dataset.motion !== "glass") return;
    document.documentElement.style.setProperty("--tap-x", `${e.clientX}px`);
    document.documentElement.style.setProperty("--tap-y", `${e.clientY}px`);
  },
  { capture: true, passive: true },
);
// Switched in another tab or the desktop app's other window.
onKept((key) => (key === GLASS ? changed() : (key === null || key === SCHEME || key === THEME || key === PLUGIN_THEME || key === ACCENT) && crossFade(changed)));
onPaused(() => crossFade(changed));

/** Calls `l` each time the scheme, the theme, the glass's look or the accent changes; returns how to
 * stop. */
export const onThemeChange = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export const useScheme = () => useSyncExternalStore(onThemeChange, scheme);
export const useTheme = () => useSyncExternalStore(onThemeChange, theme);
export const useControls = () => useSyncExternalStore(onThemeChange, controls);
export const useMotion = () => useSyncExternalStore(onThemeChange, motion);
export const useAccent = () => useSyncExternalStore(onThemeChange, accent);
export const useAccentShown = () => useSyncExternalStore(onThemeChange, accentShown);
export const useNativeLook = () => useSyncExternalStore(onThemeChange, nativeLook);
export const useDark = () => useSyncExternalStore(onThemeChange, isDark);
export const useGlass = () => useSyncExternalStore(onThemeChange, glass);
export const usePluginLook = () => useSyncExternalStore(onThemeChange, pluginLook);
export const useFolderPalette = () => useSyncExternalStore(onThemeChange, folderPalette);

/** How the graph's lines go: a plugin's theme's, curved if it says nothing. */
export const useGraphLines = (): GraphEdges => useSyncExternalStore(onThemeChange, () => pluginLook()?.style?.graph?.edges ?? "curved");
/** How close the task rows are, as the plugin's theme has them. */
export const useDensity = (): Density => useSyncExternalStore(onThemeChange, () => pluginLook()?.style?.rows?.density ?? "standard");
