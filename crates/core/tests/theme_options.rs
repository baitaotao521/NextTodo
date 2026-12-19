//! Plugins' themes with the choices they leave to the user picked, as the web app has them too
//! (fixtures/theme-options.json).

use std::collections::BTreeMap;

use nexttodo_core::model::{PluginTheme, ThemeValues};
use serde::Deserialize;
use serde_json::Value;

#[derive(Deserialize)]
struct Shared {
    theme: PluginTheme,
    cases: Vec<Case>,
}

#[derive(Deserialize)]
struct Case {
    name: String,
    picks: BTreeMap<String, String>,
    values: Value,
}

#[test]
fn picks_go_over_a_themes_values() {
    let shared: Shared = serde_json::from_str(include_str!("../../../fixtures/theme-options.json")).unwrap();
    for c in shared.cases {
        let t = shared.theme.picked(&c.picks);
        let values = ThemeValues { light: Some(t.light), dark: Some(t.dark), style: t.style, images: t.images, folders: t.folders };
        assert_eq!(serde_json::to_value(values).unwrap(), c.values, "{}", c.name);
    }
}
