---
id: ADMIN-US-218
title: 差量提交与有界命令成本
status: Done
priority: High
epic: ADMIN-EPIC-004
created: 2026-11-17
updated: 2026-11-30
tags: [admin, collaboration, storage, performance, working-tree]
dependsOn: []
capabilities: []
---

# 用户故事：差量提交与有界命令成本

## 作为/我想要/以便

**作为** 团队成员与协作服务的部署者
**我想要** 团队长期使用、积累大量提交、评论和审计之后，各项操作依然流畅，同步与刷新只传输变化的部分
**以便** 协作服务可以长期运行，并能放进 Edge Function 的资源限制里，只部署 Supabase。

## 范围边界

### In Scope

- 提交改为字段级 ChangeSet，形状对齐平台 working-tree 的 `CommitChangeSet`；提交 ID 使用 UUIDv7，服务端重算内容指纹。
- 工作区整行 JSONB 拆为成员、策略、提交、引用、共享记录、PR、候选、审核、讨论、通知、回执、审计等表；引用以比较交换推进，按固定顺序加细粒度锁。
- 合并候选只加载合并基以来双方改动过的记录；字段级三方合并语义不变。
- 回执保留期，通知与审计分页；读路径不加锁、不写库。
- 由 RxDB 实体元数据生成的 schema 清单驱动 ChangeSet 校验，取代写死的资产规则。
- 快照接口拆为摘要、PR 详情、提交元数据、PR 变更记录与审计分页。

### Out of Scope

- RLS 直读、Realtime Broadcast / Presence 与本地 JWT 校验，由 [ADMIN-US-219](ADMIN-US-219-supabase-native-read-realtime.md) 承接。
- Edge Function 部署形态，由 [ADMIN-US-220](ADMIN-US-220-supabase-only-deployment.md) 承接。
- 客户端改用 RxDB 工作树，见 [ADMIN-US-221](ADMIN-US-221-task-drafts-on-working-tree.md)；本故事只把提交协议切换为 ChangeSet。
- 审计的合规导出，另行立项；审计归档见 [ADMIN-US-217](ADMIN-US-217-production-deployment-operations.md) AC#6。

## 验收标准

| #   | 前置条件                                                            | 操作                                     | 预期结果                                                                                                           | 状态 |
| --- | ------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ---- |
| 1   | 工作区已有 1000 个提交、10000 条共享记录，测量前已 `VACUUM ANALYZE` | 执行评论、审核、已读、成员变更等普通命令 | 每条命令服务端耗时 ≤ 50 ms，与 10 个提交时相比差异不超过 20%；命令路径不读取完整历史                               | ✅   |
| 2   | 任务有若干本地提交                                                  | 同步上传                                 | 上传体积与本次改动的记录数成正比；服务端重算指纹，不一致或父链非法即拒绝；同 ID 同内容幂等返回，同 ID 不同内容拒绝 | ✅   |
| 3   | 共享分支与任务分支各自改动了少量记录                                | 生成合并候选并合并                       | 只加载合并基以来改动过的记录；候选、冲突、检查与字段级合并结果和现行实现一致                                       | ✅   |
| 4   | 一名成员批准或合并的同时另一名成员被撤权，或两台设备并发上传        | 并发执行                                 | 授权与数据变更仍按统一裁决顺序；现有并发、交错与事务失败回滚的集成用例全部通过                                     | ✅   |
| 5   | 待确认请求超过回执保留期                                            | 客户端重试或用户手动确认                 | 保留期内重试返回原结果；过期后客户端停止自动重试并交给用户确认，已接受的提交按 ID 去重，不会重复建提交             | ✅   |
| 6   | 成员打开团队页后收到版本通知                                        | 刷新                                     | 只获取摘要与当前打开的 PR 详情，单次响应在预算内且不随提交数增长；读取不加排他锁、不在读路径写库                   | ✅   |
| 7   | 用一套非资产实体的 schema 清单（测试夹具）                          | 走任务提交、候选、审批与合并全流程       | 协作包不含实体特定的校验代码即可通过；必填、唯一、关系与数值约束由清单驱动                                         | ✅   |
| 8   | 交付时一次性回归：ADMIN-US-201～216 的验收用例                      | 在新实现上运行单元、集成和三端协作 E2E   | 全部通过；用户可见变化只有证据里列出的校验文案                                                                     | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：方案、锁顺序与预算见[收敛实施计划第 3 节](../../plans/collaboration-convergence-tasks.md#31-阶段-0-基线与切片进度)，各切片的测量原始数据是 `plans/evidence/` 下的 `collaboration-*.json`（见[计划与验收记录索引](../../plans/README.md)）。

- #1：`pnpm nx run admin-collaboration:benchmark-growth`，测量前设 `BENCH_VACUUM=1` 先做 `VACUUM ANALYZE`。10000 条共享记录下，1000 个提交时评论、回复、审核、已读、成员变更的服务端耗时为 10 个提交时的 −15%～−3%，WAL 逐字节相同（[10 个提交](../../plans/evidence/collaboration-ac1-controlled-vacuum-10-2026-11-18.json)、[1000 个提交](../../plans/evidence/collaboration-ac1-controlled-vacuum-1000-2026-11-18.json)）。不做 `VACUUM ANALYZE` 时五种命令一起慢 16%～36%，连不碰提交表的成员变更与已读也慢，差距来自批量写入刚结束时统计信息过期，不来自命令路径（[10](../../plans/evidence/collaboration-ac1-controlled-10-2026-11-18.json)、[1000](../../plans/evidence/collaboration-ac1-controlled-1000-2026-11-18.json)、[增长曲线](../../plans/evidence/collaboration-ac1-rerun-2026-11-18.json)）。这五份结果里五种命令都在 4.6～10.5 ms，低于 50 ms；命令路径不读提交历史。
- #2：`src/commit.spec.ts`、`src/server/commits.spec.ts`、`engine.spec.ts`、`http.spec.ts` 与集成用例：提交只含字段级 ChangeSet，上传体积与改动记录数成正比；服务端重算指纹，不一致整批 `invalid`；首个新提交的父必须是任务头；同 ID 同指纹幂等，同 ID 不同内容或不属于该任务即拒绝；ChangeSet 不能应用到父内容时整批 `invalid` 且零写入。
- #3：`src/server/golden.spec.ts`（内存种子与 PostgreSQL 种子）与集成用例：生成候选与合并只读取合并基以来双方改动过的记录，唯一与引用检查经 `admin_private.record_keys` 索引按需查询，300 条与 3000 条共享记录时语句与参数规模相同；候选、冲突、检查与合并结果与改造前的实现逐条一致。
- #4：`src/server/repository.integration.spec.ts`：锁顺序为治理行 → PR 行 → 共享引用 → 任务引用 → 版本行，普通命令对治理行 `FOR SHARE`，成员、邀请与策略变更 `FOR UPDATE`；覆盖撤权等待在途批准、撤权后批准被拒、不同任务并发上传与不同 PR 并发评论不串行、同一任务并发上传一胜一负，以及原有的并发、交错与事务回滚用例。
- #5：回执保留 30 天，期内重试返回原结果，过期后提交按 ID 去重；写事务每次最多清理 20 条过期回执（`SKIP LOCKED`）；客户端超过 29 天未确认的请求停止自动重试，交给用户重发或放弃（集成用例与 `src/client/task-ledger.spec.ts`「期限内可以自动重试，到期或没有有效时间时不再自动重试」）。
- #6：团队页经 PostgREST 读取 RLS 只读投影（[ADMIN-US-219](ADMIN-US-219-supabase-native-read-realtime.md)），只含工作区、成员、邀请与有上限的 PR / 任务 / 通知窗口，讨论、审核与审计按需加载，体积不随提交数或讨论增长；`repository.integration.spec.ts`「serves snapshots and receipts without waiting for an in-flight write lock」断言读路径不等写锁。
- #7：`src/server/schema-flow.spec.ts` 用项目 / 里程碑 / 标签三种非资产实体的清单，在引擎与 PostgreSQL 上走完任务提交、候选、审批与合并，必填、唯一、关系与数值约束均由清单检出；`src/domain-free.spec.ts` 断言协作包非测试源码不含资产实体名与字段名。
- #8：交付时在同一轮代码上跑协作包单元、集成与三端协作 e2e（Node 与 Edge 两种模式），全部通过。用户可见变化只有校验文案：「金额必须为非负数」改为「必须为非负数」（不是数字时为「必须为数字」），其余见协作包 README。本条是交付时的一次性回归，被回归的行为由 ADMIN-US-201～216 各自的 AC 承载。
- 复验：`pnpm nx run admin-collaboration:test`、`pnpm nx run admin-collaboration:test-integration`、`pnpm nx run rxdb-admin-template-fullstack-e2e:e2e` 与 `pnpm nx run admin-collaboration:benchmark-growth`。

## 技术笔记

方案、表结构、锁顺序、合并输入的推导方式与预算见 [协作后端收敛实施计划](../../plans/collaboration-convergence-tasks.md) 第 3 节。要点：

- 合并基的值由物化的共享头反向应用共享分支上的 `inversePatch` 得到，不需要另存每条记录的历史版本。
- 治理行对普通命令加 `FOR SHARE`、对成员与策略变更加 `FOR UPDATE`，保留 [D-06](../../decisions.md#d-06数据协作的产品模型) 的统一裁决顺序。
- 产品尚未部署，迁移文件可按新结构重写，没有线上数据迁移。
- ChangeSet 协议是 [ADMIN-US-221](ADMIN-US-221-task-drafts-on-working-tree.md) 切换客户端存储的前提：切换时服务端与已存数据不变。

## 实现文件

- 迁移：`rxdb-admin-template/supabase/migrations/` 下的 `202611170001_commit_store.sql`（提交存储与共享记录物化）、`202611170002_workspace_tables.sql`（拆表与锁顺序）、`202611170003_schema_manifests.sql`（数据模式清单与键索引）；提交表此后由 `202611180002_exchange_commits.sql` 改成平台交换格式（ADMIN-US-221）。键索引里唯一的布尔与日期键此后按归一后的取值记键（0 / 1 记为 false / true，有确定时刻的 ISO 日期记为同一时刻的 `toISOString()` 形态；规则在协作包 `schema.ts` 的 `uniqueValue()`，检查、键索引与合并预读同一口径），已有的键由 `202612010001_normalize_unique_keys.sql` 改写。
- 服务端：私有包 `rxdb-admin-template/packages/collaboration/` 的 `src/server/` 下 `repository.ts`、`engine.ts`、`governance.ts`、`tasks.ts`、`merge-inputs.ts`、`pg-store.ts`、`pg-workspace.ts`；提交与校验在 `src/commit.ts`、`src/records.ts`、`src/schema.ts`、`src/model.ts`。
- 基准：`scripts/workspace-growth-benchmark.mjs`（Nx 目标 `admin-collaboration:benchmark-growth`）。

## References

- [协作后端收敛实施计划](../../plans/collaboration-convergence-tasks.md)
- [协作首版共享契约](../../collaboration-contract.md)
- [ADMIN-EPIC-004](../../epics/ADMIN-EPIC-004.md)
- [平台 working-tree 插件](../../../../packages/rxdb-plugin-working-tree/README.md)
