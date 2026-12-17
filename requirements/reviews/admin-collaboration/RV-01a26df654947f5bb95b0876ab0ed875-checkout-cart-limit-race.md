---
id: RV-01a26df654947f5bb95b0876ab0ed875
title: '结算与购物车的上限先查后写，并发请求能一起越过'
project: 'admin-collaboration'
status: Resolved
severity: 'P3'
anchors:
  [
    'rxdb-admin-template/supabase/migrations/202612130286_storefront_checkout.sql#storefront_place_order',
    'rxdb-admin-template/supabase/migrations/202612130285_storefront_cart.sql#check_cart_write'
  ]
affected_projects: []
related_findings: []
found_on_branch: 'refs/heads/claude/rxdb-admin-template-features-43826c'
found_view: commit
found_snapshot: '60afbdaa5623b2a176996f618f9d77e7940cc9ee'
found_range: branch
found_base: '6a45bf46d'
created: 2026-12-13
updated: 2026-12-13
pr: null
---

# RV-01a26df654947f5bb95b0876ab0ed875：结算与购物车的上限先查后写，并发请求能一起越过

## 问题与影响

待处理订单数、最近 24 小时下单次数与购物车行数都在没有按账号加锁的情况下先数后写，同一个账号的并发请求各自看不到对方未提交的行，每一轮能超出大约在途请求数。

## 证据与根因

`202612130286_storefront_checkout.sql:201-208`、`202612130285_storefront_cart.sql:91-95`（60afbdaa5623b2a176996f618f9d77e7940cc9ee）。评审者在 `max_pending=1` 时并发两次下单，两张都成了待处理。

## 修复方向

数之前按账号取事务级咨询锁。

## 处理记录

### EV-01a26df654947f5bb95b0876ab0ed875-1：发现

- 时间：2026-12-13T08:10+08:00
- 操作：review/independent（ADMIN-EPIC-011 交付前提的独立安全评审）
- 执行者：ai；anthropic/claude-opus-5-5（独立评审子代理）；会话 unknown
- 输入快照：60afbdaa5623b2a176996f618f9d77e7940cc9ee
- 输出快照：60afbdaa5623b2a176996f618f9d77e7940cc9ee
- 状态：未登记 → Open
- 结论：待处理订单数、最近 24 小时下单次数与购物车行数都在没有按账号加锁的情况下先数后写，同一个账号的并发请求各自看不到对方未提交的行，每一轮能超出大约在途请求数。
- 验证：在一次性 `supabase/postgres:17.6.1.136` 库上经 `installAdmin()` 安装后以 `SET ROLE` 与 JWT 声明模拟调用者复现
- 剩余事项：修复并补回归

### EV-01a26df654947f5bb95b0876ab0ed875-2：修复

- 时间：2026-12-13T08:40+08:00
- 操作：fix
- 执行者：ai；anthropic/claude-opus-5-5；会话 unknown
- 输入快照：60afbdaa5623b2a176996f618f9d77e7940cc9ee
- 输出快照：88ee5d542
- 状态：Open → Fixed
- 结论：结算按 `admin-checkout:<用户>` 取 `pg_advisory_xact_lock`，购物车的计数触发器按 `admin-cart:<用户>` 取锁；回归用例「同一个账号并发结算」：三个并发请求只有一张生效。
- 验证：`pnpm exec vitest run --config vitest.integration.config.mts src/server/install.integration.spec.ts src/server/storefront.integration.spec.ts src/server/orders.integration.spec.ts src/server/catalog-publish.integration.spec.ts`（协作包目录）76 条全部通过
- 剩余事项：独立复核之后改为 Resolved

### EV-01a26df654947f5bb95b0876ab0ed875-3：复核

- 时间：2026-12-13T13:59+08:00
- 操作：review/independent verify
- 执行者：ai；anthropic/claude-opus-5-5（独立评审子代理，没有参与修复）；会话 unknown
- 输入快照：88ee5d542991e1cbd6a000d003757ea3ede50cb8
- 输出快照：88ee5d542991e1cbd6a000d003757ea3ede50cb8（只写评审记录，不改代码）
- 状态：Fixed → Resolved
- 结论：修复有效。结算在核对上限之前取 `admin-checkout:<用户>` 的事务级咨询锁，购物车的 AFTER 计数触发器在计数之前取 `admin-cart:<用户>` 的锁。并发的第二个请求要等第一个提交，之后的读取已经看得到它。
  - 锁只按调用者自己的标识取：写别人的行在取锁之前就返回，所以不能拿别人的锁来卡住别人。
  - 购物车锁 → 日志锁、结算锁 → 日志锁，两边的加锁顺序不成环。
- 验证：在一次性 `supabase/postgres:17.6.1.136` 容器（`docker run --rm -d -p 127.0.0.1::5432 -e POSTGRES_PASSWORD=x`）上，以 supabase_admin 执行 `installRealtime()` 并补 `auth.users.email_confirmed_at`，再以 postgres 经 88ee5d542 的 `dist/server/server/install.js`（已含 `occupied`，未重新构建）`installAdmin()` 安装；调用者以 `SET LOCAL ROLE` 加 `request.jwt.claim.sub` / `request.jwt.claim.role` 模拟。探针脚本 `scratchpad/secrev/verify.mjs` 与 `verify-order.mjs`（评审会话的临时目录，不入库），容器用完已删除。
  - 结算：`max_pending = 1`，第一个 `storefront_place_order` 不提交，第二个并发发出；放开第一个之后，第二个以 `ZA286 … limit` 被拒，这个用户的待处理订单只有 1 张。修复前同一探针得到 2 张。
  - 购物车：`max_rows = 1`，两个并发插入；第二个以 `42501 cart can hold at most 1 items` 被拒，行数为 1。
- 剩余事项：无。
