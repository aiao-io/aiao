---
id: US-340
title: 团队 schema 由部署登记：部署身份的幂等登记、可关掉的成员会话登记、导出的预演与可扩展的记录检查
status: Backlog
priority: High
epic: epic-017-pr-only-team-data
created: 2026-12-19
updated: 2026-12-19
tags: [collaboration, supabase, team, schema, checks, security, admin]
---

# 用户故事：团队 schema 由部署登记

## 作为/我想要/以便

**作为** 部署团队数据应用的部署方与应用开发者（Admin：数据模式只由部署登记，成员会话一律不能登记）
**我想要** 平台有一条只供部署调用的 schema 登记路径：操作者记为部署身份、同编号同内容重跑无变化；应用可以关掉成员会话经命令入口登记；平台导出不写库的预演；记录检查能覆盖类型、格式、范围与规范化的唯一值，或由应用注入检查
**以便** 管理员会话登记 schema 这条安全口子可以关上，部署可以反复执行，Admin 改用平台之后检查不变弱

## 立项

Admin [D-42](../../../rx-admin-template/requirements/decisions.md#d-42协作服务端迁到平台的做法) 第 5 项（owner 拍板）：平台加部署专用、幂等的登记路径，应用可以关掉成员会话的登记，[ADMIN-US-246](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-246-entity-space-declaration-schema-rollout.md) AC#4、AC#5 不变。本故事是 [ADMIN-US-290](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md) 阶段 C 的前置（AC#10）。

## Admin 踩到的症状

- 平台的 `POST workbench/schema` 对持有 manage 的成员开放；Admin 只许部署登记，管理员会话也被拒（ADMIN-US-246 AC#5，协作包 `server/schemas.ts` 的 `schemaGuards`）。照平台现状迁过去，管理员能绕过部署改数据模式。
- 部署脚本每次发布都登记一遍：平台对同编号返回 `state`，重跑就失败；Admin 要同内容无变化、不写审计，操作者记为部署身份（ADMIN-US-246 AC#4）。
- Admin 的检查按完整的字段描述做类型、格式、范围与步长校验，唯一值按规范化之后比较（布尔、日期时刻，迁移 `202612010001_normalize_unique_keys`），部署还能注入 `RecordCheck`（协作包 `checks.ts`）；平台只有必填、唯一、引用、取值四种规则，唯一值按原始 JSON 比较。照平台现状迁过去，Admin 今天拒绝的值会被放行（[D-09](../../../rx-admin-template/requirements/decisions.md#d-09协作后端收敛方向) 第 4 条）。
- 部署前的 `--schema-dry-run` 在平台没有对应。

## 现状

1. [`registerTeamSchema`](../../../packages/rx-plugin-team/src/server/pull-engine.ts) 要求调用者是持有 manage 的成员；第一次登记要求主干为空（[`assertTrunkEmpty`](../../../packages/rx-plugin-team/src/server/pull-engine.ts)）；版本号不大于当前版本报 `state`（`schema_version_not_newer`），同内容重跑也一样；审计的操作者是调用者。
2. 命令入口的 `POST workbench/schema` 路由对所有成员会话开放，权限只在引擎里按 manage 判；装配项 [`TeamCommitHandlerOptions`](../../../packages/rx-plugin-team/src/server/commit-handler.ts) 没有关掉它的开关。
3. 清单的字段规则只有 [`TeamSchemaField`](../../../packages/rx-plugin-team/src/pull-protocol.ts) 的 `required`、`unique`、`references`、`values`；唯一检查 [`uniqueFindings`](../../../packages/rx-plugin-team/src/pull-checks.ts) 按规范化的 JSON 文本比较，`true` 与 `1`、同一时刻的两种日期写法算不同的值。
4. [`checkTeamRecords`](../../../packages/rx-plugin-team/src/pull-checks.ts) 从 `./server` 导出，但没有「拿一份清单对主干现有数据预演登记」的入口。

## 范围边界

### In Scope

- **部署登记**：一个不经成员会话的服务端入口（函数，给部署脚本在服务端连接上调用），操作者记为部署身份（如 `deploy:<发布号>`，由调用方给）；第一次登记照旧要求主干为空（可以有空的根）；同编号同内容重跑无变化、不写审计、不加修订；同编号不同内容以 `state` 拒绝并写明。
- **关掉成员会话登记**：命令入口加一个选项，打开后 `POST workbench/schema` 对任何成员会话以 `forbidden` 拒绝；默认不变（manage 成员照旧可以登记）。
- **预演**：导出一个不写库的函数，对主干现有数据按新清单跑登记时的全部检查，返回不合规的记录与总数。
- **更强的检查**：二选一，实现前定——清单字段加类型、格式、范围与步长规则并规范化唯一值；或者命令入口接受应用注入的记录检查（拿到清单与改到的记录，返回检查发现），在生成候选、合并与登记时与平台规则一起跑。两种都要让唯一值按规范化之后比较。
- 检查发现的形状不变（`TeamCheckFinding`），三端无改动。

### Out of Scope

- Admin 的部署脚本、发布号与 `schema-dry-run` 命令行：ADMIN-US-290 阶段 C（`bootstrap.ts`、`bootstrap-task.ts`）。
- schema 清单由实体声明生成（`teamSchemaOf()`）的扩充：随检查规则一并做，但不改它的现有输出。

## 验收标准

| #   | 前置条件                                                                   | 操作                                                                        | 预期结果                                                                                            | 状态 |
| --- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ---- |
| 1   | 空分区（主干只有空的根或还没有主干）                                       | 部署入口以 `deploy:r1` 登记版本 1                                           | 工作台建立，schema 版本 1；审计的操作者是 `deploy:r1`；不需要任何成员会话                           | ⬜   |
| 2   | 同 AC#1，已登记                                                            | 部署入口以 `deploy:r2` 登记同一份版本 1；再拿一份编号 1、内容不同的清单登记 | 前者无变化：工作台修订、审计行数都不变；后者以 `state` 拒绝，写明编号已登记且内容不同               | ⬜   |
| 3   | 主干有一条不满足新版本的记录                                               | 部署入口登记版本 2；先跑预演                                                | 预演返回这条记录与总数 1、什么都不写；登记以 `invalid`（`schema_violations`）拒绝，工作台仍是版本 1 | ⬜   |
| 4   | 命令入口打开「关掉成员会话登记」                                           | 持有 manage 的管理员与只读成员各经 `POST workbench/schema` 发一份部署清单   | 都以 `forbidden` 拒绝；工作台与审计不变                                                             | ⬜   |
| 5   | 默认配置                                                                   | 跑 US-322 AC#7 与现有登记用例                                               | 不改断言通过：manage 成员照旧可以登记，版本号不递增照旧报 `state`                                   | ⬜   |
| 6   | 清单把数量字段声明为 1～100 的整数、邮箱字段声明为邮箱格式、日期字段为日期 | PR 里分别写入 101、3.5、非邮箱字符串、非日期字符串                          | 生成候选时逐条给出检查发现（实体、主键、字段、规则），合并被拒；同样的值登记新版本时也被列出        | ⬜   |
| 7   | 一个布尔字段与一个日期字段声明唯一                                         | 两条记录分别写 `true` 与 `1`；另两条写同一时刻的两种日期写法                | 都判为重复，给出唯一检查发现                                                                        | ⬜   |
| 8   | 若选注入检查：命令入口给一个应用检查，它拒绝某实体的某个组合               | 生成候选、合并、登记新版本                                                  | 应用检查的发现与平台规则的发现合在一起返回，三处结论一致；不给应用检查时行为不变                    | ⬜   |
| 9   | 一次性 Supabase 栈，Node 与 Edge Function 两个入口                         | 两个入口各跑一遍 AC#1～#7（部署入口在服务端连接上调用）                     | 结论一致                                                                                            | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：待实现。复验入口：`pnpm nx test rx-plugin-team`（`pull-checks.spec.ts`、`pull-engine.spec.ts`）、`pnpm nx run rx-plugin-team:test-runtimes`、`pnpm nx run rx-plugin-team:test-stack`。Admin 一侧由 ADMIN-US-290 AC#10 验收。

## 技术笔记

- **部署入口的身份**：部署入口不走验签，只在服务端连接上调用（与 `rx_team.ensure_team()` 同一类可信操作），所以它不进命令入口的路由；审计表的操作者列要能存非用户标识。
- **同内容判定**：清单按规范化的 JSON 比较（键序无关），与 US-322 读回候选时按 jsonb 规则重排键序的做法一致。
- **两种检查做法的取舍**：清单加规则让检查跨应用复用、客户端也能用同一份清单校验；注入检查接口面小、Admin 能原样搬 `RecordCheck`，但客户端与服务端的校验会分成两份。
- **要改的文件**：`src/server/pull-engine.ts`（部署登记、同内容无变化、预演）、`src/server/commit-handler.ts`（关掉成员会话登记的选项；注入检查）、`src/pull-protocol.ts` 与 `src/pull-checks.ts`（规则、规范化唯一值）、`src/pulls.ts`（`teamSchemaOf()` 生成新规则）、`src/server/pg-pull-store.ts` 与 `sql/07-pulls.sql`（审计操作者）、`src/server.ts`（导出）、`src/testing/memory-team-database.ts`、`README.md` 与 `website/docs/adapters/supabase.md`（及英文版）；新增导出登记进 `requirements/api-baseline/`。

## References

- [epic-017 仅经 PR 的团队数据](../../epics/epic-017-pr-only-team-data.md)
- [US-322 仅经 PR 写入](US-322-pr-only-write-mode.md)（AC#7，「实现时定下的设计」：检查只认清单）
- Admin [D-09](../../../rx-admin-template/requirements/decisions.md#d-09协作后端收敛方向) 第 4 条、[D-42](../../../rx-admin-template/requirements/decisions.md#d-42协作服务端迁到平台的做法)、[ADMIN-US-246](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-246-entity-space-declaration-schema-rollout.md)、[ADMIN-US-290](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md)
