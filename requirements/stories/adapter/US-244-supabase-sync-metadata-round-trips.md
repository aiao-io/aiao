---
id: US-244
title: 合并 Supabase 日志同步重复的元数据往返：先在客户端去掉多余的问询，再让拉取与写入带回远端标识
status: Backlog
priority: Low
epic: epic-015-identity-scoped-sync
created: 2026-12-14
updated: 2026-12-15
tags: [adapter, supabase, sync, remote-backend, performance]
candidate_acs: [6, 7, 8, 9, 10]
---

# 用户故事：合并重复的元数据往返

## 作为/我想要/以便

**作为** 用 Supabase 日志同步的应用开发者
**我想要** 一轮同步里不重复问远端身份（`rxdb_backend_id`）、实体登记（`rxdb_entity_sync_info(s)`）与可读分区（`rxdb_caller_buckets`）
**以便** 一轮同步的请求里，元数据往返不再占大多数

## 立项

价值待证，留在立项池。来源是 Supabase 第二轮标准化讨论稿（`next-111` 分支 `PLAN.md` 第 5 节建议 3），评审确认它有真实收益，也有远端重建保护被绕过的风险。

今天没有用户踩得到的具体症状：基线一轮 16 次请求里有 11 次是元数据（成员 18 次里同样 11 次），但还没有实测把它对应到用户看得到的耗时或配额损失。

## 现状

**远端身份每次都问。** [`RxDBAdapterSupabase.backendId()`](../../../packages/rxdb-adapter-supabase/src/RxDBAdapterSupabase.ts) 不缓存，每次调用都打 `rxdb_backend_id`。同步插件的不变式写在 [`remote-backend.ts`](../../../packages/rxdb-plugin-sync/src/remote-backend.ts) 文件头：入口比对一次，拉回的每一轮、推送的回执在落库之前再比对一次，「前后两次都是同一个身份，夹在中间的那次往返才算这个远端上的进度」。

**基线里 7 次 `rxdb_backend_id` 的来处**（按代码逐步推出，与用例的分项相符）：

| 步骤       | 次数 | 来处                                                                                      |
| ---------- | ---- | ----------------------------------------------------------------------------------------- |
| 拉购物车   | 2    | 入口 `SyncManager.#enter()` 一次；`pullBucketedRepository` 开头一次；没有新变更，不再比对 |
| 推送       | 2    | 入口一次；`persistPushReceipts` 落回执之前一次                                            |
| 再拉购物车 | 3    | 入口一次；`pullBucketedRepository` 开头一次；取回刚推上去的那条变更、落库之前一次         |

`pullBucketedRepository` 开头的那次比对紧跟在入口那次之后（[bucketed-pull.ts#L163](../../../packages/rxdb-plugin-sync/src/bucketed-pull.ts#L163)），两次之间只有本地读和一次 `getEntitySyncInfo()`：

```ts
await sm.verifyRemoteBackend();
```

**可读分区每个分区实体问一次。** `pullBucketedRepository` 每次都调 `getCallerBuckets()`。`pull()` 一轮拉几个分区实体就问几次；`pullRepository(..., { includeRelated: true })` 的级联也一样：`pullWithCascade` 对每个节点调 `pullSingleRepository`，每个分区节点各问一次。实体登记在 `pull()` 里一轮问一次（[US-236](US-236-supabase-sync-status-batching.md)）；`pullRepository()` 每次调用问一次，级联时每个节点至少各问一次。

**没有可协商的合约版本。** `rxdb_server_version()` 返回的是 Postgres 的版本串，不是平台合约的版本（[04-rxdb-utils-functions.sql](../../../docker/sql/04-rxdb-utils-functions.sql)）：

```sql
SELECT pg_catalog.version();
```

旧服务端今天是靠缺函数时 PostgREST 报 `PGRST202` 识别的（如 `getEntitySyncInfos()`）。只改已有函数的返回形状时没有 `PGRST202` 可报。

## 基线

[购物车集成用例](../../../rxdb-admin-template/packages/collaboration/src/server/storefront-cart.integration.spec.ts)的分组「只改了购物车的一轮：平台请求预算（ADMIN-US-288 AC#8）」按「拉购物车 → 推送 → 再拉购物车」的次序，数一轮经网关调用的各个函数。这个分组随 ADMIN-US-288 引入（[PR #292](https://github.com/aiao-io/rxdb/pull/292)）。

| 账号                                     | 合计 | `rxdb_backend_id` | `rxdb_entity_sync_info` | `rxdb_caller_buckets` | `rxdb_pull_bucket_changes` | `rxdb_mutations` |
| ---------------------------------------- | ---- | ----------------- | ----------------------- | --------------------- | -------------------------- | ---------------- |
| 普通用户（公开、个人两个分区）           | 16   | 7                 | 2                       | 2                     | 4                          | 1                |
| 有一个可读工作台的成员（多一个工作台区） | 18   | 7                 | 2                       | 2                     | 6                          | 1                |

按代码推出的变化，落地时改这两条用例，以用例为准：

- 阶段 A 去掉两次拉取开头的比对：`rxdb_backend_id` 7 → 5，普通用户合计 14，成员 16。购物车这一轮每个入口本来就只问一次分区，「一个入口只问一次分区」不改这两条用例，收益在 `pull()` 一轮拉多个分区实体、或级联拉到多个分区仓库时。
- 阶段 B 让落库之前的比对改用响应里的标识：`rxdb_backend_id` 5 → 3，只剩三个入口各一次，普通用户合计 12，成员 14。

## 交付阶段

| 阶段             | 内容                                                                                                                                                              | 前置                                        | 当前承诺 | 状态 |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | -------- | ---- |
| A 客户端去冗余   | 一个同步入口里可读分区只问一次，各分区实体共用（`pull()` 的各仓库与 `includeRelated` 级联的各节点）；证明 `pullBucketedRepository` 开头那次比对可以去掉，然后去掉 | 解锁                                        | 是       | ⬜   |
| B 服务端合约变更 | 拉取与写入的响应带回远端标识，与数据在同一事务里读出；落库之前的比对直接比响应里的标识，不再单独打 `rxdb_backend_id`                                              | 阶段 A 交付；合约版本协商方案；独立安全评审 | 否，候选 | ⬜   |

阶段 B 是候选阶段：AC#6～#10 登记在 `candidate_acs`，不参与本故事按阶段 A 关闭。阶段 B 的准入是阶段 A 交付之后仍有实测症状，且 owner 同意改服务端合约。解锁时重新评审范围；它有独立的用户价值、前置和关闭条件时另开编号承接。

## 阶段 A：去掉入口之后紧跟的那次比对要证明什么

证明写进 `pullBucketedRepository` 的注释，评审通过才去掉。要覆盖：

1. **单仓。** 去掉的那次与入口那次之间只有本地读和 `getEntitySyncInfo()`。后者只决定走哪条路径，答案不落库。之后每次数据往返的结果在落库之前都还有一次比对（建进度之前、每页快照之后、每批增量之后）。每次落库的往返仍被「入口那次」与「落库前那次」夹住。
2. **标识不复用。** 远端重建或清空 `rxdb_change` 会换新标识（`rxdb_rotate_backend_id`），不会换回旧值，所以前一次比对早一些不影响「夹住」的结论。证明要把这一条写成前提并核对 SQL。
3. **多仓与级联。** 一个入口逐个拉多个仓库（`pull()`、`includeRelated`）时，第 N 个仓库之前最近的一次比对，是前一个仓库最后一次落库前的比对，或入口那次。同样要成立。
4. **身份绑定。** `verifyRemoteBackend()` 还做本地库的身份核对（`bindScopedIdentity`），去掉这一次也少一次身份核对。要说明会话在两次之间换号时由哪一次拦下。
5. **撤权清理依赖的那次往返。** 现状里有一处没被夹住：`getCallerBuckets()` 的答案直接决定撤权清理删哪些行（`removeRetiredScope`），中间没有落库前的比对。去掉开头那次之后，这次往返的「前」变成入口那次。证明要说明它怎么被夹住：补一次落库前的比对，或者论证不需要。「一个入口只问一次分区」会把这份答案用得更久，也要一并说明。

## 阶段 B：服务端合约的约束

- **守住不变式。** 每次往返落库的前后都要比对一次远端身份。响应里带回的标识与数据同一事务读出，可以当「落库前那次」；入口那次照旧。响应里没有标识（旧服务端）时，不能拿缓存的标识顶替，只能按协商出的合约版本走单独比对。
- **先有合约版本。** `rxdb_server_version()` 今天返回 Postgres 版本，协商之前要先定合约版本从哪来：改这个函数的含义（`RxDBAdapterSupabase.version()` 的调用方随之变），还是另加函数。
- **独立安全评审。** 评审覆盖：改动函数的 `SECURITY DEFINER` / `INVOKER` 与执行授权、生产权限脚本（`docker/sql/production/rxdb-change-grants.sql`）列出的函数、响应里多带的字段有没有越过分区可见性。
- **Admin 的覆盖函数。** 改 `rxdb_pull_bucket_changes` 或 `rxdb_mutations` 要在 Admin 的库上重跑平台 SQL，这会把 Admin 覆盖的三个函数换回平台默认（[caller_buckets 覆盖迁移](../../../rxdb-admin-template/supabase/migrations/202612130281_caller_buckets.sql)文件头：02 换回分区函数，04 换回授权函数与编辑判定）。升级要走 Admin 的安装步骤，在同一事务里重建三个函数，并同步 Admin 的[安装集基线](../../../rxdb-admin-template/supabase/install-baseline.json)。

## 解锁条件

- 阶段 A：出现可描述的损失（一轮同步的完成耗时在弱网下成了问题，并有实测把它归到元数据往返），或者 owner 决定把 Supabase 请求数定为平台指标。与 [US-043](../core/US-043-entity-scoped-bucket-pull.md) 同时解锁时同批做：两者都改 `pullBucketedRepository` 开头取分区那一段。
- 阶段 B：见「交付阶段」的准入。

## 范围边界

### In Scope

- 阶段 A：一个入口只问一次可读分区；去掉 `pullBucketedRepository` 开头的比对，连同证明。
- 阶段 B（候选）：拉取与写入的响应带回远端标识，合约版本协商，Admin 升级路径。
- 同一 PR 内：请求预算用例改数。

### Out of Scope

- 按实体限定分区（[US-043](../core/US-043-entity-scoped-bucket-pull.md)）、省掉推后对账拉取（[US-044](../core/US-044-skip-reconcile-pull-after-push.md)）。
- 跨轮缓存可读分区或实体登记：撤权与登记变化要在下一轮就被看到。
- 把实体登记与可读分区也塞进拉取的响应：阶段 B 只带远端标识，其余另行评估。

## 验收标准

| #   | 前置条件                                                                                           | 操作                     | 预期结果                                                                                                      | 状态 |
| --- | -------------------------------------------------------------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 阶段 A                                                                                             | 评审证明                 | 证明写进 `pullBucketedRepository` 的注释，覆盖单仓、标识不复用、多仓与级联、身份绑定、撤权清理那次往返五点    | ⬜   |
| 2   | 远端在入口比对之后、第一次数据往返之前被重建                                                       | 拉取                     | 落库前的比对抛 `RemoteBackendMismatchError`，游标、进度与本地行都不动                                         | ⬜   |
| 3   | 会话在入口比对之后换号                                                                             | 拉取                     | 身份不一致被拦下，一行都不写                                                                                  | ⬜   |
| 4   | `pull()` 一轮拉多个分区实体；或 `pullRepository(..., { includeRelated: true })` 级联到多个分区仓库 | 数 `rxdb_caller_buckets` | 一个入口只有一次；撤权清理照常                                                                                | ⬜   |
| 5   | 阶段 A 落地                                                                                        | 跑请求预算用例           | `rxdb_backend_id` 两类账号都是 5，用例改数                                                                    | ⬜   |
| 6   | 阶段 B：新服务端                                                                                   | 拉取与推送               | 落库前的比对用响应里的远端标识，不再单独请求；请求预算用例 `rxdb_backend_id` 为 3                             | ⬜   |
| 7   | 阶段 B：远端在一次拉取或写入途中被重建                                                             | 落库之前                 | 响应里的标识与本地绑定的不一致，抛 `RemoteBackendMismatchError`，游标与推送水位不动                           | ⬜   |
| 8   | 阶段 B：新客户端连旧服务端                                                                         | 同步                     | 按协商出的合约版本走单独比对；不拿缓存的标识顶替                                                              | ⬜   |
| 9   | 阶段 B：Admin 的库按安装步骤升级                                                                   | 升级之后查三个覆盖函数   | `rxdb_caller_buckets()`、`rxdb_caller_grants()`、`rxdb_caller_can_edit()` 仍是 Admin 的版本，安装集基线已同步 | ⬜   |
| 10  | 阶段 B                                                                                             | 独立安全评审             | 评审结论通过，记录可复验                                                                                      | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：随实现补齐。

## 技术笔记

- 阶段 A 只动 `packages/rxdb-plugin-sync`：分区在入口取一次，随拉取上下文传给各仓库，级联的各节点同样；`getCallerBuckets()` 仍在每次成功后带动 `#followRealtimeBuckets()`，问一次不影响频道跟随。
- 阶段 B 动平台 SQL（`02-rxdb-sync-functions.sql` 的 `rxdb_pull_bucket_changes`、`rxdb_pull_bucket_snapshot`，`04-rxdb-utils-functions.sql` 的 `rxdb_mutations`）、`RxDBAdapterSupabase` 的解析，以及插件里落库前的比对入口。02 与 04 都要重跑，Admin 覆盖的三个函数都会被换回平台默认。

## 实现文件

- `packages/rxdb-plugin-sync/src/bucketed-pull.ts`、`pull.ts`、`pull-repository.ts`、`SyncManager.ts` — 阶段 A
- `packages/rxdb-plugin-sync/src/remote-backend.ts`、`push-repository.ts` — 阶段 B 的比对入口
- `packages/rxdb-adapter-supabase/src/RxDBAdapterSupabase.ts`、`docker/sql/` — 阶段 B
- `rxdb-admin-template/packages/collaboration/src/server/storefront-cart.integration.spec.ts` — 请求预算

## References

- [epic-015 按身份授权的同步与本机数据隔离](../../epics/epic-015-identity-scoped-sync.md)
- [US-236 Supabase 同步状态一轮问完](US-236-supabase-sync-status-batching.md)
- [PR #292：只改了购物车时这一轮只同步购物车（ADMIN-US-288）](https://github.com/aiao-io/rxdb/pull/292)
