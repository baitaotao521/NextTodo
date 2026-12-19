//! `check` for the check tool of @nexttodo/plugin (packages/plugin), which runs it in Node.

use nexttodo_core::{i18n, tr};
use serde_json::json;
use wasm_bindgen::prelude::wasm_bindgen;

use super::Refused;

/// Package `zip` checked, said in `language` (`zh` or `en`): JSON `{manifest, warnings}`, or `{error}` when
/// it cannot be installed.
#[wasm_bindgen]
pub fn check(zip: &[u8], language: &str) -> String {
    if let Some(language) = i18n::language(language) {
        i18n::speak(language);
    }
    match super::check(zip) {
        Ok((manifest, warnings)) => json!({ "manifest": manifest, "warnings": warnings }),
        Err(Refused::Newer) => json!({ "error": tr!("这个插件要求更新版本的 @nexttodo/plugin，请更新后再检查") }),
        Err(Refused::Invalid(error)) => json!({ "error": error }),
    }
    .to_string()
}
