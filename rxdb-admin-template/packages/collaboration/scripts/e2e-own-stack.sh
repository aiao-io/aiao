#!/usr/bin/env bash
# 三端协作 E2E 在一次性 Supabase 栈上跑（负责人 2026-11-29 定，ADMIN-US-224）。
#
# 产品迁移定义了 public.rxdb_caller_grants()（团队库的授权快照来源），而本 checkout 的共享测试栈上，平台演示
# （apps/dev-rxdb-supabase/supabase/catalog-demo.sql）覆盖着同一个函数，平台的租户用例依赖它：在共享栈上跑会把它换掉。
# 这里每次起一个新的隔离栈（另一个 SUPABASE_CI_ID，见 docker/supabase-ci-identity.sh），不装平台的参考 SQL
# （SUPABASE_CI_INIT=none），只补这套 compose 栈自己的基础设施：
#   - PostgREST 配置里暴露、由平台参考 SQL 建的 shop / p2p 两个空 schema（缺了 PostgREST 加载不了 schema 缓存）；
#   - 等 Realtime 服务建好 realtime.messages 与 realtime.send（产品迁移的频道授权建在它们上面）。
# 真实的空 Supabase 项目本来就有这些。产品迁移由 scripts/browser-server.mjs 在启动时执行：团队的 Supabase 项目只部署产品迁移
# （ADMIN-US-224 AC#6）。跑完核对库里 RxDB 的对象只有产品迁移的授权函数，最后整栈 down -v。
#
# 三端全栈用例入口（ADMIN-US-225）：外壳用例（e2e/shell/）与协作用例三端各跑一遍，跑完按 JSON 报告比对三端的用例文件、
# 标题与结果（scripts/framework-parity.mjs），某端缺用例、独有用例、按端跳过或结果不一致都算失败。
#
# 用法：pnpm nx run rxdb-admin-template-fullstack-e2e:e2e [-- <playwright 参数>]；
# Edge 命令入口：rxdb-admin-template-fullstack-e2e:e2e:edge。
# 退出码非 0 = 用例或核对失败。无论成败都清理自己起的栈，不碰别的栈。

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
PACKAGE_DIR="$(cd "$SCRIPT_DIR/.." && pwd -P)"
REPO_ROOT="$(cd "$PACKAGE_DIR/../../.." && pwd -P)"
DOCKER_DIR="$REPO_ROOT/docker"

# 每次运行一个新标识：compose 项目、容器名与状态文件都由它派生；browser-server.mjs 按同一个标识找栈
export SUPABASE_CI_ID="admin-e2e-$$"
export SUPABASE_CI_INIT=none

# 走到最后一步才算跑完。macOS 自带的 bash 3.2 在 set -u 的展开错误之后交给 EXIT trap 的 $? 是 0：
# 没走到最后一步就退出的，一律按失败退出，不让半途中断的运行报成功
finished=false
cleanup() {
  local status=$?
  "$DOCKER_DIR/supabase-ci-down.sh" > /dev/null 2>&1 || echo "⚠️ 一次性栈没清理掉：${SUPABASE_CI_ID}" >&2
  if [ "$finished" != true ] && [ "$status" -eq 0 ]; then
    echo "🔴 没跑完就退出了（见上面的报错）" >&2
    status=1
  fi
  exit "$status"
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

echo "📦 本栈基础设施：PostgREST 暴露的空 schema"
psql_as postgres -c 'CREATE SCHEMA IF NOT EXISTS shop; CREATE SCHEMA IF NOT EXISTS p2p;' > /dev/null

realtime_wait_seconds="${SUPABASE_REALTIME_WAIT_SECONDS:-120}"
realtime_deadline=$((SECONDS + realtime_wait_seconds))
echo "⏳ 等 Realtime 建好 realtime.messages 与 realtime.send"
until [ "$(psql_as postgres -tA -c "
  SELECT pg_catalog.to_regclass('realtime.messages') IS NOT NULL
    AND pg_catalog.to_regprocedure('realtime.send(jsonb,text,text,boolean)') IS NOT NULL" 2> /dev/null)" = 't' ]; do
  if [ "$SECONDS" -ge "$realtime_deadline" ]; then
    echo "🔴 Realtime 在 ${realtime_wait_seconds} 秒内没有建好 realtime.messages / realtime.send" >&2
    exit 1
  fi
  sleep 2
done
# PostgREST 可能在 schema 建好之前就启动了：让它重载，产品迁移之后 browser-server.mjs 再等投影可见
psql_as postgres -c "NOTIFY pgrst, 'reload schema'" > /dev/null
echo "✅ 一次性栈就绪：$("$DOCKER_DIR/supabase-ci-url.sh")（${SUPABASE_CI_PROJECT_NAME}）"

status=0
# 三端比对读 JSON 报告：调用方没指定报告位置时写到临时目录
report_dir="$(mktemp -d)"
export ADMIN_E2E_REPORT="${ADMIN_E2E_REPORT:-$report_dir/fullstack-e2e.json}"
(cd "$PACKAGE_DIR" && pnpm exec playwright test --config playwright.config.ts "$@") || status=$?

# 只调试一端（参数里带 --project）时没有可比的另两端，跳过比对并写明；完整入口始终比对
only_project=false
for argument in "$@"; do
  case "$argument" in --project | --project=*) only_project=true ;; esac
done
if [ "$only_project" = true ]; then
  echo "⚠️ 指定了 --project：只跑了部分端，跳过三端比对（完整入口不带 --project）"
elif [ -f "$ADMIN_E2E_REPORT" ]; then
  echo "🔎 核对：三端执行的用例文件、标题与结果一致（ADMIN-US-225 AC#7）"
  node "$SCRIPT_DIR/framework-parity.mjs" "$ADMIN_E2E_REPORT" || status=1
else
  echo "🔴 没有生成 JSON 报告：${ADMIN_E2E_REPORT}" >&2
  status=1
fi

echo "🔎 核对：public 里 RxDB 的对象只有产品迁移的授权函数（ADMIN-US-224 AC#6）"
functions="$(psql_as postgres -tA -c "
  SELECT COALESCE(pg_catalog.string_agg(proname, ',' ORDER BY proname), '')
  FROM pg_catalog.pg_proc
  WHERE pronamespace = 'public'::regnamespace AND proname LIKE 'rxdb\_%'")"
relations="$(psql_as postgres -tA -c "
  SELECT COALESCE(pg_catalog.string_agg(relname, ',' ORDER BY relname), '')
  FROM pg_catalog.pg_class
  WHERE relnamespace = 'public'::regnamespace AND relname LIKE 'rxdb\_%'")"
if [ "$functions" != 'rxdb_caller_grants' ] || [ -n "$relations" ]; then
  echo "🔴 一次性栈上不止产品迁移：functions=[${functions}] relations=[${relations}]" >&2
  status=1
fi

finished=true
exit "$status"
