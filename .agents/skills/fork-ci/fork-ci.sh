#!/usr/bin/env bash
# 把当前提交推到一个 fork，在那里开（或更新）只跑 CI 的草稿 PR。规则见同目录 SKILL.md。
#
#   fork-ci.sh [Jimmysh|aiao-fans|aiao-family|onemoon|hero63418]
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

# 分数越低越先用：这个分支已经有 PR 的记 -1，其余是没跑完的 CI 轮数。
score() {
  local count=-1
  is_fork "$1" || return 0
  if [ -z "$(open_pr "$1")" ]; then
    count=$(unfinished "$1")
    # 官方上限是 20 个并发，这几个账号实测只有 5～8 个，排在后面。
    case $1 in aiao-fans | aiao-family | hero63418) count=$((count + 2)) ;; esac
  fi
  echo "$count $1"
}

owner=${1:-}
if [ -z "$owner" ]; then
  scores=$(for account in Jimmysh aiao-fans aiao-family onemoon hero63418; do score "$account" & done; wait)
  scores=$(sort -n <<<"$scores")
  echo "$scores"
  owner=$(awk 'NR == 1 { print $2 }' <<<"$scores")
fi
[ -n "$owner" ] && is_fork "$owner" || die "没有能用的 fork：${owner:-几个账号都没有} / $name"
fork=$(fork_of "$owner")
url="git@github.com:$fork.git"

# 影响范围按 fork 的 main 算，先对齐。不用 gh repo sync：上游改过工作流文件时，它要额外的授权范围。
git fetch -q "git@github.com:$repo.git" main
git push -q "$url" FETCH_HEAD:refs/heads/main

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
  # CI 读的是开 PR 那一刻的标题：不合规会停在第一步，事后改标题也要关掉再打开才生效。
  if [ -f scripts/commit-lint.mjs ] && ! node scripts/commit-lint.mjs --message="$title" >/dev/null 2>&1; then
    title=$(git log --no-merges --format=%s origin/main..HEAD | while IFS= read -r subject; do
      if node scripts/commit-lint.mjs --message="$subject" >/dev/null 2>&1; then echo "$subject"; break; fi
    done)
    [ -n "$title" ] || die '没有一条提交的标题合规，先用 scripts/commit-lint.mjs --message="…" 校验后再提交'
  fi
  body="只用来跑 CI，不在这里合并。上游：${upstream%%$'\t'*}"
  [ -n "$upstream" ] || body='只用来跑 CI，不在这里合并。跑绿以后再推到上游开 PR。'
  gh pr create -R "$fork" --base main --head "$branch" --draft --title "$title" --body "$body" >/dev/null 2>&1 ||
    die "PR 没开成，到 https://github.com/$fork 看原因"
  pr=$(open_pr "$owner")
fi
echo "$pr"

started=0
for _ in 1 2 3 4 5 6; do
  started=$(gh api "repos/$fork/actions/runs?head_sha=$(git rev-parse HEAD)&per_page=1" --jq .total_count 2>/dev/null || echo 0)
  if [ "$started" -gt 0 ]; then break; fi
  sleep 5
done
[ "$started" -gt 0 ] || die "CI 没有启动。让仓库主人到 https://github.com/$fork/actions 打开 Actions，或者换一个账号"
echo "看结果：gh pr checks ${pr##*/} -R $fork"
