---
id: US-043
title: 按实体限定拉取的分区：购物车、个人订单只拉本人分区，公开商品只拉公开分区
status: Backlog
priority: Low
epic: epic-015-identity-scoped-sync
created: 2026-12-14
updated: 2026-12-15
tags: [core, sync, bucket, supabase, performance]
---

# 用户故事：按实体限定拉取的分区

## 作为/我想要/以便

**作为** 用分区同步（[US-033](US-033-identity-scoped-read-sync.md)）的应用开发者
**我想要** 每个分区实体只拉它的行可能落进的那几类分区，实际范围取实体的分区登记与服务端授权的交集
**以便** 调用者每多一个可读分区，不再让每个分区实体的每次拉取都多一次空查

## 立项

价值待证，留在立项池。来源是 Supabase 第二轮标准化讨论稿（`next-111` 分支 `PLAN.md` 第 5 节建议 2），评审确认它有真实收益，也有下面「约束」列出的风险。

今天没有用户踩得到的具体症状：多出来的是请求数，还没有实测把它对应到用户看得到的耗时或配额损失。分区登记是一个新抽象，它关闭的已知缺陷为零，不满足「病灶数 ≥ 抽象数」。

## 现状

每个分区实体都按调用者的全部可读分区逐个拉。[`pullBucketedRepository`](../../../packages/rxdb-plugin-sync/src/bucketed-pull.ts#L166) 一开始取一次分区列表，后面逐个分区拉：

```ts
const buckets = [...new Set(await remoteAdapter.getCallerBuckets())].sort();
```

行落在哪个分区由服务端的生成列决定，一个实体的行只会落进一类分区。Admin 用户端的 `CartItem` 是 `rxdb_bucket text GENERATED ALWAYS AS ('user:' || "userId"::text) STORED`（[storefront_cart 迁移](../../../rxdb-admin-template/supabase/migrations/202612130285_storefront_cart.sql)），`MyOrder` 同样落在 `user:<id>`（[storefront_checkout 迁移](../../../rxdb-admin-template/supabase/migrations/202612130286_storefront_checkout.sql)），`PublishedCatalogItem` 是 `'public'`（[public_catalog 迁移](../../../rxdb-admin-template/supabase/migrations/202612130282_public_catalog.sql)）。

所以普通用户（可读 `public` 与 `user:<id>`）拉购物车时，`public` 那一次是空查；有一个可读工作台的成员再多一次。成员每多一个可读工作台，每个分区实体的每次拉取就多一次空查。

## 基线

[购物车集成用例](../../../rxdb-admin-template/packages/collaboration/src/server/storefront-cart.integration.spec.ts)的分组「只改了购物车的一轮：平台请求预算（ADMIN-US-288 AC#8）」按「拉购物车 → 推送 → 再拉购物车」的次序，数一轮经网关调用的各个函数。这个分组随 ADMIN-US-288 引入（[PR #292](https://github.com/aiao-io/rxdb/pull/292)）。

| 账号                                     | 合计 | `rxdb_backend_id` | `rxdb_entity_sync_info` | `rxdb_caller_buckets` | `rxdb_pull_bucket_changes` | `rxdb_mutations` |
| ---------------------------------------- | ---- | ----------------- | ----------------------- | --------------------- | -------------------------- | ---------------- |
| 普通用户（公开、个人两个分区）           | 16   | 7                 | 2                       | 2                     | 4                          | 1                |
| 有一个可读工作台的成员（多一个工作台区） | 18   | 7                 | 2                       | 2                     | 6                          | 1                |

本故事只减 `rxdb_pull_bucket_changes`。购物车只拉 `user:<id>` 之后，两次拉取各 1 次：普通用户 4 → 2，成员 6 → 2，两类账号合计都是 14。这是按代码和上表分项推出的数，落地时改这两条用例，以用例为准。

## 约束

### 缩小范围按「换同步规则」退役，不走撤权

`pullBucketedRepository` 把「进度行所在的分区不在这次的分区列表里」当成撤权：拉取之前就逐个清掉按它同步来的行（[bucketed-pull.ts#L184-L187](../../../packages/rxdb-plugin-sync/src/bucketed-pull.ts#L184-L187)）。

```ts
for (const progress of existingProgress.filter(progress => !buckets.includes(progress.bucket))) {
  totals.applied += await removeRetiredScope(retired, progress, failures);
}
```

如果直接把交集当成这份分区列表，登记之外、仍然可读的分区会被当成撤权当场清理。实现要分开两份集合：完整的可读分区只用来判撤权，交集只用来逐个拉取。

登记变了（实体多了或少了一类分区）要能被认成换了同步规则：登记进进度行的作用域指纹，旧作用域按换同步规则的口径退役，新范围的快照拉完并落库之后才清旧范围。

现有的退役循环只管得了一半（[bucketed-pull.ts#L216-L221](../../../packages/rxdb-plugin-sync/src/bucketed-pull.ts#L216-L221)）：

```ts
for (const progress of existingProgress) {
  if (progress.bucket === '' || progress.filterFingerprint === fingerprint || !covered.has(progress.bucket)) continue;
  totals.applied += await removeRetiredScope(retired, progress, failures);
}
```

它逐个分区判断：旧进度行所在的分区按新规则拉完、进了 `covered`，才退役这一行。登记去掉的分区不一样：它仍然可读，所以不走撤权；它不在新范围里，以后不会再拉，`covered` 里永远没有它。这个循环会一直跳过它的旧进度行，按它同步来的行就一直留在本机，AC#2 过不了。所以退役分两种：

- 新范围里还有的分区：沿用上面的循环，这个分区按新指纹拉完，才退役它的旧进度行。
- 登记去掉、仍然可读的分区：新范围里的每个分区都按新指纹拉完（交集全部进了 `covered`），才退役它的旧进度行，不要求它自己被覆盖。有一个分区没拉完，这一轮就不清，下一轮再判。行可能随登记从去掉的分区换到新范围里的分区，新范围拉完之前就清，这些行会先消失再出现。

### 待拉数统计与实时频道重订阅用完整的分区集合

- [`RxDBAdapterSupabase.getCallerBuckets()`](../../../packages/rxdb-adapter-supabase/src/RxDBAdapterSupabase.ts) 每次成功，都把读到的分区交给 `#followRealtimeBuckets()`；与订阅时的集合不同，就重建变更频道。范围要在它之后按实体取交集，不能改它的返回值。如果按实体返回子集，每拉一个实体，频道就按那个实体的子集重订一次，其余分区的变更通知随之退订。
- [`countPendingByRepository`](../../../packages/rxdb-plugin-sync/src/pending-counts.ts) 读的也是这份完整集合，「问的时候分区已被撤销」的判断（`unlessBucketRevoked`）继续用它。但每个仓库「还没拉完快照的分区各算一条」是按分区数算的，见 `planBucketed`：

  ```ts
  const known = round.buckets.length - complete.length;
  ```

  登记之外的分区永远不会有进度行。逐仓库的计划不按与拉取相同的交集算，这个实体就永远显示有待拉。单仓的 `checkRepositoryUpdates` 也逐分区数，同样处理。

### 不改全局分区函数

`rxdb_caller_buckets()` 为库里的所有应用判定分区：分区日志的读策略、快照与私有频道都按它。Admin 覆盖了它，加上成员可读的工作台分区（[caller_buckets 覆盖迁移](../../../rxdb-admin-template/supabase/migrations/202612130281_caller_buckets.sql)）。为用户端去掉工作台分区而改它，管理端的成员就丢了工作台的读取。范围只在客户端按实体取交集，不缩小授权本身。

### 登记不是授权

实际范围是交集：登记写多了也越不过 `rxdb_caller_buckets()`，读授权仍只由 RLS 裁决（epic-015「授权与筛选分开」）。

## 范围由服务端登记

范围在服务端登记，客户端只取交集：

- 行落进哪个分区由服务端的生成列决定。登记和生成列写在同一份迁移里，评审时一起看。服务端还必须加约束，让算出的分区不在登记之内的写入当场报错（AC#6）：客户端只拉交集，越出登记的行写得进去却永远拉不回来，没有这条约束，服务端登记一样会静默漏拉。客户端声明是对服务端事实的第二份抄写，也没有地方加这样的约束：服务端把行放进没声明的分区时，客户端永远不拉它，也不报错。
- 登记随 `rxdb_entity_sync_info` / `rxdb_entity_sync_infos` 的答案下发。拉取本来就要问它（`pull()` 一轮问一次，见 [US-236](../adapter/US-236-supabase-sync-status-batching.md)），不增加往返。
- 没登记的实体照旧拉全部可读分区：「未登记」就是「不限定」。旧服务端的答案里没有这一项，行为与今天相同，不需要合约版本协商。
- 代价是改平台 SQL：登记表加列，`rxdb_enable_sync_for_table()` 与 `rxdb_entity_sync_info()` 跟着改。Admin 的库重跑平台 SQL 会把它覆盖的三个函数换回平台默认（见上面那份覆盖迁移的文件头），所以升级要走 Admin 的安装步骤，在同一事务里重建三个函数，并同步 Admin 的[安装集基线](../../../rxdb-admin-template/supabase/install-baseline.json)。

解锁评审可以改成客户端声明，前提是说清楚怎么防止静默漏拉。

## 解锁条件

- 出现可描述的损失：可读分区多的账号（成员在多个工作台）上，空查让同步完成耗时或请求配额成了问题，并有同步完成耗时、POST 数随可读分区数变化的实测；或者 owner 决定把 Supabase 请求数定为平台指标。
- 解锁时先冻结：登记的形状（分区键前缀、模式，还是由生成列表达式推出），登记怎样进入进度行的作用域指纹，以及服务端约束的写法。

## 范围边界

### In Scope

- 服务端登记每个分区实体的行可能落进的分区；客户端拉取「登记 ∩ 可读分区」。
- 服务端拒绝算出的分区不在登记之内的写入。
- 撤权判断与实时频道仍用完整的可读分区；待拉数逐仓库按与拉取相同的交集。
- 登记变化按换同步规则退役旧作用域，包括登记去掉、仍然可读的分区。
- 同一 PR 内：Admin 登记 `CartItem`、`MyOrder`、`PublishedCatalogItem`，请求预算用例改数（领域功能与公共包改动同一 PR）。

### Out of Scope

- 改 `rxdb_caller_buckets()` 或任何授权函数。
- 合并元数据往返（[US-244](../adapter/US-244-supabase-sync-metadata-round-trips.md)）、省掉推后对账拉取（[US-044](US-044-skip-reconcile-pull-after-push.md)）。
- 未分区实体的拉取。

## 验收标准

| #   | 前置条件                                                                         | 操作                         | 预期结果                                                                                                                                                                     | 状态 |
| --- | -------------------------------------------------------------------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 服务端登记 `CartItem` 只落在 `user` 分区；普通用户与有一个可读工作台的成员各一个 | 跑请求预算用例               | 两类账号都只拉 `user:<id>`，不对 `public` 与工作台分区发拉取；`rxdb_pull_bucket_changes` 各为 2，合计各为 14                                                                 | ⬜   |
| 2   | 夹具实体的行分在 `public` 与 `user` 两类，本机按未登记拉过两类                   | 登记改成只有 `user` 之后拉取 | `user` 的快照拉完并落库之前，`public` 同步来的行不清；之后按换同步规则清掉，有待推变更的行与被引用的行留下。拉 `user` 快照中途失败时 `public` 那份原样保留。清理不按撤权上报 | ⬜   |
| 3   | 登记限定了分区；管理员把成员移出工作台                                           | 下一轮同步                   | 工作台分区按撤权清理，撤权以完整的可读分区判定                                                                                                                               | ⬜   |
| 4   | 登记限定了分区；变更频道已订阅                                                   | 一轮里拉多个登记不同的实体   | 频道不重建，订阅的仍是完整的可读分区                                                                                                                                         | ⬜   |
| 5   | 登记限定了分区；快照已拉完，远端没有新变更                                       | 数待拉数（全量与单仓）       | 登记之外的分区不计入，待拉数为 0                                                                                                                                             | ⬜   |
| 6   | 实体登记了 `user`，生成列把一行算进别的分区                                      | 写入这一行                   | 服务端拒绝写入并说明分区不在登记之内                                                                                                                                         | ⬜   |
| 7   | 旧服务端（答案里没有登记项），或实体没有登记                                     | 拉取                         | 拉全部可读分区，与今天一致                                                                                                                                                   | ⬜   |
| 8   | Admin 的库按安装步骤升级平台 SQL                                                 | 升级之后查三个覆盖函数       | `rxdb_caller_buckets()`、`rxdb_caller_grants()`、`rxdb_caller_can_edit()` 仍是 Admin 的版本，安装集基线已同步                                                                | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：随实现补齐。

## 技术笔记

- `pullBucketedRepository`：`getCallerBuckets()` 的结果作为「可读分区」，只用来判撤权；拉取循环用「可读 ∩ 登记」。
- 进度行的 `filterFingerprint`（或单独一列）带上登记，登记变了才认得出是换规则。
- 退役循环加一种情形：旧进度行的分区仍然可读、但不在新范围里时，以「新范围的每个分区都进了 `covered`」为条件退役，不以它自己进了 `covered` 为条件。
- `countPendingByRepository`：`PendingRound.buckets` 保持完整，`planBucketed` 按仓库的交集算 `known`；`checkRepositoryUpdates` 同样。
- 平台 SQL：`rxdb_sync_entity` 加登记列，`rxdb_enable_sync_for_table()` 接收登记，`rxdb_entity_sync_info()` 返回它，并按登记给表建约束：算出的分区必须在登记之内（AC#6），是必做项。约束的写法随登记的形状一起冻结：登记是分区键前缀时可以生成 `CHECK`；要查登记表时只能用 `AFTER` 行触发器，`BEFORE` 触发器读不到生成列的值。

## 实现文件

- `packages/rxdb-plugin-sync/src/bucketed-pull.ts` — 可读分区与拉取范围分开
- `packages/rxdb-plugin-sync/src/pending-counts.ts`、`check-repository-updates.ts` — 待拉数按交集
- `packages/rxdb-adapter-supabase/src/RxDBAdapterSupabase.ts` — 解析实体登记里的分区
- `docker/sql/02-rxdb-sync-functions.sql` — 登记列与登记函数
- `rxdb-admin-template/supabase/migrations/` 与 `packages/collaboration/src/server/storefront-cart.integration.spec.ts` — Admin 的登记与请求预算

## References

- [epic-015 按身份授权的同步与本机数据隔离](../../epics/epic-015-identity-scoped-sync.md)
- [US-033 按授权分区同步（只读）](US-033-identity-scoped-read-sync.md)
- [US-236 Supabase 同步状态一轮问完](../adapter/US-236-supabase-sync-status-batching.md)
- [PR #292：只改了购物车时这一轮只同步购物车（ADMIN-US-288）](https://github.com/aiao-io/rxdb/pull/292)
