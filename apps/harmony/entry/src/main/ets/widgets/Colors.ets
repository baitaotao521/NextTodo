import { Look } from './Kept';

/** The colours the widgets are drawn in (docs/android/widgets.md, `Look.kt`'s `Colors`), as the page hands
 * them over (`nativeColors` in `apps/web/src/mobile.ts`): `#rrggbb` each, a theme's light and dark ones, and
 * each folder's whose tasks have a colour, by path. */
export interface Palettes {
  light: Record<string, string>;
  dark: Record<string, string>;
  folders: Record<string, Tints>;
  /** The tags marked on the month that have a colour, by name. */
  tags?: Record<string, Tone>;
}

export interface Tone {
  light: string;
  dark: string;
}

/** A folder's colours for its tasks: the circle, light and dark, and the mark on it filled; the blocks of
 * the time grid, `blockTones` in `apps/web/src/domain/folder-color.ts`. */
export interface Tints {
  mark: Mark;
  block: Block;
}

export interface Block {
  light: string;
  onLight: string;
  textLight: string;
  dark: string;
  onDark: string;
  textDark: string;
  /** Of one ended; none in colours kept before there were these. */
  faintLight?: string;
  faintDark?: string;
}

export interface Mark {
  on: string;
  light: string;
  dark: string;
}

/** Emerald's, the theme colour at first, as the default theme has it (`apps/web/src/styles/base.css`). */
const EMERALD: Palettes = {
  light: {
    'primary': '#1B6B51', 'onPrimary': '#FFFFFF', 'primaryContainer': '#A6F2D1', 'onPrimaryContainer': '#002116',
    'surface': '#F5FBF6', 'surfaceHighest': '#DEE4DF', 'onSurface': '#171D1A', 'onSurfaceVariant': '#404944', 'errorContainer': '#FFDAD6',
    'outline': '#707973', 'rail': '#BFC9C2', 'error': '#BA1A1A', 'warn': '#8A5100', 'onWarn': '#FFFFFF', 'divider': '#DDE4DF',
  },
  dark: {
    'primary': '#8BD6B6', 'onPrimary': '#003827', 'primaryContainer': '#00513B', 'onPrimaryContainer': '#A6F2D1',
    'surface': '#0F1512', 'surfaceHighest': '#343A37', 'onSurface': '#DEE4DF', 'onSurfaceVariant': '#BFC9C2', 'errorContainer': '#93000A',
    'outline': '#89938D', 'rail': '#56605A', 'error': '#FFB4AB', 'warn': '#FFB870', 'onWarn': '#4A2800', 'divider': '#2A302D',
  },
  folders: {},
};

/** `white`, `black` or `#rrggbb`. */
const colorOf = (s: string): string => s === 'white' ? '#FFFFFF' : s === 'black' ? '#000000' : s;

const channels = (c: string): number[] => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));

/** Whether dark text reads better on `c` than light: it is nearer white than black by contrast, by WCAG's
 * relative luminance. */
function light(c: string): boolean {
  const linear = channels(c).map((v) => v / 255).map((v) => v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2] > 0.179;
}

/** `c`, `a` of it opaque, as ArkUI writes it: `#aarrggbb`. */
const alpha = (c: string, a: number): string => `#${Math.round(a * 255).toString(16).padStart(2, '0')}${c.slice(1)}`;

/** `c` over `ground`, and then halfway to it: as the app's half transparent wash of the background. */
function half(c: string, ground: string): string {
  const a = c.length === 9 ? parseInt(c.slice(1, 3), 16) / 255 : 1;
  const g = channels(ground);
  return '#' + channels(c.length === 9 ? `#${c.slice(3)}` : c)
    .map((v, i) => Math.round((v * a + g[i] * (1 - a) + g[i]) / 2).toString(16).padStart(2, '0')).join('');
}

/** Of `colors`, as `look` has them, the system `dark` or not: the text and the marks those of the palette
 * that go on a light background or a dark one; one's own text colour, fainter for what is less to the fore.
 * `faded`, each halfway to the background's: someone else's tasks' (docs/design/sharing.md). */
export class Colors {
  private palettes: Palettes;
  private tone: 'light' | 'dark';
  private own?: string;
  private ground: string;
  private faded: boolean;
  readonly background: string;

  constructor(look: Look, colors: Object | undefined, dark: boolean, faded: boolean = false) {
    this.palettes = colors === undefined ? EMERALD : colors as Palettes;
    const system = dark ? 'dark' : 'light';
    const ground = look.background === 'system' ? this.palette(system)['surface'] : colorOf(look.background);
    this.own = look.text === 'auto' ? undefined : colorOf(look.text);
    if (this.own !== undefined) {
      this.tone = light(this.own) ? 'dark' : 'light';
    } else if (look.background === 'system' || look.opacity < 50) {
      // Mostly the wallpaper shows through, light or dark no one knows: as the system is.
      this.tone = system;
    } else {
      this.tone = light(ground) ? 'light' : 'dark';
    }
    this.background = alpha(ground, look.opacity / 100);
    this.ground = ground;
    this.faded = faded;
  }

  private palette(tone: 'light' | 'dark'): Record<string, string> {
    return tone === 'light' ? this.palettes.light : this.palettes.dark;
  }

  private ink(c: string): string {
    return this.faded ? half(c, this.ground) : c;
  }

  private of(role: string): string {
    return this.ink(this.palette(this.tone)[role]);
  }

  /** One's own text colour, `a` of it, or else the palette's `role`. */
  private faint(a: number, role: string): string {
    return this.own === undefined ? this.of(role) : this.ink(alpha(this.own, a));
  }

  get text(): string {
    return this.own === undefined ? this.of('onSurface') : this.ink(this.own);
  }

  get secondary(): string {
    return this.faint(0.7, 'onSurfaceVariant');
  }

  get done(): string {
    return this.faint(0.5, 'outline');
  }

  get divider(): string {
    return this.faint(0.15, 'divider');
  }

  /** The circle of what can't be ticked off, waiting or a later time. */
  get rail(): string {
    return this.faint(0.4, 'rail');
  }

  get primary(): string {
    return this.of('primary');
  }

  get onPrimary(): string {
    return this.of('onPrimary');
  }

  /** 休 or 班, a day `off` or not, on the day `picked` or not: the circle's colour and the letter's, as the
   * app's; the circle half as opaque, `faint`, on another month's day. */
  holiday(off: boolean, picked: boolean, faint: boolean = false): string[] {
    const marks = off && picked ? [this.of('onPrimary'), this.of('primary')] : off ? [this.of('primary'), this.of('onPrimary')] :
      [this.of('warn'), this.of('onWarn')];
    return faint ? [alpha(marks[0], 0.5), marks[1]] : marks;
  }

  /** A tag's name written with a day (docs/design/tags.md#颜色和日历标记): in its colour, should it have one,
   * or else the primary. */
  tag(name: string): string {
    const tone = this.palettes.tags?.[name];
    return tone === undefined ? this.of('primary') : this.ink(this.tone === 'light' ? tone.light : tone.dark);
  }

  /** A plugin's badge or mark in `color`, `primary`, `error`, `warn` or `neutral`, as the app's: in its colour, a
   * neutral one as secondary text. */
  badge(color: string): string {
    return this.of(color === 'neutral' ? 'onSurfaceVariant' : color);
  }

  /** A plugin's badge's ground: faintly of its colour, a neutral one as a tag's. */
  badgeGround(color: string): string {
    return color === 'neutral' ? this.of('surfaceHighest') : alpha(this.of(color), 0.14);
  }

  /** The time grid's blocks, as the app's: of one to do, the ground and the text on it, as the folder at
   * `path` has them should tasks have its colours, or else the theme's, as several in one are; of one
   * overdue, the ground (`overdue` on it), and of one waiting; a later time's text, `rail` around it. */
  ready(path?: string): string[] {
    const block = path === undefined ? undefined : this.palettes.folders[path]?.block;
    if (block === undefined) {
      return [this.of('primaryContainer'), this.of('onPrimaryContainer')];
    }
    return this.tone === 'light' ? [this.ink(block.light), this.ink(block.onLight)] : [this.ink(block.dark), this.ink(block.onDark)];
  }

  later(path?: string): string {
    const block = path === undefined ? undefined : this.palettes.folders[path]?.block;
    return block === undefined ? this.of('primary') : this.ink(this.tone === 'light' ? block.textLight : block.textDark);
  }

  /** The ground of a block that has ended: faintly its folder's colour, as the app's, or else `divider`. */
  ended(path?: string): string {
    const block = path === undefined ? undefined : this.palettes.folders[path]?.block;
    const faint = this.tone === 'light' ? block?.faintLight : block?.faintDark;
    return faint === undefined ? this.divider : this.ink(faint);
  }

  get late(): string {
    return this.of('errorContainer');
  }

  get waiting(): string {
    return this.of('surfaceHighest');
  }

  get onWaiting(): string {
    return this.of('onSurfaceVariant');
  }

  /** Today's column of the time grid. */
  get todayColumn(): string {
    return alpha(this.of('primary'), 0.06);
  }

  get overdue(): string {
    return this.of('error');
  }

  get today(): string {
    return this.of('warn');
  }

  /** The circle of a task in the folder at `path`: its folder's colour, should tasks have them, or else the
   * primary. */
  mark(path: string): string {
    const mark = this.palettes.folders[path]?.mark;
    return mark === undefined ? this.of('primary') : this.ink(this.tone === 'light' ? mark.light : mark.dark);
  }

  /** The tick on the circle filled. */
  onMark(path: string): string {
    const on = this.palettes.folders[path]?.mark.on;
    return on === undefined ? this.of('onPrimary') : this.ink(on);
  }

  /** Whether tasks in the folders at `paths` are in their folders' colours, which then tell where they are:
   * each has one, but those in the top level, which have no folder to tell. */
  byFolder(paths: string[]): boolean {
    return Object.keys(this.palettes.folders).length > 0 && paths.every((p) => p === '/' || this.palettes.folders[p] !== undefined);
  }
}
