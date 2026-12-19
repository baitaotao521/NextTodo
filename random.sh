#!/usr/bin/env bash
# Random tests, as docs/random-tests.md has them: rounds of new random cases, sync runs and runs clicking
# about the web app, each from a seed of its own, until the minutes given (10 by default) are up or a round
# fails.
#   ./random.sh [minutes]      new seeds
#   ./random.sh --seed <seed>  that round again
#   ./random.sh compare <dir>  what the Rust and web tests wrote into <dir>, as check.sh compares them
set -euo pipefail

cd "$(dirname "$0")"

# The results each side wrote, case by case: a case missing, written twice or different on one side
# fails, the first place it differs shown.
compare() {
  python3 -I - "$1" <<'EOF'
import json, sys
from pathlib import Path

def load(path):
    if not path.exists():
        sys.exit(f"{path} 不在")
    rows = [json.loads(line) for line in path.read_text().splitlines()]
    names = [r["name"] for r in rows]
    if not rows or len(set(names)) < len(names):
        sys.exit(f"{path} 是空的，或者有重名的用例")
    return dict(zip(names, rows))

MISSING = "（没有）"

# Where a and b first differ, and how; types count, so 1 is not true.
def first(a, b, at):
    if type(a) is not type(b):
        return at, a, b
    if isinstance(a, dict):
        for k in sorted(a.keys() | b.keys()):
            if k not in a or k not in b:
                return f"{at}.{k}", a.get(k, MISSING), b.get(k, MISSING)
            if found := first(a[k], b[k], f"{at}.{k}"):
                return found
        return None
    if isinstance(a, list):
        for i in range(max(len(a), len(b))):
            if i >= len(a) or i >= len(b):
                return f"{at}[{i}]", a[i] if i < len(a) else MISSING, b[i] if i < len(b) else MISSING
            if found := first(a[i], b[i], f"{at}[{i}]"):
                return found
        return None
    return (at, a, b) if a != b else None

dir = Path(sys.argv[1])
show = lambda v: json.dumps(v, ensure_ascii=False)[:300]
differ = []
for what in ["board", "apply"]:
    rust, web = load(dir / f"{what}-rust.jsonl"), load(dir / f"{what}-web.jsonl")
    for name in sorted(rust.keys() | web.keys()):
        if found := first(rust.get(name, MISSING), web.get(name, MISSING), ""):
            differ.append((what, name, *found))
for what, name, at, r, w in differ[:10]:
    print(f"{what} {name}{at}：\n  Rust   {show(r)}\n  网页端 {show(w)}")
if differ:
    sys.exit(f"Rust 和网页端的结果有 {len(differ)} 个用例不同")
EOF
}

# What a failed test said, rather than its whole log.
failure() {
  grep -m1 -A40 -E 'panicked at|^error|FAIL' "$1" >&2 || tail -n 40 "$1" >&2
}

# A round: Rust makes the cases and checks its results against the rules, the web app works them out
# too, and the two are compared; then devices sync with the server built, while browsers click about the
# web app it serves. Its directory, of its own, is kept when it fails.
round() {
  local seed=$1 dir
  if [[ ! $seed =~ ^[0-9]+$ ]]; then
    echo "种子是一个整数：$seed" >&2
    return 2
  fi
  mkdir -p target/random
  dir=$(mktemp -d "$PWD/target/random/$seed.XXXXXX")
  export RANDOM_SEED=$seed RANDOM_INPUT_DIR=$dir RANDOM_OUTPUT_DIR=$dir RANDOM_COUNT=2000
  # The server, for the sync's tests, taken as soon as it is built: target/ is shared with other sessions, which
  # may build another into it while the tests run, cargo locking it only while building.
  if ! {
    cargo test -q --locked -p nexttodo-server --test it --no-run && cp target/debug/nexttodo-server "$dir/" &&
      cargo test -q --locked -p nexttodo-core --test board random && cargo test -q --locked -p nexttodo-server --test it apply::random
  } > "$dir/rust.log" 2>&1; then
    failure "$dir/rust.log"
    echo "种子 $seed：Rust 的测试没通过，用例和日志在 $dir" >&2
    return 1
  fi
  if ! (cd apps/web && pnpm exec vitest run src/domain/board.test.ts src/domain/apply-fixtures.test.ts -t random) > "$dir/web.log" 2>&1; then
    failure "$dir/web.log"
    echo "种子 $seed：网页端的测试没通过，用例和日志在 $dir" >&2
    return 1
  fi
  if ! compare "$dir" >&2; then
    echo "种子 $seed：用例在 $dir" >&2
    return 1
  fi
  (cd apps/web && SYNC_SERVER=$dir/nexttodo-server SYNC_RUNS=100 pnpm exec vitest run src/sync/random.test.ts) > "$dir/sync.log" 2>&1 &
  local sync=$! failed=0
  if ! (cd apps/web && UI_SERVER=$ui/nexttodo-server UI_WEB=$ui/web pnpm exec vitest run src/views/random.test.ts) > "$dir/ui.log" 2>&1; then
    failure "$dir/ui.log"
    echo "种子 $seed：界面的测试没通过，日志和截图在 $dir" >&2
    failed=1
  fi
  if ! wait "$sync"; then
    failure "$dir/sync.log"
    echo "种子 $seed：同步的测试没通过，日志在 $dir" >&2
    failed=1
  fi
  ((!failed)) || return 1
  rm -rf "$dir"
}

# The web app the clicking runs use and the server for it, built once from the working tree, together: the
# rounds' own servers, built anew each round, may be newer than the web app by then.
build() {
  mkdir -p target/random
  ui=$(mktemp -d "$PWD/target/random/ui.XXXXXX")
  trap 'rm -rf "$ui"' EXIT
  cargo test -q --locked -p nexttodo-server --test it --no-run
  cp target/debug/nexttodo-server "$ui/"
  (cd apps/web && pnpm exec vite build --outDir "$ui/web" --emptyOutDir --logLevel error)
}

case "${1:-}" in
  compare)
    compare "$2"
    ;;
  --seed)
    build
    round "${2:-}"
    echo "种子 $2 通过"
    ;;
  *)
    minutes=${1:-10}
    if [[ ! $minutes =~ ^[0-9]+$ ]]; then
      echo "用法：./random.sh [分钟] | --seed <种子> | compare <目录>" >&2
      exit 2
    fi
    build
    end=$((SECONDS + 10#$minutes * 60))
    rounds=0
    while ((SECONDS < end)); do
      seed=$(od -An -N4 -tu4 /dev/urandom | tr -d ' ')
      round "$seed"
      rounds=$((rounds + 1))
    done
    echo "$rounds 轮都通过"
    ;;
esac
