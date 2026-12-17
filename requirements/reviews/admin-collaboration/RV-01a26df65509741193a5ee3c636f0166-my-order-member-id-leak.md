---
id: RV-01a26df65509741193a5ee3c636f0166
title: '订单副本与它的变更历史把处理订单的成员标识交给下单的用户'
project: 'admin-collaboration'
status: Resolved
severity: 'P3'
anchors:
  [
    'rxdb-admin-template/supabase/migrations/202612130286_storefront_checkout.sql#order_changed',
    'docker/sql/04-rxdb-utils-functions.sql#rxdb_caller_can_edit'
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

# RV-01a26df65509741193a5ee3c636f0166：订单副本与它的变更历史把处理订单的成员标识交给下单的用户

## 问题与影响

`order_changed()` 把订单的 `updatedBy`（处理订单的成员）抄进订单副本的写入人列；平台默认的 `rxdb_caller_can_edit` 又对本人分区的行开放变更历史，历史里的操作者就是成员。下单的用户因此看得到处理订单的成员的用户标识，违背 ADMIN-US-286「副本只有对外字段」。

## 证据与根因

`202612130286_storefront_checkout.sql:105`（60afbdaa5623b2a176996f618f9d77e7940cc9ee）；`docker/sql/04-rxdb-utils-functions.sql:1818-1846`。评审者在成员确认订单之后，从用户的副本读到成员的标识，`rxdb_entity_history` 也以 actor 返回成员。

## 修复方向

副本的写入人记成下单的用户；覆盖 `rxdb_caller_can_edit` 让订单副本一律不能编辑（历史不开放）。

## 处理记录

### EV-01a26df65509741193a5ee3c636f0166-1：发现

- 时间：2026-12-13T08:10+08:00
- 操作：review/independent（ADMIN-EPIC-011 交付前提的独立安全评审）
- 执行者：ai；anthropic/claude-opus-5-5（独立评审子代理）；会话 unknown
- 输入快照：60afbdaa5623b2a176996f618f9d77e7940cc9ee
- 输出快照：60afbdaa5623b2a176996f618f9d77e7940cc9ee
- 状态：未登记 → Open
- 结论：`order_changed()` 把订单的 `updatedBy`（处理订单的成员）抄进订单副本的写入人列；平台默认的 `rxdb_caller_can_edit` 又对本人分区的行开放变更历史，历史里的操作者就是成员。下单的用户因此看得到处理订单的成员的用户标识，违背 ADMIN-US-286「副本只有对外字段」。
- 验证：在一次性 `supabase/postgres:17.6.1.136` 库上经 `installAdmin()` 安装后以 `SET ROLE` 与 JWT 声明模拟调用者复现
- 剩余事项：修复并补回归

### EV-01a26df65509741193a5ee3c636f0166-2：修复

- 时间：2026-12-13T08:40+08:00
- 操作：fix
- 执行者：ai；anthropic/claude-opus-5-5；会话 unknown
- 输入快照：60afbdaa5623b2a176996f618f9d77e7940cc9ee
- 输出快照：88ee5d542
- 状态：Open → Fixed
- 结论：`order_changed()` 写下单的用户；迁移 `202612130286` 覆盖 `public.rxdb_caller_can_edit`，对 `public/MyOrder` 返回 false，其余交回平台默认，安装集核对守住这个覆盖；回归用例「成员处理之后，订单副本的写入人仍是下单的用户」。
- 验证：`pnpm exec vitest run --config vitest.integration.config.mts src/server/install.integration.spec.ts src/server/storefront.integration.spec.ts src/server/orders.integration.spec.ts src/server/catalog-publish.integration.spec.ts`（协作包目录）76 条全部通过
- 剩余事项：独立复核之后改为 Resolved

### EV-01a26df65509741193a5ee3c636f0166-3：复核

- 时间：2026-12-13T13:59+08:00
- 操作：review/independent verify
- 执行者：ai；anthropic/claude-opus-5-5（独立评审子代理，没有参与修复）；会话 unknown
- 输入快照：88ee5d542991e1cbd6a000d003757ea3ede50cb8
- 输出快照：88ee5d542991e1cbd6a000d003757ea3ede50cb8（只写评审记录，不改代码）
- 状态：Fixed → Resolved
- 结论：修复有效。
  - `order_changed()` 把副本的 `createdBy` / `updatedBy` 写成下单的用户。
  - `202612130286` 覆盖的 `public.rxdb_caller_can_edit` 对 `public/MyOrder` 返回 false，用户读不到副本的变更历史（历史表里操作者仍是成员）。
  - 其余实体交回平台默认，本人购物车的历史照常可读。
- 验证：在一次性 `supabase/postgres:17.6.1.136` 容器（`docker run --rm -d -p 127.0.0.1::5432 -e POSTGRES_PASSWORD=x`）上，以 supabase_admin 执行 `installRealtime()` 并补 `auth.users.email_confirmed_at`，再以 postgres 经 88ee5d542 的 `dist/server/server/install.js`（已含 `occupied`，未重新构建）`installAdmin()` 安装；调用者以 `SET LOCAL ROLE` 加 `request.jwt.claim.sub` / `request.jwt.claim.role` 模拟。探针脚本 `scratchpad/secrev/verify.mjs` 与 `verify-order.mjs`（评审会话的临时目录，不入库），容器用完已删除。用户 C 下单之后，成员 M 经 `admin_order_command` 依次确认、写处理备注。
  - 以 C 读 `storefront_my_orders`：`createdBy` 与 `updatedBy` 都是 C，副本里没有 M 的标识。
  - `rxdb_entity_history('public','MyOrder',订单)` 返回 0 行。以迁移所有者查，历史表里这张副本有 3 条、其中有 M 作操作者，可见覆盖确实在起作用。
  - 以 V 读自己购物车行的 `CartItem` 历史，返回 1 行。
- 剩余事项：不阻塞，两点。
  - 升级窗口：平台的 04 脚本会把 `rxdb_caller_can_edit` 换回平台默认，在平台事务提交到产品迁移重跑到 `202612130286` 之间，副本历史里的成员操作者短暂可读。安装集核对能发现覆盖缺失，但挡不住这个窗口。
  - 存量数据：执行过 60afbdaa5 的库里已有副本的 `updatedBy` 若是成员，安装时的修复不会改它，因为 `ON CONFLICT … WHERE` 不比较写入人（`202612130286:110`）。D-31 之下没有存量部署。
