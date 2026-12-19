// The look (docs/ui/settings.md): the theme, light or dark, the accent colour, the glass theme's look, tasks
// in their folder's, the calendar and, in the phone apps the app icon, in the desktop app the zoom.

import { RadioGroup } from "radix-ui";
import type { Region } from "../api/types/Region";
import type { Theme } from "../api/types/Theme";
import type { WeekStart } from "../api/types/WeekStart";
import { regionOf, useRowNotes, useTaskColorsOn, useTimeGridOn } from "../prefs";
import { useBuiltIn, usePrefs, useSession, useSetLook, useSetPrefs, useView, useWeekStart } from "../session";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { app, desktopOs } from "../api/http";
import { baseOf, changeIcon, currentIcon, follow, following, iconChanges } from "../app-icon";
import { keepPicture } from "../backdrop";
import { desktopShows } from "../desktop";
import { type Hex } from "../domain/color";
import type { Picks } from "../domain/theme-options";
import { keep } from "../kept";
import { type Accent, type Preset, backdrop, corners, hueOf, isPreset, nearestPreset, primaryOf } from "../domain/accent";
import type { AppIcon, IconBase, IconColour } from "../mobile";
import {
  type Backdrop,
  type PluginLook,
  type Scheme,
  setGlass,
  setScheme,
  startOwn,
  tuneAccent,
  useAccent,
  useAccentShown,
  useDark,
  useGlass,
  usePluginLook,
  useScheme,
  useTheme,
  veiled,
} from "../theme";
import { usePaused } from "../plugins/safety";
import { useDev } from "../plugins/dev";
import { hexOfValue } from "../plugins/variables";
import { type From, THEME_OPTIONS, type ThemeHere, optionsOf, readFrom, themesHere, useThemeOptions } from "../plugins/theme";
import { said } from "./plugin-switches";
import { type Zoom, type Zoomed, setZoom, useZoom } from "../zoom";
import { ColorPicker } from "../ui/color-picker";
import { REGIONS, regionName } from "../domain/holidays";
import { Select, Seg, Swatch, Switch } from "../ui/controls";
import { forUser, useFeedback } from "../ui/feedback";
import { useWide } from "../ui/hooks";
import { LANGUAGES, type LanguageSetting, tr } from "../i18n";

const LANGUAGE_SETTINGS: [LanguageSetting, string][] = [["system", tr("跟随系统")], ...LANGUAGES];

const THEMES: [Theme, string][] = [
  ["default", tr("默认")],
  ["plain", tr("简洁")],
  ["paper", tr("纸张")],
  ["glass", tr("玻璃")],
];

const SCHEMES: [Scheme, string][] = [
  ["system", tr("跟随系统")],
  ["light", tr("浅色")],
  ["dark", tr("深色")],
];

const WEEK_STARTS: [WeekStart, string][] = [
  ["monday", tr("周一")],
  ["sunday", tr("周日")],
];

/** Whose days off calendars mark, or none (docs/design/repeat.md#其他地区), a line before each area's. */
const HOLIDAYS: ([Region, string] | null)[] = REGIONS.flatMap((r): ([Region, string] | null)[] => [...(["HK", "SG", "US", "GB", "AU"].includes(r) ? [null] : []), [r, regionName(r)]]);

const ACCENTS: ["emerald" | Preset, string][] = [
  ["emerald", tr("翡翠绿")],
  ["lime", tr("草绿")],
  ["cyan", tr("青")],
  ["blue", tr("蓝")],
  ["indigo", tr("靛蓝")],
  ["purple", tr("紫")],
  ["pink", tr("粉")],
  ["gray", tr("灰")],
];

/** The last colour of the user's own dragged to, kept a moment later: dragging makes one change to the
 * account. Apart from the page, which may be left before then. */
let resting: number | undefined;

export function Appearance() {
  const scheme = useScheme();
  const theme = useTheme();
  const look = usePluginLook();
  const [board, paused] = [useView().board, usePaused()];
  const picks = useThemeOptions();
  const pluginThemes = themesHere(board, paused, picks, useDev());
  const current = look && pluginThemes.find((t) => pickedKey(t.look) === pickedKey(look));
  const grid = useTimeGridOn();
  const weekStart = useWeekStart();
  const prefs = usePrefs();
  const taskColors = useTaskColorsOn();
  const [rowNotes, setRowNotes] = useRowNotes();
  // Each plugin's settings, while it is on here (docs/design/plugins.md#内置插件).
  const [countdown, holidays, calendar] = [useBuiltIn("countdown"), useBuiltIn("holidays"), useBuiltIn("calendar")];
  const setPrefs = useSetPrefs();
  const setLook = useSetLook();
  const setAccent = (accent: string) => {
    clearTimeout(resting);
    setLook({ accent });
  };
  const tune = (color: Hex) => {
    tuneAccent(color);
    clearTimeout(resting);
    resting = window.setTimeout(() => setLook({ accent: color }), 300);
  };
  const accent = useAccent();
  const dark = useDark();
  const own = accent === "emerald" || isPreset(accent) ? null : accent;
  // HCT hues from the red of what is overdue to the amber of what is due today.
  const hue = own && hueOf(own);
  const [picking, setPicking] = useState(false);
  // Its own accent in the tiles of the built-in themes while a plugin's theme has another.
  const shown = own ? primaryOf(own, dark) : swatchOf(accent as "emerald" | Preset, dark);
  const mine = look?.[dark ? "dark" : "light"].accent ? { "--accent": shown, "--primary": shown } : undefined;
  return (
    <>
      <div className="group settings">
        <Select<LanguageSetting>
          look="row"
          label={tr("语言")}
          items={LANGUAGE_SETTINGS}
          value={prefs.language ?? "system"}
          onChange={(l) => setPrefs({ language: l === "system" ? null : l })}
        />
      </div>
      <h2 className="group-title">{tr("主题")}</h2>
      <RadioGroup.Root
        className="theme-tiles"
        aria-label={tr("主题")}
        value={look ? pickedKey(look) : theme}
        onValueChange={(v) => {
          const picked = pluginThemes.find((t) => pickedKey(t.look) === v)?.look;
          if (!picked) return setLook({ theme: v as Theme, plugin_theme: null });
          // With the base installed, for where it can't be used: a dev server's is never kept.
          const { base } = themesHere(board, paused, picks).find((t) => pickedKey(t.look) === v)?.look ?? picked;
          setLook({ theme: base, plugin_theme: { plugin: picked.plugin, theme: picked.theme } });
        }}
      >
        {THEMES.map(([t, name]) => (
          <RadioGroup.Item key={t} value={t} className={`theme-tile ${t}`}>
            <Shot style={{ ...(t === "glass" && { "--shot-bg": glassShot(accent, dark) }), ...mine }} />
            {name}
          </RadioGroup.Item>
        ))}
        {pluginThemes.map((t) => (
          <PluginTile key={pickedKey(t.look)} theme={t} accent={accent} dark={dark} />
        ))}
      </RadioGroup.Root>
      {current && current.options.length > 0 && <ThemeOptions theme={current} picks={picks} />}
      <h2 className="group-title">{tr("明暗")}</h2>
      <div style={{ margin: "0 16px" }}>
        <Seg<Scheme> label={tr("明暗")} items={SCHEMES} value={scheme} onChange={setScheme} />
      </div>
      <h2 className="group-title">{tr("主题色")}</h2>
      {look?.[dark ? "dark" : "light"].accent ? (
        <p className="group-note">{tr("主题色由当前主题决定")}</p>
      ) : (
        <>
          <div className="color-choices accents">
            {ACCENTS.map(([a, name]) => (
              <Swatch
                key={a}
                label={name}
                color={swatchOf(a, dark)}
                chosen={a === accent}
                onChoose={() => (setAccent(a), setPicking(false))}
              />
            ))}
            <Swatch
              label={tr("自定义")}
              color={own ? primaryOf(own, dark) : undefined}
              rainbow
              chosen={own !== null}
              onChoose={() => (own ? setPicking(!picking) : (setAccent(startOwn()), setPicking(true)))}
            />
          </div>
          {own && (
            <div hidden={!picking}>
              <ColorPicker value={own} onChange={tune} hueOnly />
              {hue !== null && hue >= 10 && hue <= 100 && <p className="group-note">{tr("与逾期的红色、今天到期的琥珀色相近，可能难以区分")}</p>}
            </div>
          )}
        </>
      )}
      {theme === "glass" && <GlassLook />}
      <h2 className="group-title">{tr("事项")}</h2>
      <div className="group settings">
        <Switch label={tr("事项用文件夹的颜色")} sub={tr("勾选圆圈和日历中的事项用所在文件夹的颜色")} on={taskColors} onChange={(on) => setLook({ task_colors: on })} />
        <Switch label={tr("显示描述")} sub={tr("在列表中的事项标题下显示描述的第一行")} on={rowNotes} onChange={setRowNotes} />
        {countdown && (
          <Switch label={tr("所有事项显示倒数日")} sub={tr("关闭时，可在“设置 → 标签”中按标签开启")} on={prefs.countdown_all === true} onChange={(on) => setPrefs({ countdown_all: on })} />
        )}
      </div>
      {iconChanges && <AppIcons />}
      {app === "desktop" && <Zooms />}
      <h2 className="group-title">{tr("日历")}</h2>
      <div className="group settings">
        <div className="row">
          <div className="row-inner controls">
            {tr("一周的第一天")}
            <span className="row-value">
              <Seg<WeekStart> small label={tr("一周的第一天")} items={WEEK_STARTS} value={weekStart} onChange={(week_start) => setPrefs({ week_start })} />
            </span>
          </div>
        </div>
        {holidays && (
          <Select<Region> look="row" label={tr("节假日")} items={HOLIDAYS} value={regionOf(prefs)} onChange={(r) => setPrefs({ holiday_region: r === "CN" ? null : r })} />
        )}
        {calendar && <Switch label={tr("时间轴视图")} sub={tr("在日历中按小时查看一周的事项")} on={grid} onChange={(on) => setLook({ time_grid: on })} />}
      </div>
    </>
  );
}

/** A plugin's theme as the tiles tell it from NextTodo's own. */
const pickedKey = (l: PluginLook) => JSON.stringify([l.plugin, l.theme]);

/** A theme's tile: its background, a card with three tasks and the tab bar, in its colours and font. */
function Shot({ style, font }: { style?: CSSProperties; font?: string }) {
  return (
    <span className="theme-shot" style={style}>
      <b style={font ? { fontFamily: font } : undefined}>Aa</b>
      <span>
        <i />
        <i />
        <i />
      </span>
      <u>
        <i />
      </u>
    </span>
  );
}

const swatchOf = (a: "emerald" | Preset, dark: boolean) => (a === "emerald" ? "var(--accent-emerald)" : primaryOf(a, dark));

/** The glass theme's background, as its tile shows it. */
const glassShot = (a: Accent, dark: boolean) => {
  const { surface, image } = backdrop(a, dark);
  return `${image}, ${surface}`;
};

/** A plugin's theme's tile: its base's, in its colours, background, cards, checkboxes and font. */
function PluginTile({ theme: { look: l, name, from }, accent, dark }: { theme: ThemeHere; accent: Accent; dark: boolean }) {
  const values = l[dark ? "dark" : "light"];
  const picture = usePicture(from, l.images?.[dark ? "dark" : "light"]);
  const style = l.style;
  const line = values["outline-variant"] ?? "var(--outline-variant)";
  const gradient = values["background-1"] && `${corners([1, 2, 3, 4].map((n) => values[`background-${n}`]!))}, ${values.surface}`;
  const shot = {
    ...(values.surface && { "--shot-bg": values.surface, "--shot-ink": values.text, "--shot-card": values.group, "--shot-line": line }),
    ...(l.base === "glass" && { "--shot-bg": glassShot(values.accent ? hexOfValue(values.accent) : accent, dark) }),
    ...((gradient || picture) && { "--shot-bg": gradient || veiled(picture, dark, values.surface ?? "var(--surface)") }),
    // At the tile's scale.
    ...(style?.radius?.card !== undefined && { "--shot-r": `${Math.round(style.radius.card / 2)}px` }),
    ...(style?.cards === "flush" && { "--shot-r": "0", "--shot-sep": `.5px solid ${line}`, "--shot-inset": "0" }),
    ...(style?.edge && { "--shot-shadow": { none: "none", line: `0 0 0 .5px ${line}`, shadow: "0 3px 6px -3px rgba(0, 0, 0, .4)" }[style.edge] }),
    ...(style?.controls && { "--shot-check-r": style.controls === "paper" ? "2px" : "50%" }),
    ...(style?.checkbox?.shape && { "--shot-check-r": { circle: "50%", rounded: "30%", square: "1px" }[style.checkbox.shape] }),
  } as CSSProperties;
  return (
    <RadioGroup.Item value={pickedKey(l)} className={`theme-tile ${l.base}`}>
      <Shot style={shot} font={values.font} />
      {said(name)}
    </RadioGroup.Item>
  );
}

/** The choices the plugin's theme in use leaves to the user, `picks` those picked on this device. */
function ThemeOptions({ theme: { look, options }, picks }: { theme: ThemeHere; picks: Record<string, Picks> }) {
  const key = optionsOf(look.plugin, look.theme);
  const mine = picks[key] ?? {};
  const pick = (option: string, choice: string) => keep(THEME_OPTIONS, JSON.stringify({ ...picks, [key]: { ...mine, [option]: choice } }));
  return (
    <>
      <h2 className="group-title">{tr("主题选项")}</h2>
      <div className="group settings">
        {options.map((o) =>
          o.choices ? (
            <Select<string>
              key={o.id}
              look="row"
              label={said(o.name)}
              items={o.choices.map((c) => [c.id, said(c.name)])}
              value={(o.choices.find((c) => c.id === mine[o.id]) ?? o.choices[0])?.id ?? ""}
              onChange={(c) => pick(o.id, c)}
            />
          ) : (
            <Switch key={o.id} label={said(o.name)} on={mine[o.id] === "on"} onChange={(on) => pick(o.id, on ? "on" : "off")} />
          ),
        )}
      </div>
    </>
  );
}

/** The picture at `path` in package `file`, once read, for as long as it is shown. */
function usePicture(from: From, path: string | undefined) {
  const session = useSession();
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!path) return;
    let made: string | undefined;
    const stop = readFrom(session, from, path, (bytes) => {
      if (bytes) setUrl((made = URL.createObjectURL(new Blob([bytes]))));
    });
    return () => {
      stop();
      if (made) URL.revokeObjectURL(made);
      setUrl(undefined);
    };
  }, [session, from, path]);
  return url;
}

/** The glass theme's look on this device (docs/ui/themes.md#玻璃): what is behind it, how much it blurs, how
 * opaque its cards are, and, where there is a tab bar the plugin's theme leaves it to, whether it floats. */
function GlassLook() {
  const look = useGlass();
  const theirs = usePluginLook();
  const wide = useWide();
  const { snack } = useFeedback();
  const file = useRef<HTMLInputElement>(null);
  const kinds: [Backdrop, string][] = [
    // A plugin's theme's own background in place of the accent's gradient.
    ["gradient", theirs && (theirs.images || theirs.light["background-1"]) ? tr("主题") : tr("渐变")],
    ["picture", tr("图片")],
  ];
  // The one kept is listed where the system can't show the desktop, too: kept on Windows 11, say, before
  // going back to 10.
  if (desktopShows || look.backdrop === "desktop") kinds.push(["desktop", tr("桌面")]);
  // Each choice of a background, for a picture still being made ready to give way to a later one.
  const chosen = useRef(0);
  const pick = (picture: File) => {
    const mine = ++chosen.current;
    const wanted = () => mine === chosen.current;
    return keepPicture(picture, wanted).then(
      () => wanted() && setGlass({ backdrop: "picture", picked: Date.now() }),
      (e: unknown) => snack(forUser(tr("设置背景图片"), e)),
    );
  };
  const range = (name: string, value: number, change: (v: number) => void) => (
    <label className="row">
      <div className="row-inner">
        <span className="row-name">{name}</span>
        <input className="range" type="range" min={0} max={100} value={value} aria-valuetext={`${value}%`} onChange={(e) => change(Number(e.target.value))} />
        <span className="row-value range-value">{value}%</span>
      </div>
    </label>
  );
  return (
    <>
      <h2 className="group-title">{tr("玻璃")}</h2>
      <div className="group settings">
        <Select<Backdrop> look="row" label={tr("背景")} items={kinds} value={look.backdrop} onChange={(k) => {
            if (k === "picture") return file.current?.click();
            chosen.current++;
            setGlass({ backdrop: k });
          }}
        />
        {look.backdrop === "picture" && (
          <button className="row pick" onClick={() => file.current?.click()}>
            <div className="row-inner">
              <span className="row-name">{tr("更换图片")}</span>
            </div>
          </button>
        )}
        <input
          ref={file}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            const picture = e.target.files?.[0];
            e.target.value = "";
            if (picture) void pick(picture);
          }}
        />
        {range(tr("模糊"), look.blur, (blur) => setGlass({ blur }))}
        {range(tr("卡片不透明度"), look.opacity, (opacity) => setGlass({ opacity }))}
        {!wide && !theirs?.style?.bar?.look && <Switch label={tr("悬浮底部栏")} on={look.floating} onChange={(floating) => setGlass({ floating })} />}
      </div>
      <p className="group-note">{tr("渐变由主题色生成，也可选择一张图片，电脑上还可透出桌面。图片仅保存在这台设备上。")}</p>
    </>
  );
}

/** The accents' columns, and under 自定义 black and white, which no accent's icon is. */
const ICON_COLOURS: [IconColour, string][] = [...ACCENTS, ["mono", tr("黑白")]];

const BASES: [IconBase, string][] = [
  ["dark", tr("深色底")],
  ["white", tr("白底")],
];

/** The app icon (docs/ui.md#换图标): a row of each tile, the accents' colours column by column under their
 * swatches, and following the accent. */
function AppIcons() {
  const { snack } = useFeedback();
  const dark = useDark();
  const color = nearestPreset(useAccentShown());
  const [shown, setShown] = useState<AppIcon>();
  const [follows, setFollows] = useState(following);
  useEffect(() => void currentIcon().then(setShown), []);
  // Following, the icon is the accent's, which the app puts on the home screen a moment after it changes.
  const icon: AppIcon | undefined = follows ? `${color}-${follows}` : shown;
  const show = (next: AppIcon, base: IconBase | null) => {
    const was = follows;
    follow(base);
    setFollows(base);
    setShown(next);
    // Not changed: back to following as before, and to the icon there is.
    changeIcon(next).catch((e: unknown) => {
      snack(forUser(tr("更换图标"), e));
      follow(was);
      setFollows(was);
      void currentIcon().then(setShown);
    });
  };
  return (
    <>
      <h2 className="group-title">{tr("App 图标")}</h2>
      {BASES.map(([base, tile]) => (
        <div key={base} className="color-choices accents">
          {ICON_COLOURS.map(([a, name]) => {
            const it: AppIcon = `${a}-${base}`;
            return (
              <button key={it} type="button" className="color-choice" aria-label={tr("{{name}}，{{tile}}", { name, tile })} aria-pressed={it === icon} title={tr("{{name}}，{{tile}}", { name, tile })} onClick={() => show(it, follows && a === color ? base : null)}>
                <img className={`app-icon ${a === "mono" ? "mono " : ""}${base}`} src={`/app-icons/${it}.svg`} alt="" style={{ "--swatch": a === "mono" ? "var(--on-surface)" : swatchOf(a, dark) }} />
              </button>
            );
          })}
        </div>
      ))}
      <div className="group settings">
        <Switch
          label={tr("跟随主题色")}
          sub={tr("更换主题色时，图标随之更换为相同的颜色")}
          on={follows !== null}
          onChange={(on) => {
            const base = baseOf(icon ?? "emerald-dark");
            show(`${color}-${base}`, on ? base : null);
          }}
        />
      </div>
      {app === "android" && <p className="group-note">{tr("离开 NextTodo 后更换图标，部分桌面可能将其移到其他位置")}</p>}
      {app === "desktop" && <p className="group-note">{desktopOs === "macOS" ? tr("仅更换程序坞中的图标，访达和启动台中的图标不变") : tr("仅更换窗口和托盘中的图标，任务栏、开始菜单和桌面快捷方式中的图标不变")}</p>}
    </>
  );
}

const ZOOMS: [Zoom, string][] = [
  ["small", tr("小")],
  ["standard", tr("标准")],
  ["large", tr("大")],
];

/** How large each window of the desktop app draws (docs/desktop.md#界面大小). */
function Zooms() {
  const { snack } = useFeedback();
  const zooms: [Zoomed, string, Zoom][] = [
    ["main", tr("主窗口"), useZoom("main")],
    ["panel", desktopOs === "macOS" ? tr("菜单栏小窗") : tr("托盘小窗"), useZoom("panel")],
  ];
  return (
    <>
      <h2 className="group-title">{tr("界面大小")}</h2>
      <div className="group settings">
        {zooms.map(([w, name, value]) => (
          <div key={w} className="row">
            <div className="row-inner controls">
              {name}
              <span className="row-value">
                <Seg<Zoom> small label={tr("{{name}}的界面大小", { name })} items={ZOOMS} value={value} onChange={(z) => void setZoom(w, z).catch((e: unknown) => snack(forUser(tr("设置界面大小"), e)))} />
              </span>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
