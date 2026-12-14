#!/usr/bin/env bash
# Builds the Dock's plug-in (docs/desktop.md#app-图标) into src-tauri/binaries, where
# tauri.macos.conf.json takes it from, for both Mac architectures. Tauri runs it before building; for
# another platform it does nothing.
set -euo pipefail

triple=${TAURI_ENV_TARGET_TRIPLE:-$(rustc --print host-tuple)}
[[ $triple == *-apple-darwin ]] || exit 0
cd "$(dirname "$0")/src-tauri"
plugin=binaries/NextTodoDock.docktileplugin
rm -rf "$plugin"
mkdir -p "$plugin/Contents/MacOS"
cp dock-tile/Info.plist "$plugin/Contents/"
xcrun clang -bundle -fobjc-arc -O2 -mmacosx-version-min=14.0 -arch arm64 -arch x86_64 -framework Cocoa \
  -o "$plugin/Contents/MacOS/NextTodoDock" dock-tile/NextTodoDock.m
codesign --force --sign - "$plugin"
