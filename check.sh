#!/usr/bin/env bash
# Runs every check, as before each commit (AGENTS.md#开发效率): the Rust workspace, the TypeScript
# types made from it, the web app, the package plugins are made with, the desktop app's shell, a Cargo
# workspace of its own, the Android app's native part, the links into the docs and between the site's
# pages, and the release script against stand-ins. They don't depend on one another and run at once; the output of those that fail is shown.
# Then what the Rust and web tests worked out of the same random cases is compared, and the sync's random tests run
# against the server the Rust check built (docs/random-tests.md).
set -euo pipefail

cd "$(dirname "$0")"
# `./check.sh release`, before asking to release: on a clean tree, with the packages deploy/build.sh installs,
# and the commit they pass on goes to target/checked, which deploy/build.sh doesn't check again. Not on every
# run: installing rewrites node_modules under what other sessions are running.
commit=
case "$*" in
  "") ;;
  release)
    # Untracked files count whatever git is set to show; git failing stops this.
    changes=$(git status --porcelain --untracked-files=normal)
    if [[ -n $changes ]]; then
      echo "工作区有未提交的改动，先提交再检查" >&2
      exit 1
    fi
    commit=$(git rev-parse HEAD)
    pnpm install --frozen-lockfile
    ;;
  *)
    echo "用法：./check.sh [release]" >&2
    exit 2
    ;;
esac
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/random"

rust() {
  cargo fmt --check
  # With the server's features too, which only the desktop app turns on.
  cargo clippy --locked --all-features --all-targets -- -D warnings
  # And each crate that ships as it is built on its own (deploy/build.sh, apps/desktop/cli.sh, the
  # phones' builds), where code that only a feature uses is left out with it.
  for crate in server cli android ios harmony; do
    cargo clippy --locked -p nexttodo-$crate -- -D warnings
  done
  # The server built for the browser, with LLVM's clang for SQLite, as apps/web/scripts/wasm.sh builds it.
  local llvm
  llvm=$(brew --prefix llvm)
  CC_wasm32_unknown_unknown=$llvm/bin/clang AR_wasm32_unknown_unknown=$llvm/bin/llvm-ar \
    cargo clippy --locked --target wasm32-unknown-unknown -p nexttodo-web -- -D warnings
  # And the check tool of @nexttodo/plugin, as packages/plugin/scripts/wasm.sh builds it.
  cargo clippy --locked --target wasm32-unknown-unknown -p nexttodo-plugin-check -- -D warnings
  # The types go to a directory of their own, to be compared with the repository's: stale ones and
  # ones left behind by a type removed both show.
  # So do the random cases, which the web app's tests read too.
  # The server, for the sync's random tests below, taken as soon as it is built: target/ is shared with other
  # sessions, which may build another into it while the tests run, cargo locking it only while building.
  TS_RS_EXPORT_DIR=$tmp/types RANDOM_INPUT_DIR=$tmp/random-input RANDOM_OUTPUT_DIR=$tmp/random cargo test --locked --all-features --no-run
  cp target/debug/nexttodo-server "$tmp/nexttodo-server"
  TS_RS_EXPORT_DIR=$tmp/types RANDOM_INPUT_DIR=$tmp/random-input RANDOM_OUTPUT_DIR=$tmp/random cargo test --locked --all-features
  if ! diff -r "$tmp/types" apps/web/src/api/types; then
    echo "apps/web/src/api/types 和 Rust 的类型不一致，删掉它后在 apps/web 运行 pnpm gen，再提交" >&2
    return 1
  fi
  if ! diff -rq "$tmp/random-input" fixtures/random; then
    echo "fixtures/random 和生成随机用例的代码不一致，运行一次 cargo test 重新生成，再提交" >&2
    return 1
  fi
}

web() {
  cd apps/web
  RANDOM_OUTPUT_DIR=$tmp/random pnpm check
}

plugin() {
  cd packages/plugin
  pnpm check
}

desktop() {
  # The installer's template is Tauri CLI's own, changed (docs/desktop.md#windows-上的安装): taken anew with each CLI.
  local cli
  cli=$(sed -n 's/.*"@tauri-apps\/cli": "\(.*\)".*/\1/p' apps/desktop/package.json)
  if ! grep -qF "the template of Tauri CLI $cli," apps/desktop/src-tauri/windows/installer.nsi; then
    echo "apps/desktop/src-tauri/windows/installer.nsi 不是 Tauri CLI $cli 的模板，按 docs/desktop.md#windows-上的安装 重新取一份" >&2
    return 1
  fi
  # The server inside the app is built from this workspace's own Cargo.lock: a crate updated in one lockfile
  # alone ships a fix to some platforms and not the others. Where cargo could pick the same version for
  # the server's dependencies, both must have picked it.
  python3 -I - Cargo.lock apps/desktop/src-tauri/Cargo.lock <<'EOF'
import re, sys

def server(path):
    pkgs, versions = {}, {}
    for block in open(path).read().split("[[package]]")[1:]:
        name, version = (re.search(rf'^{k} = "(.+)"', block, re.M)[1] for k in ("name", "version"))
        deps = re.search(r"^dependencies = \[(.*?)\]", block, re.M | re.S)
        pkgs[name, version] = re.findall(r'"([^"]+)"', deps[1]) if deps else []
        versions.setdefault(name, []).append(version)
    seen, todo = set(), [("nexttodo-server", versions["nexttodo-server"][0])]
    while todo:
        p = todo.pop()
        if p not in seen:
            seen.add(p)
            for n, *v in (d.split(" ") for d in pkgs[p]):
                todo.append((n, v[0] if v else versions[n][0]))
    return seen

def compatible(a, b):
    # As cargo's ranges go: 1.2.3 and 1.4.0 are, 0.2.3 and 0.4.0 aren't.
    a, b = a.split("."), b.split(".")
    i = next((i for i, x in enumerate(a) if x != "0"), len(a) - 1)
    return a[: i + 1] == b[: i + 1]

root, desktop = server(sys.argv[1]), server(sys.argv[2])
apart = sorted(f"{n}：{a} 和 {b}" for n, a in root for m, b in desktop if n == m and a != b and compatible(a, b))
if apart:
    sys.exit("Cargo.lock 和 apps/desktop/src-tauri/Cargo.lock 给服务端用的版本不同，在旧的一边运行 cargo update -p <名字> --precise <新版本>：\n" + "\n".join(apart))
EOF
  # The shell builds only with the web app, built below, and the command line it carries in place.
  [[ -e apps/desktop/src-tauri/binaries/nexttodo-$(rustc --print host-tuple) ]] || apps/desktop/cli.sh
  cd apps/desktop/src-tauri
  cargo fmt --check
  cargo clippy --locked --all-targets -- -D warnings
  cargo test --locked
}

android() {
  # Gradle needs what Capacitor makes from the web app (built below), which the repository leaves out.
  [[ -d apps/android/capacitor-cordova-android-plugins ]] || (cd apps/web && pnpm exec cap sync android)
  # Lint, without the native library it doesn't read (task `rust`): the Rust check has that code. No
  # Gradle daemon is kept, as in deploy/build.sh.
  cd apps/android
  ./gradlew --no-daemon --quiet :app:lintDebug -x rust
}

links() {
  # Not the Android app's native part: a change there raises its native version (docs/android.md#更新),
  # so its links are put right with the next change it has anyway, which .githooks/pre-commit checks.
  node docs/links.mjs -- . ':!apps/android' ':!apps/web/capacitor.config.ts'
  node apps/site/links.mjs
}

# For the desktop app's shell and the Android app, which carry it: once, before they run at once.
[[ -d apps/web/dist ]] || (cd apps/web && pnpm exec vite build)

# Cargo never clears what it built for an earlier Cargo.lock, feature set or command, nor the incremental
# state of a crate built so no longer: on 2026-12-13 target/debug had grown to 418 GB. What was not built
# again for a while goes, built again when wanted: incremental state after 3 days, a crate's build or a
# build script's run after 21. Under the locks cargo builds under, those a cargo holds passed over; not
# at all while a cargo runs, which may be running tests it built long ago and holds no lock for.
python3 -I - target apps/desktop/src-tauri/target <<'EOF'
import fcntl, re, shutil, subprocess, sys, time
from pathlib import Path

def old(p, days):
    return time.time() - p.stat().st_mtime > days * 86400

held = []
for target in map(Path, sys.argv[1:]):
    for lock in [*target.glob("*/.cargo-build-lock"), *target.glob("*/*/.cargo-build-lock")]:
        f = lock.open()
        try:
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
            held.append((lock.parent, f))
        except BlockingIOError:
            f.close()
found = subprocess.run(["pgrep", "-qx", "cargo"])
if found.returncode != 1:
    found.check_returncode()
    sys.exit()
for profile, _ in held:
    for d in profile.glob("incremental/*"):
        if d.is_dir() and old(d, 3):
            shutil.rmtree(d)
    # build/<crate>/<hash>, as cargo lays it out since 1.100; not what an older one left.
    for unit in profile.glob("build/*/*"):
        if re.fullmatch("[0-9a-f]{16}", unit.name) and unit.is_dir() and all(old(p, 21) for p in [unit, *unit.glob("*/invoked.timestamp")]):
            shutil.rmtree(unit)
EOF

# Each check in a process group of its own: interrupted, all stop with what they started.
set -m
# What the release must keep however its steps end, which only a release would show otherwise.
release() {
  deploy/release.test.sh
}

checks=(rust web plugin desktop android links release)
pids=()
stop() {
  kill -TERM -- "${pids[@]/#/-}" 2>/dev/null || true
  wait
  exit 130
}
trap stop INT TERM
for check in "${checks[@]}"; do
  "$check" > "$tmp/$check.log" 2>&1 &
  pids+=($!)
done
failed=0
for i in "${!checks[@]}"; do
  if ! wait "${pids[$i]}"; then
    echo "==== ${checks[$i]} 没通过 ====" >&2
    cat "$tmp/${checks[$i]}.log" >&2
    failed=1
  fi
done
if (( !failed )) && ! ./random.sh compare "$tmp/random" >&2; then
  echo "用例在 fixtures/random" >&2
  failed=1
fi
if (( !failed )) && ! (cd apps/web && SYNC_SERVER=$tmp/nexttodo-server pnpm exec vitest run src/sync/random.test.ts) > "$tmp/sync.log" 2>&1; then
  echo "==== 同步的随机测试没通过 ====" >&2
  cat "$tmp/sync.log" >&2
  failed=1
fi
if (( !failed )) && [[ -n $commit ]]; then
  changes=$(git status --porcelain --untracked-files=normal)
  if [[ -n $changes || $(git rev-parse HEAD) != "$commit" ]]; then
    echo "检查时有了新的提交或改动，检查的不一定是 ${commit}，在最终的提交上重跑 ./check.sh release" >&2
    exit 1
  fi
  mkdir -p target
  echo "$commit" > target/checked
fi
exit $failed
