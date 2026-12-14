#!/usr/bin/env bash
# Builds the HarmonyOS app (docs/harmonyos.md#构建和发布) with the web app in apps/web/dist, which
# `pnpm harmony:build` in apps/web builds first, and crates/harmony:
#   build.sh            the release, unsigned, as build/NextTodo-harmony.hap: sideloading tools sign it
#                       with the user's own Huawei account;
#   build.sh --install  a debug build, signed with DevEco's automatic signing (.sign/, the developer's own
#                       Huawei account), installed on the device or emulator hdc is connected to, and started.
set -euo pipefail

cd "$(dirname "$0")"
DEVECO_HOME=${DEVECO_HOME:-/Applications/DevEco-Studio.app}
tools=$DEVECO_HOME/Contents/tools
export DEVECO_SDK_HOME=$DEVECO_HOME/Contents/sdk NODE_HOME=$tools/node
export PATH=$tools/node/bin:$PATH

# Linked with the SDK's clang, against its N-API.
sdk=$DEVECO_SDK_HOME/default/openharmony
llvm=$sdk/native/llvm/bin
OHOS_NDK_HOME=$sdk CC_aarch64_unknown_linux_ohos=$llvm/aarch64-unknown-linux-ohos-clang AR_aarch64_unknown_linux_ohos=$llvm/llvm-ar \
  CARGO_TARGET_AARCH64_UNKNOWN_LINUX_OHOS_LINKER=$llvm/aarch64-unknown-linux-ohos-clang \
  cargo build --locked --release --target aarch64-unknown-linux-ohos -p nexttodo-harmony
mkdir -p entry/libs/arm64-v8a
cp ../../target/aarch64-unknown-linux-ohos/release/libnexttodo_harmony.so entry/libs/arm64-v8a/

# As `cap sync` does for the other apps.
rm -rf entry/src/main/resources/rawfile/web
mkdir -p entry/src/main/resources/rawfile
cp -R ../web/dist entry/src/main/resources/rawfile/web

"$tools/ohpm/bin/ohpm" install --all >/dev/null
hvigor() { "$tools/hvigor/bin/hvigorw" --no-daemon "$@"; }

if [ "${1:-}" = --install ]; then
  hvigor assembleHap --mode module -p product=default -p buildMode=debug
  hdc=$sdk/toolchains/hdc
  "$hdc" install -r entry/build/default/outputs/default/entry-default-signed.hap
  "$hdc" shell aa start -a EntryAbility -b cn.juniexd.nexttodo
  exit
fi

# The version, as the other apps of the same commit have it (docs/harmonyos.md#更新); hvigorfile.ts
# writes it in. Not incremental: hvigor's pack.info task doesn't count that version among its inputs and
# would keep the last build's pack.info, which sideloading tools read the version from.
version=$(<../../deploy/version).$(git rev-list --count HEAD)
rm -rf build
NEXTTODO_VERSION=$version hvigor assembleHap --no-incremental --mode module -p product=default -p buildMode=release
mkdir -p build
cp entry/build/default/outputs/default/entry-default-unsigned.hap build/NextTodo-harmony.hap
echo "已构建 build/NextTodo-harmony.hap（$version）"
