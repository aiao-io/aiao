---
id: RV-01a26df654e1761c92736f06111a6064
title: '购物车的上限触发器透露别人的购物车满没满'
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

# RV-01a26df654e1761c92736f06111a6064：购物车的上限触发器透露别人的购物车满没满

## 问题与影响

上限触发器是定义者权限，在行级安全的 WITH CHECK 拒绝之前就按 `NEW."userId"` 数行数与写入次数。登录账号往别人的购物车插一行，对方的购物车满时得到「cart can hold at most…」，没满时得到行级安全的报错，能据此判断别人的购物车满没满、写入是否到了上限，违背 ADMIN-US-285 AC#8、AC#17 的意图。

## 证据与根因

`202612130285_storefront_cart.sql:91-105`（60afbdaa5623b2a176996f618f9d77e7940cc9ee）。评审者对一个满了的账号与一个空的账号各插一行，报错不同。

## 修复方向

触发器在所属用户不是调用者时直接放行，交给行级安全拒绝。

## 处理记录

### EV-01a26df654e1761c92736f06111a6064-1：发现

- 时间：2026-12-13T08:10+08:00
- 操作：review/independent（ADMIN-EPIC-011 交付前提的独立安全评审）
- 执行者：ai；anthropic/claude-opus-5-5（独立评审子代理）；会话 unknown
- 输入快照：60afbdaa5623b2a176996f618f9d77e7940cc9ee
- 输出快照：60afbdaa5623b2a176996f618f9d77e7940cc9ee
- 状态：未登记 → Open
- 结论：上限触发器是定义者权限，在行级安全的 WITH CHECK 拒绝之前就按 `NEW."userId"` 数行数与写入次数。登录账号往别人的购物车插一行，对方的购物车满时得到「cart can hold at most…」，没满时得到行级安全的报错，能据此判断别人的购物车满没满、写入是否到了上限，违背 ADMIN-US-285 AC#8、AC#17 的意图。
- 验证：在一次性 `supabase/postgres:17.6.1.136` 库上经 `installAdmin()` 安装后以 `SET ROLE` 与 JWT 声明模拟调用者复现
- 剩余事项：修复并补回归

### EV-01a26df654e1761c92736f06111a6064-2：修复

- 时间：2026-12-13T08:40+08:00
- 操作：fix
- 执行者：ai；anthropic/claude-opus-5-5；会话 unknown
- 输入快照：60afbdaa5623b2a176996f618f9d77e7940cc9ee
- 输出快照：88ee5d542
- 状态：Open → Fixed
- 结论：`check_cart_quantity` 与 `count_cart_write` 在 `NEW."userId"` 不是 `auth.uid()` 时不核对、不计数；回归用例「往别人的购物车写：别人的购物车满没满，报错都一样」。
- 验证：`pnpm exec vitest run --config vitest.integration.config.mts src/server/install.integration.spec.ts src/server/storefront.integration.spec.ts src/server/orders.integration.spec.ts src/server/catalog-publish.integration.spec.ts`（协作包目录）76 条全部通过
- 剩余事项：独立复核之后改为 Resolved

### EV-01a26df654e1761c92736f06111a6064-3：复核

- 时间：2026-12-13T13:59+08:00
- 操作：review/independent verify
- 执行者：ai；anthropic/claude-opus-5-5（独立评审子代理，没有参与修复）；会话 unknown
- 输入快照：88ee5d542991e1cbd6a000d003757ea3ede50cb8
- 输出快照：88ee5d542991e1cbd6a000d003757ea3ede50cb8（只写评审记录，不改代码）
- 状态：Fixed → Resolved
- 结论：修复有效。两个触发器在 `NEW."userId"` 不是调用者时直接返回，不读别人的行数与写入次数。行级安全的 WITH CHECK 先于 AFTER 计数，写别人的行一律只得到行级安全的报错。
- 验证：在一次性 `supabase/postgres:17.6.1.136` 容器（`docker run --rm -d -p 127.0.0.1::5432 -e POSTGRES_PASSWORD=x`）上，以 supabase_admin 执行 `installRealtime()` 并补 `auth.users.email_confirmed_at`，再以 postgres 经 88ee5d542 的 `dist/server/server/install.js`（已含 `occupied`，未重新构建）`installAdmin()` 安装；调用者以 `SET LOCAL ROLE` 加 `request.jwt.claim.sub` / `request.jwt.claim.role` 模拟。探针脚本 `scratchpad/secrev/verify.mjs` 与 `verify-order.mjs`（评审会话的临时目录，不入库），容器用完已删除。`max_rows = 2`，用户 V 自己插满两行，第三行被拒（`cart-rows`），说明本人的上限仍然生效。之后攻击者 A 分四次插入，四次都得到同一条 `42501 new row violates row-level security policy for table "storefront_cart_items"`，V 的写入次数不变：
  - `userId = V`（购物车已满）；
  - `userId = W`（购物车是空的）；
  - `userId = V`、数量 5000；
  - `userId = W`、数量 5000。
    修复前 V 已满时得到的是 `cart can hold at most 2 items | cart-rows`。
- 剩余事项：无。
