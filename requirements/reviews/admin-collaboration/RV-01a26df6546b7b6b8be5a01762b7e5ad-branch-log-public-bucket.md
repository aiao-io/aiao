---
id: RV-01a26df6546b7b6b8be5a01762b7e5ad
title: '任何登录账号都能经推送入口往非主干分支的日志里写 public 分区'
project: 'admin-collaboration'
status: Resolved
severity: 'P2'
anchors:
  [
    'docker/sql/04-rxdb-utils-functions.sql#rxdb_insert_changes',
    'rxdb-admin-template/supabase/migrations/202612130281_caller_buckets.sql#rxdb_caller_buckets'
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

# RV-01a26df6546b7b6b8be5a01762b7e5ad：任何登录账号都能经推送入口往非主干分支的日志里写 public 分区

## 问题与影响

平台对非主干分支的日志只核对分区是调用者可读的，而分区函数把 `public` 交给每个会话。任何登录账号（含邮箱未验证的）都能调用 `rxdb_mutations` 写一条非主干分支、`public` 分区的日志并触发广播：日志表无限增长、广播扇出，每次追加都占全库的日志锁，购物车的写入频率上限因此可以被绕过。标准客户端按分支拉取，用户端不会应用伪造的删除。

## 证据与根因

`docker/sql/04-rxdb-utils-functions.sql:889`；`rxdb-admin-template/supabase/migrations/202612130281_caller_buckets.sql:21-27`（60afbdaa5623b2a176996f618f9d77e7940cc9ee）。评审者以邮箱未验证的账号对一条公开商品发出非主干分支的 DELETE，`rxdb_change` 多了一行 `bucket=public` 并广播到 `rxdb:changes:bucket:public`。

## 修复方向

平台侧应对非主干分支要求编辑分区并限额（另立平台故事）；Admin 的日志同步实体都只在主干上，产品在日志表上拒绝非主干分支。

## 处理记录

### EV-01a26df6546b7b6b8be5a01762b7e5ad-1：发现

- 时间：2026-12-13T08:10+08:00
- 操作：review/independent（ADMIN-EPIC-011 交付前提的独立安全评审）
- 执行者：ai；anthropic/claude-opus-5-5（独立评审子代理）；会话 unknown
- 输入快照：60afbdaa5623b2a176996f618f9d77e7940cc9ee
- 输出快照：60afbdaa5623b2a176996f618f9d77e7940cc9ee
- 状态：未登记 → Open
- 结论：平台对非主干分支的日志只核对分区是调用者可读的，而分区函数把 `public` 交给每个会话。任何登录账号（含邮箱未验证的）都能调用 `rxdb_mutations` 写一条非主干分支、`public` 分区的日志并触发广播：日志表无限增长、广播扇出，每次追加都占全库的日志锁，购物车的写入频率上限因此可以被绕过。标准客户端按分支拉取，用户端不会应用伪造的删除。
- 验证：在一次性 `supabase/postgres:17.6.1.136` 库上经 `installAdmin()` 安装后以 `SET ROLE` 与 JWT 声明模拟调用者复现
- 剩余事项：修复并补回归

### EV-01a26df6546b7b6b8be5a01762b7e5ad-2：修复

- 时间：2026-12-13T08:40+08:00
- 操作：fix
- 执行者：ai；anthropic/claude-opus-5-5；会话 unknown
- 输入快照：60afbdaa5623b2a176996f618f9d77e7940cc9ee
- 输出快照：88ee5d542
- 状态：Open → Fixed
- 结论：迁移 `202612130281` 在 `public.rxdb_change` 上挂 `admin_reject_branch_log`（BEFORE INSERT OR UPDATE，`branchId` 不是 main 时以权限错误拒绝）；回归用例 `storefront.integration.spec.ts`「日志只在主干上」。平台一侧的根因仍在，建议另立平台故事收紧非主干分支的分区核对。
- 验证：`pnpm exec vitest run --config vitest.integration.config.mts src/server/install.integration.spec.ts src/server/storefront.integration.spec.ts src/server/orders.integration.spec.ts src/server/catalog-publish.integration.spec.ts`（协作包目录）76 条全部通过
- 剩余事项：独立复核之后改为 Resolved

### EV-01a26df6546b7b6b8be5a01762b7e5ad-3：复核

- 时间：2026-12-13T13:59+08:00
- 操作：review/independent verify
- 执行者：ai；anthropic/claude-opus-5-5（独立评审子代理，没有参与修复）；会话 unknown
- 输入快照：88ee5d542991e1cbd6a000d003757ea3ede50cb8
- 输出快照：88ee5d542991e1cbd6a000d003757ea3ede50cb8（只写评审记录，不改代码）
- 状态：Fixed → Open
- 结论：修复没有达成本记录的目标。非主干分支确实被挡住了，但原问题经主干分支仍能复现，而且后果更重：任何登录账号（含邮箱未验证的）都能往 `public` 分区追加日志并触发广播。
  - 有效的一半：邮箱未验证的账号推一条非主干分支的 DELETE，被 `admin_reject_branch_log` 以 42501 拒绝（`log branches other than main are not used by this deployment`），没有留下非主干日志，也没有广播。
  - 绕过：推送入口把主干上「删除一条不存在的行」当成幂等成功，而日志的实体与分区取自客户端载荷。
    - 调用者用 `rxdb_mutations` 删除 `storefront_cart_items` 里一个不存在的标识，登录角色对这张表有 DELETE 权限；同时附一条 `branchId: main`、`type: DELETE` 的变更，`entity` 与 `inversePatch.rxdb_bucket` 任填。
    - `docker/sql/04-rxdb-utils-functions.sql:1477` 把 `inversePatch` 当前快照用。`:867` 对主干 DELETE 不回读行。`:889` 只对非主干核对分区是否属于调用者。`rxdb_assert_push_integrity` 也不核对变更登记的实体表与删除的表是否一致。
  - 后果：
    - 日志写进别人的分区：邮箱未验证的账号写进 `public`；普通账号写进自己不是成员的 `team:t1:app:a1`，也写进另一个用户的 `user:<V>`。每条都以 `branchId=main` 广播到对应频道。
    - 伪造商品删除：用 `entity: PublishedCatalogItem` 加一件仍在上架的商品标识，访客按主干拉取（`rxdb_pull_bucket_changes(…, 'public', 'main', NULL)`）得到这件商品的 DELETE；商品表里它还在，用户端会把它从本机目录删掉，直到它下次变化。
    - 伪造订单删除：下单的用户用自己订单的标识加 `entity: AdminOrder` 写进工作台分区，成员按主干拉取得到这张仍存在的订单的 DELETE。
    - 删除不计入写入频率，空删除也不触发购物车的触发器，所以这条路径同样不限量，每次都占全库的日志锁。
  - 这是平台既有行为，不是本次修复引入的；但它让本记录的修复目标落空，还会让按主干拉取的公开目录与订单库收到伪造的删除。
- 验证：在一次性 `supabase/postgres:17.6.1.136` 容器（`docker run --rm -d -p 127.0.0.1::5432 -e POSTGRES_PASSWORD=x`）上，以 supabase_admin 执行 `installRealtime()` 并补 `auth.users.email_confirmed_at`，再以 postgres 经 88ee5d542 的 `dist/server/server/install.js`（已含 `occupied`，未重新构建）`installAdmin()` 安装；调用者以 `SET LOCAL ROLE` 加 `request.jwt.claim.sub` / `request.jwt.claim.role` 模拟。探针脚本 `scratchpad/secrev/verify.mjs` 与 `verify-order.mjs`（评审会话的临时目录，不入库），容器用完已删除。
  - 非主干：`rxdb_mutations(p_changes := [{entity: PublishedCatalogItem, branchId: probe-…, type: DELETE, inversePatch: {rxdb_bucket: public}}])` 得到 42501；`rxdb_change` 里非主干行为 0，`realtime.messages` 里没有对应广播。
  - 主干空删除：`rxdb_mutations(p_deletes := [{table: storefront_cart_items, ids: [不存在的标识]}], p_changes := [{entity, table: storefront_cart_items, entityId, type: DELETE, branchId: main, inversePatch: {rxdb_bucket}}], p_skip_sync := true)` 在四种组合下都返回 `changes: 1`，日志的分区与实体都是载荷里填的，并广播到对应频道：未验证账号 + `public`；`team:t1:app:a1`（调用者不是成员）；`user:<另一个用户>`；`PublishedCatalogItem` + 在架商品 + `public`。
  - 之后访客按主干拉取，对在架商品得到 `INSERT` 与 `DELETE`（商品表里仍有 1 行）。
  - `verify-order.mjs`：下单的用户对自己已确认的订单发同样的空删除，`entity: AdminOrder`、分区写 `team:t1:app:a1`；成员按主干拉取，对仍存在的订单得到末尾一条 `DELETE`。
- 剩余事项：重新修复并补回归，回归要覆盖上面四种写入都被拒、两种伪造删除拉不到。建议的最小修复：
  - 平台侧：`rxdb_insert_changes` 对主干上没有捕获到实际 OLD 的 DELETE（空删除）不写日志，或要求它的分区在调用者的编辑分区里；`rxdb_assert_push_integrity` 核对变更实体登记的表就是写入的表。
  - 产品侧止血（不改平台 SQL）：在 `admin_reject_branch_log` 同一个触发器里，对推送事务内（`current_setting('rxdb.sync_enabled', true) IN ('true', 'false')`）写下的日志，只放行 `entity = 'CartItem'` 且 `bucket = 'user:' || auth.uid()` 的行。

### EV-01a26df6546b7b6b8be5a01762b7e5ad-4：修复（主干上的空删除）

- 时间：2026-12-13T09:20+08:00
- 操作：fix
- 执行者：ai；anthropic/claude-opus-5-5；会话 unknown
- 输入快照：88ee5d542
- 输出快照：工作区（随下一个提交，提交说明写明本记录）
- 状态：Open → Fixed
- 结论：按复核建议的产品侧止血，迁移 `202612130281` 在日志表上加 `admin_guard_pushed_log`（BEFORE INSERT）：推送事务内（`rxdb_mutations` 在事务内设置 `rxdb.sync_enabled`）写下的日志只收 `public` 命名空间的 `CartItem`、调用者自己的 `user:` 分区，其余（伪造的公开商品删除、别的工作台的订单删除、别人的购物车）以权限错误拒绝；推送写下的删除计入购物车每分钟的写入次数。数据库自己的触发器与命令写下的日志不经推送，不受影响。平台一侧的根因（空删除照样记日志、实体与分区取自客户端）仍在，建议另立平台故事。
- 验证：`storefront.integration.spec.ts`「推送期间写下的日志只收调用者自己的购物车」在推送的事务上下文里写四种日志，三种被拒、本人购物车的通过；install / storefront / orders / catalog-publish 四个集成用例文件 77 条通过
- 剩余事项：独立复核（用真实的 `rxdb_mutations` 推送复现四种写入与两种伪造删除）

### EV-01a26df6546b7b6b8be5a01762b7e5ad-5：复核

- 时间：2026-12-13T14:06+08:00
- 操作：review/independent verify
- 执行者：ai；anthropic/claude-opus-5-5（独立评审子代理，没有参与修复）；会话 unknown
- 输入快照：28f8687c808df1e2502e0afd10e6247f6b2ec0a9
- 输出快照：28f8687c808df1e2502e0afd10e6247f6b2ec0a9（只写评审记录，不改代码）
- 状态：Fixed → Resolved
- 结论：修复有效。推送事务内写下的日志现在只收 `public` 命名空间的 `CartItem`、调用者自己的 `user:` 分区。上次复核的伪造写入一律被拒，按主干拉取的访客与成员都收不到伪造的删除。
  - 正常的购物车推送照常生效。
  - 下单、成员处理订单这类服务端命令写下的日志不受影响。
  - 推送写下的删除计入每分钟的写入次数。
  - 没有发现新开的口子。守卫只在 `rxdb_mutations` 设置了 `rxdb.sync_enabled` 的事务里生效。推送之外，客户端只能经业务表上的触发器、或经服务端命令写日志，这两条路径的分区都取自真实的行。
- 验证：先在协作包下执行 `pnpm exec tsc -p tsconfig.server.json`，用 28f8687c8 重新构建 `dist`；之后在一次性 `supabase/postgres:17.6.1.136` 容器（`docker run --rm -d -p 127.0.0.1::5432 -e POSTGRES_PASSWORD=x`）上，以 supabase_admin 执行 `installRealtime()` 并补 `auth.users.email_confirmed_at`，再以 postgres 经 `installAdmin()` 安装；调用者以 `SET LOCAL ROLE` 加 `request.jwt.claim.sub` / `request.jwt.claim.role` 模拟。探针 `scratchpad/secrev/verify2.mjs` 与 `verify2-legit.mjs` 放在评审会话的临时目录，不入库；容器用完已删除。所有推送都经真实的 `rxdb_mutations`。
  - 伪造写入：删除 `storefront_cart_items` 里不存在的标识，配一条 `branchId: main` 的 DELETE，实体与 `inversePatch.rxdb_bucket` 任填。以下六种都得到 42501 `pushed changes may only touch the caller's own cart`，日志与广播都是 0：
    - 邮箱未验证的账号写进 `public`；
    - 已验证的账号写进 `public`；
    - 非成员写进 `team:t1:app:a1`；
    - 写进另一个用户的 `user:<V>`；
    - `PublishedCatalogItem` 加一件在架商品写进 `public`；
    - 下单的用户以自己已确认的订单加 `AdminOrder` 写进工作台分区。
  - 非主干分支同样被拒。
  - 访客按主干拉取（`rxdb_pull_bucket_changes(…, 'public', 'main', NULL)`），对在架商品只得到 `INSERT`；成员按主干拉取，对订单只得到 `INSERT`、`UPDATE`。
  - 正常推送（`p_skip_sync := true`、`p_receipts := true`）：本人购物车行的 INSERT、UPDATE（数量 4）、DELETE 回执都是 `applied`，行的状态随之变化，三条日志都落在 `user:<本人>`、主干，并广播到本人频道。DELETE 让写入次数从 2 变成 3。
  - 触发器模式的推送（`p_skip_sync := false`）照常记一条 `user:<本人>` 的 INSERT。邮箱未验证的账号推购物车行，仍被行级安全拒绝。
  - 服务端命令：之后 `storefront_place_order` 生效、清掉购物车，成员经 `admin_order_command` 确认生效。
  - 写入频率：把每分钟上限调到 3，对本人分区连发 5 次空删除，前两次成功，后三次以 `cart writes are limited to 3 per minute` 被拒；本窗口里之前已有一次写入。
- 剩余事项：无（产品侧）。平台一侧的根因仍在：空删除照样记日志，实体与分区取自客户端载荷。其他部署平台 SQL 的项目仍受影响，建议另立平台故事。
