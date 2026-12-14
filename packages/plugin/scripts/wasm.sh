#!/usr/bin/env bash
# Builds the check tool (crates/plugin-check), the same code the server reads packages with, for Node into
# wasm/.
set -euo pipefail
cd "$(dirname "$0")/../../.."
cargo rustc --profile web --target wasm32-unknown-unknown -p nexttodo-plugin-check --crate-type cdylib
wasm-bindgen --target experimental-nodejs-module --remove-name-section --remove-producers-section --out-dir packages/plugin/wasm \
  "${CARGO_TARGET_DIR:-target}/wasm32-unknown-unknown/web/nexttodo_plugin_check.wasm"
