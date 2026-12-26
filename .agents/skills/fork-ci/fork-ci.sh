#!/usr/bin/env bash
# 把当前提交推到一个 fork，在那里开（或更新）只跑 CI 的草稿 PR。规则见同目录 SKILL.md。
#
#   fork-ci.sh [Jimmysh|hero63418|aiao-fans]
#
# 在目标仓库的工作树里、切到要跑的分支上执行。不写账号时：这个分支已经在哪个 fork 里就用哪个，
# 没有就选没跑完的 CI 最少的。
set -euo pipefail

die() { echo "fork-ci: $*" >&2; exit 1; }

branch=$(git branch --show-current)
[ -n "$branch" ] && [ "$branch" != main ] || die '先切到要跑的分支（不能是 main，也不能是游离状态）'
[ -z "$(git status --porcelain --untracked-files=no)" ] || die '有没提交的改动，先提交'
repo=$(git remote get-url origin | sed -E 's#(\.git)?/*$##; s#.*[:/]([^/]+/[^/]+)$#\1#')
[ "${repo%%/*}" = aiao-io ] || die "origin 不是 aiao-io 的仓库：$repo"
name=${repo#*/}

# 某个账号下，这个仓库的 fork。同名位置被别的仓库占着时，fork 另有名字。
fork_of() {
  case "$1/$name" in
    Jimmysh/aiao-media) echo Jimmysh/aiao-media-ci ;;
    *) echo "$1/$name" ;;
  esac
}
is_fork() { [ "$(gh api "repos/$(fork_of "$1")" --jq '.parent.full_name // ""' 2>/dev/null)" = "$repo" ]; }
open_pr() { gh pr list -R "$(fork_of "$1")" --head "$branch" --json url --jq '.[0].url // empty' 2>/dev/null; }
# 并发按账号算，所以把这个账号的几个 fork 一起数。
unfinished() {
  local total=0 fork status count
  for fork in $(gh repo list "$1" --fork --json name --jq '.[].name | select(startswith("aiao"))' 2>/dev/null); do
    for status in queued in_progress; do
      count=$(gh api "repos/$1/$fork/actions/runs?status=$status&per_page=1" --jq .total_count 2>/dev/null || echo 0)
      total=$((total + count))
    done
  done
  echo "$total"
}

owner=${1:-}
if [ -z "$owner" ]; then
  least=
  for candidate in Jimmysh hero63418 aiao-fans; do
    is_fork "$candidate" || continue
    if [ -n "$(open_pr "$candidate")" ]; then owner=$candidate; break; fi
    count=$(unfinished "$candidate")
    echo "$candidate：没跑完的 CI $count 轮"
    if [ -z "$least" ] || [ "$count" -lt "$least" ]; then least=$count; owner=$candidate; fi
  done
fi
[ -n "$owner" ] && is_fork "$owner" || die "没有能用的 fork：${owner:-几个账号都没有} / $name"
fork=$(fork_of "$owner")
url="git@github.com:$fork.git"

# 影响范围按 fork 的 main 算，落后了就同步。
upstream_main=$(gh api "repos/$repo/commits/main" --jq .sha 2>/dev/null)
fork_main=$(gh api "repos/$fork/commits/main" --jq .sha 2>/dev/null)
[ "$upstream_main" = "$fork_main" ] || gh repo sync "$fork" --branch main

# 包图门禁要读发布标签，fork 默认没有。
if [ "$name" = aiao ]; then
  tags=$(git ls-remote --tags "git@github.com:$repo.git" 'refs/tags/v*' | awk '$2 !~ /\^\{\}$/ { print $2 }')
  for tag in $tags; do
    git rev-parse -q --verify "$tag" >/dev/null || git fetch -q "git@github.com:$repo.git" "$tag:$tag"
  done
  # shellcheck disable=SC2086
  git push -q "$url" $tags
fi

git push -q "$url" "+HEAD:refs/heads/$branch"

pr=$(open_pr "$owner")
if [ -z "$pr" ]; then
  # 标题有门禁，用上游 PR 的；上游还没有 PR 就用最后一个提交的。
  upstream=$(gh pr list -R "$repo" --head "$branch" --json title,url --jq '.[0] // empty | "\(.url)\t\(.title)"' 2>/dev/null)
  title=${upstream#*$'\t'}
  [ -n "$title" ] || title=$(git log -1 --format=%s)
  body="只用来跑 CI，不在这里合并。上游：${upstream%%$'\t'*}"
  [ -n "$upstream" ] || body='只用来跑 CI，不在这里合并。跑绿以后再推到上游开 PR。'
  gh pr create -R "$fork" --base main --head "$branch" --draft --title "$title" --body "$body" >/dev/null 2>&1 ||
    die "PR 没开成，到 https://github.com/$fork 看原因"
  pr=$(open_pr "$owner")
fi
echo "$pr"
echo "看结果：gh pr checks ${pr##*/} -R $fork"
