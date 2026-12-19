//! A plugin's theme (docs/design/plugins/theme.md): colours, fonts, a background and a few choices of
//! its look over one of NextTodo's own themes, what is written on its backgrounds readable.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;

use super::{ColorPreset, Localized, PackagePath, PlaceId, Theme};
use crate::tr;

/// A theme: the values of the theme variables, in light and dark, and its look, over one of NextTodo's own.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PluginTheme {
    pub id: PlaceId,
    pub name: Localized,
    pub base: Theme,
    pub light: BTreeMap<String, String>,
    pub dark: BTreeMap<String, String>,
    /// The pictures behind the page, in light and in dark: PNG, JPEG or WebP in the package. Since 1.2.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub images: Option<ThemeImages>,
    /// Its look, light and dark alike: the base's where not given. Since 1.2.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub style: Option<ThemeStyle>,
    /// Fonts in the package, which `font` and `title-font` name. Since 1.2: asking for it written empty too, which
    /// older versions refuse.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub fonts: Option<Vec<ThemeFont>>,
    /// What a task marked done sounds like, in the package: MP3 or WAV, played for 3 seconds at most.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub sound: Option<PackagePath>,
    /// The presets' colours, light and dark alike, in place of NextTodo's own: drawn as the user's own colours are,
    /// made readable where they are used. Since 1.3: asking for it written empty too, which older versions refuse.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub folders: Option<BTreeMap<ColorPreset, String>>,
    /// What ticking a task, what it unlocks and the next list emptied sound like, in the package, as `sound`, which
    /// `done` is in place of. Since 1.3.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub sounds: Option<ThemeSounds>,
    /// The pictures over what is said where a list has nothing in it, light and dark, as `images`. Since 1.3.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub empty: Option<ThemeImages>,
    /// The pictures above the pages' titles, light and dark, as `images`. Since 1.3.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub header: Option<ThemeImages>,
    /// NextTodo's icons by their public names, each an SVG in the package, drawn in the text's colour. Since 1.3.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub icons: Option<BTreeMap<IconName, PackagePath>>,
    /// Choices it leaves to the user, each going over its values once picked (`picked`). Since 1.3.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub options: Option<Vec<ThemeOption>>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct ThemeSounds {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub done: Option<PackagePath>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub unlock: Option<PackagePath>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub clear: Option<PackagePath>,
}

text_enum!(
    /// The icons a theme can draw its own of, by what they are in NextTodo (docs/design/plugins/theme.md):
    /// only added to, never renamed.
    IconName {
        Next = "next",
        Calendar = "calendar",
        Folder = "folder",
        Done = "done",
        Plugins = "plugins",
        Search = "search",
        Settings = "settings",
        Add = "add",
        More = "more",
        Filter = "filter",
        List = "list",
        Graph = "graph",
        Back = "back",
        Close = "close",
        Delete = "delete",
        Undo = "undo",
        Reminder = "reminder",
        Repeat = "repeat",
        Due = "due",
        Start = "start",
        From = "from",
        Tag = "tag",
        Attachment = "attachment",
        People = "people",
    }
);

/// A choice a theme leaves to the user (docs/design/plugins/theme.md): a switch, off at first, with what
/// turning it on changes; or one of its `choices`, the first at first.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct ThemeOption {
    pub id: PlaceId,
    pub name: Localized,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub on: Option<ThemeValues>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub choices: Option<Vec<ThemeChoice>>,
}

/// One of an option's choices, and what picking it changes.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct ThemeChoice {
    pub id: PlaceId,
    pub name: Localized,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub light: Option<BTreeMap<String, String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub dark: Option<BTreeMap<String, String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub style: Option<ThemeStyle>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub images: Option<ThemeImages>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub folders: Option<BTreeMap<ColorPreset, String>>,
}

/// What an option changes of a theme's values, written as the theme writes them.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct ThemeValues {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub light: Option<BTreeMap<String, String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub dark: Option<BTreeMap<String, String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub style: Option<ThemeStyle>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub images: Option<ThemeImages>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub folders: Option<BTreeMap<ColorPreset, String>>,
}

impl ThemeOption {
    /// The ways it can be, a switch's off and on: what each changes, and what `PluginTheme::picked` calls it.
    fn ways(&self) -> Vec<(Option<ThemeValues>, &str)> {
        match &self.choices {
            Some(choices) => choices.iter().map(|c| (Some(c.values()), c.id.as_str())).collect(),
            None => vec![(None, "off"), (self.on.clone(), "on")],
        }
    }
}

impl ThemeChoice {
    fn values(&self) -> ThemeValues {
        let ThemeChoice { light, dark, style, images, folders, .. } = self.clone();
        ThemeValues { light, dark, style, images, folders }
    }
}

/// `given` over `values`: objects key by key, anything else in its place.
fn over(values: &mut Value, given: Value) {
    match (values, given) {
        (Value::Object(values), Value::Object(given)) => {
            for (key, value) in given {
                over(values.entry(key).or_insert(Value::Null), value);
            }
        }
        (values, given) => *values = given,
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct ThemeImages {
    pub light: PackagePath,
    pub dark: PackagePath,
}

/// A theme's choices of the look, each the base's where not given.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct ThemeStyle {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub radius: Option<Radius>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub cards: Option<Cards>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub edge: Option<Edge>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub separators: Option<Separators>,
    /// Whose checkboxes, switches, markers of what is picked and motion, of NextTodo's own themes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub controls: Option<Theme>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub title: Option<TitleStyle>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub icons: Option<Icons>,
    /// The task rows. Since 1.3, as all below.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub rows: Option<RowsStyle>,
    /// The tasks' check boxes, over those of `controls`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub checkbox: Option<CheckboxStyle>,
    /// The tags and badges on tasks.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub badges: Option<Badges>,
    /// The text, its size as the system has it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub text: Option<TextStyle>,
    /// The phone's tab bar.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub bar: Option<BarStyle>,
    /// The sidebar and the details on a computer.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub panels: Option<Panels>,
    /// The main buttons: a dialog's OK, adding.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub buttons: Option<Buttons>,
    /// The fields.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub inputs: Option<Inputs>,
    /// The cards' shadow, with `edge` a shadow.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub shadow: Option<Shadow>,
    /// Today in the calendars, the month and the timeline.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub today: Option<Today>,
    /// The dependency graph.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub graph: Option<GraphStyle>,
    /// How dialogs, menus, markers and switches move, over those of `controls`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub motion: Option<MotionStyle>,
    /// What ticking a task does, over that of `controls`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub done: Option<DoneEffect>,
}

text_enum!(
    /// Today: a disc, a square, a line under it or a ring round it.
    Today { Circle = "circle", Square = "square", Underline = "underline", Outline = "outline" }
);

/// The dependency graph: its tasks' corners up to 20, its lines curved, straight or at right angles, 1 to 3 wide.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct GraphStyle {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub radius: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub edges: Option<GraphEdges>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub width: Option<u8>,
}

text_enum!(
    GraphEdges { Curved = "curved", Straight = "straight", Elbow = "elbow" }
);

/// How things move: as which of NextTodo's own themes moves them, and how fast, 50 to 150 percent.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct MotionStyle {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub look: Option<Theme>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub speed: Option<u8>,
}

text_enum!(
    /// What ticking a task does: nothing, the box bouncing, dots bursting round it, or its tick drawn in one stroke.
    DoneEffect { None = "none", Pop = "pop", Burst = "burst", Ink = "ink" }
);

/// The phone's tab bar: along the bottom or a capsule floating over it; and what marks the page it is on.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct BarStyle {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub look: Option<BarLook>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub marker: Option<BarMarker>,
}

text_enum!(
    BarLook { Solid = "solid", Floating = "floating" }
);

text_enum!(
    /// What marks the page the tab bar is on: a tinted pill under its icon, a short line under it, or its icon and
    /// name in the primary colour alone.
    BarMarker { Pill = "pill", Underline = "underline", Icon = "icon" }
);

text_enum!(
    /// The sidebar and the details against the window's edges, or two panes floating apart from them.
    Panels { Solid = "solid", Floating = "floating" }
);

text_enum!(
    Buttons { Filled = "filled", Tonal = "tonal", Outlined = "outlined" }
);

text_enum!(
    /// Fields filled, in a line round them, or over a line.
    Inputs { Filled = "filled", Outlined = "outlined", Underlined = "underlined" }
);

/// The cards' shadow in the text's colour: across -8 to 8, down 0 to 16, blurred 0 to 32, hard as in pixel art at 0,
/// and 0 to 40 percent strong.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Shadow {
    pub x: i8,
    pub y: u8,
    pub blur: u8,
    pub opacity: u8,
}

/// The task rows: one card with lines between them, or a small card each; how close they are; and how a task done
/// or given up looks.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct RowsStyle {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub look: Option<RowsLook>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub density: Option<Density>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub done: Option<DoneLook>,
}

text_enum!(
    RowsLook { List = "list", Cards = "cards" }
);

text_enum!(
    /// How close the task rows are: even compact ones take a finger, 44 high at least.
    Density { Compact = "compact", Standard = "standard", Relaxed = "relaxed" }
);

text_enum!(
    /// A task done or given up: its title struck through, faded, or both.
    DoneLook { Strike = "strike", Fade = "fade", Both = "both" }
);

/// The check boxes: their shape, their line 1 to 3 wide, and what marks one done.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct CheckboxStyle {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub shape: Option<CheckShape>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub stroke: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub mark: Option<CheckMark>,
}

text_enum!(
    CheckShape { Circle = "circle", Rounded = "rounded", Square = "square" }
);

text_enum!(
    /// What marks a box done: a tick, the box filled with a tick in it, or a dot in it.
    CheckMark { Check = "check", Fill = "fill", Dot = "dot" }
);

text_enum!(
    /// Tags and badges tinted in their colour, or with a line round them in it.
    Badges { Tonal = "tonal", Outlined = "outlined" }
);

/// The text: its weight, 400 or 500, and how far apart its lines are.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct TextStyle {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub weight: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub leading: Option<Leading>,
}

text_enum!(
    Leading { Standard = "standard", Relaxed = "relaxed" }
);

/// How round the corners are, in pixels: of the cards up to 28, of the controls up to 20, which is round at
/// the ends, and of the dialogs up to 32.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Radius {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub card: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub control: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub dialog: Option<u8>,
}

text_enum!(
    /// The groups of a list: cards inside the page's edges, or edge to edge.
    Cards { Inset = "inset", Flush = "flush" }
);

text_enum!(
    /// What is round a card: nothing, a fine line, or a line and a soft shadow.
    Edge { None = "none", Line = "line", Shadow = "shadow" }
);

text_enum!(
    /// Where the lines between rows start: under the text, or at the card's edge.
    Separators { Inset = "inset", Full = "full" }
);

text_enum!(
    /// How heavy the icons' lines are.
    Icons { Light = "light", Regular = "regular", Bold = "bold" }
);

/// The large titles: their weight, 400 to 900 in hundreds, and their tracking, -4 to 12 hundredths of their size.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct TitleStyle {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub weight: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub tracking: Option<i8>,
}

/// A font in the package: WOFF2, 4 MB at most, under the name `family`, of weight 100 to 900 in hundreds,
/// 400 if not given.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct ThemeFont {
    pub family: String,
    pub file: PackagePath,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub weight: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub style: Option<FontStyle>,
}

text_enum!(
    FontStyle { Normal = "normal", Italic = "italic" }
);

/// The most fonts a theme brings.
const MOST_FONTS: usize = 4;
const MOST_OPTIONS: usize = 8;
const MOST_CHOICES: usize = 8;
/// As many as checking each stays quick, and the user can still look through.
const MOST_COMBINATIONS: usize = 256;

/// The variables a theme gives values for, in groups it gives all or none of: the colours, for what is
/// written on each background to be told readable; the fonts; its own accent; the four corners of a
/// gradient behind the page; and since 1.3, those in place of what is worked out of the colours.
const GROUPS: [&[&str]; 11] = [
    COLOURS,
    &["font"],
    &["title-font"],
    &["accent"],
    &["background-1", "background-2", "background-3", "background-4"],
    PRIMARY,
    SELECTION,
    INVERSE,
    &["rail"],
    CHARTS,
    GRAPH,
];

const COLOURS: &[&str] = &[
    "surface",
    "surface-low",
    "surface-container",
    "surface-high",
    "group",
    "text",
    "text-variant",
    "outline",
    "outline-variant",
    "warn",
    "on-warn",
    "error",
    "error-container",
];

/// The backgrounds text is written on in any theme.
const BACKGROUNDS: [&str; 5] = ["surface", "surface-low", "surface-container", "surface-high", "group"];

/// The primary colour and its container, with what is written on them, in place of the accent's.
const PRIMARY: &[&str] = &["primary", "on-primary", "primary-container", "on-primary-container"];
/// What is selected: rows, the side bar's page, filters pressed.
const SELECTION: &[&str] = &["selection", "on-selection"];
/// The bar of tips at the bottom: its background, text and button.
const INVERSE: &[&str] = &["inverse-surface", "on-inverse-surface", "inverse-primary"];
/// The colours of data in charts.
const CHARTS: &[&str] = &["chart-1", "chart-2", "chart-3", "chart-4", "chart-5"];
/// The graph's nodes that can be done, are waiting and are done, and its edges.
const GRAPH: &[&str] = &["graph-ready", "graph-waiting", "graph-done", "graph-edge"];
/// The groups since 1.3, given with the colours they are told readable on.
const SINCE_1_3: [&[&str]; 6] = [PRIMARY, SELECTION, INVERSE, &["rail"], CHARTS, GRAPH];

/// What is written on what, and the contrast it needs as WCAG measures it: 4.5 for text, 3 for that
/// written less often on the inner backgrounds, for the colours of overdue and the like, for what is done,
/// in `outline`, and for data in charts. `primary` and its container are the accent's, the user's or the
/// theme's: the month's days are written on the container where something was done, so are the graph's
/// nodes that can be done on theirs, with their dates overdue and due today. What is selected keeps what is
/// written on it, as an inner background, done rows' titles too. `pages`, the backgrounds of the page besides
/// the surface, ask what it does; glass's `backdrop`, where `through`, only that the text, the titles written
/// between the cards, be read on it: nor does NextTodo's own glass keep the accent's 4.5 there. Where the
/// theme gives its own `primary` colours, the marks on the month's days are told apart from their container
/// too, and all on the busiest days from the primary colour seen through it, as any accent's are.
fn readable(pages: &'static [&'static str], through: bool, primary: bool) -> impl Iterator<Item = (&'static str, &'static str, f64)> {
    BACKGROUNDS
        .iter()
        .map(|on| (*on, matches!(*on, "surface" | "group")))
        .chain([("selection", false)])
        .chain(pages.iter().map(|on| (*on, true)))
        .flat_map(|(on, page)| {
            let mut pairs = vec![
                ("text", on, 4.5),
                ("text-variant", on, if page { 4.5 } else { 3.0 }),
                ("primary", on, 4.5),
                ("error", on, 3.0),
                ("warn", on, 3.0),
            ];
            if page || on == "selection" {
                pairs.push(("outline", on, 3.0));
            }
            pairs
        })
        .chain(BACKGROUNDS.iter().chain(pages).flat_map(|on| CHARTS.iter().map(move |chart| (*chart, *on, 3.0))))
        .chain(["surface"].iter().chain(pages).map(|on| ("graph-edge", *on, 3.0)))
        .chain([
            ("on-warn", "warn", 4.5),
            ("error", "error-container", 4.5),
            ("text", "primary-container", 4.5),
            ("text-variant", "primary-container", 3.0),
            ("on-primary", "primary", 4.5),
            ("on-primary-container", "primary-container", 4.5),
            ("on-selection", "selection", 4.5),
            ("on-inverse-surface", "inverse-surface", 4.5),
            ("inverse-primary", "inverse-surface", 4.5),
            ("on-primary-container", "graph-ready", 4.5),
            ("error", "graph-ready", 3.0),
            ("warn", "graph-ready", 3.0),
            ("text", "graph-waiting", 4.5),
            ("error", "graph-waiting", 3.0),
            ("warn", "graph-waiting", 3.0),
            ("outline", "graph-done", 3.0),
        ])
        .chain(
            primary
                .then(|| {
                    ["primary-container", BUSIEST].into_iter().flat_map(|on| {
                        [("primary", on, 3.0), ("error", on, 3.0), ("warn", on, 3.0)].into_iter().chain(
                            // Festivals and solar terms there in the colour written on the container.
                            (on == BUSIEST)
                                .then_some([("text", on, 4.5), ("text-variant", on, 3.0), ("on-primary-container", on, 3.0)])
                                .into_iter()
                                .flatten(),
                        )
                    })
                })
                .into_iter()
                .flatten(),
        )
        .chain(through.then_some([("text", BACKDROP, 4.5), ("text-variant", BACKDROP, 4.5)]).into_iter().flatten())
}

/// How light a tone is, CIE L*, as WCAG measures it.
fn tone(tone: f64) -> f64 {
    ((tone + 16.0) / 116.0).powi(3)
}

/// How light the accent's colours are, in light and in dark: every accent's primary is Material's tone 40
/// and 80, its container 90 and 30, what is written on it 10 and 90 (apps/web/src/domain/accent.ts).
fn accent(dark: bool) -> [(&'static str, f64); 3] {
    if dark {
        [("primary", tone(80.0)), ("primary-container", tone(30.0)), ("on-primary-container", tone(90.0))]
    } else {
        [("primary", tone(40.0)), ("primary-container", tone(90.0)), ("on-primary-container", tone(10.0))]
    }
}

/// What glass shows behind its cards where the theme gives no background of its own: the accent's
/// gradient, as dark as it gets in light and as light as it gets in dark (`backdrop` in
/// apps/web/src/domain/accent.ts).
const BACKDROP: &str = "backdrop";
/// The month's busiest days: the container under the primary colour, as see-through as
/// apps/web/src/styles/dates.css lays it on, in light and in dark.
const BUSIEST: &str = "busiest";
fn busiest(primary: [u8; 3], container: [u8; 3], dark: bool) -> f64 {
    let a = if dark { 0.14 } else { 0.24 };
    luminance(std::array::from_fn(|i| (f64::from(primary[i]) * a + f64::from(container[i]) * (1.0 - a)).round() as u8))
}
fn backdrop(dark: bool) -> f64 {
    tone(if dark { 32.0 } else { 84.0 })
}

impl PluginTheme {
    /// Whether it uses what came in API 1.2.
    pub(super) fn since_1_2(&self) -> bool {
        let added = |name: &String| matches!(name.as_str(), "title-font" | "accent") || name.starts_with("background-");
        self.base == Theme::Glass
            || self.images.is_some()
            || self.style.is_some()
            || self.fonts.is_some()
            || self.sound.is_some()
            || self.light.keys().any(added)
    }

    /// Whether it uses what came in API 1.3.
    pub(super) fn since_1_3(&self) -> bool {
        self.folders.is_some()
            || self.options.is_some()
            || self.sounds.is_some()
            || self.empty.is_some()
            || self.header.is_some()
            || self.icons.is_some()
            || self.style.as_ref().is_some_and(ThemeStyle::since_1_3)
            || self.light.keys().any(|name| SINCE_1_3.iter().any(|g| g.contains(&name.as_str())))
    }

    /// Whether it needs 1.4: an icon for the start of a span.
    pub(super) fn since_1_4(&self) -> bool {
        self.icons.as_ref().is_some_and(|icons| icons.contains_key(&IconName::From))
    }

    /// Every file it names, for the package to have.
    pub fn files(&self) -> impl Iterator<Item = &PackagePath> {
        self.backgrounds()
            .chain([&self.empty, &self.header].into_iter().flatten())
            .flat_map(|i| [&i.light, &i.dark])
            .chain(self.fonts.iter().flatten().map(|f| &f.file))
            .chain(self.sound_files())
            .chain(self.icons.iter().flat_map(BTreeMap::values))
    }

    /// The pictures behind the page it gives, its own and its options'.
    pub fn backgrounds(&self) -> impl Iterator<Item = &ThemeImages> {
        let options = self.options.iter().flatten();
        let given = options.flat_map(|o| o.on.iter().flat_map(|v| &v.images).chain(o.choices.iter().flatten().flat_map(|c| &c.images)));
        self.images.iter().chain(given)
    }

    /// As the user sees it with its options picked as `picks` has them: an option's ID to the ID of the choice
    /// picked, or to `on` for a switch on; the first choice, or off, for those not in it. What is picked goes over
    /// its values, objects key by key (docs/design/plugins/theme.md).
    pub fn picked(&self, picks: &BTreeMap<String, String>) -> PluginTheme {
        let mut theme = serde_json::to_value(self).expect("a theme is JSON");
        for o in self.options.iter().flatten() {
            let ways = o.ways();
            let pick = picks.get(o.id.as_str());
            let (given, _) = ways.iter().find(|(_, id)| Some(*id) == pick.map(String::as_str)).unwrap_or(&ways[0]);
            if let Some(given) = given {
                over(&mut theme, serde_json::to_value(given).expect("values are JSON"));
            }
        }
        serde_json::from_value(theme).expect("values over a theme's of the same kinds make a theme")
    }

    /// The sounds it gives, ticking's first.
    pub fn sound_files(&self) -> impl Iterator<Item = &PackagePath> {
        let given = self.sounds.as_ref();
        self.sound.iter().chain(given.into_iter().flat_map(|s| [&s.done, &s.unlock, &s.clear]).flatten())
    }

    /// Checks it, and that its options make at most `MOST_COMBINATIONS`: `check_combinations` checks each.
    pub(super) fn check(&self) -> Result<(), String> {
        self.check_values()?;
        let Some(options) = &self.options else { return Ok(()) };
        let theme = self.id.as_str();
        if options.len() > MOST_OPTIONS {
            return Err(tr!("主题 {{theme}} 最多给 {{count}} 个选项", count = MOST_OPTIONS, theme = theme));
        }
        for (n, o) in options.iter().enumerate() {
            let option = o.id.as_str();
            if options[..n].iter().any(|before| before.id == o.id) {
                return Err(tr!("主题 {{theme}} 的选项 {{option}} 重复了", theme = theme, option = option));
            }
            match (&o.on, &o.choices) {
                (Some(_), None) => {}
                (None, Some(choices)) if (2..=MOST_CHOICES).contains(&choices.len()) => {
                    if let Some((_, c)) = choices.iter().enumerate().find(|(k, c)| choices[..*k].iter().any(|before| before.id == c.id)) {
                        return Err(tr!(
                            "主题 {{theme}} 的选项 {{option}} 的 {{choice}} 重复了",
                            theme = theme,
                            option = option,
                            choice = c.id.as_str()
                        ));
                    }
                }
                (None, Some(_)) => {
                    return Err(tr!(
                        "主题 {{theme}} 的选项 {{option}} 应有 2 到 {{most}} 个 choices",
                        theme = theme,
                        option = option,
                        most = MOST_CHOICES
                    ));
                }
                _ => return Err(tr!("主题 {{theme}} 的选项 {{option}} 须给 on 和 choices 中的一个", theme = theme, option = option)),
            }
        }
        // A switch off or on; counted without what each way changes, as this runs each time a theme is read.
        let count: usize = options.iter().map(|o| o.choices.as_ref().map_or(2, Vec::len)).product();
        if count > MOST_COMBINATIONS {
            return Err(tr!(
                "主题 {{theme}} 的选项合起来有 {{count}} 种组合，最多 {{most}} 种",
                count = count,
                theme = theme,
                most = MOST_COMBINATIONS
            ));
        }
        Ok(())
    }

    /// Checks it with each combination of its options' choices as `check` checks it. Where packages are checked,
    /// not each time a theme is read: 256 of them take milliseconds.
    pub fn check_combinations(&self) -> Result<(), String> {
        let Some(options) = &self.options else { return Ok(()) };
        let theme = self.id.as_str();
        let ways: Vec<_> = options.iter().map(ThemeOption::ways).collect();
        for n in 0..ways.iter().map(Vec::len).product() {
            let mut rest = n;
            let picked: Vec<(&str, &str)> = options
                .iter()
                .zip(&ways)
                .map(|(o, ways)| {
                    let way = ways[rest % ways.len()].1;
                    rest /= ways.len();
                    (o.id.as_str(), way)
                })
                .collect();
            let picks = picked.iter().map(|(o, way)| ((*o).to_owned(), (*way).to_owned())).collect();
            self.picked(&picks).check_values().map_err(|why| {
                let picked: Vec<_> = picked.iter().map(|(o, way)| format!("{o}: {way}")).collect();
                tr!("主题 {{theme}} 的选项为 {{picked}} 时：{{why}}", theme = theme, picked = picked.join(", "), why = why)
            })?;
        }
        Ok(())
    }

    fn check_values(&self) -> Result<(), String> {
        let theme = self.id.as_str();
        if self.sound.is_some() && self.sounds.as_ref().is_some_and(|s| s.done.is_some()) {
            return Err(tr!("主题 {{theme}} 的 sound 和 sounds.done 只能给一个", theme = theme));
        }
        if !self.light.keys().eq(self.dark.keys()) {
            return Err(tr!("主题 {{theme}} 的浅色和深色须设置相同的变量", theme = theme));
        }
        for name in self.light.keys() {
            let Some(group) = GROUPS.iter().find(|g| g.contains(&name.as_str())) else {
                return Err(tr!("主题 {{theme}} 的 {{name}} 不是主题可设置的变量", theme = theme, name = name));
            };
            if let Some(missing) = group.iter().find(|n| !self.light.contains_key(**n)) {
                return Err(tr!("主题 {{theme}} 设置了 {{name}}，须同时设置 {{missing}}", theme = theme, name = name, missing = missing));
            }
        }
        let gradient = self.light.contains_key("background-1");
        if gradient && !self.light.contains_key("surface") {
            return Err(tr!("主题 {{theme}} 设置了渐变背景，须同时设置颜色：文字要在背景上看得清", theme = theme));
        }
        // All but the rail, which nothing is written on.
        let worked_out = self.light.keys().find(|name| *name != "rail" && SINCE_1_3.iter().any(|g| g.contains(&name.as_str())));
        if let Some(name) = worked_out.filter(|_| !self.light.contains_key("surface")) {
            return Err(tr!(
                "主题 {{theme}} 设置了 {{name}}，须同时设置颜色：要看得出它和底色、文字放在一起看不看得清",
                theme = theme,
                name = name
            ));
        }
        if self.light.contains_key("accent") && self.light.contains_key("primary") {
            return Err(tr!("主题 {{theme}} 的 accent 和 primary 只能设置一种", theme = theme));
        }
        if gradient && self.images.is_some() {
            return Err(tr!("主题 {{theme}} 的渐变背景和背景图只能设置一种", theme = theme));
        }
        if let Some((preset, _)) = self.folders.iter().flatten().find(|(_, value)| color(value).is_none()) {
            return Err(tr!("主题 {{theme}} 的 folders.{{name}} 应为 #RRGGBB 这样的颜色", theme = theme, name = preset.as_str()));
        }
        if let Some(style) = &self.style {
            style.check(theme, self.base)?;
        }
        let fonts = self.fonts.as_deref().unwrap_or_default();
        if fonts.len() > MOST_FONTS {
            return Err(tr!("主题 {{theme}} 最多带 {{count}} 个字体文件", count = MOST_FONTS, theme = theme));
        }
        for f in fonts {
            if !font(&f.family) || f.family.contains(',') {
                return Err(tr!("主题 {{theme}} 的字体名 {{family}} 应为一个字体名", theme = theme, family = f.family));
            }
            if f.weight.is_some_and(|w| !hundreds(w, 100)) {
                return Err(tr!("主题 {{theme}} 的字体 {{family}} 的 weight 应为 100 到 900 的整百", theme = theme, family = f.family));
            }
        }
        let pages: &[&str] = if gradient { &["background-1", "background-2", "background-3", "background-4"] } else { &[] };
        // Glass's cards and bars let what is behind them through, the accent's gradient where the theme gives
        // no background.
        let through = self.base == Theme::Glass && !gradient && self.images.is_none();
        for (values, dark) in [(&self.light, false), (&self.dark, true)] {
            let mut lightness = BTreeMap::from(accent(dark));
            lightness.insert(BACKDROP, backdrop(dark));
            for (name, value) in values {
                if matches!(name.as_str(), "font" | "title-font") {
                    if !font(value) {
                        return Err(tr!("主题 {{theme}} 的 {{name}} 应为以逗号分隔的 1 到 5 个字体名", theme = theme, name = name));
                    }
                    continue;
                }
                let Some(rgb) = color(value) else {
                    return Err(tr!("主题 {{theme}} 的 {{name}} 应为 #RRGGBB 这样的颜色", theme = theme, name = name));
                };
                // Its primary and container are as light as any accent's.
                if name != "accent" {
                    lightness.insert(name.as_str(), luminance(rgb));
                }
            }
            if !values.contains_key("surface") {
                continue;
            }
            let primary = values.contains_key("primary");
            if primary {
                let [p, c] = ["primary", "primary-container"].map(|n| color(&values[n]).expect("checked"));
                lightness.insert(BUSIEST, busiest(p, c, dark));
            }
            for (text, background, needs) in readable(pages, through, primary) {
                let (Some(&a), Some(&b)) = (lightness.get(text), lightness.get(background)) else { continue };
                let ratio = (a.max(b) + 0.05) / (a.min(b) + 0.05);
                if ratio < needs {
                    // Down, for 4.499 not to read as enough.
                    let ratio = format!("{:.2}", (ratio * 100.0).floor() / 100.0);
                    return Err(match (background, dark) {
                        (BUSIEST, true) => tr!(
                            "主题 {{theme}} 的深色中 {{text}} 在月历里完成最多的日子上的对比度仅为 {{ratio}}，须至少为 {{needs}}",
                            theme = theme,
                            text = text,
                            ratio = ratio,
                            needs = needs
                        ),
                        (BUSIEST, false) => tr!(
                            "主题 {{theme}} 的浅色中 {{text}} 在月历里完成最多的日子上的对比度仅为 {{ratio}}，须至少为 {{needs}}",
                            theme = theme,
                            text = text,
                            ratio = ratio,
                            needs = needs
                        ),
                        (BACKDROP, true) => tr!(
                            "主题 {{theme}} 的深色中 {{text}} 在主题色生成的渐变背景上的对比度仅为 {{ratio}}，须至少为 {{needs}}",
                            theme = theme,
                            text = text,
                            ratio = ratio,
                            needs = needs
                        ),
                        (BACKDROP, false) => tr!(
                            "主题 {{theme}} 的浅色中 {{text}} 在主题色生成的渐变背景上的对比度仅为 {{ratio}}，须至少为 {{needs}}",
                            theme = theme,
                            text = text,
                            ratio = ratio,
                            needs = needs
                        ),
                        (_, true) => tr!(
                            "主题 {{theme}} 的深色中 {{text}} 和 {{background}} 的对比度仅为 {{ratio}}，须至少为 {{needs}}",
                            theme = theme,
                            text = text,
                            background = background,
                            ratio = ratio,
                            needs = needs
                        ),
                        (_, false) => tr!(
                            "主题 {{theme}} 的浅色中 {{text}} 和 {{background}} 的对比度仅为 {{ratio}}，须至少为 {{needs}}",
                            theme = theme,
                            text = text,
                            background = background,
                            ratio = ratio,
                            needs = needs
                        ),
                    });
                }
            }
        }
        Ok(())
    }
}

impl ThemeStyle {
    fn since_1_3(&self) -> bool {
        self.rows.is_some()
            || self.checkbox.is_some()
            || self.badges.is_some()
            || self.text.is_some()
            || self.bar.is_some()
            || self.panels.is_some()
            || self.buttons.is_some()
            || self.inputs.is_some()
            || self.shadow.is_some()
            || self.today.is_some()
            || self.graph.is_some()
            || self.motion.is_some()
            || self.done.is_some()
    }

    fn check(&self, theme: &str, base: Theme) -> Result<(), String> {
        if let Some(r) = &self.radius {
            for (name, value, most) in [("card", r.card, 28), ("control", r.control, 20), ("dialog", r.dialog, 32)] {
                if value.is_some_and(|v| v > most) {
                    return Err(tr!("主题 {{theme}} 的 radius.{{name}} 应为 0 到 {{most}}", theme = theme, name = name, most = most));
                }
            }
        }
        if self.edge.is_some() && base == Theme::Glass {
            return Err(tr!("主题 {{theme}} 基于玻璃，卡片是玻璃，不能设置 edge", theme = theme));
        }
        if let Some(t) = &self.title {
            if t.weight.is_some_and(|w| !hundreds(w, 400)) {
                return Err(tr!("主题 {{theme}} 的 title.weight 应为 400 到 900 的整百", theme = theme));
            }
            if t.tracking.is_some_and(|t| !(-4..=12).contains(&t)) {
                return Err(tr!("主题 {{theme}} 的 title.tracking 应为 -4 到 12", theme = theme));
            }
        }
        if self.checkbox.as_ref().and_then(|c| c.stroke).is_some_and(|s| !(1..=3).contains(&s)) {
            return Err(tr!("主题 {{theme}} 的 checkbox.stroke 应为 1 到 3", theme = theme));
        }
        if self.text.as_ref().and_then(|t| t.weight).is_some_and(|w| w != 400 && w != 500) {
            return Err(tr!("主题 {{theme}} 的 text.weight 应为 400 或 500", theme = theme));
        }
        if let Some(g) = &self.graph {
            if g.radius.is_some_and(|r| r > 20) {
                return Err(tr!("主题 {{theme}} 的 graph.radius 应为 0 到 20", theme = theme));
            }
            if g.width.is_some_and(|w| !(1..=3).contains(&w)) {
                return Err(tr!("主题 {{theme}} 的 graph.width 应为 1 到 3", theme = theme));
            }
        }
        if self.motion.as_ref().and_then(|m| m.speed).is_some_and(|s| !(50..=150).contains(&s)) {
            return Err(tr!("主题 {{theme}} 的 motion.speed 应为 50 到 150", theme = theme));
        }
        if let Some(s) = &self.shadow {
            if self.edge != Some(Edge::Shadow) {
                return Err(tr!("主题 {{theme}} 给了 shadow，edge 应为 shadow", theme = theme));
            }
            for (name, value, least, most) in [
                ("x", i16::from(s.x), -8, 8),
                ("y", s.y.into(), 0, 16),
                ("blur", s.blur.into(), 0, 32),
                ("opacity", s.opacity.into(), 0, 40),
            ] {
                if !(least..=most).contains(&value) {
                    return Err(tr!(
                        "主题 {{theme}} 的 shadow.{{name}} 应为 {{least}} 到 {{most}}",
                        theme = theme,
                        name = name,
                        least = least,
                        most = most
                    ));
                }
            }
        }
        Ok(())
    }
}

/// Whether `w` is a weight from `least` to 900, in hundreds.
fn hundreds(w: u16, least: u16) -> bool {
    (least..=900).contains(&w) && w.is_multiple_of(100)
}

/// Whether `value` names 1 to 5 fonts, apart by commas: names only, which NextTodo puts before its own.
fn font(value: &str) -> bool {
    let names: Vec<&str> = value.split(',').map(str::trim).collect();
    names.len() <= 5
        && names
            .iter()
            .all(|n| (1..=64).contains(&n.chars().count()) && n.chars().all(|c| c.is_alphanumeric() || matches!(c, ' ' | '-' | '_' | '.')))
}

/// The red, green and blue of `#RRGGBB` or `#RGB`.
fn color(value: &str) -> Option<[u8; 3]> {
    let hex = value.strip_prefix('#').filter(|h| h.bytes().all(|b| b.is_ascii_hexdigit()))?;
    let hex: String = match hex.len() {
        3 => hex.chars().flat_map(|c| [c, c]).collect(),
        6 => hex.to_owned(),
        _ => return None,
    };
    let [_, r, g, b] = u32::from_str_radix(&hex, 16).ok()?.to_be_bytes();
    Some([r, g, b])
}

/// How light `rgb` is, as WCAG measures it for contrast.
fn luminance(rgb: [u8; 3]) -> f64 {
    let [r, g, b] = rgb.map(|c| {
        let c = f64::from(c) / 255.0;
        if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) }
    });
    0.2126 * r + 0.7152 * g + 0.0722 * b
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    use serde_json::{Value, json};

    use super::*;

    /// Greens over plain, in Kaiti.
    fn forest() -> Value {
        json!({ "id": "forest", "name": { "zh": "森林" }, "base": "plain",
            "light": {
                "surface": "#F3F8F4", "surface-low": "#EDF3EE", "surface-container": "#E7EEE9", "surface-high": "#E1E9E3",
                "group": "#FFFFFF", "text": "#14201A", "text-variant": "#3F4F46", "outline": "#6F8578", "outline-variant": "#C3D1C8",
                "warn": "#8A5100", "on-warn": "#FFFFFF", "error": "#B3261E", "error-container": "#FFDAD6", "font": "LXGW WenKai, Kaiti SC"
            },
            "dark": {
                "surface": "#14201A", "surface-low": "#18261F", "surface-container": "#1E2E25", "surface-high": "#24362C",
                "group": "#1A2A21", "text": "#E4EFE8", "text-variant": "#A9BDB0", "outline": "#6F8578", "outline-variant": "#2E4237",
                "warn": "#FFB870", "on-warn": "#4A2800", "error": "#FFB4AB", "error-container": "#93000A", "font": "LXGW WenKai, Kaiti SC"
            }
        })
    }

    fn checked(t: Value) -> Result<(), String> {
        serde_json::from_value::<PluginTheme>(t).unwrap().check()
    }

    #[test]
    fn takes_colours_and_fonts_readable_in_light_and_dark() {
        assert_eq!(checked(forest()), Ok(()));
        let mut short = forest();
        short["light"]["text"] = json!("#123");
        assert_eq!(checked(short), Ok(()));
        let mut font = forest();
        for scheme in ["light", "dark"] {
            font[scheme].as_object_mut().unwrap().retain(|name, _| name == "font");
        }
        assert_eq!(checked(font), Ok(()));
    }

    #[test]
    fn turns_down_what_it_cannot_tell_readable() {
        let with = |scheme: &str, values: Value| {
            let mut t = forest();
            for (name, value) in values.as_object().unwrap() {
                t[scheme][name] = value.clone();
            }
            checked(t).unwrap_err()
        };
        assert_eq!(
            with("dark", json!({ "text-variant": "#4A5E52" })),
            "主题 forest 的深色中 text-variant 和 surface 的对比度仅为 2.40，须至少为 4.5"
        );
        // Secondary text on a background it is put on, though not the page's.
        let grey = json!({ "text": "#000000", "surface": "#FFFFFF", "surface-low": "#FFFFFF", "surface-container": "#767676", "surface-high": "#767676", "text-variant": "#767676" });
        assert_eq!(with("light", grey), "主题 forest 的浅色中 text-variant 和 surface-container 的对比度仅为 1.00，须至少为 3");
        // Overdue in the error colour, on the page.
        assert_eq!(
            with("light", json!({ "error": "#FFFFFF", "error-container": "#000000" })),
            "主题 forest 的浅色中 error 和 surface 的对比度仅为 1.07，须至少为 3"
        );
        // What is done, written in outline.
        assert_eq!(with("light", json!({ "outline": "#FFFFFF" })), "主题 forest 的浅色中 outline 和 surface 的对比度仅为 1.07，须至少为 3");
        // The month's days, on the accent's container where something was done.
        let black = json!({ "surface": "#000000", "surface-low": "#000000", "surface-container": "#000000", "surface-high": "#000000", "group": "#000000", "text": "#767676", "text-variant": "#767676" });
        assert_eq!(with("dark", black), "主题 forest 的深色中 text 和 primary-container 的对比度仅为 2.05，须至少为 4.5");
        // The accent, made for light backgrounds in light.
        assert_eq!(with("light", forest()["dark"].clone()), "主题 forest 的浅色中 primary 和 surface 的对比度仅为 2.59，须至少为 4.5");
        assert_eq!(with("light", json!({ "radius": "4px" })), "主题 forest 的浅色和深色须设置相同的变量");
        assert_eq!(with("light", json!({ "text": "white" })), "主题 forest 的 text 应为 #RRGGBB 这样的颜色");
        assert_eq!(with("light", json!({ "text": "#+EFE8E" })), "主题 forest 的 text 应为 #RRGGBB 这样的颜色");
        assert_eq!(with("light", json!({ "font": "\"Comic Sans\", serif" })), "主题 forest 的 font 应为以逗号分隔的 1 到 5 个字体名");
        let mut without = forest();
        let mut radius = forest();
        for scheme in ["light", "dark"] {
            without[scheme].as_object_mut().unwrap().remove("group");
            radius[scheme]["radius"] = json!("4px");
        }
        assert_eq!(checked(without).unwrap_err(), "主题 forest 设置了 error，须同时设置 group");
        assert_eq!(checked(radius).unwrap_err(), "主题 forest 的 radius 不是主题可设置的变量");
    }

    #[test]
    fn takes_an_accent_a_background_fonts_and_choices_of_the_look() {
        let mut t = forest();
        for scheme in ["light", "dark"] {
            t[scheme]["accent"] = json!("#2E7D5B");
            t[scheme]["title-font"] = json!("Forest Display");
        }
        t["style"] = json!({ "radius": { "card": 28, "dialog": 0 }, "cards": "flush", "edge": "shadow", "separators": "full",
            "controls": "paper", "title": { "weight": 900, "tracking": -4 }, "icons": "light" });
        t["fonts"] = json!([{ "family": "Forest Display", "file": "fonts/display.woff2", "weight": 700 }, { "family": "Forest Display", "file": "fonts/italic.woff2", "style": "italic" }]);
        t["images"] = json!({ "light": "leaves.jpg", "dark": "night.webp" });
        assert_eq!(checked(t.clone()), Ok(()));
        let t: PluginTheme = serde_json::from_value(t).unwrap();
        let files: Vec<&str> = t.files().map(PackagePath::as_str).collect();
        assert_eq!(files, ["leaves.jpg", "night.webp", "fonts/display.woff2", "fonts/italic.woff2"]);
    }

    /// Forest's own of what is worked out of its colours, since 1.3, readable in light and dark.
    fn worked_out() -> Value {
        json!({
            "light": {
                "primary": "#2E6B4F", "on-primary": "#FFFFFF", "primary-container": "#B4EFD0", "on-primary-container": "#002113",
                "selection": "#D7E8DC", "on-selection": "#10241A",
                "inverse-surface": "#2C3630", "on-inverse-surface": "#EAF2EC", "inverse-primary": "#99D5B5", "rail": "#C3D1C8",
                "chart-1": "#2563EB", "chart-2": "#C2410C", "chart-3": "#15803D", "chart-4": "#7E22CE", "chart-5": "#BE185D",
                "graph-ready": "#B4EFD0", "graph-waiting": "#FFFFFF", "graph-done": "#E7EEE9", "graph-edge": "#6F8578"
            },
            "dark": {
                "primary": "#8FD5B0", "on-primary": "#003822", "primary-container": "#1F5139", "on-primary-container": "#B4EFD0",
                "selection": "#223A2D", "on-selection": "#E4EFE8",
                "inverse-surface": "#E4EFE8", "on-inverse-surface": "#2C3630", "inverse-primary": "#2E6B4F", "rail": "#2E4237",
                "chart-1": "#60A5FA", "chart-2": "#FB923C", "chart-3": "#4ADE80", "chart-4": "#C084FC", "chart-5": "#F472B6",
                "graph-ready": "#1F5139", "graph-waiting": "#1A2A21", "graph-done": "#1E2E25", "graph-edge": "#6F8578"
            }
        })
    }

    /// Forest with `values` given too, in light and dark.
    fn forest_with(values: &Value) -> Value {
        let mut t = forest();
        for scheme in ["light", "dark"] {
            for (name, value) in values[scheme].as_object().unwrap() {
                t[scheme][name] = value.clone();
            }
        }
        t
    }

    #[test]
    fn takes_the_components_looks_since_1_3() {
        let since = |style: Value| {
            let mut t = forest();
            t["style"] = style;
            assert_eq!(checked(t.clone()), Ok(()));
            serde_json::from_value::<PluginTheme>(t).unwrap().since_1_3()
        };
        assert!(!since(json!({ "cards": "inset" })));
        assert!(since(json!({ "rows": { "look": "cards", "density": "compact", "done": "fade" } })));
        assert!(since(json!({ "checkbox": { "shape": "square", "stroke": 3, "mark": "dot" } })));
        assert!(since(json!({ "badges": "outlined" })));
        assert!(since(json!({ "text": {} })));
        assert!(since(json!({ "bar": { "look": "floating", "marker": "underline" } })));
        assert!(since(json!({ "panels": "floating", "buttons": "tonal", "inputs": "underlined" })));
        assert!(since(json!({ "edge": "shadow", "shadow": { "x": 4, "y": 4, "blur": 0, "opacity": 40 } })));
        assert!(since(json!({ "today": "underline" })));
        assert!(since(json!({ "graph": { "radius": 20, "edges": "elbow", "width": 3 } })));
        assert!(since(json!({ "motion": { "look": "paper", "speed": 50 }, "done": "burst" })));
    }

    #[test]
    fn takes_icons_pictures_and_sounds_since_1_3_each_file_once() {
        let mut t = forest();
        t["sound"] = json!("tick.mp3");
        t["sounds"] = json!({ "unlock": "up.mp3", "clear": "tick.mp3" });
        t["empty"] = json!({ "light": "e.png", "dark": "e.png" });
        t["header"] = json!({ "light": "h.webp", "dark": "h-dark.webp" });
        t["icons"] = json!({ "add": "plus.svg", "back": "back.svg" });
        assert_eq!(checked(t.clone()), Ok(()));
        let theme = serde_json::from_value::<PluginTheme>(t.clone()).unwrap();
        assert!(theme.since_1_3() && !theme.since_1_4());
        let sounds: Vec<_> = theme.sound_files().map(PackagePath::as_str).collect();
        assert_eq!(sounds, ["tick.mp3", "up.mp3", "tick.mp3"]);
        let files: BTreeSet<_> = theme.files().map(PackagePath::as_str).collect();
        assert_eq!(files, BTreeSet::from(["back.svg", "e.png", "h-dark.webp", "h.webp", "plus.svg", "tick.mp3", "up.mp3"]));
        t["sounds"]["done"] = json!("done.mp3");
        assert_eq!(checked(t.clone()), Err("主题 forest 的 sound 和 sounds.done 只能给一个".into()));
        t["icons"] = json!({ "from": "play.svg" });
        assert!(serde_json::from_value::<PluginTheme>(t.clone()).unwrap().since_1_4());
        t["icons"] = json!({ "home": "home.svg" });
        assert!(serde_json::from_value::<PluginTheme>(t).is_err());
    }

    #[test]
    fn checks_it_with_each_combination_of_its_options_since_1_3() {
        let mut t = forest();
        t["options"] = json!([
            { "id": "compact", "name": { "zh": "紧凑" }, "on": { "style": { "rows": { "density": "compact" } } } },
            { "id": "paper", "name": { "zh": "纸色" }, "choices": [
                { "id": "white", "name": { "zh": "白" } },
                { "id": "cream", "name": { "zh": "米黄" }, "light": { "surface": "#FBF6EA" } }
            ] }
        ]);
        let combinations = |t: &Value| serde_json::from_value::<PluginTheme>(t.clone()).unwrap().check_combinations();
        assert_eq!(checked(t.clone()), Ok(()));
        assert_eq!(combinations(&t), Ok(()));
        assert!(serde_json::from_value::<PluginTheme>(t.clone()).unwrap().since_1_3());
        t["options"][1]["choices"][1]["light"]["surface"] = json!("#000000");
        assert_eq!(checked(t.clone()), Ok(()));
        assert!(combinations(&t).unwrap_err().starts_with("主题 forest 的选项为 compact: off, paper: cream 时："));
        let mut t = forest();
        let switch = |n: usize| json!({ "id": format!("s{n}"), "name": { "zh": "开关" }, "on": {} });
        let choices = |n: usize| json!({ "id": format!("c{n}"), "name": { "zh": "几选一" }, "choices": (0..8).map(|k| json!({ "id": format!("k{k}"), "name": { "zh": "项" } })).collect::<Vec<_>>() });
        t["options"] = json!((0..8).map(switch).collect::<Vec<_>>());
        assert_eq!(checked(t.clone()), Ok(()));
        t["options"] = json!((0..9).map(switch).collect::<Vec<_>>());
        assert_eq!(checked(t.clone()), Err("主题 forest 最多给 8 个选项".into()));
        t["options"] = json!([choices(0), choices(1), switch(2), switch(3)]);
        assert_eq!(checked(t.clone()), Ok(()));
        t["options"] = json!([choices(0), choices(1), choices(2)]);
        assert_eq!(checked(t.clone()), Err("主题 forest 的选项合起来有 512 种组合，最多 256 种".into()));
        t["options"] = json!([{ "id": "both", "name": { "zh": "都给" }, "on": {}, "choices": [] }]);
        assert_eq!(checked(t.clone()), Err("主题 forest 的选项 both 须给 on 和 choices 中的一个".into()));
        t["options"] = json!([{ "id": "one", "name": { "zh": "一项" }, "choices": [{ "id": "a", "name": { "zh": "甲" } }] }]);
        assert_eq!(checked(t.clone()), Err("主题 forest 的选项 one 应有 2 到 8 个 choices".into()));
        t["options"] = json!([switch(0), switch(0)]);
        assert_eq!(checked(t), Err("主题 forest 的选项 s0 重复了".into()));
    }

    #[test]
    fn takes_presets_colours_since_1_3() {
        let mut t = forest();
        t["folders"] = json!({ "red": "#C0392B", "gray": "#999" });
        assert_eq!(checked(t.clone()), Ok(()));
        assert!(serde_json::from_value::<PluginTheme>(t.clone()).unwrap().since_1_3());
        t["folders"]["blue"] = json!("blue");
        assert_eq!(checked(t.clone()), Err("主题 forest 的 folders.blue 应为 #RRGGBB 这样的颜色".into()));
        t["folders"] = json!({ "magenta": "#FF00FF" });
        assert!(serde_json::from_value::<PluginTheme>(t).is_err());
    }

    #[test]
    fn takes_its_own_of_what_is_worked_out_where_readable() {
        assert_eq!(checked(forest_with(&worked_out())), Ok(()));
        let since = |t: Value| serde_json::from_value::<PluginTheme>(t).unwrap().since_1_3();
        assert!(since(forest_with(&worked_out())) && !since(forest()));
        let changed = |scheme: &str, name: &str, value: &str| {
            let mut values = worked_out();
            values[scheme][name] = json!(value);
            checked(forest_with(&values)).unwrap_err()
        };
        // What is selected keeps what is written on it.
        assert_eq!(
            changed("light", "selection", "#7F8F85"),
            "主题 forest 的浅色中 text-variant 和 selection 的对比度仅为 2.55，须至少为 3"
        );
        assert_eq!(
            changed("light", "on-selection", "#B0C0B5"),
            "主题 forest 的浅色中 on-selection 和 selection 的对比度仅为 1.48，须至少为 4.5"
        );
        assert_eq!(changed("dark", "chart-3", "#1E3A2A"), "主题 forest 的深色中 chart-3 和 surface 的对比度仅为 1.35，须至少为 3");
        assert_eq!(changed("light", "graph-edge", "#D0D8D2"), "主题 forest 的浅色中 graph-edge 和 surface 的对比度仅为 1.35，须至少为 3");
        assert_eq!(
            changed("light", "inverse-primary", "#3A4A40"),
            "主题 forest 的浅色中 inverse-primary 和 inverse-surface 的对比度仅为 1.33，须至少为 4.5"
        );
        // Done rows keep their titles when selected.
        assert_eq!(changed("light", "selection", "#CFE0D4"), "主题 forest 的浅色中 outline 和 selection 的对比度仅为 2.87，须至少为 3");
        // The nodes that can be done are written on as the primary's container is, dates overdue too.
        assert_eq!(
            changed("dark", "graph-ready", "#9FCFB5"),
            "主题 forest 的深色中 on-primary-container 和 graph-ready 的对比度仅为 1.34，须至少为 4.5"
        );
        assert_eq!(changed("light", "graph-ready", "#8FA89A"), "主题 forest 的浅色中 error 和 graph-ready 的对比度仅为 2.56，须至少为 3");
        // The month's marks on the container of its own primary colours.
        assert_eq!(
            changed("light", "primary-container", "#9DB5A6"),
            "主题 forest 的浅色中 primary 和 primary-container 的对比度仅为 2.87，须至少为 3"
        );
        // Its busiest days, the container under the primary colour, as well as the container itself.
        let mut busy = worked_out();
        busy["light"]["primary"] = json!("#111111");
        busy["light"]["primary-container"] = json!("#A8B8AE");
        assert_eq!(
            checked(forest_with(&busy)),
            Err("主题 forest 的浅色中 error 在月历里完成最多的日子上的对比度仅为 1.96，须至少为 3".into())
        );
        let mut noted = worked_out();
        noted["light"]["primary"] = json!("#202020");
        noted["light"]["on-primary-container"] = json!("#646464");
        assert_eq!(
            checked(forest_with(&noted)),
            Err("主题 forest 的浅色中 on-primary-container 在月历里完成最多的日子上的对比度仅为 2.82，须至少为 3".into())
        );
        // Edges on the gradient too.
        let mut gradient = forest_with(&worked_out());
        for (scheme, corners) in [("light", ["#E0E8E2", "#F3F8F4", "#F3F8F4", "#F3F8F4"]), ("dark", ["#14201A"; 4])] {
            for (i, c) in corners.iter().enumerate() {
                gradient[scheme][format!("background-{}", i + 1)] = json!(c);
            }
        }
        gradient["light"]["graph-edge"] = json!("#82928A");
        assert_eq!(checked(gradient), Err("主题 forest 的浅色中 graph-edge 和 background-1 的对比度仅为 2.61，须至少为 3".into()));
        // The rail, which nothing is written on, alone.
        let mut rail = forest();
        for scheme in ["light", "dark"] {
            rail[scheme] = json!({ "rail": "#C3D1C8" });
        }
        assert_eq!(checked(rail), Ok(()));
        let mut part = worked_out();
        for scheme in ["light", "dark"] {
            part[scheme].as_object_mut().unwrap().remove("on-selection");
        }
        assert_eq!(checked(forest_with(&part)).unwrap_err(), "主题 forest 设置了 selection，须同时设置 on-selection");
        let mut bare = forest();
        for scheme in ["light", "dark"] {
            bare[scheme] = worked_out()[scheme].clone();
        }
        assert_eq!(checked(bare).unwrap_err(), "主题 forest 设置了 chart-1，须同时设置颜色：要看得出它和底色、文字放在一起看不看得清");
        let mut both = forest_with(&worked_out());
        for scheme in ["light", "dark"] {
            both[scheme]["accent"] = json!("#2E7D5B");
        }
        assert_eq!(checked(both).unwrap_err(), "主题 forest 的 accent 和 primary 只能设置一种");
    }

    #[test]
    fn reads_text_on_the_gradient_and_on_glass_on_what_shows_through() {
        let gradient = |light: [&str; 4]| {
            let mut t = forest();
            for (scheme, corners) in [("light", light), ("dark", ["#14201A"; 4])] {
                for (i, c) in corners.iter().enumerate() {
                    t[scheme][format!("background-{}", i + 1)] = json!(c);
                }
            }
            t
        };
        assert_eq!(checked(gradient(["#F3F8F4", "#E7EEE9", "#EDF3EE", "#FFFFFF"])), Ok(()));
        assert_eq!(
            checked(gradient(["#F3F8F4", "#E7EEE9", "#6F8578", "#FFFFFF"])).unwrap_err(),
            "主题 forest 的浅色中 text 和 background-3 的对比度仅为 4.23，须至少为 4.5"
        );
        let mut alone = gradient(["#F3F8F4"; 4]);
        for scheme in ["light", "dark"] {
            alone[scheme].as_object_mut().unwrap().retain(|name, _| name.starts_with("background-"));
        }
        assert_eq!(checked(alone).unwrap_err(), "主题 forest 设置了渐变背景，须同时设置颜色：文字要在背景上看得清");
        let mut both = gradient(["#F3F8F4"; 4]);
        both["images"] = json!({ "light": "a.png", "dark": "a.png" });
        assert_eq!(checked(both).unwrap_err(), "主题 forest 的渐变背景和背景图只能设置一种");
        // Glass lets the accent's gradient through: forest's dark text-variant is too dark for its lightest.
        let mut glass = forest();
        glass["base"] = json!("glass");
        assert_eq!(
            checked(glass.clone()).unwrap_err(),
            "主题 forest 的深色中 text-variant 在主题色生成的渐变背景上的对比度仅为 4.38，须至少为 4.5"
        );
        glass["dark"]["text-variant"] = json!("#C9D6CD");
        assert_eq!(checked(glass.clone()), Ok(()));
        glass["style"] = json!({ "edge": "line" });
        assert_eq!(checked(glass).unwrap_err(), "主题 forest 基于玻璃，卡片是玻璃，不能设置 edge");
    }

    #[test]
    fn turns_down_choices_out_of_range() {
        let styled = |style: Value| {
            let mut t = forest();
            t["style"] = style;
            checked(t).unwrap_err()
        };
        assert_eq!(styled(json!({ "radius": { "control": 21 } })), "主题 forest 的 radius.control 应为 0 到 20");
        assert_eq!(styled(json!({ "title": { "weight": 350 } })), "主题 forest 的 title.weight 应为 400 到 900 的整百");
        assert_eq!(styled(json!({ "title": { "tracking": 13 } })), "主题 forest 的 title.tracking 应为 -4 到 12");
        assert_eq!(styled(json!({ "checkbox": { "stroke": 0 } })), "主题 forest 的 checkbox.stroke 应为 1 到 3");
        assert_eq!(styled(json!({ "text": { "weight": 600 } })), "主题 forest 的 text.weight 应为 400 或 500");
        assert_eq!(
            styled(json!({ "edge": "shadow", "shadow": { "x": -9, "y": 2, "blur": 8, "opacity": 20 } })),
            "主题 forest 的 shadow.x 应为 -8 到 8"
        );
        assert_eq!(
            styled(json!({ "edge": "shadow", "shadow": { "x": 0, "y": 2, "blur": 8, "opacity": 41 } })),
            "主题 forest 的 shadow.opacity 应为 0 到 40"
        );
        assert_eq!(
            styled(json!({ "edge": "line", "shadow": { "x": 0, "y": 2, "blur": 8, "opacity": 20 } })),
            "主题 forest 给了 shadow，edge 应为 shadow"
        );
        assert_eq!(styled(json!({ "graph": { "radius": 21 } })), "主题 forest 的 graph.radius 应为 0 到 20");
        assert_eq!(styled(json!({ "graph": { "width": 0 } })), "主题 forest 的 graph.width 应为 1 到 3");
        assert_eq!(styled(json!({ "motion": { "speed": 151 } })), "主题 forest 的 motion.speed 应为 50 到 150");
        let fonts = |fonts: Value| {
            let mut t = forest();
            t["fonts"] = fonts;
            checked(t).unwrap_err()
        };
        let font = |weight: u16| json!({ "family": "A", "file": "a.woff2", "weight": weight });
        assert_eq!(fonts(json!([font(400), font(500), font(600), font(700), font(800)])), "主题 forest 最多带 4 个字体文件");
        assert_eq!(fonts(json!([font(450)])), "主题 forest 的字体 A 的 weight 应为 100 到 900 的整百");
        assert_eq!(fonts(json!([{ "family": "A, B", "file": "a.woff2" }])), "主题 forest 的字体名 A, B 应为一个字体名");
    }

    #[test]
    fn measures_contrast_as_wcag_does() {
        let ratio = |a: &str, b: &str| {
            let (a, b) = (luminance(color(a).unwrap()), luminance(color(b).unwrap()));
            (a.max(b) + 0.05) / (a.min(b) + 0.05)
        };
        assert!((ratio("#000000", "#FFFFFF") - 21.0).abs() < 1e-9);
        assert!((ratio("#777777", "#FFFFFF") - 4.48).abs() < 0.01);
    }
}
