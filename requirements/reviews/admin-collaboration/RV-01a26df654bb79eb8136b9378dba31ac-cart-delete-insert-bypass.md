---
id: RV-01a26df654bb79eb8136b9378dba31ac
title: '删除与插入同一行并发时，购物车的数量与写入频率核对被跳过'
project: 'admin-collaboration'
status: Resolved
severity: 'P3'
anchors: ['rxdb-admin-template/supabase/migrations/202612130285_storefront_cart.sql#check_cart_write']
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

# RV-01a26df654bb79eb8136b9378dba31ac：删除与插入同一行并发时，购物车的数量与写入频率核对被跳过

## 问题与影响

触发器在看得到同一标识的行时跳过全部核对（为 INSERT … ON CONFLICT 写的），表上又没有数量的 CHECK。一个事务删掉行、未提交，另一个事务插入同一行并带极大的数量，提交之后数量照写、写入计数不变。只影响本人的购物车（结算另核对数量），但写入频率上限被绕过。

## 证据与根因

`202612130285_storefront_cart.sql:83`（60afbdaa5623b2a176996f618f9d77e7940cc9ee）。评审者复现出数量 2,000,000,000 的行，计数前后都是 2。

## 修复方向

数量在 BEFORE 一侧每次都核对并加表上的 CHECK；行数与写入次数改在 AFTER 触发器里数，只数真正写下的行。

## 处理记录

### EV-01a26df654bb79eb8136b9378dba31ac-1：发现

- 时间：2026-12-13T08:10+08:00
- 操作：review/independent（ADMIN-EPIC-011 交付前提的独立安全评审）
- 执行者：ai；anthropic/claude-opus-5-5（独立评审子代理）；会话 unknown
- 输入快照：60afbdaa5623b2a176996f618f9d77e7940cc9ee
- 输出快照：60afbdaa5623b2a176996f618f9d77e7940cc9ee
- 状态：未登记 → Open
- 结论：触发器在看得到同一标识的行时跳过全部核对（为 INSERT … ON CONFLICT 写的），表上又没有数量的 CHECK。一个事务删掉行、未提交，另一个事务插入同一行并带极大的数量，提交之后数量照写、写入计数不变。只影响本人的购物车（结算另核对数量），但写入频率上限被绕过。
- 验证：在一次性 `supabase/postgres:17.6.1.136` 库上经 `installAdmin()` 安装后以 `SET ROLE` 与 JWT 声明模拟调用者复现
- 剩余事项：修复并补回归

### EV-01a26df654bb79eb8136b9378dba31ac-2：修复

- 时间：2026-12-13T08:40+08:00
- 操作：fix
- 执行者：ai；anthropic/claude-opus-5-5；会话 unknown
- 输入快照：60afbdaa5623b2a176996f618f9d77e7940cc9ee
- 输出快照：88ee5d542
- 状态：Open → Fixed
- 结论：迁移 `202612130285` 换成 `check_cart_quantity`（BEFORE，每次核对数量）与 `count_cart_write`（AFTER，数行数与写入次数），表上加 `CHECK (quantity BETWEEN 1 AND 999)`；回归用例「改一行已有的购物车把数量改到上限之外」。
- 验证：`pnpm exec vitest run --config vitest.integration.config.mts src/server/install.integration.spec.ts src/server/storefront.integration.spec.ts src/server/orders.integration.spec.ts src/server/catalog-publish.integration.spec.ts`（协作包目录）76 条全部通过
- 剩余事项：独立复核之后改为 Resolved

### EV-01a26df654bb79eb8136b9378dba31ac-3：复核

- 时间：2026-12-13T13:59+08:00
- 操作：review/independent verify
- 执行者：ai；anthropic/claude-opus-5-5（独立评审子代理，没有参与修复）；会话 unknown
- 输入快照：88ee5d542991e1cbd6a000d003757ea3ede50cb8
- 输出快照：88ee5d542991e1cbd6a000d003757ea3ede50cb8（只写评审记录，不改代码）
- 状态：Fixed → Resolved
- 结论：修复有效。
  - `check_cart_quantity`（BEFORE）不再因行已存在而跳过；表上另有 `CHECK (quantity BETWEEN 1 AND 999)`。
  - `count_cart_write`（AFTER）只对真正写下的行计数：删除之后再插入同一行照常计数，`INSERT … ON CONFLICT DO UPDATE` 只计一次。
- 验证：在一次性 `supabase/postgres:17.6.1.136` 容器（`docker run --rm -d -p 127.0.0.1::5432 -e POSTGRES_PASSWORD=x`）上，以 supabase_admin 执行 `installRealtime()` 并补 `auth.users.email_confirmed_at`，再以 postgres 经 88ee5d542 的 `dist/server/server/install.js`（已含 `occupied`，未重新构建）`installAdmin()` 安装；调用者以 `SET LOCAL ROLE` 加 `request.jwt.claim.sub` / `request.jwt.claim.role` 模拟。探针脚本 `scratchpad/secrev/verify.mjs` 与 `verify-order.mjs`（评审会话的临时目录，不入库），容器用完已删除。复现原竞态：连接 A 删除自己的一行不提交，连接 B 以同一标识插入；放开 A 之后看 B 的结果。
  - 数量 2000000000：被拒（`42501 cart quantity must be between 1 and 999`），写入次数不变。修复前同一探针落库成 2000000000、写入次数不变。
  - 数量 2：成功，写入次数 2 → 3。
  - 把配置上限调到 10、数量 50：被拒（`between 1 and 10`）。
  - 对已有行 upsert 数量 4000：被拒；upsert 数量 3：成功，写入次数只加 1。
- 剩余事项：无。
