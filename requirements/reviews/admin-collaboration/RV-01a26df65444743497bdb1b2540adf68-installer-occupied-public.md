---
id: RV-01a26df65444743497bdb1b2540adf68
title: '安装步骤把 public 里已有别的对象的库当成空库，平台系统表脚本把它们授给访客'
project: 'admin-collaboration'
status: Resolved
severity: 'P2'
anchors: ['rxdb-admin-template/packages/collaboration/src/server/install.ts#detectStartPoint']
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

# RV-01a26df65444743497bdb1b2540adf68：安装步骤把 public 里已有别的对象的库当成空库，平台系统表脚本把它们授给访客

## 问题与影响

起点判定只看 `admin_private`、六张平台系统表与六个标志函数。一个已有业务表的 Supabase 库被判为空库，首次安装执行系统表脚本，它末尾的 `GRANT ALL ON ALL TABLES/SEQUENCES IN SCHEMA public TO anon, authenticated` 落到这些业务表上；生产权限脚本只收回平台自己的对象。部署方把流水线或本地开发指向这样的库时，访客经 PostgREST 就能读写这些表。

## 证据与根因

`rxdb-admin-template/packages/collaboration/src/server/install.ts:153`（60afbdaa5623b2a176996f618f9d77e7940cc9ee）；`docker/sql/01-rxdb-system-tables.sql:264-269`。评审者在一次性库上先建 `public.biz_secret` 并对 anon 收回权限，`installAdmin()` 之后 anon 有了 INSERT 与 SELECT。

## 修复方向

起点判定在 public 里有任何不属于扩展、也不是平台系统表的对象时判为 `occupied` 并拒绝安装。

## 处理记录

### EV-01a26df65444743497bdb1b2540adf68-1：发现

- 时间：2026-12-13T08:10+08:00
- 操作：review/independent（ADMIN-EPIC-011 交付前提的独立安全评审）
- 执行者：ai；anthropic/claude-opus-5-5（独立评审子代理）；会话 unknown
- 输入快照：60afbdaa5623b2a176996f618f9d77e7940cc9ee
- 输出快照：60afbdaa5623b2a176996f618f9d77e7940cc9ee
- 状态：未登记 → Open
- 结论：起点判定只看 `admin_private`、六张平台系统表与六个标志函数。一个已有业务表的 Supabase 库被判为空库，首次安装执行系统表脚本，它末尾的 `GRANT ALL ON ALL TABLES/SEQUENCES IN SCHEMA public TO anon, authenticated` 落到这些业务表上；生产权限脚本只收回平台自己的对象。部署方把流水线或本地开发指向这样的库时，访客经 PostgREST 就能读写这些表。
- 验证：在一次性 `supabase/postgres:17.6.1.136` 库上经 `installAdmin()` 安装后以 `SET ROLE` 与 JWT 声明模拟调用者复现
- 剩余事项：修复并补回归

### EV-01a26df65444743497bdb1b2540adf68-2：修复

- 时间：2026-12-13T08:40+08:00
- 操作：fix
- 执行者：ai；anthropic/claude-opus-5-5；会话 unknown
- 输入快照：60afbdaa5623b2a176996f618f9d77e7940cc9ee
- 输出快照：88ee5d542
- 状态：Open → Fixed
- 结论：`install.ts` 新增起点 `occupied`，列出这些对象并停止；回归用例 `install.integration.spec.ts`「public 里已有别的对象（不是空库）」：判定为 occupied、安装被拒、anon 对它没有权限、库里没有平台对象。
- 验证：`pnpm exec vitest run --config vitest.integration.config.mts src/server/install.integration.spec.ts src/server/storefront.integration.spec.ts src/server/orders.integration.spec.ts src/server/catalog-publish.integration.spec.ts`（协作包目录）76 条全部通过
- 剩余事项：独立复核之后改为 Resolved

### EV-01a26df65444743497bdb1b2540adf68-3：复核

- 时间：2026-12-13T13:59+08:00
- 操作：review/independent verify
- 执行者：ai；anthropic/claude-opus-5-5（独立评审子代理，没有参与修复）；会话 unknown
- 输入快照：88ee5d542991e1cbd6a000d003757ea3ede50cb8
- 输出快照：88ee5d542991e1cbd6a000d003757ea3ede50cb8（只写评审记录，不改代码）
- 状态：Fixed → Resolved
- 结论：修复有效。`install.ts` 的 `detectStartPoint()` 在没有 `admin_private`、平台系统表与标志函数，而 `public` 里有别的对象时判为 `occupied`，`installAdmin()` 抛 `InstallRefused`，平台脚本一份都不执行。没有引入新问题：干净的库仍判为 `empty`，首次安装照常完成。
- 验证：在一次性 `supabase/postgres:17.6.1.136` 容器（`docker run --rm -d -p 127.0.0.1::5432 -e POSTGRES_PASSWORD=x`）上，以 supabase_admin 执行 `installRealtime()` 并补 `auth.users.email_confirmed_at`，再以 postgres 经 88ee5d542 的 `dist/server/server/install.js`（已含 `occupied`，未重新构建）`installAdmin()` 安装；调用者以 `SET LOCAL ROLE` 加 `request.jwt.claim.sub` / `request.jwt.claim.role` 模拟。探针脚本 `scratchpad/secrev/verify.mjs` 与 `verify-order.mjs`（评审会话的临时目录，不入库），容器用完已删除。
  - 先建 `public.biz_secret` 并对 anon 收回权限：起点 `occupied`（依据列出 `biz_secret`），安装抛 `InstallRefused`；之后 anon 对它仍没有 INSERT、SELECT，库里没有 `rxdb_change` 与 `admin_private`。
  - 只有一个序列、只有一个视图时同样判为 `occupied`。
  - 删掉这些对象之后判为 `empty`，`installAdmin()` 以 first 模式装完 36 个迁移。
- 剩余事项：不阻塞。`others` 排除了所有 `rxdb_` 开头的名字，而不只是六张平台系统表与它们的序列。没有平台系统表的库里，一张叫 `rxdb_business` 的业务表仍会判为 `empty`，并被整库授权放宽（已实测判为 empty）。现实中几乎不会出现；建议把排除范围收窄到平台系统表与它们的序列。

### EV-01a26df65444743497bdb1b2540adf68-4：复核（收窄豁免）

- 时间：2026-12-13T14:06+08:00
- 操作：review/independent verify
- 执行者：ai；anthropic/claude-opus-5-5（独立评审子代理，没有参与修复）；会话 unknown
- 输入快照：28f8687c808df1e2502e0afd10e6247f6b2ec0a9
- 输出快照：28f8687c808df1e2502e0afd10e6247f6b2ec0a9（只写评审记录，不改代码）
- 状态：Resolved → Resolved
- 结论：上次复核留下的剩余事项已处理。起点判定现在只豁免六张平台系统表与 `rxdb_change_id_seq`、`rxdb_change_history_id_seq`，`rxdb_` 开头的业务对象也算 `public` 里的别的对象。
- 验证：先在协作包下执行 `pnpm exec tsc -p tsconfig.server.json`，用 28f8687c8 重新构建 `dist`；之后在一次性 `supabase/postgres:17.6.1.136` 容器（`docker run --rm -d -p 127.0.0.1::5432 -e POSTGRES_PASSWORD=x`）上，以 supabase_admin 执行 `installRealtime()` 并补 `auth.users.email_confirmed_at`，再以 postgres 经 `installAdmin()` 安装；调用者以 `SET LOCAL ROLE` 加 `request.jwt.claim.sub` / `request.jwt.claim.role` 模拟。探针 `scratchpad/secrev/verify2.mjs` 与 `verify2-legit.mjs` 放在评审会话的临时目录，不入库；容器用完已删除。
  - 先建 `public.rxdb_business` 并对 anon 收回权限：起点 `occupied`，依据列出 `rxdb_business`；安装抛 `InstallRefused`，anon 对它仍没有 INSERT，库里没有平台对象。
  - 只有序列 `public.rxdb_other_seq` 时同样判为 `occupied`。
  - 删掉这些对象之后判为 `empty`，首次安装装完 36 个迁移，装好之后判为 `installed`。
- 剩余事项：无。
