#!/bin/bash
# e2e 的服务端：灌入表结构、建好管理员账号、写 .dev.vars，再用 wrangler 以构建产物起 Worker（静态资源 + 信令 DO + 本地 R2），与线上同构。
#
# CI：supabase action 已起好 docker-compose.ci.yml 的默认栈（VITE_SUPABASE_URL / VITE_SUPABASE_KEY 由 workflow 给出）；
# 本地：起本 checkout 专属的隔离栈。Durable Object 与 R2 的本地状态每次放进新的临时目录，用例之间互不残留。
# 用例要检查落盘与日志时（governance-privacy.spec.ts），经 P2P_E2E_AUDIT_DIR 指定一个空目录：状态在 state/，日志在 worker.log。

set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
PORT="${P2P_E2E_PORT:-4382}"

if [ -n "${CI:-}" ]; then
  # 表结构由 supabase action 的初始化链建好（与 docker/init-db.sh 同一条链）
  export P2P_SUPABASE_URL="$VITE_SUPABASE_URL" P2P_SUPABASE_ANON_KEY="$VITE_SUPABASE_KEY"
else
  bash "$APP_DIR/scripts/supabase-up.sh"
fi

# 管理后台的 e2e 需要一个管理员：ADMIN_USER_IDS 在 Worker 启动时读入，所以账号得先于 Worker 建好，
# 再把 Supabase 分配的真实 id 交给 dev-vars.mjs（脚本把 id 打印在 stdout，日志在 stderr）
P2P_ADMIN_USER_IDS="$(node "$APP_DIR/scripts/e2e-admin-user.mjs")"
export P2P_ADMIN_USER_IDS
node "$APP_DIR/scripts/dev-vars.mjs"

if [ -n "${P2P_E2E_AUDIT_DIR:-}" ]; then
  STATE_DIR="$P2P_E2E_AUDIT_DIR/state"
  exec > >(tee "$P2P_E2E_AUDIT_DIR/worker.log") 2>&1
else
  STATE_DIR="$(mktemp -d)"
fi
cd "$APP_DIR"
exec ./node_modules/.bin/wrangler dev --port "$PORT" --ip 127.0.0.1 --host "127.0.0.1:$PORT" --show-interactive-dev-session=false --persist-to "$STATE_DIR"
