---
id: US-238
title: Supabase 适配器只接身份与授权：不走日志同步的库不订阅变更频道、不探日志表，服务端只需授权函数
status: Done
priority: Medium
epic: epic-015-identity-scoped-sync
created: 2026-11-28
updated: 2026-11-29
tags: [adapter, supabase, identity, permission, deployment]
---

<!--
INVEST 检查清单:
- [x] Independent: 只改适配器连接时按需启用哪些能力，不改同步协议、授权快照与身份绑定的语义
- [x] Negotiable: 自动按实体同步配置判定还是加显式选项可协商；「没有实体走日志同步时，不订阅、不探、不要求日志 SQL」已定
- [x] Valuable: Admin 团队库要用平台的身份核对与授权快照，却不走日志同步，今天接上适配器会被迫部署整套日志同步 SQL，见「现状」
- [x] Estimable: 三处入口都在 `connect()` 链上：实时频道、分区查询、RLS 自检
- [x] Small: 一个适配器内的按需开关加文档
- [x] Testable: 请求记录可断言「只调了授权函数」，混合配置的回归可在真栈上跑
-->

# 用户故事：Supabase 适配器只接身份与授权

## 作为/我想要/以便

**作为** 自带数据协议（例如经服务端命令提交、仅经 PR 合并）的应用开发者
**我想要** 只为身份核对（US-035）与授权快照（US-029）连上 Supabase 适配器，服务端只部署授权函数
**以便** 应用的本地写判定与三端界面用上平台同一份授权，而不必在自己的 Supabase 项目里装一套用不到的日志同步表、直写 RPC 与变更频道

## 立项

2026-11-28 owner 定方向：连 Supabase 走平台标准逻辑，平台缺的补成可复用能力。具名使用方是 Admin 团队库：每个「用户 × 团队 × 应用」一个本地库，实体 `SyncType.None`，共享数据只经服务端命令与 PR 合并改变（Admin D-06、协作契约 C06），它的 Supabase 项目里没有 `rxdb_change`。Admin 接入由 [ADMIN-US-224](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-224-team-database-standard-grants.md) 承接。

## 现状

1. **授权快照不要求日志同步。** [`RxDBGrants`](../../../packages/rxdb/src/grants/grants.ts) 的远端来源是实例配置的 `sync.remote.adapter`，只要它实现 `callerGrants()`；连接时由 `refreshOnConnect()` 读一次。身份核对只要 `callerIdentity()`，后者不发 RPC。
2. **连接却总按日志同步的需要来。** [`RxDBAdapterSupabase.connect()`](../../../packages/rxdb-adapter-supabase/src/RxDBAdapterSupabase.ts) 先做 RLS 自检，再建实时频道：
   - 自检的默认表固定含两张日志表（[`resolveRlsCheckTables()`](../../../packages/rxdb-adapter-supabase/src/supabase.rls.ts)）：

     ```ts
     { schema: 'public', table: 'rxdb_change' },
     { schema: 'public', table: 'rxdb_branch' },
     ```

   - `#createRealtimeChannels()` 对登录身份总是订阅 `rxdb:changes`，并调 `getCallerBuckets()`（`rxdb_caller_buckets()`）订阅各分区的频道，不看有没有实体在用日志同步。
3. **后果。** 在没有日志同步 SQL 的项目上，每次连接都有一条自检失败告警与一次失败的分区查询；变更频道的私有主题没有对应的 `realtime.messages` 策略时，订阅失败走 `#followRealtimeStatus()` → `#scheduleRealtimeReconnect()` 按指数退避重连，每次留一条错误与一条告警。应用要么关掉自检（`rlsCheck: false`）并忍受频道告警，要么把 01～04 整套参考 SQL 装进项目——后者顺带带进 `rxdb_mutations` 这类直写入口，与「共享数据没有直写通道」的产品规则相冲突。
4. **最小安装集没有文档。** [授权函数的迁移说明](../../../website/docs/migration/supabase-member-permissions.md) 以已经部署日志同步为前提，讲的是在 04 的默认之上覆盖 `rxdb_caller_grants()`。

## 范围边界

### In Scope

- 实例里没有实体经这个远端走日志同步（`Full` / `Filter` 等）时，`connect()` 不订阅变更频道、不调分区查询；有了再按现状订阅。
- RLS 自检的默认表只取经这个远端同步的实体；没有同步实体时不检查日志表（显式传入的 `tables` 照旧）。
- 同步插件、`backendId()`、拉取与推送仍只在有同步实体时用到；不同步的实例调到它们时给出明确的配置错误，而不是底层 PostgREST 的 404。
- 文档：「只接身份与授权」的最小服务端安装集（只需 `public.rxdb_caller_grants()` 及写策略要用的 `rxdb_caller_scopes()`），以及从应用自己的成员表实现它的写法；与完整安装的差异。

### Out of Scope

- `rxdb:changes` 未分区主题对全部 authenticated 开放的收口（PR #226 评审遗留，owner 另定）。
- 授权函数从哪张成员表读：属于应用；成员与邀请的参考实现见 [US-239](US-239-supabase-team-membership-realtime.md)。
- QueryCache 与只读浏览实体（US-036）：它们照样经远端读，不在「不同步」之列。

## 验收标准

| #   | 前置条件                                                 | 操作                                    | 预期结果                                                                                      | 状态 |
| --- | -------------------------------------------------------- | --------------------------------------- | --------------------------------------------------------------------------------------------- | ---- |
| 1   | 实例实体全部 `SyncType.None`，有实体声明 `access` 作用域 | 登录后 `connect()`                      | 只调用 `rxdb_caller_grants()`；不订阅任何变更频道、不调 `rxdb_caller_buckets()`、不检查日志表 | ✅   |
| 2   | 同上，服务端只部署了最小安装集                           | 连接、离线重开、`rxdb.grants.refresh()` | 授权快照来源为 `remote`，离线重开沿用上次快照；控制台没有自检或频道告警                       | ✅   |
| 3   | 同上，会话换了另一个用户                                 | 下一次碰远端                            | 身份核对照常报 `RxDBIdentityMismatchError`，一个请求都不发（US-035 行为不变）                 | ✅   |
| 4   | 实例里有走日志同步的实体                                 | 连接、推拉、实时通知                    | 与现状一致：订阅变更与分区频道、自检含日志表；现有真栈用例原样通过                            | ✅   |
| 5   | 不同步的实例误调同步入口                                 | 调 `pull()` / `push()`                  | 报明确的配置错误，说明实例没有经该远端同步的实体                                              | ✅   |
| 6   | 按文档在空项目里只部署最小安装集                         | 跑 AC#1～#3 的真栈用例                  | 全部通过；文档列出的对象与用例实际调用的一致                                                  | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据（替身用例在 [`identity-grants-only.spec.ts`](../../../packages/rxdb-adapter-supabase/src/__tests__/identity-grants-only.spec.ts)，桩客户端记下每一次 RPC、表访问与频道；真栈用例在 [`identity-grants-only-stack.spec.ts`](../../../packages/rxdb-adapter-supabase/src/__tests__/identity-grants-only-stack.spec.ts)，真客户端外面套一层记下同样的东西）：

- AC#1：替身「AC#1 连接时只调授权函数……」：实例连上本地库与 Supabase 之后，请求记录只有 `rpc:rxdb_caller_grants`，没有频道，快照来源 `remote`，控制台没有适配器的输出；「两侧都声明却 SyncType.None 的实体同样不算」。真栈「AC#1 连接时只调 rxdb_caller_grants()……」同样只有这一个请求，本机写按这份授权当场放行或报 `PermissionDeniedError`。
- AC#2：替身「AC#2 之后的刷新、登录事件与令牌换人……」：刷新只再调一次授权函数，登录事件与令牌换人都不补订阅。真栈「AC#2 刷新只再调授权函数；离线重开沿用上次的快照……」：IndexedDB 持久化的库离线重开（同一地址、请求发不出去），读回的快照来源 `remote`、授权与上次相同，连远端失败不算连接失败、快照不被换掉，本机写照样按它判定；全程没有自检或频道告警。
- AC#3：替身与真栈的「AC#3 会话换成另一个用户……」：`rxdb.grants.refresh()` 报 `RxDBIdentityMismatchError`，请求记录不增加，快照不变。改动之前的替身运行里，令牌换人会让适配器按新身份重建频道、多问一次分区；现在不同步的实例没有频道，一个请求都不发。
- AC#4：替身「有实体经 Supabase 同步：与现状一致」：`Full`、`QueryCache` 与实体上远端名只是占位的 `Full` 实体，各自与只存本地的实体同在时，连接照旧自检（含日志表、分支表与它的表）、问分区、订阅变更频道，同步方法照常放行；[`rls-check-tables.spec.ts`](../../../packages/rxdb-adapter-supabase/src/__tests__/rls-check-tables.spec.ts) 钉住默认清单。现有替身用例全部通过（连接、频道、分支与推送回执的替身改成带一个经 Supabase 同步的实体，见 [`synced-instance.ts`](../../../packages/rxdb-adapter-supabase/src/__tests__/synced-instance.ts)）。真栈上实时通知、推拉、推送回执、身份守卫、成员权限与授权快照来源等只清理自己数据的用例原样通过；其中 `push-receipts.spec.ts` 的实体把远端名写成占位的 `'remote'`，抓出了初版按远端名判定的错误（日志同步一律经实例的 `sync.remote` 走），已改成不比远端名。
- AC#5：替身「AC#5 误调同步入口 pull() / push()……」：装上同步插件后两个入口都报 `SupabaseConfigError`（`no entity of this RxDB instance syncs through the Supabase remote …`），请求记录里只有连接时的授权函数；「直接调适配器的同步方法 %s」逐个覆盖 `backendId`、`syncIdentity`、日志的拉取与推送、分区的读取、分支的推送与拉取，全部报同一个配置错误、一个请求都不发。「本地照常建分支」：history 插件建分支前问远端 `branchExists()`，不发请求、答 `false`，分支照常建出来（见技术笔记的 ADMIN-US-224 补充）。
- AC#6：`pnpm nx run rxdb-adapter-supabase:test-identity-grants-only-stack` 起一个只装 [`rxdb-identity-grants-only.sql`](../../../docker/sql/production/rxdb-identity-grants-only.sql) 的一次性栈（另一个 `SUPABASE_CI_ID`，不碰共享测试栈），核对 `public` 里的 RxDB 对象只有 `rxdb_caller_grants` 与 `rxdb_caller_scopes`、没有任何 `rxdb_` 表，再跑真栈用例 AC#1～#3，全部通过（不是跳过），最后 `down -v`。替身「最小安装集的 SQL」钉住两个函数与 04 的平台默认逐字一致、文件里不建别的对象。[迁移说明](../../../website/docs/migration/supabase-member-permissions.md#只接身份与授权最小安装)里从成员表给出授权的示例，在共享栈上的一个回滚事务里实测过：成员只读得到自己的行，授权与 `rxdb_caller_scopes('edit')` 符合预期。

复验：`pnpm nx run rxdb-adapter-supabase:test --excludeTaskDependencies -- src/__tests__/identity-grants-only.spec.ts src/__tests__/rls-check-tables.spec.ts`（替身）、`pnpm nx run rxdb-adapter-supabase:test --excludeTaskDependencies -- src/__tests__/identity-grants-only-stack.spec.ts`（共享栈，只读授权、不写远端）、`pnpm nx run rxdb-adapter-supabase:test-identity-grants-only-stack`（一次性的最小安装栈）。不要跑整套 `rxdb-adapter-supabase:test`：有的用例会清共享栈上的演示数据。

## 技术笔记

- 判定「有没有实体经这个远端走日志同步」与 `resolveRlsCheckTables()` 里 `getSyncConfig(metadata, entitySync)?.remote !== undefined` 同口径，避免两处各算一套。
- 共享的 per-checkout 栈装着全套 SQL，AC#6 的「只部署最小安装集」要单独建一个 schema 或一次性栈，不能改共享栈（它的 live spec 会清 demo 数据）。
- 落地口径（[`supabaseSyncedEntities()`](../../../packages/rxdb-adapter-supabase/src/supabase.helpers.ts)）：业务实体（不含系统表）的生效配置带远端、且同步类型会从远端拉取（`Full` / `Filter` / `QueryCache` / 只读远程）。比原来 RLS 自检的口径多排除了两端都写却是 `SyncType.None` 的实体：它们从不碰远端。不比实体配置里的远端名：同步插件的推拉一律经实例的 `config.sync.remote`，实体上的 `remote.adapter` 可以只是占位名。连接、频道（`#createRealtimeChannels()` 开头判定，登录事件与令牌换人触发的轮换也到此为止）、自检与十六个日志方法的前置检查都按它判。
- ADMIN-US-224 补充（2026-11-29）：初版把 `branchExists()` 也放进了报配置错误的日志方法，Admin 团队库（装了 working-tree、只接身份与授权）一建任务分支就失败——history 插件在本地建分支之前问远端有没有同名分支（`assert_branch_id_free_on_remote()`，配了远端就问）。这样的实例从不把分支登记到远端（`pushBranches()` / `pullBranches()` 照旧报配置错误），本地建的分支谈不上与远端同名，服务端也可以根本没有分支表，所以 `branchExists()` 改为不发请求、答 `false`。不改 history 插件：「实例经不经这个远端同步」是适配器的判定（`supabaseSyncedEntities()`），插件那边再算一遍就是两处各一套。替身「本地照常建分支」先红后绿，Admin 的团队库单测（PGlite）与协作 e2e 覆盖真实用法。
- `docker/supabase-ci-up.sh` 多了 `SUPABASE_CI_INIT=none`：只起栈、不装参考 SQL，给「空项目上只部署某一套安装集」的回归用。一次性栈要自己补上这套 compose 的基础设施：Realtime 的 `_realtime` 与 PostgREST 配置里暴露的空 schema（`shop`、`p2p`），否则 PostgREST 加载不了 schema 缓存。
- 真栈 AC#2 顺带发现授权快照一侧的已有问题（不在本故事内修）：`rxdb_grant_state` 把快照的「取得时间」存在 `updatedAt` 列里，而本地适配器（SQLite 与 PGlite 都一样）按设计在 UPDATE 时把 `updatedAt` 写成单调递增的写入时刻（LWW、查询缓存的 `id@updatedAt` 指纹与撤销重做都依赖它），刷新改写那一行之后存下的就是写入时刻，比真实取得时间晚几毫秒：离线重开读回的 `updatedAt` 与内存里的不相等；共享同一个本地库的两个实例交错刷新时，晚取得的那份可能被判成更旧而丢掉，下一次刷新自愈。要修在授权快照这一侧，不改适配器的记账，已登记为 [US-041](../core/US-041-grant-snapshot-taken-time.md)。用例因此只断言授权内容与来源，不比 `updatedAt`。

## 实现文件

- `packages/rxdb-adapter-supabase/src/supabase.helpers.ts` — `supabaseSyncedEntities()`：经远端同步的实体，连接、频道、自检与同步方法共用这一份判定
- `packages/rxdb-adapter-supabase/src/RxDBAdapterSupabase.ts` — 没有同步实体时不订阅、不问分区；日志方法前置 `#assertSyncsEntities()`；`branchExists()` 答 `false`
- `packages/rxdb-adapter-supabase/src/supabase.rls.ts` — 默认自检表只取同步实体，没有时为空、不调自检 RPC
- `docker/sql/production/rxdb-identity-grants-only.sql` — 最小安装集
- `docker/supabase-ci-up.sh` — `SUPABASE_CI_INIT=none`
- `packages/rxdb-adapter-supabase/src/__tests__/run-identity-grants-only-stack.sh`、`project.json` 的 `test-identity-grants-only-stack` — AC#6 的一次性栈
- `website/docs/migration/supabase-member-permissions.md` — 最小安装集、成员表写法、客户端配置
- `website/docs/adapters/supabase.md`（及英文版）— 只接身份与授权、RLS 自检与实时同步的说明

## References

- [US-029 按作用域的成员写权限](../core/US-029-rbac-owner-role-permission.md)
- [US-035 每个身份一个本地库](../core/US-035-identity-bound-local-database.md)
- [US-225 日志同步只对已登录身份开放](US-225-supabase-sync-protocol-access-baseline.md)
