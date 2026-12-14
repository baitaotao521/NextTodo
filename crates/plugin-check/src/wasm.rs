//! `check` for the check tool of @nexttodo/plugin (packages/plugin), which runs it in Node.

use nexttodo_core::i18n;
use serde_json::json;
use wasm_bindgen::prelude::wasm_bindgen;

/// Package `zip` checked, said in `language` (`zh` or `en`): JSON `{manifest, warnings}`, or `{error}` when
/// it cannot be installed.
#[wasm_bindgen]
pub fn check(zip: &[u8], language: &str) -> String {
    if let Some(language) = i18n::language(language) {
        i18n::speak(language);
    }
    match super::check(zip) {
        Ok((manifest, warnings)) => json!({ "manifest": manifest, "warnings": warnings }),
        Err(error) => json!({ "error": error }),
    }
    .to_string()
}
