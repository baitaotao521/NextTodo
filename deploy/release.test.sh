#!/usr/bin/env bash
# Runs deploy/release.sh against stand-ins for git, gh, docker, curl and build.sh, for what a release must
# keep however its steps end (docs/design/updates.md#下载源): GitHub's release goes public last, only as a draft
# made public, once AtomGit has every file; AtomGit gets nothing before the image is out; a failure or Ctrl+C
# stops the uploads still running before the script ends.
set -euo pipefail
# Started with SIGINT ignored (an `&` job of a script), bash can't take it back, and the Ctrl+C cases' release.sh
# would ignore their Ctrl+C too.
[[ -z $(trap -p INT) ]] || exec python3 -c 'import os, signal, sys; signal.signal(signal.SIGINT, signal.SIG_DFL); os.execv(sys.argv[1], sys.argv[1:])' "$0" "$@"

tmp=$(mktemp -d)
# Each run is a process group of its own (job control below): a release.sh that doesn't stop the stand-ins it
# held would leave them waiting.
trap 'touch "$tmp/go"; for job in $(jobs -p); do kill -TERM -- "-$job" 2> /dev/null || true; done; rm -rf "$tmp"' EXIT
repo=$tmp/repo
mkdir -p "$tmp/bin" "$repo/deploy" "$repo/target/release-assets"
cp "$(dirname "$0")/release.sh" "$repo/deploy/"
echo 1.1 > "$repo/deploy/version"
printf '## 1.1.5 · 2026-12-18\n\n- 新功能\n' | tee "$repo/CHANGELOG.md" > "$repo/CHANGELOG.en.md"
assets=(NextTodo-android.apk NextTodo-ios.ipa)
for asset in "${assets[@]}"; do touch "$repo/target/release-assets/$asset"; done

# Each stand-in writes what it does to $LOG. An upload held (HOLD has docker or gh) goes on until stopped,
# 60 s at most; stopped, it ends only once the test lets it ($tmp/go), so a release.sh that waits for it is
# still running until then. Waits for events end after 60 s too, which only a broken release.sh reaches.
stub() { printf '#!/usr/bin/env bash\n%s\n' "$2" > "$1"; chmod +x "$1"; }
upload='trap '\''kill $! 2> /dev/null; echo "${0##*/} stopping" >> "$LOG"; until [[ -e $tmp/go || ! -d $tmp ]]; do sleep 0.05; done; echo "${0##*/} stopped" >> "$LOG"; exit 143'\'' TERM
trap "" INT
await() { for _ in {1..1200}; do grep -qx "$1" "$LOG" && return; sleep 0.05; done; }'
stub "$repo/deploy/build.sh" ':'
stub "$tmp/bin/security" 'echo token'
stub "$tmp/bin/git" 'case $1 in
  rev-parse) echo 0123abc ;; rev-list) echo 5 ;; ls-remote) exit 2 ;; push) echo "atomgit push" >> "$LOG" ;;
  fetch) [[ "$*" != "fetch origin tag v1.1.5" ]] || echo "tag fetched" >> "$LOG" ;;
esac'
stub "$tmp/bin/docker" "$upload"'
echo "docker start" >> "$LOG"
if [[ -n ${FAIL_IMAGES:-} ]]; then await "gh draft start"; exit 1; fi
[[ $HOLD == *docker* ]] && { sleep 60 & wait; }
echo "docker end" >> "$LOG"'
stub "$tmp/bin/gh" "$upload"'
case "$1 $2" in
  "release list") [[ -n ${STALE:-} ]] && echo v1.1.5; echo v1.1.4 ;;
  "release delete") echo "gh delete" >> "$LOG" ;;
  "release create")
    cat > /dev/null
    [[ " $* " == *" --draft "* ]] || { echo "gh public release" >> "$LOG"; exit; }
    echo "gh draft start" >> "$LOG"
    for file in "$@"; do [[ $file != target/release-assets/* ]] || echo "gh draft has ${file##*/}" >> "$LOG"; done
    [[ -z ${FAIL_GH:-} ]] || exit 1
    if [[ $HOLD == *gh* ]]; then sleep 60 & wait; else await "atomgit check"; fi
    echo "gh draft end" >> "$LOG" ;;
  "release edit") [[ " $* " != *" --draft=false "* ]] || echo "gh publish" >> "$LOG" ;;
esac'
# AtomGit lists what was put to each file's address; MISS names a file whose upload it loses.
stub "$tmp/bin/curl" 'case "$*" in
  *"-o /dev/null"*) exit 22 ;;
  *"-X POST"*) echo "atomgit release" >> "$LOG" ;;
  *upload_url*) url=${@: -1}; echo "{\"url\": \"https://upload/${url##*file_name=}\", \"headers\": {}}" ;;
  *"-X PUT"*)
    if [[ -n ${FAIL_ATOMGIT:-} ]]; then await "gh draft start"; exit 22; fi
    url=${@: -1}
    for arg in "$@"; do [[ ${prev:-} != --upload-file ]] || file=$arg; prev=$arg; done
    [[ ${file##*/} != "${url##*/}" || ${file##*/} == "${MISS:-}" ]] || echo "${file##*/}" >> "$tmp/uploaded"
    echo "atomgit upload ${file##*/}" >> "$LOG" ;;
  *per_page*) echo "[]" ;;
  *) echo "atomgit check" >> "$LOG"; jq -R . "$tmp/uploaded" | jq -s "{assets: map({name: .})}" ;;
esac'
export tmp
cd "$repo"

failed=0
# Runs release.sh with the given environment, HOLD and INT from the caller; $1 names the case. INT=1: Ctrl+C
# while both uploads run, and again while they stop.
run() {
  name=$1
  shift
  # For the checks after it, which run without the caller's HOLD.
  holds=${HOLD:-}
  export LOG=$tmp/$name.log
  : > "$LOG"
  : > "$tmp/uploaded"
  rm -f "$tmp/go"
  # Job control, so that the script started in the background doesn't ignore SIGINT; env becomes it.
  set -m
  env PATH="$tmp/bin:$PATH" HOLD="$holds" "$@" bash deploy/release.sh > "$tmp/$name.out" 2>&1 &
  pid=$!
  set +m
  if [[ -n ${INT:-} ]]; then
    wait_for "docker start"
    wait_for "gh draft start"
    kill -INT "$pid" || true
  fi
  local held
  for held in ${holds//,/ }; do wait_for "$held stopping"; done
  if [[ -n ${INT:-} ]]; then
    kill -INT "$pid" || echo "ended before the second Ctrl+C" >> "$LOG"
  fi
  if [[ -n $holds ]] && ! kill -0 "$pid" 2> /dev/null; then
    echo "ended before its uploads" >> "$LOG"
  fi
  touch "$tmp/go"
  local code=0
  wait "$pid" || code=$?
  echo "exit $code" >> "$LOG"
  kill -TERM -- "-$pid" 2> /dev/null || true
}
# Up to 60 s, or until release.sh ends without it.
wait_for() {
  for _ in {1..1200}; do
    grep -qx "$1" "$LOG" && return
    kill -0 "$pid" 2> /dev/null || break
    sleep 0.05
  done
  grep -qx "$1" "$LOG" || say "等不到“$1”"
}
say() {
  echo "$name：$1" >&2
  failed=1
}
at() { awk -v event="$1" '$0 == event { print NR; exit }' "$LOG"; }
# `before a b`: a happened, and before b.
before() {
  local a b
  a=$(at "$1")
  b=$(at "$2")
  [[ -n $a && -n $b && $a -lt $b ]] || say "“$1”应在“$2”之前"
}
never() { if grep -qx "$1" "$LOG"; then say "不该有“$1”"; fi; }
ends() { before "$1" "exit $2"; }
# A failed release: nothing public on GitHub, and the uploads held stopped before release.sh ended.
refused() {
  if grep -qx "exit 0" "$LOG"; then say "应该失败"; fi
  never "gh publish"
  never "gh public release"
  never "ended before its uploads"
  local held
  for held in ${holds//,/ }; do before "$held stopped" "$(grep -m1 '^exit ' "$LOG")"; done
}

run published
before "docker end" "atomgit release"
before "docker end" "atomgit push"
for asset in "${assets[@]}"; do
  before "atomgit upload $asset" "atomgit check"
  before "gh draft has $asset" "gh publish"
done
before "atomgit check" "gh draft end"
before "gh draft end" "gh publish"
before "gh publish" "tag fetched"
never "gh public release"
ends "tag fetched" 0

run stale STALE=1
before "gh delete" "gh draft start"
ends "gh publish" 0

HOLD=gh run image_fails FAIL_IMAGES=1
refused
never "atomgit release"
never "atomgit push"

HOLD=gh run atomgit_fails FAIL_ATOMGIT=1
refused

run atomgit_misses MISS=NextTodo-ios.ipa
refused

run github_fails FAIL_GH=1
refused

HOLD=docker,gh INT=1 run ctrl_c
refused
never "ended before the second Ctrl+C"
never "atomgit release"
never "atomgit push"
ends "gh stopped" 130

if (( failed )); then
  for log in "$tmp"/*.log; do
    echo "== ${log##*/}" >&2
    cat "$log" >&2
  done
fi
exit $failed
