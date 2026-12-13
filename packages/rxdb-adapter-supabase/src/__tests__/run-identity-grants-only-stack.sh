#!/usr/bin/env bash
# US-238 AC#6：在只部署「只接身份与授权」最小安装集的一次性 Supabase 栈上跑真栈用例。
#
# 起一个与本 checkout 共享测试栈互不相干的隔离栈（另一个 SUPABASE_CI_ID，见 docker/supabase-ci-identity.sh），
# 不装参考 SQL（SUPABASE_CI_INIT=none），只装：
#   - 这套 compose 栈自己的基础设施：Realtime 服务的 _realtime schema（00），以及 PostgREST 配置里暴露、
#     却由参考 SQL 建的 shop / p2p 两个空 schema（缺了 PostgREST 加载不了 schema 缓存）。它们都不属于 RxDB：
#     真实的空 Supabase 项目本来就有能用的 Realtime 与 PostgREST；
#   - 文档列出的最小安装集 docker/sql/production/rxdb-identity-grants-only.sql。
# 核对库里确实只有这两个授权函数、没有日志同步的对象，再对它跑 identity-grants-only-stack.spec.ts，最后整栈 down -v。
#
# 用法：pnpm nx run rxdb-adapter-supabase:test-identity-grants-only-stack
# 退出码非 0 = 回归失败。无论成败都清理自己起的栈，不碰别的栈。

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../../../.." && pwd -P)"
DOCKER_DIR="$REPO_ROOT/docker"
SPEC='src/__tests__/identity-grants-only-stack.spec.ts'
EXPECTED_FUNCTIONS='rxdb_caller_grants,rxdb_caller_scopes'

# 每次运行一个新标识：compose 项目、容器名与状态文件都由它派生
export SUPABASE_CI_ID="us238-grants-only-$$"
export SUPABASE_CI_INIT=none

cleanup() {
  "$DOCKER_DIR/supabase-ci-down.sh" > /dev/null 2>&1 || echo "⚠️ 一次性栈没清理掉：$SUPABASE_CI_ID" >&2
}
trap cleanup EXIT

"$DOCKER_DIR/supabase-ci-up.sh"
# shellcheck source=/dev/null
source "$DOCKER_DIR/supabase-ci-identity.sh"

psql_as() {
  local user="$1"
  shift
  docker compose -p "$SUPABASE_CI_PROJECT_NAME" -f "$DOCKER_DIR/docker-compose.ci.yml" \
    exec -T db psql -X -q -v ON_ERROR_STOP=1 -U "$user" -d postgres "$@"
}

echo "📦 本栈基础设施：Realtime 的 _realtime 与 PostgREST 暴露的空 schema"
psql_as supabase_admin < "$DOCKER_DIR/sql/00-realtime-schema.sql" > /dev/null
psql_as postgres -c 'CREATE SCHEMA IF NOT EXISTS shop; CREATE SCHEMA IF NOT EXISTS p2p;' > /dev/null

echo "📦 最小安装集：docker/sql/production/rxdb-identity-grants-only.sql"
psql_as postgres --single-transaction < "$DOCKER_DIR/sql/production/rxdb-identity-grants-only.sql" > /dev/null

echo "🔎 核对：public 里的 RxDB 对象只有两个授权函数"
functions="$(psql_as postgres -tA -c "
  SELECT COALESCE(pg_catalog.string_agg(proname, ',' ORDER BY proname), '')
  FROM pg_catalog.pg_proc
  WHERE pronamespace = 'public'::regnamespace AND proname LIKE 'rxdb\_%'")"
relations="$(psql_as postgres -tA -c "
  SELECT COALESCE(pg_catalog.string_agg(relname, ',' ORDER BY relname), '')
  FROM pg_catalog.pg_class
  WHERE relnamespace = 'public'::regnamespace AND relname LIKE 'rxdb\_%'")"
if [ "$functions" != "$EXPECTED_FUNCTIONS" ] || [ -n "$relations" ]; then
  echo "🔴 一次性栈上不止最小安装集：functions=[$functions] relations=[$relations]" >&2
  exit 1
fi

# PostgREST 可能在 schema 建好之前就启动了：通知它重载，直到 REST 认出授权函数（anon 调用得到空数组）
url="$("$DOCKER_DIR/supabase-ci-url.sh")"
anon_key="$(grep 'SUPABASE_ANON_KEY:' "$DOCKER_DIR/docker-compose.ci.yml" | head -1 | sed 's/.*SUPABASE_ANON_KEY:[[:space:]]*//')"
rest_wait_seconds="${SUPABASE_REST_WAIT_SECONDS:-120}"
rest_deadline=$((SECONDS + rest_wait_seconds))
until [ "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$url/rest/v1/rpc/rxdb_caller_grants" \
  -H "apikey: $anon_key" -H "Authorization: Bearer $anon_key" -H 'Content-Type: application/json' -d '{}')" = '200' ]; do
  if [ "$SECONDS" -ge "$rest_deadline" ]; then
    echo "🔴 PostgREST 在 ${rest_wait_seconds} 秒内没有认出 rxdb_caller_grants()" >&2
    exit 1
  fi
  psql_as postgres -c "NOTIFY pgrst, 'reload schema'" > /dev/null
  sleep 2
done
echo "✅ 最小安装集就绪：$url"

# 依赖的构建由本 target 的 dependsOn 负责；排除任务依赖，test-env 不必再起一遍栈。跳过缓存：同一份用例在共享栈上跑过的结果不算数
cd "$REPO_ROOT"
pnpm nx run rxdb-adapter-supabase:test --excludeTaskDependencies --skip-nx-cache --output-style=static -- "$SPEC"
