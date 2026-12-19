---
id: US-335
title: 团队授权快照拆成两部分：成员表与作用域照装，默认授权函数可以不装，应用独占 rx_caller_grants()
status: Done
priority: High
epic: epic-017-pr-only-team-data
created: 2026-12-19
updated: 2026-12-19
tags: [collaboration, supabase, team, grants, sql, admin]
---

# 用户故事：团队授权快照拆成两部分，应用可以独占授权函数

## 作为/我想要/以便

**作为** 在同一个 Supabase 库里既装团队 SQL、又有自己授权口径的应用部署方（Admin：一个工作区既按团队、又按团队 × 应用授权）
**我想要** 团队参考 SQL 里的成员表与 `rx_caller_scopes()` 照装，平台默认的 `rx_caller_grants()` 单独成文件、可以不装，由应用在 `rx_team.members` 上定义自己的授权函数
**以便** 平台的读取函数与实时策略照常认 `team:<团队>`，应用自己的分区与 RLS 照常认它的作用域键，升级或重跑平台 SQL 时授权函数不会被平台版本覆盖

## 立项

Admin [D-42](../../../rx-admin-template/requirements/decisions.md#d-42协作服务端迁到平台的做法) 第 3 项（owner 拍板）：Admin 独占 `rx_caller_grants()`，同时给出 `team:<团队>` 与 `team:<团队>:app:<应用>`，平台把授权快照拆开。本故事是 [ADMIN-US-290](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md) 阶段 A 的前置，按 D-42 的执行顺序第一批做。

## Admin 踩到的症状

- 同名函数三处定义、作用域键不同：平台 `02-grants.sql` 给 `team:<团队>`，Admin 的迁移 `202611290001_rx_caller_grants.sql` 给 `team:<团队>:app:<应用>`，仓库的 `docker/sql/04-rx-utils-functions.sql` 还有一份。谁后装谁生效，没有报错。
- 平台的读取函数与实时策略（`rx_team_refs`、`rx_team_commit_page`、`rx_team_members`、私有频道的授权）都按 `'team:' || team = ANY(rx_caller_scopes('read'))` 判读权；装 Admin 版本时它们对所有人返回空。
- 装平台版本时，Admin 的订单、购物车与日志同步分区按 `team:<团队>:app:<应用>` 判读写，全部被拒。升级时重跑平台 `02`，在 Admin 重新覆盖之前有一段拒绝窗口（ADMIN-US-290 AC#2）。

## 现状

1. [`teamMigrationFiles`](../../../packages/rx-plugin-team/src/server.ts) 列出 `sql/02-grants.sql`，它一个文件里建成员表 `rx_team.members`、平台默认的 `public.rx_caller_grants()`（作用域键 `team:{team_id}`）与 `public.rx_caller_scopes()`。
2. 这个文件由 `scripts/generate-sql.mjs` 调 [`callerGrantsSql`](../../../packages/supabase-sql/src/caller-grants.ts) 生成，取默认的三部分；模板本来支持按 [`CallerGrantsPart`](../../../packages/supabase-sql/src/caller-grants.ts)（`members-table`、`grants`、`scopes`）只输出其中几部分。
3. `rx_caller_scopes()` 只读授权快照，与快照同口径：换成应用的 `rx_caller_grants()`，它照样给出应用快照里的作用域键。

## 范围边界

### In Scope

- **拆文件**：成员表与 `rx_caller_scopes()` 一个文件，平台默认的 `rx_caller_grants()` 另一个文件；两者都随包发布、都列在 `teamMigrationFiles` 里，后者标明可以不装与不装的前提（应用的函数必须给出 `team:<团队>`）。文件名随实现定。
- **默认照旧**：全部文件照装时，装出来的目录与今天逐项相同。
- **重跑不碰应用的函数**：成员表与作用域那个文件可以反复执行，不创建、不替换 `rx_caller_grants()`。
- 生成脚本、真栈脚本与文档同步：README 与 Supabase 文档写明应用独占授权函数的做法、要求的作用域键与安装顺序。

### Out of Scope

- Admin 的覆盖函数本身（读 `rx_team.members`，给两种作用域键）与 Admin 安装集的顺序：ADMIN-US-290 阶段 A。
- 平台加一个含应用维度的作用域模式：D-42 第 3 项未采用。

## 验收标准

| #   | 前置条件                                                                                                                                    | 操作                                                                                                                                         | 预期结果                                                                                       | 状态 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ---- |
| 1   | 一次性 Supabase 栈只装团队 SQL 里除默认授权函数以外的文件，再装一个测试用的应用授权函数（同时给 `team:<团队>` 与 `team:<团队>:app:<应用>`） | 成员调 `rx_team_refs`、`rx_team_commit_page`、`rx_team_members`，加入团队私有频道；同一成员读一张按 `team:<团队>:app:<应用>` 写 RLS 的测试表 | 平台的读取与频道都可读；测试表也可读；非成员都读不到                                           | ✅   |
| 2   | 同 AC#1                                                                                                                                     | 重跑成员表与作用域那个文件两遍，期间另一个会话不停调 `rx_caller_grants()`                                                                    | 始终返回应用的版本，没有一次返回平台默认的结果或报错；函数定义（`pg_get_functiondef`）前后相同 | ✅   |
| 3   | 全部文件照装                                                                                                                                | 与拆分之前装出来的目录逐项比较（表、函数、授权、策略）；跑 US-239、US-321、US-322 的真栈用例                                                 | 目录相同；用例不改断言通过                                                                     | ✅   |
| 4   | 同 AC#1                                                                                                                                     | 调 `rx_caller_scopes('read')`、`rx_caller_scopes('edit')`                                                                                    | 给出应用快照里带对应权限的全部作用域键（含 `team:<团队>:app:<应用>`），按键排序                | ✅   |
| 5   | 仓库现状                                                                                                                                    | `pnpm nx run rx-plugin-team:generate-sql` 两遍；对照 `teamMigrationFiles` 与包内 `sql/` 目录                                                 | 生成物与仓库里的文件一致；清单与目录一一对应，可以不装的那个文件在 TSDoc 与 README 里标明      | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- 拆分：平台默认的 `rx_caller_grants()` 单独成 [`sql/08-default-grants.sql`](../../../packages/rx-plugin-team/sql/08-default-grants.sql)（排在最后，`@aiao/rx-plugin-team/server` 导出 `teamDefaultGrantsFile`）；成员表与 `rx_caller_scopes()` 成 [`sql/02-members-scopes.sql`](../../../packages/rx-plugin-team/sql/02-members-scopes.sql)。`@aiao/supabase-sql` 的授权快照模板只取 `scopes` 不取 `grants` 时，在作用域函数前加 `SET LOCAL check_function_bodies = off`，授权函数可以晚于这个文件装。不加这一句时，在没有授权函数的库上装 `02-members-scopes.sql` 报 `function public.rx_caller_grants() does not exist`（真栈 app-owned 组先红后绿）。模板单测见 [`templates.spec.ts`](../../../packages/supabase-sql/src/templates.spec.ts)「US-335 只要成员表与作用域…」，复验 `pnpm nx test supabase-sql`。
- 真栈分三组跑（[`scripts/stack.mjs`](../../../packages/rx-plugin-team/scripts/stack.mjs)，`vitest.stack.config.mts` 按组取用例）：fresh 组什么都不装；app-owned 组装 01～07，各装两遍；full 组装 01～08，各装两遍，并部署命令入口。复验 `pnpm nx run rx-plugin-team:test-stack`。
- AC#1：[`app-owned/grants.stack.spec.ts`](../../../packages/rx-plugin-team/src/__tests__/stack/app-owned/grants.stack.spec.ts)「AC#1」。用例先核对库里没有 `rx_caller_grants()`，再装一个测试用的应用授权函数：读 `rx_team.members`，团队与团队 × 应用各一行，不交出个人分区。成员经 PostgREST 读 `rx_team_refs`、`rx_team_commit_page()`、`rx_team_members()` 都有内容，经 Realtime 加入团队私有频道成功。按 `team:<团队>:app:<应用>` 写 RLS 的测试表只读到本团队本应用的行，同团队另一个应用的行读不到。非成员读到空或 `null`；加入频道被拒，带令牌重试之后仍被拒。
- AC#2：同一文件「AC#2」。另一个会话经 PostgREST 以成员身份不停调 `rx_caller_grants()`，同时重跑 `sql/02-members-scopes.sql` 两遍。每遍停在 `COMMIT` 之前，确认那个调用排在成员表的锁后面才提交。所有调用都返回应用的四行，没有一次报错；函数的 OID、`pg_get_functiondef` 与执行权前后相同。另有单测 [`plugin.spec.ts`](../../../packages/rx-plugin-team/src/__tests__/plugin.spec.ts)「US-335 平台默认的 rx_caller_grants() 单独一个文件…」核对：`FUNCTION public.rx_caller_grants(`（建、替换、收回、授予）只出现在 `08` 里。
- AC#3：[`fresh/catalog.stack.spec.ts`](../../../packages/rx-plugin-team/src/__tests__/stack/fresh/catalog.stack.spec.ts)「AC#3」。库里还没有团队 SQL 时，在两个回滚的事务里各装一套，各装两遍：一套是拆分之前的清单，其中 02 由 [`scripts/team-sql.mjs`](../../../packages/rx-plugin-team/scripts/team-sql.mjs) 的 `preSplitGrantsSql()` 渲染，逐字节同拆分前的 `02-grants.sql`；另一套是 `teamMigrationFiles`。两边逐项比较的范围：`rx_team` 与 `public` 的函数（函数体、配置、所有者、执行权），表、视图与序列（列、约束、索引、触发器、权限、选项），`rx_team`、`public` 与 Realtime 消息表上的策略，`rx_team` 开头的角色，schema 与默认权限。结果逐项相同。full 组里 US-239、US-321、US-322 的 `team`、`commits`、`pulls` 三个 `*.stack.spec.ts` 不改一行，在全部照装的库上通过。
- AC#4：`app-owned/grants.stack.spec.ts`「AC#4」。成员在团队 A 有 read 与 edit、在团队 B 只有 read：`rx_caller_scopes('read')` 给出团队 A、团队 A × 应用、团队 B、团队 B × 应用四个键；`('edit')` 只给团队 A 与团队 A × 应用两个键；都按键排序。非成员给出空数组。
- AC#5：`pnpm nx run rx-plugin-team:generate-sql` 跑两遍，两次生成物逐字节相同，`--check` 通过；`dev-rx-supabase:generate-sql`、`admin-collaboration:generate-sql` 的生成物不变，`admin-collaboration:sql-templates-parity` 通过。`plugin.spec.ts`「参考 SQL 按顺序列出、与包内 sql/ 一一对应…」核对清单与 `sql/` 目录一一对应、生成物与参数一致；「US-335 README 的参考 SQL 表…」核对 README 的表与清单一一对应，`08` 那一行写明可以不装与 `team:<团队>` 的前提。`teamDefaultGrantsFile` 的 TSDoc 写明不装的前提（[`src/server.ts`](../../../packages/rx-plugin-team/src/server.ts)），已手工登记进 `requirements/api-baseline/rx-plugin-team.json`。复验 `pnpm nx test rx-plugin-team`。
- 文档：包 [README](../../../packages/rx-plugin-team/README.md#应用独占授权函数)「应用独占授权函数」写明签名、`team:<团队>` 前提、安装顺序与升级重跑；Supabase 适配器文档（中英文）同步一段；`@aiao/supabase-sql` README 写明 `['members-table', 'scopes']` 的用法。

Admin 一侧的消费由 ADMIN-US-290 AC#1、AC#2 验收。

## 技术笔记

- **要改的文件**：`scripts/generate-sql.mjs`（两次调 `callerGrantsSql`，分别取 `members-table` + `scopes` 与 `grants`）、`sql/02-*.sql`（生成物）、`src/server.ts`（`teamMigrationFiles` 与可以不装的那个文件的导出常量）、`scripts/stack.mjs`（真栈装的文件清单，另加「不装默认授权函数」的一组）、`README.md`、`website/docs/adapters/supabase.md`（及英文版）。
- 文件编号要保持「成员表在邀请与成员命令之前」：`03-invitations.sql`、`04-members.sql` 依赖成员表。默认授权函数可以排在成员表之后的任何位置。
- 三端不涉及：只改参考 SQL 与服务端导出。

## References

- [epic-017 仅经 PR 的团队数据](../../epics/epic-017-pr-only-team-data.md)
- [US-239 团队成员、邀请与协作实时](../adapter/US-239-supabase-team-membership-realtime.md)、[US-915 SQL 模板](../future/US-915-supabase-sql-templates-package.md)
- Admin [D-42](../../../rx-admin-template/requirements/decisions.md#d-42协作服务端迁到平台的做法)、[D-25](../../../rx-admin-template/requirements/decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干) 第 1 项、[ADMIN-US-290](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md)
