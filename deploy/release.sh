#!/usr/bin/env bash
# Publishes the pushed commit as a release (docs/deploy.md#构建发布): the server image for amd64 and
# arm64 on GHCR and Docker Hub, tagged with the version and `latest`, and the installers on GitHub Releases under
# the tag v<version>, with the release notes from the first sections of CHANGELOG.md and
# CHANGELOG.en.md, which are to be this version's (docs/design/updates.md#更新日志); check.sh, which
# build.sh runs, sees that the two have the same versions. The same release goes to the mirror on
# AtomGit first (docs/design/updates.md#下载源). Needs `docker login ghcr.io`, `docker login` (Docker
# Hub), `gh` signed in and AtomGit's token in the keychain as `nexttodo-atomgit`, which git pushes to
# AtomGit with too, besides what build.sh needs.
set -euo pipefail

REPO=JunieXD/NextTodo
GHCR=ghcr.io/juniexd/nexttodo
# The same image, for NAS Docker apps, which search Docker Hub, and Docker Hub's mirrors in China.
HUB=docker.io/juniexd/nexttodo
ATOMGIT=https://atomgit.com/JunieXD/NextTodo
ATOMGIT_API=https://api.atomgit.com/api/v5/repos/JunieXD/NextTodo

cd "$(dirname "$0")/.."
git fetch --quiet origin
# What is built and released, should another session commit here meanwhile.
commit=$(git rev-parse HEAD)
if [[ $commit != $(git rev-parse origin/main) ]]; then
  echo "当前提交和 origin/main 不同，先推送再发布" >&2
  exit 1
fi
version=$(<deploy/version).$(git rev-list --count "$commit")
notes=$(awk '/^## /{n++} n==1' CHANGELOG.md)
english=$(awk '/^## /{n++} n==1' CHANGELOG.en.md)
if [[ ${notes%%$'\n'*} != "## $version · "* ]]; then
  echo "CHANGELOG.md 最上面一节不是 ${version}，先写好这一版的说明" >&2
  exit 1
fi
# Built again, it would differ from what GitHub has, and replace AtomGit's copy of it. 2: no such tag.
if git ls-remote --exit-code --quiet origin "refs/tags/v$version" >/dev/null; then
  echo "GitHub 上已经有 v${version}，这一版发布过了；本地缺标签的话运行 git fetch origin tag v$version" >&2
  exit 1
elif [[ $? != 2 ]]; then
  echo "无法查询 GitHub 上有没有 v${version}，没有发布" >&2
  exit 1
fi
if ! token=$(security find-generic-password -s nexttodo-atomgit -w); then
  echo "钥匙串里没有 AtomGit 的令牌 nexttodo-atomgit，见 docs/deploy.md#构建发布" >&2
  exit 1
fi
body="${notes#*$'\n'}"$'\n\n---\n'"${english#*$'\n'}"
deploy/build.sh

docker buildx build --platform linux/amd64,linux/arm64 --provenance=false -t "$GHCR:$version" -t "$GHCR:latest" -t "$HUB:$version" -t "$HUB:latest" --push target/deploy

# The token by a file descriptor, not in the arguments others see.
atomgit() { curl -fsS --retry 3 -H @<(printf 'Authorization: Bearer %s\n' "$token") "$@"; }
# The releases' tags too, should a run before have deleted one below and not put it back.
git push --quiet "$ATOMGIT.git" "$commit:refs/heads/main" "$commit:refs/tags/v$version" 'refs/tags/v*:refs/tags/v*'
if ! curl -fs -o /dev/null "$ATOMGIT_API/releases/v$version"; then
  atomgit -X POST -H 'Content-Type: application/json' "$ATOMGIT_API/releases" \
    -d "$(jq -n --arg tag "v$version" --arg name "NextTodo $version" --arg body "$body" '{tag_name: $tag, name: $name, body: $body}')" >/dev/null
fi
# Each to the address AtomGit gives for it, with the headers it gives; again, one replaces the other.
for file in target/release-assets/*; do
  upload=$(atomgit "$ATOMGIT_API/releases/v$version/upload_url?file_name=${file##*/}")
  curl -fsS --retry 3 -X PUT -H @<(jq -r '.headers | to_entries[] | "\(.key): \(.value)"' <<<"$upload") --upload-file "$file" "$(jq -r .url <<<"$upload")" >/dev/null
done
missing=$(comm -23 <(ls target/release-assets | sort) <(curl -fsS "$ATOMGIT_API/releases/v$version" | jq -r '.assets[].name' | sort))
if [[ -n $missing ]]; then
  echo "AtomGit 上缺少这些文件，没有发布到 GitHub，重跑一次：$missing" >&2
  exit 1
fi
# The files of the latest three only. AtomGit deletes a release only with its tag, which goes back
# without it.
curl -fsS "$ATOMGIT_API/releases?per_page=100" | jq -r 'sort_by(.created_at) | reverse | .[3:][] | "\(.tag_name) \(.target_commitish)"' |
  while read -r tag at; do
    atomgit -X DELETE "$ATOMGIT_API/tags/$tag" >/dev/null
    git push --quiet "$ATOMGIT.git" "$at:refs/tags/$tag"
  done

gh release create "v$version" target/release-assets/* --repo "$REPO" --target "$commit" --title "NextTodo $version" --notes-file - <<<"$body"
echo "已发布 NextTodo $version"
# The tag GitHub made, here too: .githooks/pre-commit counts from it.
git fetch origin tag "v$version"
