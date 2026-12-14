// Light, dark, or following the system; the theme, the whole look (docs/ui/themes.md); and the accent
// colour (docs/ui.md#颜色), each device's own (`prefs.ts`). Switching cross-fades the whole page instead of
// letting every element run its own transition.

import { SystemBars, SystemBarsStyle } from "@capacitor/core";
import { useSyncExternalStore } from "react";
import { app } from "./api/http";
import type { PlaceId } from "./api/types/PlaceId";
import type { PluginId } from "./api/types/PluginId";
import type { Theme } from "./api/types/Theme";
import { type Accent, backdrop, colors, hueOf } from "./domain/accent";
import { type Hex, hexOf, parseHex } from "./domain/color";
import { type NativeLook, nativeRoles } from "./domain/widget-look";
import { onKept } from "./kept";
import { onPaused, pausedHere } from "./plugins/safety";
import { ownOf } from "./plugins/variables";
import { keptPicture } from "./backdrop";
import { inPanel, inReminderCard, showDesktop } from "./desktop";
import { ACCENT, PLUGIN_THEME, THEME, accent } from "./prefs";
import { NextTodo, inCard } from "./mobile";

export type Scheme = "system" | "light" | "dark";

const SCHEME = "nexttodo.scheme";
const dark = matchMedia("(prefers-color-scheme: dark)");
const listeners = new Set<() => void>();

const THEMES: readonly Theme[] = ["default", "plain", "paper", "glass"];

/** A plugin's theme picked and usable on this device, kept for every page by plugins/theme.ts: its values,
 * light and dark, over its `base`. */
export type PluginLook = { plugin: PluginId; theme: PlaceId; base: Theme; light: Record<string, string>; dark: Record<string, string> };
let lookKept: [string | null, PluginLook | null] = [null, null];
const keptLook = (): PluginLook | null => {
  const kept = localStorage.getItem(PLUGIN_THEME);
  if (kept !== lookKept[0]) lookKept = [kept, kept === null ? null : (JSON.parse(kept) as PluginLook)];
  return lookKept[1];
};
/** The plugin's theme this page is in: none where loading plugins is paused. */
export const pluginLook = (): PluginLook | null => (pausedHere() ? null : keptLook());

const scheme = (): Scheme => (localStorage.getItem(SCHEME) as Scheme | null) ?? "system";
export const theme = (): Theme => {
  const look = pluginLook();
  if (look) return look.base;
  const kept = localStorage.getItem(THEME);
  return THEMES.find((t) => t === kept) ?? "default";
};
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

/** The glass's background of `kind`, with the colour under it, the `surface`, in light or `night`; a
 * picture at `url`, none until it is read. */
function behind(a: Accent, kind: Backdrop, night: boolean, url?: string): { surface: string; backdrop: string } {
  const { surface, image } = backdrop(a, night);
  if (kind === "desktop") return { surface, backdrop: "transparent" };
  if (kind === "gradient") return { surface, backdrop: `${image}, ${surface}` };
  // Toned down, for what is written on it between the cards.
  const veil = night ? "rgba(0, 0, 0, .35)" : "rgba(255, 255, 255, .3)";
  return { surface, backdrop: url ? `linear-gradient(${veil}, ${veil}), url("${url}") center / cover no-repeat, ${surface}` : surface };
}

/** What is behind the glass here: the desktop shows through the main window alone, the gradient through
 * the others. */
const kindHere = (g: Glass): Backdrop => (g.backdrop === "desktop" && (app !== "desktop" || inPanel || inReminderCard) ? "gradient" : g.backdrop);

/** How the desktop shows through this window now, light, dark or as the system; not at all if undefined. */
let showing: Scheme | undefined;

/** Whether the cards are frosted, as the bars and the dialogs are: not on Android and HarmonyOS over the gradient,
 * where their blur hardly shows, and frosting each card as the list scrolls took half its frames (docs/ui/themes.md#玻璃). */
const frostedCards = (g: Glass) => kindHere(g) !== "gradient" || !/Android|HarmonyOS|OpenHarmony/.test(navigator.userAgent);

/** How much the glass blurs, the cards' too, and how opaque the cards are. */
function glassLook(g: Glass) {
  const glass = g.blur ? `blur(${(g.blur * 0.44).toFixed(1)}px) saturate(1.8)` : "none";
  return { "--glass": glass, "--card-glass": frostedCards(g) ? glass : "none", "--glass-alpha": String(g.opacity / 100) };
}

/** What index.html paints a load with before the app's code runs, in light or `night`: the surface where
 * the accent makes it, and the glass's background, but for a picture, which is read later. */
function firstPaint(a: Accent, t: Theme, night: boolean): { surface?: string; backdrop?: string } {
  // The other pages', where this one has paused plugins.
  const surface = keptLook()?.[night ? "dark" : "light"].surface;
  if (surface) return { surface };
  if (t === "glass") return behind(a, kindHere(glass()), night);
  return t === "default" && a !== "emerald" ? { surface: colors(hueOf(a), night)["--surface"] } : {};
}

/** The colours put on the page for the accent and the theme, to take off for others; at first those
 * index.html put there before the first paint. */
let applied = ["--surface", "--backdrop"];

/** Dresses `root` in accent `a` and theme `t`, light or `night`, glass `g` if it is glass's, taking off the
 * colours put on it before, `worn`: returns those it puts on. */
function dress(root: HTMLElement, a: Accent, t: Theme, night: boolean, g: Glass | undefined, worn: string[]): string[] {
  // The accent's primary as `--accent`, which each theme makes its own primary of.
  const made: Record<string, string> = Object.fromEntries(
    a === "emerald"
      ? []
      : Object.entries(colors(hueOf(a), night)).flatMap(([name, value]) => (t === "default" || ACCENTED.has(name) ? [[name === "--primary" ? "--accent" : name, value]] : [])),
  );
  if (g) {
    const shown = behind(a, kindHere(g), night, picture?.url);
    Object.assign(made, { "--surface": shown.surface, "--backdrop": shown.backdrop }, glassLook(g));
    // The desktop widget's, for its preview in the settings: where the desktop shows through this window,
    // the gradient the widget has.
    if (kindHere(g) === "desktop") made["--widget-backdrop"] = behind(a, "gradient", night).backdrop;
  }
  root.dataset.scheme = night ? "dark" : "light";
  if (t === "default") delete root.dataset.theme;
  else root.dataset.theme = t;
  for (const name of worn) root.style.removeProperty(name);
  const look = pluginLook();
  // Over the base theme's font, read once its own are back.
  if (look) Object.assign(made, ownOf(look[night ? "dark" : "light"], night, getComputedStyle(root).getPropertyValue("--font").trim()));
  for (const [name, value] of Object.entries(made)) root.style.setProperty(name, value);
  return Object.keys(made);
}

export function applyTheme() {
  const root = document.documentElement;
  const [a, t, night] = [accent(), theme(), isDark()];
  const g = t === "glass" ? glass() : undefined;
  if (g?.backdrop === "picture" && (!picture || picture.picked !== g.picked)) showPicture(g.picked);
  applied = dress(root, a, t, night, g, applied);
  root.toggleAttribute("data-floating", g?.floating === true);
  const through = g && kindHere(g) === "desktop" ? scheme() : undefined;
  if (through !== showing) {
    showing = through;
    void showDesktop(through);
  }
  // Older engines keep the space before a custom property's value.
  const surface = getComputedStyle(root).getPropertyValue("--surface").trim();
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", surface);
  for (const night of [false, true]) {
    const paint = firstPaint(a, t, night);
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
matchMedia("(prefers-reduced-transparency: reduce)").addEventListener("change", () => theme() === "glass" && changed());
// Where the last tap was, for the glass theme's dialogs to grow out of (styles/themes.css).
addEventListener(
  "pointerdown",
  (e) => {
    if (theme() !== "glass") return;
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
export const useAccent = () => useSyncExternalStore(onThemeChange, accent);
export const useNativeLook = () => useSyncExternalStore(onThemeChange, nativeLook);
export const useDark = () => useSyncExternalStore(onThemeChange, isDark);
export const useGlass = () => useSyncExternalStore(onThemeChange, glass);
export const usePluginLook = () => useSyncExternalStore(onThemeChange, pluginLook);
