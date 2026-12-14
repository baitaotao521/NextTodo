//! A plugin's theme (docs/design/plugins.md#主题变量和组件): colours and a font over one of NextTodo's own themes,
//! what is written on its backgrounds readable.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{Localized, PlaceId, Theme};
use crate::tr;

/// A theme: the values of the theme variables, in light and dark, over one of NextTodo's own.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PluginTheme {
    pub id: PlaceId,
    pub name: Localized,
    pub base: Theme,
    pub light: BTreeMap<String, String>,
    pub dark: BTreeMap<String, String>,
}

/// The variables a theme gives values for, in groups it gives all or none of: the colours, for what is
/// written on each background to be told readable; and the font.
const GROUPS: [&[&str]; 2] = [
    &[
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
    ],
    &["font"],
];

/// The backgrounds text is written on.
const BACKGROUNDS: [&str; 5] = ["surface", "surface-low", "surface-container", "surface-high", "group"];

/// What is written on what, and the contrast it needs as WCAG measures it: 4.5 for text, 3 for that
/// written less often on the inner backgrounds, for the colours of overdue and the like and for what is
/// done, in `outline`. `primary` and `primary-container` are the user's accent, not the theme's: the
/// month's days are written on the container where something was done.
fn readable() -> impl Iterator<Item = (&'static str, &'static str, f64)> {
    BACKGROUNDS
        .into_iter()
        .flat_map(|on| {
            let page = matches!(on, "surface" | "group");
            let mut pairs = vec![
                ("text", on, 4.5),
                ("text-variant", on, if page { 4.5 } else { 3.0 }),
                ("primary", on, 4.5),
                ("error", on, 3.0),
                ("warn", on, 3.0),
            ];
            if page {
                pairs.push(("outline", on, 3.0));
            }
            pairs
        })
        .chain([
            ("on-warn", "warn", 4.5),
            ("error", "error-container", 4.5),
            ("text", "primary-container", 4.5),
            ("text-variant", "primary-container", 3.0),
        ])
}

/// How light the accent's colours are, in light and in dark: every accent's primary is Material's tone 40
/// and 80, its container 90 and 30 (apps/web/src/domain/accent.ts), a tone being CIE L*.
fn accent(dark: bool) -> [(&'static str, f64); 2] {
    let light = |tone: f64| ((tone + 16.0) / 116.0).powi(3);
    if dark {
        [("primary", light(80.0)), ("primary-container", light(30.0))]
    } else {
        [("primary", light(40.0)), ("primary-container", light(90.0))]
    }
}

impl PluginTheme {
    pub(super) fn check(&self) -> Result<(), String> {
        let theme = self.id.as_str();
        if self.base == Theme::Glass {
            return Err(tr!("主题不能基于玻璃"));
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
        for (values, dark) in [(&self.light, false), (&self.dark, true)] {
            let mut lightness = BTreeMap::from(accent(dark));
            for (name, value) in values {
                if name == "font" {
                    if !font(value) {
                        return Err(tr!("主题 {{theme}} 的 font 应为以逗号分隔的 1 到 5 个字体名", theme = theme));
                    }
                    continue;
                }
                let Some(rgb) = color(value) else {
                    return Err(tr!("主题 {{theme}} 的 {{name}} 应为 #RRGGBB 这样的颜色", theme = theme, name = name));
                };
                lightness.insert(name.as_str(), luminance(rgb));
            }
            for (text, background, needs) in readable() {
                let (Some(&a), Some(&b)) = (lightness.get(text), lightness.get(background)) else { continue };
                let ratio = (a.max(b) + 0.05) / (a.min(b) + 0.05);
                if ratio < needs {
                    // Down, for 4.499 not to read as enough.
                    let ratio = format!("{:.2}", (ratio * 100.0).floor() / 100.0);
                    return Err(if dark {
                        tr!(
                            "主题 {{theme}} 的深色中 {{text}} 和 {{background}} 的对比度仅为 {{ratio}}，须至少为 {{needs}}",
                            theme = theme,
                            text = text,
                            background = background,
                            ratio = ratio,
                            needs = needs
                        )
                    } else {
                        tr!(
                            "主题 {{theme}} 的浅色中 {{text}} 和 {{background}} 的对比度仅为 {{ratio}}，须至少为 {{needs}}",
                            theme = theme,
                            text = text,
                            background = background,
                            ratio = ratio,
                            needs = needs
                        )
                    });
                }
            }
        }
        Ok(())
    }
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
        let mut glass = forest();
        glass["base"] = json!("glass");
        assert_eq!(checked(glass).unwrap_err(), "主题不能基于玻璃");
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
