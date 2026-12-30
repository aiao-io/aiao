---
id: ADMIN-US-279
title: 只读投影结构上只读：误授权之后登录账号也改不了成员与审核数据
status: Done
priority: High
epic: ADMIN-EPIC-004
created: 2026-12-11
updated: 2026-12-24
tags: [admin, security, supabase, projection, collaboration]
dependsOn: [ADMIN-US-219]
capabilities: []
---

# 用户故事：只读投影结构上只读

## 作为/我想要/以便

**作为** 部署 Admin 模板的运维负责人与工作台管理员
**我想要** `public` 里的 `admin_*` 只读投影在结构上拒绝写入，不取决于表权限有没有被放开
**以便** 一次误授权（整库 `GRANT`、给已有的库补装平台 SQL、排障时的手工授权）不会让任何登录账号改动成员、邀请、审核与通知

## 背景

- 来源：[D-36](../../decisions.md#d-36按实体定写入模式直写实体走日志同步公开商品对访客可读) 第 7 项，规则见[共享契约](../../collaboration-contract.md#c14写入模式直写实体与公开投影) C14「授权与分区」。归属 [ADMIN-EPIC-004](../../epics/ADMIN-EPIC-004.md)。它不依赖 D-36 的其余故事：现在只装产品迁移的部署就有这个口子。它同时是 [ADMIN-US-281](ADMIN-US-281-mixed-install-set.md) 的前置。
- 现状：协作读取经 `public` 里的 15 个 `admin_*` 视图（[ADMIN-US-219](ADMIN-US-219-supabase-native-read-realtime.md)）。视图以属主身份读写 `admin_private` 的表，其中 11 个按 PostgreSQL 的规则可以直接更新；挡住写入的只有迁移里对这些视图的 `REVOKE`。`public` 里的五张产品表（`shared_records`、`admin_shared`、`admin_changes`、`admin_audit`、`admin_workspace_versions`）开着行级安全且只有读策略，表权限放开之后写入仍被拦下。
- 实测（[验证记录](../../plans/mixed-write-verification.md#并存栈上观察到的)）：在装了产品迁移的库上重跑平台的系统表脚本（它在末尾对 `public` 里已有的表与视图整库授权）之后，只读成员经一条 REST 请求把自己的成员行改成六项权限，又把管理员改成只读。给每个视图加上拒写触发器之后，同样的请求得 403，引擎的整条链路照常。
- 不改写已交付的 AC。契约 C06 与 [ADMIN-US-203](ADMIN-US-203-permission-server-isolation.md) 的服务端隔离里，治理数据不可直写这一层原先靠表权限守住，本故事让它不依赖表权限也成立。

## 范围边界

### In Scope

- 一个新的幂等产品迁移：`public` 里每个 `admin_*` 视图都带拒写触发器，插入、更新、删除一律以权限错误拒绝并给出可读的原因；登记进 `supabase/migrations.json`
- 之后新增的 `admin_*` 视图不会漏掉：迁移核对发现没有拒写触发器的视图时失败并指出视图名
- 回归：引擎以专用角色写私有表、成员经投影读取、迁移重复执行，结果都与加固前一致
- 部署手册写明：投影只读不依赖表权限；误授权之后的恢复办法是重跑产品迁移，把表权限收回

### Out of Scope

- 投影的读取条件（邮箱未验证的成员读得到主干，归 [ADMIN-US-280](ADMIN-US-280-read-policy-matches-grants.md)）
- 把视图改成按调用者权限执行，或改掉「视图读私有表」这一结构：读取函数、私有频道的授权与全部读面都建立在它上面
- 安装平台的日志同步 SQL（归 ADMIN-US-281）；本故事不装任何平台对象
- 平台自己的表在整库授权之后的保护：平台的系统表脚本末尾除了整库授权，还关掉平台的日志表、分支表与远端身份表的行级安全，拒写触发器管不到它们。这一半由 ADMIN-US-281 的安装步骤（不对已有数据的库执行这份脚本）与安装集核对负责
- 三端界面：没有界面改动，不按端各做一遍

## 验收标准

| #   | 前置条件                                                                                                                     | 操作                                                                                                                           | 预期结果                                                                                                      | 状态 |
| --- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 库上装了全部产品迁移；工作台有管理员与只读成员；随后对 `public` 的全部表与视图向访客角色与登录角色执行整库授权（模拟误操作） | 只读成员以有效会话经 REST 把自己的成员行改成六项权限，再把管理员的权限改成只读                                                 | 两次请求都被拒（权限错误，原因写明投影只读）；两人的成员行与审计都不变；只读成员调用授权函数得到的仍只有 read | ✅   |
| 2   | 同 AC#1 的前置                                                                                                               | 以只读成员与访客的身份，对每一个 `admin_*` 视图各发一次插入、更新、删除，目标都是存在的行                                      | 全部被拒；`admin_private` 各表的行数与内容摘要前后相同                                                        | ✅   |
| 3   | 同 AC#1 的前置                                                                                                               | 以只读成员与访客的身份，对 `public` 里的五张产品表各发一次插入、更新、删除                                                     | 插入被行级安全拒绝，更新与删除命中 0 行；各表内容不变                                                         | ✅   |
| 4   | 加固已装，没有误授权                                                                                                         | 运行协作包的服务端集成用例与三端全栈用例里既有的协作链路（建工作台、邀请与加入、推送、送审、批准、合并、经投影读取、实时通知） | 结果与加固前一致：引擎以专用角色写私有表不受影响，成员经投影读取不受影响                                      | ✅   |
| 5   | 干净的库                                                                                                                     | 连续执行两次产品迁移，再运行迁移核对                                                                                           | 第二次不报错、不产生结构变化；`public` 里每个 `admin_*` 视图恰好有一个拒写触发器，结构基线里看得到            | ✅   |
| 6   | 夹具：一个新增 `admin_*` 视图的迁移，没有挂拒写触发器                                                                        | 运行迁移核对                                                                                                                   | 失败并指出是哪个视图；补上之后通过                                                                            | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- 实现（[PR #228](https://github.com/aiao-io/aiao/pull/228) 的分支，提交 `dce42682b`、`6d0adf143`）：迁移 [`202612120279_read_only_projections.sql`](../../../../packages/rx-collaboration/supabase/migrations/202612120279_read_only_projections.sql)（拒写触发器函数 `admin_private.reject_projection_write()`、辅助函数 `admin_private.guard_projection(regclass)`、核对函数 `admin_private.unguarded_projections()`），登记进 [`supabase/migrations.json`](../../../../packages/rx-collaboration/supabase/migrations.json)；迁移核对 [`migration-check.mjs`](../../../deploy/scripts/migration-check.mjs) 加 `readOnlyGuardOnEveryProjection`；部署手册[「只读投影与误授权」](../../../deploy/README.md#只读投影与误授权admin-us-279)。
- AC#1～AC#3（带 PostgREST 的一次性栈、真实账号）：[`e2e/projection-guard.spec.ts`](../../../apps/fullstack-e2e/e2e/projection-guard.spec.ts)，入口 `pnpm nx run rx-admin-template-fullstack-e2e:e2e:guard`（`scripts/e2e-own-stack.sh` 新起只装产品迁移的栈，跑完 `down -v`）。角色夹具的管理员与只读成员以 GoTrue 签发的会话经网关的 PostgREST 写；整库 `GRANT ALL` 之后，只读成员给自己提权与把管理员降成只读都是 403 / 42501「admin projections are read-only」，成员行与成员类审计不变，`rx_caller_grants()` 仍只给 read；每个 `admin_*` 视图的插入一律被拒，只读成员看得到行的视图更新与删除也被拒，看不到行的（含访客）要么 0 行、要么在求读取条件时就被拒（访客没有 `caller_can_read()` 等读取判定函数的执行权，401）；五张产品表插入被行级安全拒绝、更新与删除 0 行；`admin_private` 全部表与五张产品表的内容摘要前后相同；最后重跑全部产品迁移，`anon`、`authenticated` 对投影与产品表不再有写权限（技术笔记里「重跑产品迁移会收回」的推断由此实测成立）。本机一次性栈复验通过。数据库层的同一套矩阵在 [`read-only-projections.integration.spec.ts`](../../../../packages/rx-collaboration/src/server/read-only-projections.integration.spec.ts)，加固之前（只有 REVOKE）先跑成红：误授权之后只读成员经 `admin_members` 给自己提权成功。
- AC#4：协作包服务端集成用例 `pnpm nx run rx-collaboration:test-integration` 通过（含既有的投影读取矩阵 `read-projections.integration.spec.ts` 与引擎链路）；新用例在加固之后的库上走完建工作台、邀请与加入、上传、送审、审核、讨论、合并，成员经投影读取照常。三端全栈用例按 D-30 只在 React 上验收：协作链路 `shell/invite`、`members`、`push`、`approve-merge`、`pull`、`notification-bell` 在 react 与 react-en 上加固前后各跑一遍（`pnpm nx run rx-admin-template-fullstack-e2e:e2e:react -- shell/invite.spec.ts shell/members.spec.ts shell/push.spec.ts shell/approve-merge.spec.ts shell/pull.spec.ts shell/notification-bell.spec.ts --workers=2`，加固前的一遍临时把本迁移移出迁移目录），加固前后的结果逐条相同，两遍的日志里都没有 42501 或投影只读的报错。失败均出在界面控件上（找不到原生 `<select>` 的选项、角色框不是原生输入框、推送弹窗的说明框拿不到焦点），是 [ADMIN-US-278](ADMIN-US-278-collaboration-controls-ui-sdk.md) 把协作界面的控件换成 ui-sdk 之后 `e2e/shell/` 用例还没改写，归它的 AC#8，与本故事无关。
- AC#5：CI 工作流 Admin deploy acceptance 在提交 `6d0adf143` 的全新环境上跑干净栈的 `migration-check`：第二次迁移不报错，整库与产品结构导出、目录快照（含投影上的触发器）与数据摘要两次相同，全部检查通过，其中 `readOnlyGuardOnEveryProjection` 核对 15 个 `admin_*` 投影各有一个生效的拒写触发器、漏挂清单为空。产品结构基线换成这次导出的[产品结构 SQL][projection-schema]，15 条 `CREATE TRIGGER reject_write` 都在里面，30 个迁移的文件名、顺序与 SHA-256 与仓库一致。[CI 发布验收](https://github.com/aiao-io/aiao/actions/runs/48925096433)。数据库层另由集成用例覆盖（重跑迁移前后投影上的触发器与三个函数的定义、授权逐项相同；四张同前缀的表与 `shared_records` 没有拒写触发器）。
- AC#6：集成用例「names the view a migration added without the reject-write trigger」：夹具按旧写法新建 `admin_fixture_unguarded`（只 REVOKE、不挂触发器），迁移核对读的 `unguarded_projections()` 点名它；同名但只拦插入的触发器同样不算；调用 `guard_projection()` 补上之后为空。`guard_projection()` 拒绝给不是 `public.admin_*` 视图的对象挂（42809）。

## 技术笔记

[projection-schema]: ../../../deploy/evidence/local-preview-2026-12-12/ac1-product-schema.sql

- 原型见[实施计划的附录](../../plans/mixed-write-tasks.md#附录sql-原型) D 段：一个只抛权限错误的触发器函数，加每个视图上 `INSTEAD OF INSERT OR UPDATE OR DELETE` 的行级触发器，遍历 `public` 里名字以 `admin_` 开头的视图。同前缀的四张表（`admin_shared`、`admin_changes`、`admin_audit`、`admin_workspace_versions`）不是视图，不挂，它们由 AC#3 的行级安全守住。
- 装进已有业务的库之后（[ADMIN-US-291](ADMIN-US-291-collaboration-in-other-repositories.md) AC#27）不再按前缀遍历：宿主自己的 `admin_*` 视图也会被挂上，从此不能写。协作包自己的视图登记在 `admin_private.own_projections()`，迁移只给名单里的挂；新视图既要登记，也要在建它的迁移里调用 `guard_projection()`。早先挂到宿主视图上的由迁移摘掉；视图归别的角色所有、摘不掉时，一个都不动就停下，报错列出每个视图与它的所有者要执行的 `DROP TRIGGER` 语句。独占一个库时，名单之外的 `admin_*` 视图仍由 `unguarded_projections()` 报出，AC#6 不变。
- 触发器按行触发：更新或删除没有命中任何行时不报错、返回 0 行。AC#2 的请求因此都指向存在的行。
- 全量重跑的顺序：每次发布，流水线第 1 步都经 [`applyMigrations()`](../../../../packages/rx-collaboration/src/server/migrate.ts) 按文件名全量重跑迁移（部署期的一次性命令，命令入口自己不迁移；本地开发的准备脚本与全栈用例的测试服务起栈时同样全量重跑）。加固迁移遍历的是执行到那一刻已有的视图；文件名排在它后面的迁移新建的视图，要到下一次全量重跑才会被补上。所以新视图的迁移要自己挂触发器或调用同一个辅助函数，AC#6 的核对把关。`CREATE OR REPLACE VIEW` 不丢触发器；先删后建的视图会丢，要在同一个迁移里重新挂。
- 核对的位置：产品已有迁移核对（Nx 目标 `rx-admin-template:migration-check`：干净栈上执行两次迁移、导出结构并核对目录）与结构基线，AC#5、AC#6 加在这一层。集成用例跑在没有 PostgREST 的临时 PostgreSQL 上，可以在数据库层切换到登录角色验证同样的拒绝，作为 AC#1～AC#3 的补充而不是替代。
- 误授权的来源，供手册引用：[平台的系统表脚本](../../../../docker/sql/01-rx-system-tables.sql)末尾对 `public` 里已有的表与视图整库授权。在空库上它先于产品迁移执行，没有影响；对已有的 Admin 库执行时才有。装了平台同步 SQL 的库上，恢复办法不只是重跑产品迁移：这份脚本同时关掉了平台三张表的行级安全，要先重跑平台的生产权限脚本，顺序与数据比对见 ADMIN-US-281 AC#6。
- 推断，交付时实测：表权限被放开之后，重跑产品迁移会把它收回，因为 15 个视图在迁移里各有一条 `REVOKE`。验证时只测了加固之后写入被拒，没有单独测「不加固、只重跑产品迁移」能否收回。

## 实现文件

- `packages/rx-collaboration/supabase/migrations/`（新增一个迁移，登记进 `supabase/migrations.json`）— 拒写触发器
- `rx-admin-template/deploy/scripts/migration-check.mjs` 与结构基线 — 每个 `admin_*` 视图都有拒写触发器的核对
- `packages/rx-collaboration/src/server/`（新增集成用例）— 数据库层的拒写与引擎链路回归
- `rx-admin-template/deploy/README.md` — 投影只读不依赖表权限，误授权之后的恢复办法

## References

- [D-36 按实体定写入模式](../../decisions.md#d-36按实体定写入模式直写实体走日志同步公开商品对访客可读)
- [共享契约 C14](../../collaboration-contract.md#c14写入模式直写实体与公开投影)
- [混合写入实施计划](../../plans/mixed-write-tasks.md)与[验证记录](../../plans/mixed-write-verification.md)
- [ADMIN-US-219 协作读取、实时与身份校验改用 Supabase 原生能力](ADMIN-US-219-supabase-native-read-realtime.md)
- [ADMIN-US-203 团队操作权限与服务端隔离](ADMIN-US-203-permission-server-isolation.md)
- [ADMIN-EPIC-004](../../epics/ADMIN-EPIC-004.md)
