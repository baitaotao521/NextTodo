// Plugins' themes on this device (docs/design/plugins/theme.md): those of plugins installed, turned on here and
// of an API this NextTodo has, while loading plugins isn't paused. The one picked on this device is kept for
// every page to load in, but those that find loading plugins paused (theme.ts). In developer mode, the plugin a
// dev server serves has its themes as the server read them from there, shown on this page alone.

import { useEffect } from "react";
import type { FileId } from "../api/types/FileId";
import type { IconName } from "../api/types/IconName";
import type { Localized } from "../api/types/Localized";
import type { PlaceId } from "../api/types/PlaceId";
import type { PluginId } from "../api/types/PluginId";
import type { ThemeFont } from "../api/types/ThemeFont";
import type { ThemeImages } from "../api/types/ThemeImages";
import type { ThemeOption } from "../api/types/ThemeOption";
import type { Board } from "../domain/board";
import { type Picks, picked } from "../domain/theme-options";
import { keep, useKept } from "../kept";
import { PLUGIN_THEME, usePluginThemePicked } from "../prefs";
import { type Session, useSession, useView } from "../session";
import { type PluginLook, setDevLook, setThemePictures } from "../theme";
import { setThemeIcons } from "../ui/icons";
import { type Tick, setThemeSounds } from "../ui/sounds";
import { type ArtAt, setThemeArt } from "../ui/theme-art";
import { type Dev, type DevBuild, devFile, serves } from "./dev";
import { onDevice } from "./on-device";
import { readPackage } from "./package";
import type { ThemeFontFile } from "./protocol";
import { type Paused, usePaused } from "./safety";

/** Where a theme's files are: in its package, or on the dev server it was read from. */
export type From = FileId | DevBuild;

/** A plugin's theme that can be used here, with its name, and its sounds, fonts, icons and pictures where a list is
 * empty and above the pages' titles among the files `from` has. */
export type ThemeHere = {
  look: PluginLook;
  name: Localized;
  from: From;
  sounds: Partial<Record<Tick, string>>;
  fonts: ThemeFont[];
  icons?: Partial<Record<IconName, string>>;
  empty?: ThemeImages;
  header?: ThemeImages;
  options: ThemeOption[];
};

/** The choices picked on this device of the options plugins' themes leave to the user, each theme's by
 * `optionsOf` (docs/ui/settings.md). */
export const THEME_OPTIONS = "nexttodo.themeOptions";
export const optionsOf = (plugin: PluginId, theme: PlaceId) => `${plugin} ${theme}`;
export const useThemeOptions = () => JSON.parse(useKept(THEME_OPTIONS)[0] ?? "{}") as Record<string, Picks>;

/** Those that can be used here, with the choices `picks` has of their options; in developer mode (`dev`), of the
 * plugin the dev server serves, its themes as the dev server has them in place of those of the same IDs installed,
 * and those it adds. */
export function themesHere(board: Board, paused: Paused, picks: Record<string, Picks>, dev?: Dev): ThemeHere[] {
  if (paused) return [];
  return board.snapshot.plugins.flatMap((p) => {
    if (!onDevice(board, p)) return [];
    const installed = (p.package!.manifest.themes ?? []).map((t) => [t, p.package!.file] as const);
    const build = serves(dev, p) && dev.themes && "themes" in dev.themes ? dev.themes : undefined;
    const served = build ? build.themes.map((t) => [t, build] as const) : [];
    const added = served.filter(([t]) => !installed.some(([i]) => i.id === t.id));
    return [...installed.map((i) => served.find(([t]) => t.id === i[0].id) ?? i), ...added].map(([t, from]) => ({
      look: { plugin: p.id, theme: t.id, base: t.base, ...picked(t, picks[optionsOf(p.id, t.id)] ?? {}) },
      name: t.name,
      from,
      // `sound` is how `sounds.done` was written before, never with it.
      sounds: { ...t.sounds, ...(t.sound && { done: t.sound }) },
      fonts: t.fonts ?? [],
      icons: t.icons,
      empty: t.empty,
      header: t.header,
      options: t.options ?? [],
    }));
  });
}

/** The fonts of the plugin's theme this page is in, once read, for its frames to have too. */
let fonts: ThemeFontFile[] = [];
const heard = new Set<() => void>();
export const themeFonts = () => fonts;
export const onThemeFonts = (f: () => void) => (heard.add(f), () => void heard.delete(f));

/** Reads `path` of the files `from` has, handing `got` it, or nothing where it can't be read; until what it gives
 * is called. */
export function readFrom(session: Session, from: From, path: string, got: (bytes: Uint8Array<ArrayBuffer> | undefined) => void) {
  if (typeof from === "string") return readPackage(session, from, path, got);
  let live = true;
  void devFile(from, path).then(
    (bytes) => live && got(bytes),
    () => live && got(undefined),
  );
  return () => void (live = false);
}

/** Reads `paths` of the files `from` has, each once, handing `got` what it has of them once all are read; until
 * what it gives is called. */
function readAll(session: Session, from: From, paths: string[], got: (bytes: (Uint8Array<ArrayBuffer> | undefined)[]) => void) {
  const read = new Map<string, Uint8Array<ArrayBuffer> | undefined>();
  const each = [...new Set(paths)];
  const stops = each.map((path) =>
    readFrom(session, from, path, (bytes) => {
      read.set(path, bytes);
      if (read.size === each.length) got(paths.map((p) => read.get(p)));
    }),
  );
  return () => stops.forEach((stop) => stop());
}

/** Reads the files of `paths` (keys to the paths of files `from` has) that it has, each once, handing `got` their
 * addresses by key once all are read, as of `type`; until what it gives is called, which lets the addresses go. */
function readAddresses<K extends string>(session: Session, from: From, paths: [K, string][], type: string, got: (urls: Map<K, string>) => void) {
  const made: string[] = [];
  const stop = readAll(
    session,
    from,
    paths.map(([, path]) => path),
    (read) => {
      const url = new Map<string, string>();
      paths.forEach(([, path], i) => {
        const bytes = read[i];
        if (bytes && !url.has(path)) url.set(path, URL.createObjectURL(new Blob([bytes], { type })));
      });
      made.push(...url.values());
      got(new Map(paths.flatMap(([k, path]) => (url.has(path) ? [[k, url.get(path)!]] : []))));
    },
  );
  return () => {
    stop();
    for (const u of made) URL.revokeObjectURL(u);
  };
}

/** Keeps the theme picked where it can be used here; none where it can't, for the base picked with it. In
 * developer mode (`dev`, the main window's), shows it as the dev server has it instead, on this page alone. Has its
 * sounds, pictures, fonts and icons read for this page while loading plugins isn't paused here. */
export function KeptPluginTheme({ dev }: { dev?: Dev }) {
  const { board } = useView();
  const session = useSession();
  const chosen = usePluginThemePicked();
  const picks = useThemeOptions();
  const pick = (themes: ThemeHere[]) => chosen && themes.find(({ look: l }) => l.plugin === chosen.plugin && l.theme === chosen.theme);
  const here = pick(themesHere(board, null, picks));
  const kept = here ? JSON.stringify(here.look) : null;
  useEffect(() => keep(PLUGIN_THEME, kept), [kept]);
  const tried = pick(themesHere(board, null, picks, dev));
  const shown = tried && typeof tried.from !== "string" ? JSON.stringify(tried.look) : null;
  useEffect(() => setDevLook(shown), [shown]);
  useEffect(() => () => setDevLook(null), []);
  const used = usePaused() ? undefined : tried;
  const from = used?.from;
  const sounds = used && Object.keys(used.sounds).length ? JSON.stringify(used.sounds) : null;
  useEffect(() => {
    if (!from || !sounds) return;
    const wanted = Object.entries(JSON.parse(sounds) as Partial<Record<Tick, string>>) as [Tick, string][];
    const stop = readAll(
      session,
      from,
      wanted.map(([, path]) => path),
      (read) => setThemeSounds(Object.fromEntries(wanted.flatMap(([tick], i) => (read[i] ? [[tick, read[i]]] : [])))),
    );
    return () => {
      stop();
      setThemeSounds({});
    };
  }, [session, from, sounds]);
  const icons = used?.icons ? JSON.stringify(used.icons) : null;
  useEffect(() => {
    if (!from || !icons) return;
    const wanted = Object.entries(JSON.parse(icons) as Record<IconName, string>) as [IconName, string][];
    // An SVG by its type, whatever its name, as a plugin's icon.
    const stop = readAddresses(session, from, wanted, "image/svg+xml", setThemeIcons);
    return () => {
      stop();
      setThemeIcons(new Map());
    };
  }, [session, from, icons]);
  const art = used?.empty || used?.header ? JSON.stringify({ empty: used.empty, header: used.header }) : null;
  useEffect(() => {
    if (!from || !art) return;
    const given = JSON.parse(art) as { empty?: ThemeImages; header?: ThemeImages };
    const wanted: [ArtAt, string][] = [];
    for (const at of ["empty", "header"] as const) {
      const i = given[at];
      if (i) wanted.push([`${at}.light`, i.light], [`${at}.dark`, i.dark]);
    }
    const stop = readAddresses(session, from, wanted, "", setThemeArt);
    return () => {
      stop();
      setThemeArt(new Map());
    };
  }, [session, from, art]);
  const [light, dark] = [used?.look.images?.light, used?.look.images?.dark];
  useEffect(() => {
    if (!from || !light || !dark) return;
    const stop = readAll(session, from, [light, dark], ([l, d]) => {
      const picture = (bytes: Uint8Array<ArrayBuffer> | undefined) => {
        if (!bytes) return;
        const blob = new Blob([bytes]);
        return { blob, url: URL.createObjectURL(blob) };
      };
      const shown = picture(l);
      setThemePictures({ light: shown, dark: light === dark ? shown : picture(d) });
    });
    return () => {
      stop();
      setThemePictures(undefined);
    };
  }, [session, from, light, dark]);
  const faces = used?.fonts.length ? JSON.stringify(used.fonts) : null;
  useEffect(() => {
    if (!from || !faces) return;
    const wanted = JSON.parse(faces) as ThemeFont[];
    let added: FontFace[] = [];
    const stop = readAll(
      session,
      from,
      wanted.map((f) => f.file),
      (read) => {
        fonts = wanted.flatMap((f, i) => (read[i] ? [{ family: f.family, weight: String(f.weight ?? 400), style: f.style ?? "normal", bytes: read[i] }] : []));
        added = fonts.map((f) => new FontFace(f.family, f.bytes, { weight: f.weight, style: f.style }));
        for (const f of added) document.fonts.add(f);
        for (const f of heard) f();
      },
    );
    return () => {
      stop();
      for (const f of added) document.fonts.delete(f);
      fonts = [];
      for (const f of heard) f();
    };
  }, [session, from, faces]);
  return null;
}
