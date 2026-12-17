# @aiao/rx-plugin-sync

> Implements: [US-025 核心插件化外移](https://github.com/aiao-io/aiao/blob/main/requirements/stories/core/US-025-core-plugin-extraction.md)

推拉同步、冲突落地与仓库依赖序。装上它，`rx.syncManager` 才存在。

核心 `@aiao/rx` 保留的是**原语**：`AiaoRxSync` 水位表、变更编解码、冲突模型（`ConflictResolution` / `AiaoRxConflictError`）与同步资格判定。搬进本包的是**消费者**：整库与单仓库两个粒度的 push / pull / sync、冲突落地、依赖拓扑序、过期清理与 QueryCache 出站队列。

## 安装

```bash
pnpm add @aiao/rx @aiao/rx-plugin-history @aiao/rx-plugin-sync
```

`@aiao/rx-plugin-history` 不是可选的：本包声明 `inject: ['plugin:history']`。

## 使用

```typescript
import { AiaoRx, SyncType } from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';

const rx = new AiaoRx({
  dbName: 'notes',
  entities: [Note],
  sync: { type: SyncType.Full, local: { adapter: 'wa-sqlite' }, remote: { adapter: 'supabase' } }
});

// 传工厂函数本身，不要调用它；两句 use() 的先后随意——宿主按 inject 拓扑排序
rx.use(aiaoRxPluginHistory).use(aiaoRxPluginSync).adapter('wa-sqlite' /* … */);

await rx.connect('wa-sqlite');

await rx.syncManager.sync();
await rx.syncManager.pushRepository('public', 'note');
```

`use()` 必须早于 `connect()`——`connect()` 内部就会调 `init()`。

`connect()` 返回之前本包的 `install()` 一定跑完，这一点比没有 `inject` 的插件更值得留意：声明了依赖的插件**不在** `init()` 里安装，它要等历史插件装好、状态转 `active`，宿主再对齐一趟才轮到它。`rx.init()` 之后紧接着读 `rx.syncManager` 会读到 `undefined`，那不是缺陷而是时序——`connect()` 是这条链的静止点。

## 主要能力

| 分组     | 入口                                                                                          |
| -------- | --------------------------------------------------------------------------------------------- |
| 推拉     | `push()` / `pull()` / `sync()` / `pushRepository()` / `pullRepository()` / `syncRepository()` |
| 批量     | `bulkSync()` / `getRepositoryDependencyGraph()` / `getRepositorySyncOrder()`                  |
| 仓储状态 | `getRepositorySyncStatus()` / `getAllRepositorySyncStatus()` / `checkRepositoryUpdates()`     |
| 分支     | `syncBranches()`                                                                              |
| 计数     | `refreshPullableCount()`                                                                      |
| 清理     | `cleanupExpired()`                                                                            |

水位线是 `AiaoRxSync.lastPushedChangeId`，push 与 QueryCache 出站共用同一条——两者都在把本地变更送去远端，各记一条水位会让「已推到哪」在同一张表上有两个答案。

## 与历史插件的关系

单向：本包 `inject: ['plugin:history']`，历史包不认识本包。耦合只走一张窄接口（`SyncHistoryBridge`）——一次往返结束时 undo 边界要作废、待拉计数要结算，而那些状态的主人在历史侧。

两件事的生命周期本就不同，所以它们各自成包：撤销重做要在第一条 `rx_change` 之前就位（历史插件因此**不**声明任何 `inject`），推拉同步则只在配了远端时才有意义。

## 与 QueryCache 插件的关系

只有 `import type { QueryCacheRemoteAdapter }`，**不产生** `inject` 运行期依赖。装了本包、没装 `@aiao/rx-plugin-querycache` 且没有 QueryCache 实体的工作区照常运行。

QueryCache 的实体标识 `queryCacheEntityIdentifier(namespace, entity)` 由本包导出：`public` 用裸实体名，其余命名空间写成 `namespace:entity`。读引擎包的在线读写与本包的出站重放共用它——远端资源映射（如 HTTP 适配器的 `resources`）与本地缓存表都按这个标识定位，两边各拼一份，非 public 实体的离线写就会被重放到同名的公共实体上。读引擎包本就依赖本包，标识只能从这一侧出。

## 没装插件时

`rx.syncManager` **不存在**（读到 `undefined`），核心不给一个什么都不做的空壳。

只装了本包、忘了装历史插件时，本包停在 `waiting` 永远装不上——依赖来源尘埃落定后宿主会点名一次：

```
[AiaoRX] Plugin 'sync' is not installed: unsatisfied dependencies [plugin:history]
```

`syncState` 面板上的待拉数由本包维护：远端适配器在实时订阅恢复后发 `syncState.requestPullableRefresh()`，本包接住它并调 `refreshPullableCount()`。没装本包，那个读数就是无人维护——这正是实情，不是零。

远端协商出批读（Supabase 的 `bucketExchange`）时，批读先等适配器的实时订阅这一批有了结局（`realtimeSettled()`，最多 2 秒）再发出；订阅之后发出的整库批读完整结束，读到的就覆盖了订阅之前攒下的变更，本包不再为这一批重算待拉数。批读发在订阅之前、拉取没拉完，或 2 秒内没有整库拉取时，照常调 `refreshPullableCount()`（US-246）。

## 条件推送

`pushRepository(namespace, entity, { conditional: true })`（US-247）：远端在本机游标之后没有别的客户端的改动才写，写完在同一个请求里带回推后对账要读的那一段（US-044），紧接着读同一范围、同一游标的 `pullRepository()` 用它落库，不再请求。远端有别的改动时一行不写，本包用交回的那一页拉取落库、按编辑时刻裁决，再带条件推一次；连着两次撞上就照常推送。途中的拉取失败就停下，没经过裁决的改动不推。远端适配器的 `supportsMergeReconcile` 与 `supportsExpectedBackendId` 都为真、仓库走批读、本机快照已拉完、`includeRelated: false` 时才做条件写入，否则拉一次再照常推送。

## 连接纪元

插件声明 `lifecycle: 'scoped'`，三处宿主改动全部登记在 `install(scope)` 收到的作用域上，`disconnectAll()` 时逆序释放，宿主不调用 `destroy()`：`SyncManager` 实例本身（`destroy()` 随它撤掉 `connected$` 自动回推订阅与远端事件监听）、`rx.syncManager` 槽位、`syncState.bindPullableRefresh()` 跳板。释放走逆拓扑序，本包先于历史插件撤销。

重新 `connect()` 装的是一个全新的管理器，而不是复活上一纪元那个——后者指向的事件总线已经拆了。
