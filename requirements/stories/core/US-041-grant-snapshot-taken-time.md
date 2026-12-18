---
id: US-041
title: 授权快照的取得时间不借用 updatedAt：刷新改写那一行之后读回的仍是取得时间，交错的刷新按开始的先后定胜负
status: Done
priority: High
epic: epic-015-identity-scoped-sync
created: 2026-11-29
updated: 2026-12-18
tags: [core, permission, grants, sqlite, pglite]
---

# 用户故事：授权快照的取得时间不借用 updatedAt

## 作为/我想要/以便

**作为** 用授权快照（US-029）判写权限、又让多个实例共用同一个本地库的应用开发者（例如同一个账号开了两个标签页）
**我想要** 快照落库时记下的取得时间，读回来就是取得时间；交错的两次刷新照类说明的约定，后开始的那次胜出
**以便** 后开始的刷新读到的更新的授权（例如刚发生的降权）不会被先开始、先写完的那次盖掉；离线重开读回的快照与关库前内存里的一致

## 立项

2026-11-29 US-238 的真栈用例 AC#2 发现：离线重开之后读回的 `snapshot.updatedAt` 与关库前内存里的不相等。起初误记成「本地 SQLite 的 UPDATE 重写 `updatedAt`」的核心问题；核对之后确认 UPDATE 时重写 `updatedAt` 是设计（owner 同日确认），问题在授权快照借用了这一列。

2026-12-18 owner 排进 [roadmap 批次 23](../../roadmap.md#批次-23supabase-适配器与-admin-协作包) 副线，同日定下做法：改写走同一事务里的「删掉再新建」（见技术笔记）。

## 现状

1. **取得时间存在记账列里。** [`AiaoRxGrantState`](../../../packages/rx/src/grants/grant-state.ts) 的「取得时间」就是 `updatedAt` 列：

   ```ts
   { name: 'updatedAt', type: PropertyType.date, default: () => new Date() }
   ```

2. **`updatedAt` 是写入时刻，这是设计。** 核心把它列为不表达用户意图的簿记字段（[`ENTITY_BOOKKEEPING_FIELDS`](../../../packages/rx/src/entity/entity-bookkeeping.ts)）。SQLite 一族与 PGlite 的 `apply_updates`（[sqlite-core](../../../packages/rx-adapter-sqlite-core/src/rx_adapter_mutations.ts)、[pglite](../../../packages/rx-adapter-pglite/src/rx_adapter_mutations.ts)）在 UPDATE 时都写 `updatedAt: getMonotonicUpdatedAt(entity, now)`（同一行严格递增），patch 里给的值不算数；新建时保留显式给的值。LWW 同步、查询缓存的 `id@updatedAt` 指纹与过期事件判断（[`isStaleEventPayload`](../../../packages/rx/src/query/stale-event.utils.ts)）、撤销重做都依赖它是写入时刻，不能改。
3. **改写之后存下的是写入时刻。** [`AiaoRxGrants.#persist()`](../../../packages/rx/src/grants/grants.ts) 第一次落库是新建，存下的是取得时间；之后是 `repository.update(existing, fields)`，存下的是写入时刻，比取得时间晚大约一次授权请求的往返加本地事务（`grants.set()` 走同一条路，只晚一次本地事务）。读回（`snapshotOfRow()`）与比较（`isOlder()`）都把这一列当取得时间。
4. **后果。**
   - 离线重开（`grants.load()`）读回的取得时间与关库前内存里的不同。
   - 两个实例共用一个本地库、刷新交错时：A 先开始、先写完，库里记的是 A 的写入时刻；B 在 A 的请求途中开始（B 的取得时间早于 A 的写入时刻）、后写完。`#persist()` 判 B 比库里旧、不改写，B 的内存也采用库里 A 那一份。B 读到的是更晚的服务端授权，却被丢掉，直到下一次刷新。类说明的约定是后开始的那次胜出。
5. **现有用例没暴露它。** [`grant-remote-source.spec.ts`](../../../packages/rx/src/__tests__/grants/grant-remote-source.spec.ts) 的「共享本地库的另一个实例刚写下更新的一行」跑在核心的替身适配器上，替身的 UPDATE 原样存下给的值。

## 范围边界

### In Scope

- 授权快照落库时存下取得时间，读回与比较都用它；改写走同一事务里的删掉再新建，不改表结构（见技术笔记）。
- 本功能之前建的库里已有的快照照常读回、参与判定与离线沿用。
- 真实适配器上的契约用例：SQLite 一族的共享套件（六个后端都跑）与 PGlite。

### Out of Scope

- 改适配器对 `updatedAt` 的记账：它是写入时刻，是设计。
- 快照跨标签页广播：照旧每个实例各自设入或刷新（US-029 类说明「多标签页」）。

## 验收标准

| #   | 前置条件                                                              | 操作                         | 预期结果                                                          | 状态 |
| --- | --------------------------------------------------------------------- | ---------------------------- | ----------------------------------------------------------------- | ---- |
| 1   | 快照已落库，一次刷新改写了那一行                                      | 关库，离线重开               | 读回的取得时间与关库前内存里的相同（逐毫秒），授权与来源不变      | ✅   |
| 2   | 应用设入的快照（`grants.set()`）改写过一次                            | 关库重开                     | 同 AC#1                                                           | ✅   |
| 3   | 两个实例共用一个本地库；A 先开始刷新，B 在 A 的请求途中开始，A 先写完 | B 写完                       | 库里与两个实例的内存都是 B 读到的授权；B 的结果不被判成更旧       | ✅   |
| 4   | 同上，但 B 先开始、A 后开始                                           | 两次都写完                   | A 胜出：后开始的那次胜出，与改动前同一条规则                      | ✅   |
| 5   | 本功能之前建的库里已有一行快照                                        | 升级后连接，之后刷新一次     | 旧行照常读回，判定与离线沿用不变；刷新之后读回的取得时间符合 AC#1 | ✅   |
| 6   | 六个 SQLite 系后端与 PGlite                                           | 跑同一组用例                 | AC#1～#5 一致                                                     | ✅   |
| 7   | 六个 SQLite 系后端与 PGlite                                           | 新建一行时显式给 `updatedAt` | 落库与读回都是给定的值（「新建保留显式 `updatedAt`」的契约用例）  | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- 实现：[`AiaoRxGrants.#persist()`](../../../packages/rx/src/grants/grants.ts) 的改写由 `repository.update()` 换成同一事务里的 `remove()` 再 `create()`，新建保留显式的 `updatedAt`，存下的就是取得时间；读回与比较不变，表结构不变。核心替身用例 [`grant-snapshot.spec.ts`](../../../packages/rx/src/__tests__/grants/grant-snapshot.spec.ts)「那一行已经在」改钉新契约：不调 `update`，先 `remove` 后 `create`，新建行的 `updatedAt` 是快照的取得时间。
- AC#1～#5、#7：SQLite 系共享套件 [`shared-grant-taken-time.suite.ts`](../../../packages/rx-adapter-sqlite-core/src/__tests__/shared-grant-taken-time.suite.ts)（`grantTakenTimeSuite`，六个后端的 setup 都已登记）与 PGlite 同名用例 [`grant-taken-time.spec.ts`](../../../packages/rx-adapter-pglite/src/__tests__/grant-taken-time.spec.ts)。远端替身报告授权、每次请求隔一个往返（8 ms），落库的写入时刻因此明显晚于取得时间；持久库关库重开、不连远端，快照只能从库里读回。AC#1 刷新改写之后、AC#2 `grants.set()` 改写之后，重开读回的取得时间与关库前内存里的逐毫秒相同，来源与授权不变；AC#3 A 先开始、B 在 A 的请求途中开始、A 先写完，B 写完之后内存、库里那一行与重开读回都是 B 的授权；AC#4 B 先开始、A 后开始，不论谁先写完都是 A；AC#5 用旧版本的写法（UPDATE 那一行）造出的旧行照常读回、按它判定（`tenant:a` 无 `edit`），刷新一次之后重开读回的取得时间符合 AC#1；AC#7 经事务仓库新建 `AiaoRxGrantState`、经 `mutations()` 新建业务实体，显式给的 `updatedAt` 落库读回逐毫秒相同。
- 红绿：撤掉 `grants.ts` 的改动在 wa-sqlite 上跑，AC#1～#5 全红（读回的是写入时刻，比取得时间晚约一个往返；AC#3、#4 里先开始的结果盖掉后开始的），AC#7 绿（它钉的是已有约定）；带上改动全绿。
- AC#6：本机在 wa-sqlite、sqlite-wasm、sqlite（Node）、sqliteai、electron、tauri 与 PGlite 上全部通过。tauri 走 Rust 宿主：`conformance/setup.spec.ts` 登记同一套件，工厂补了 `remoteAdapter` 选项；本机 macOS arm64 跑 CI 同款的 `pnpm nx run-many -t cargo-clippy cargo-test test-conformance -p rx-adapter-tauri` 全部通过（clippy 零警告）。
- AC#3 的「两个实例」落在同一个实例、同一个本地库的两次交错刷新上：判先后的比较在落库的事务里对着库里那一行做，另一个实例写下的行与本实例先写下的行走同一条比较；两个实例的内存各自采用这次事务返回的那一份，已由核心「共享本地库的另一个实例刚写下更新的一行」覆盖。

## 技术笔记

- 影响面小：只在「多个实例共用一个本地库、刷新交错」时丢一次更新的结果，下一次刷新自愈；本地判定本就只是快速失败，服务端照旧裁决（US-029）。
- 做法（owner 2026-12-18 定）：**改写走同一事务里的「删掉再新建」**。新建保留显式的 `updatedAt`，存下的就是取得时间；不改表结构，旧客户端照常打开。`rx_grant_state` 不写变更日志（`log: false`），删了重建不进历史、不推送。「新建保留显式 `updatedAt`」要在 SQLite 一族与 PGlite 上各钉一条契约用例（AC#7），守住它是约定而不是偶然。
- 不采用的两种：取得时间单独一列（如 `takenAt`）要升系统表结构版本、升级后旧客户端拒绝打开该库；并进 `grants` 那一列的 JSON 改了行内容的形状，新旧版本的标签页共用一个库时会来回改写。
- 验收要落在真实适配器上：核心替身的 UPDATE 不重写 `updatedAt`，替身上的用例证明不了 AC#1～#4。

## 实现文件

- `packages/rx/src/grants/grant-state.ts`、`packages/rx/src/grants/grants.ts` — 落库、读回与比较
- SQLite 一族与 PGlite 的新建契约：新建保留显式 `updatedAt`
- `packages/rx-adapter-sqlite-core/src/__tests__/` 的共享套件、`packages/rx-adapter-pglite/src/__tests__/` — 真实适配器上的用例

## References

- [US-029 按作用域的成员写权限](US-029-rbac-owner-role-permission.md)：授权快照、落库与「先后」约定
- [US-238 Supabase 适配器只接身份与授权](../adapter/US-238-supabase-adapter-identity-grants-only.md)：发现这个问题的真栈用例
