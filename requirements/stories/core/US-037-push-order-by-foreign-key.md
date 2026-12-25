---
id: US-037
title: 全量推送按外键依赖排序：子实体声明在前时不再被拒并删掉本地行
status: Done
priority: High
epic: epic-004-future-features
created: 2026-11-25
updated: 2026-12-25
tags: [core, sync, push, relationship]
---

<!--
INVEST 检查清单:
- [x] Independent (独立): 只改同步插件的依赖图、跨仓推送顺序与汇总；不改远端回执协议（US-218），不改依赖图对环的处理（US-038）
- [x] Negotiable (可协商): 事件序列与 `BulkSyncResult` 的映射细节留待实现时定；做法已定，见技术笔记
- [x] Valuable (有价值): 父子行同批新建时，结果不再取决于 `config.entities` 的书写顺序；子行不会被远端当成终态拒绝、在本地被删掉
- [x] Estimable (可估算): 依赖图补边 + `runCascade` 抽取 + `bulkSync` 推送路径 + `push()` 汇总；单测按 `mergeChanges` 调用序列断言，Supabase 真栈补外键用例
- [x] Small (小): 一个 PR
- [x] Testable (可测试): 真栈上可复现（见「现状」）
-->

# 用户故事：全量推送按外键依赖排序

## 作为/我想要/以便

**作为** 用 `SyncType.Full` / `SyncType.Filter` 同步关系模型的应用开发者
**我想要** `syncManager.push()` 按外键依赖顺序把各仓库推上远端，与 `config.entities` 的声明顺序无关
**以便** 父行和子行同批新建时，子行不会因为声明在前就先到远端撞上外键，被拒绝并在本地被删掉

## 现状

不带过滤的 `push()` 逐个仓库推送，顺序就是声明顺序；每个仓库的级联只带下游，不带上游。

1. [`getRepositoriesToSync`](../../../packages/rx-plugin-sync/src/bulk-sync.ts) 按 `config.entities` 的顺序列出仓库，`bulkSync` 默认顺序逐个推：

   ```ts
   for (const EntityClass of rx.config.entities) {
   ```

2. 单个仓库推送默认 `includeRelated: true`，[`pushWithCascade`](../../../packages/rx-plugin-sync/src/push-repository.ts) 只沿 `requiredBy` 收子仓：

   ```ts
   for (const child of d.requiredBy) {
   ```

   子实体声明在父实体前面时，轮到子仓那一次级联里只有它自己，父行这时还没到远端。级联内部的两个相位（`PUSH_PHASES`：DELETE 子先父后、INSERT/UPDATE 父先子后）只排同一次级联里的仓库，排不到声明在后面的父仓。

3. 远端按外键违例拒绝这一条：Supabase 的 [`rx_mutations_replay_group`](../../../docker/sql/04-rx-utils-functions.sql) 把 23503 记成 `'reason', 'dependency'` 并附上 `dependsOn`。

4. 客户端把被拒当成终态。被拒的源变更写上 `rejectedAt`，[`queryUnpushedChanges`](../../../packages/rx-plugin-sync/src/push-repository.ts) 不再把它当待推变更（`{ field: 'rejectedAt', operator: '=', value: null }`）；远端没有这一行时，[`addAlignmentAction`](../../../packages/rx-plugin-sync/src/push-repository.ts) 删掉本地行：

   ```ts
   if (entry.actionKind !== 'deletes') {
     alignment.removals.deletes.set(entry.key, { patch: null, inversePatch: null });
   ```

5. 汇总少计、失败丢失。[`push`](../../../packages/rx-plugin-sync/src/push.ts) 只累加每个目标仓自己的 `result.result?.pushResult`；级联顺带推上去的仓库挂在 `relatedResults` 上，不进汇总，轮到它自己时又已经没有待推变更。失败也只在目标仓失败时才记：

   ```ts
   if (result.success) continue;
   ```

   目标仓成功而关联仓失败时，这条失败不会出现在 `push()` 的 `failures` 里（读代码得出，未实测）。

6. 依赖图漏边。[`buildDependencyGraph`](../../../packages/rx-plugin-sync/src/dependency-graph.ts) 只读实体自己声明的 `relations`，不读继承链合并后的 `relationMap`，也不读实体级复合外键 `foreignKeys`：

   ```ts
   interface DependencyGraphEntityMetadata {
     name: string;
     namespace: string;
     relations?: readonly DependencyGraphEntityRelation[];
   }
   ```

   [`SchemaManager`](../../../packages/rx/src/schema/SchemaManager.ts) 生成中间表时就为此改读 `relationMap`：「关系声明在父类上时，子类的 relations 是空的」。关系声明在父类上、或只用 `foreignKeys` 声明的外键，都不会成为依赖边，排序照样出错（读代码得出，未实测）。

7. 系统表也被当成推送目标。库级配置为 `SyncType.Full` 时，`getRepositoriesToSync` 不排除系统实体；下面 US-038 的复现里，`push()` 的 `failures` 列出了 `AiaoRxBranch`、`AiaoRxChange`、`AiaoRxSync` 等系统表。

复验方式（实测，用例未入库）：在本 checkout 的 Supabase 测试栈（`rx-adapter-supabase:test-env`）上声明两个映射到 shop 表的实体：`User`（`shop.user`）与 `Order`（`shop."order"`，`owner` 为 MANY_TO_ONE → `User`，远端有 `order_ownerId_fkey`）。本地先存一个 User，再存一条引用它的 Order，调 `syncManager.push()`：

- 声明为 `[Order, User]`：返回 `pushed: 1, rejected: 1`；远端只有 user 行；本地 Order 被删除，它的源变更 `rejectedAt` 非空；`syncState.snapshot.lastRejections` 里是这条 Order 的 INSERT，`code: '23503'`、`reason: 'dependency'`，`dependsOn` 指向同一次 `push()` 随后送达的那个 User。
- 声明为 `[User, Order]`：两行都到了远端，本地 Order 保留并拿到 `remoteId`，无被拒；返回的 `pushed` 却是 1（第 5 点）。

单仓推送子仓（`syncManager.pushRepository('shop', 'Order')`）同样不会先推父仓：级联方向只有 `requiredBy`，父行没推时第 3、4 点照样发生（**推断**，由第 2 点的代码得出，未单独实测）。

## 范围边界

### In Scope

- 全量推送（`push()` 不带 `repositoryFilter`）：跨仓提交顺序只由依赖图决定——DELETE 子先父后、INSERT/UPDATE 父先子后，与 `config.entities` 的顺序无关。
- 带 `repositoryFilter` 的推送：点名的仓库之间同样按依赖排序。
- 单仓推送：推目标所在的连通分量（沿 `dependsOn` 与 `requiredBy` 双向闭包），父行先于子行到远端。
- 依赖图补边：继承链合并后的关系（`relationMap`）与实体级复合外键（`foreignKeys`）都成为依赖边。
- `PushResult` 汇总：每个仓库只计一次，包括级联顺带推送的仓库；关联仓的失败进 `failures`；`originalCount = pushed + failed + rejected + compacted` 不变。
- 枚举推送目标时排除系统表。

### Out of Scope

- 依赖图成环（双向一对一）：归 [US-038](./US-038-bidirectional-one-to-one-sync.md)。
- 被拒语义：远端确实没有父行（例如已被别的客户端删除）时，`dependency` 仍按 [US-218](../adapter/US-218-supabase-rls-push-integrity.md) 当终态并对齐本地。
- 同一仓库内的自引用外键（树）：沿用单次 `mergeChanges` 内的顺序。
- 拉取方向：[`pullBatch`](../../../packages/rx-plugin-sync/src/pull-batch.ts) 已按 `topologicalSortForPull` 的顺序在一个本地事务里落库。

## 验收标准

| #   | 前置条件                                                                                                         | 操作                                                    | 预期结果                                                                                       | 状态 |
| --- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ---- |
| 1   | 实体声明为 `[Order, User]`（Order MANY_TO_ONE → User）；本地新建 User 与引用它的 Order，都未推送                 | `syncManager.push()`                                    | 远端两行都在；无被拒；本地 Order 保留，源变更拿到 `remoteId`                                   | ✅   |
| 2   | 三层模型声明为 `[OrderItem, Order, User]`；三层同批新建                                                          | `push()`                                                | 三行都到远端，无被拒                                                                           | ✅   |
| 3   | 实体声明为 `[Order, User]`；远端已有 User1 与它的 Order1；本地删除 Order1、User1，并新建 User2 与引用它的 Order2 | `push()`                                                | 远端只剩 User2 与 Order2；四条变更都被接受，无 23503                                           | ✅   |
| 4   | 本地新建 User 与引用它的 Order，都未推送                                                                         | `push()` 带 `repositoryFilter`，依次点名 Order、User    | 同 AC#1                                                                                        | ✅   |
| 5   | 本地新建 User 与引用它的 Order，都未推送                                                                         | 只推子仓：`syncManager.pushRepository('shop', 'Order')` | User 与 Order 都被推上去，User 在前；Order 被接受，无被拒                                      | ✅   |
| 6   | 实体声明为 `[User, Order]`；本地新建 User 与引用它的 Order                                                       | `push()`                                                | 返回 `pushed: 2, rejected: 0`                                                                  | ✅   |
| 7   | 远端的父行已被别的客户端删除；本地新建引用它的子行                                                               | `push()`                                                | 子行仍以 `dependency` 被拒并对齐本地（US-218 语义不变）                                        | ✅   |
| 8   | 外键关系声明在父类上，子类实体声明在被引用实体之前；同批新建                                                     | `push()`                                                | 被引用的行先到远端，无被拒                                                                     | ✅   |
| 9   | 实体 A 只用实体级 `foreignKeys` 引用实体 B，A 声明在前；同批新建                                                 | `push()`                                                | B 的行先到远端，无被拒                                                                         | ✅   |
| 10  | 目标仓推送成功，同一次级联里的关联仓推送失败                                                                     | `push()`                                                | 关联仓出现在 `failures` 里；`failed` 与各计数满足 `originalCount` 等式                         | ✅   |
| 11  | 库级 `SyncType.Full`，注册了业务实体                                                                             | `push()`                                                | 结果、`failures` 与仓库事件里都不出现系统表（`AiaoRxBranch`、`AiaoRxChange`、`AiaoRxSync` 等） | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

| AC                      | 证据                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| #1～#6、#10、#11        | 单测 [push-repository.spec.ts](../../../packages/rx-plugin-sync/src/__tests__/push-repository.spec.ts) 的「推送按外键依赖排序（US-037）」：替身上端到端跑 `push()` / `bulkSync` / `pushRepository`，按 `mergeChanges` 的调用序列断言顺序（子在前声明、三层、删旧建新、`repositoryFilter`、单推子仓带父仓、单推子仓取整个连通分量），并断言汇总计数、关联仓失败进 `failures`、每个仓库只规划一次、事件与结果里没有系统表 |
| #1、#3、#5、#7、#9、#11 | 真实 PGlite 本地 + 按外键回执的远端替身 [sync-push-integrity.spec.ts](../../../packages/rx-adapter-pglite/src/__tests__/sync-push-integrity.spec.ts)：远端收到的顺序、本地子行保留并拿到 `remoteId`、远端父行已删时子行仍以 `dependency` 被拒并对齐本地、仓库事件只有 `public` 命名空间                                                                                                                                 |
| #1、#3、#5、#7          | Supabase 真栈 [push-fk-order.spec.ts](../../../packages/rx-adapter-supabase/src/__tests__/push-fk-order.spec.ts)：`shop."order"` → `shop."user"` 的 `order_ownerId_fkey`，实体按 `[Order, User]` 声明；改动前同一用例得到 `pushed: 1, rejected: 1`、本地订单被删                                                                                                                                                        |
| #8、#9                  | 依赖图单测 [dependency-graph.spec.ts](../../../packages/rx-plugin-sync/src/__tests__/dependency-graph.spec.ts) 用真实装饰器元数据断言父类上的关系与实体级 `foreignKeys` 都成边；推送顺序由 push-repository.spec.ts 的同名用例断言。AC#8 没进 PGlite 用例：在 PGlite 本地保存「关系声明在父类上」的实体本身就抛 `DataCloneError`（`EntityStatus.replace` 的 `structuredClone`），与推送无关，另行处理                    |

复验命令：`pnpm nx test rx-plugin-sync`、`pnpm nx test rx-adapter-pglite -- src/__tests__/sync-push-integrity.spec.ts`；真栈先 `pnpm nx run rx-adapter-supabase:test-env`，再 `pnpm nx test rx-adapter-supabase -- src/__tests__/push-fk-order.spec.ts`（只写、只删本文件自己的 shop 行与日志行）。

## 技术笔记

- 做法：全量推送不再逐仓各起一次级联，改为对全部有推送资格的仓库建一次依赖图，按现有两个相位一次推完。从 `pushWithCascade` 抽出 `runCascade(sm, graph, repoKeys, options, inFlight, rejections)`：按相位排序 → `runCascadePhase` → `commitPushPlans` 一次提交，依赖闸门（`findBlockingDependency`）沿用。
- 只按父在前排序不够：`pushRepository(User)` 的级联 `{User, Post}` 不含 Post 的其他父仓（如 Category），Post 引用新建的 Category 行时照样会撞外键。
- 单仓推送取连通分量，而不是只收父仓：提交会把每个仓库的水位线推过它的全部待推变更（`maxPlanChangeId`），带进来的父仓的待推 DELETE 又需要它的其他子仓先删。
- `bulkSync`：`'push'` 先按逐仓老路的口径逐个过资格判定（实体不存在、`none`、开关关着记失败，没有推送能力的记推了 0 条的成功），有资格的交给一次 `runCascade`（`pushRepositories`），再映射回 `BulkSyncResult.results`，返回形状不变。点名的在前；`includeRelated` 带进来的关联仓各占一条排在后面，按同步类型或开关跳过的关联仓不列出。失败项也带 `result`，没推上去的条数照样进汇总。`concurrent` 对 `'push'` 不再生效。
- `'sync'` 仍逐仓「先拉后推」：每个仓库的推送已经取连通分量，跨仓顺序同样正确。改成「全部拉完再统一推送」要重做拉取失败时跳过推送、两段进度合并成 `AiaoRxPartialSyncError` 与事件序列，不在本故事的验收里。
- 系统表的排除口径参照 `sync-listeners` 的 `consumerEntities`。
- 事件：`'push'` 给每个点名的仓库开头发一次 `push` 方向的 begin，全部提交之后发一次 complete 或 error，历史插件靠 complete 重算待推数；不再套 `sync` 方向的那一层。带进来的关联仓不发事件，与单仓级联同口径。
- `PushInFlightSession`：一次 `push()` 里同一仓库只规划、只认领一次（`runCascade` 的节点表按仓库键去重）。
- `forkPointPending` 的补推条件随汇总口径修正：只推了关联仓时也要补推分支。
- 需要同步改的既有断言：`contracts/push-repository.spec.ts`（事件序列）、`sync-repository.boundaries.spec.ts`、`sync-entrypoints.spec.ts`（`PushResult` 的精确 `toEqual` 与 bulkSync 参数）、`push-filter.spec.ts`、`push-batch-size.spec.ts`、`contracts/sync-manager-api.spec.ts`。
- 真栈用例读远端、做清理都用 `createAuthenticatedTestClient()`：service role 没有 shop schema 的权限。

### 修订：删除分两头，同表也排序

原来的「先推全部删除，再推新建与修改」在三种情况下丢数据：子行挪走之后删旧父行（`CASCADE` 把还没挪走的子行一起删掉）；同一张表里先建的行挪进后建的行；两张表互相引用、同一批里先写了引用方。改为：

- 有行刚从下面离开的父行最后才删，其余删除照旧最先推；每一步里跨仓顺序仍由依赖图决定，本故事的 AC 不变。
- 同一张表里也按外键排：被引用的新行在前，删除子在前。范围边界里「同一仓库内的自引用外键：沿用单次 `mergeChanges` 内的顺序」不再成立。
- 挪动被拒时旧父行的删除不发，按 `dependency` 一起被拒。
- 几条分支一起推时，先推完祖先分支再推子分支。
- 唯一值先让出后用上，与外键合在一起排。排不出先后的两种切成几段依次推：要用的值被等着最后才删的旧父行占着，或写入之间绕成一圈（新行要旧行的名字，旧行又要挪到新行下面；两行经临时名互换）。只切在本地事务之间，一个事务不拆到两段；切不开的由远端以 `23505` 停下，改动都留着。日志没写到的字段（几列一起唯一、带条件的唯一索引）从本机现在的行补；表达式索引与排他约束算不出值，旧行动过之后就切。
- 推到一半停下时，已经拿到的回执逐条落库；水位线只在这个仓库的每一条都有回执时推进，没推的变更不会被越过。被拒的标记、本机退回、为它留下的旧父行在同一个本地事务里落。
- 推送途中又改了被拒的那一行时，这条被拒先不记、不对齐，水位线不动，下一轮连同后来的改动一起再推。只退回被拒的那几列走不通：后来那条变更的旧值是只读的日志，退回之后它的反向补丁就过期了。
- 拿到回执的变更（接受或被拒）不能再撤销，不算待推，不等水位线越过。
- 没有待推条目的仓库不过依赖闸门：不会因为别的仓库失败而报失败。
- 按分区同步（US-033）与按条件同步的实体用同一套次序，不按有没有 `rx_bucket` 区分。条件推送（US-247）的条件照旧只在第一次请求上；旧父行要最后才删时多出来的那次请求不带条件。只管推送这一侧，别的设备拉取换区的记录不在这里。

次序由 `push-write-order.ts` 一处算出，`runCascade` 照着推；HTTP 接口（`SyncType.QueryCache`）的出站重放不走这里，仍是先删后写。证据：[push-write-order.spec.ts](../../../packages/rx-adapter-pglite/src/__tests__/push-write-order.spec.ts)、[push-partial-failure.spec.ts](../../../packages/rx-adapter-pglite/src/__tests__/push-partial-failure.spec.ts)（推到一半停下）、[push-write-order-scoped.spec.ts](../../../packages/rx-adapter-pglite/src/__tests__/push-write-order-scoped.spec.ts)（分区与按条件同步）、[push-order-composite-key.spec.ts](../../../packages/rx-adapter-pglite/src/__tests__/push-order-composite-key.spec.ts)（几列一起的外键），随机收敛 [push-order-convergence.spec.ts](../../../packages/rx-adapter-pglite/src/__tests__/push-order-convergence.spec.ts)（两台设备轮流改）、[push-order-concurrent.spec.ts](../../../packages/rx-adapter-pglite/src/__tests__/push-order-concurrent.spec.ts)（三台设备同时改、同时推，途中断开）；都是真实 PGlite 加参考 SQL。

## 实现文件

- `packages/rx-plugin-sync/src/push-write-order.ts`、`push-unique-values.ts`、`push-entries.ts` — 推送次序、唯一值换手、逐行压缩
- `packages/rx-plugin-sync/src/dependency-graph.ts` — 读 `relationMap` 与 `foreignKeys`
- `packages/rx-plugin-sync/src/push-repository.ts` — `runCascade`、连通分量
- `packages/rx-plugin-sync/src/bulk-sync.ts`、`push.ts` — 全量推送的跨仓顺序、系统表排除与汇总
- `packages/rx-plugin-sync/src/__tests__/` — 顺序与计数单测
- `packages/rx-adapter-pglite/src/__tests__/sync-push-integrity.spec.ts` — 子在前声明的端到端用例
- `packages/rx-adapter-supabase/src/__tests__/` — shop 表外键真栈用例

## References

- [US-218 Supabase 远端启用 RLS 时的推送完整性](../adapter/US-218-supabase-rls-push-integrity.md) — 逐实体回执、`dependsOn` 与被拒实体本地对齐的来由
- [US-038 双向一对一的实体能开同步](./US-038-bidirectional-one-to-one-sync.md)
- [US-227 dev-rx-supabase 关系数据的推拉同步演示](../adapter/US-227-supabase-relational-sync-demo.md) — 端到端守住本故事
