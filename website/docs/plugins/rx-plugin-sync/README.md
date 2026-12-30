# @aiao/rx-plugin-sync

> Implements: [US-025 核心插件化外移](https://github.com/aiao-io/aiao/blob/main/requirements/stories/core/US-025-core-plugin-extraction.md)

推拉同步、冲突落地与仓库依赖序。装上它，`rx.syncManager` 才存在。

核心 `@aiao/rx` 保留的是**原语**：`AiaoRxSync` 水位表、变更编解码、冲突模型（`ConflictResolution` / `AiaoRxConflictError`）与同步资格判定。搬进本包的是**消费者**：整库与单仓库两个粒度的 push / pull / sync、冲突落地、依赖拓扑序、过期清理与 QueryCache 出站队列。

## 安装

```bash npm2yarn
npm install @aiao/rx @aiao/rx-plugin-history @aiao/rx-plugin-sync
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

## 被拒的推送

远端按实体合并后整体落库或整体被拒。被拒的实体不会让整轮推送失败：本地提交照常完成，该实体的全部源变更写上 `rejectedAt` 与 `rejection`、`remoteId` 留空，此后不再重推；本轮有被拒时，本包调一次 `syncState.reportRejections()`。推送途中又改过被拒的那一行时例外：这次先不标记，下一次推送连同后来的改动一起再推，因为引用它而被拒的新行也一起留着。

`SyncState.lastRejections` 是最近一轮有被拒的推送里的 `SyncRejection` 列表，每条带实体（`namespace` / `entity` / `entityId`）、合并后的远端操作 `op`、SQLSTATE `code`、归类 `reason`、远端原始 `message`、提交时刻 `at` 与源变更 `changeIds`：

| `reason`     | 含义                                                                              | 典型 `code` |
| ------------ | --------------------------------------------------------------------------------- | ----------- |
| `denied`     | 被 RLS 拒绝；Supabase 服务端脚本 0.1.0 起，被触发器丢掉、改回原样或拦下的写入也算 | `42501`     |
| `gone`       | 远端行已不存在                                                                    | `RX001`     |
| `dependency` | 依赖的父实体推送失败，或要删的父行下面还有没挪走的行                              | `23503`     |

两条语义：

- **不被后续成功清空**——之后几轮推送全部成功，列表原样保留；
- **下一轮有被拒时整体替换**——不与上一轮合并。留到下一次再推的也在清单里，后来推上去了仍留着；要看最终的结果，查变更上的 `rejectedAt` 与 `remoteId`。

三框架经 `useSyncState().lastRejections` 读取（Angular `Signal`、Vue `ComputedRef`、React 快照字段）。

被拒的行随后退回远端的样子，这一步与回执在同一个事务里写，也记进变更日志，`remoteId` 是 `0`（`0.0.33` 起）。`remoteId` 因此有三种取值：为空是还没推送或被拒，大于 0 是远端的变更编号，`0` 是只在本地有的退回。退回的这一条不推送，不算待推，不能撤销，也不出现在操作历史里；自己查 `AiaoRxChange` 时，别把它当成推送过的。退回的字段正被别的行引用时（外键引用的不是 `id`，又带 `onUpdate: CASCADE` 或 `SET_NULL`），引用它的行跟着改外键，也各记一条 `remoteId` 为 `0` 的。它们自己没有被拒，不在 `lastRejections` 里。继承了这次改动的子分支一起退回，规则见[推送顺序](../../collaboration/sync.md#推送顺序)。

`lastRejections` 只在内存里，重启即空。跨重启要查被拒的变更，直接查 `AiaoRxChange` 中 `rejectedAt` 不为空的行。被拒的值也还在这里：新建被拒、本地已经删掉的行，内容在 `patch` 里（加密字段仍是密文）：

```ts
import { AiaoRxChange } from '@aiao/rx';

rx.entityManager
  .getRepository(AiaoRxChange)
  .find({
    where: {
      combinator: 'and',
      rules: [{ field: 'rejectedAt', operator: '!=', value: null }]
    }
  })
  .subscribe(changes => {
    for (const change of changes) console.log(change.entity, change.rejection);
  });
```

## 连接纪元

插件声明 `lifecycle: 'scoped'`，三处宿主改动全部登记在 `install(scope)` 收到的作用域上，`disconnectAll()` 时逆序释放，宿主不调用 `destroy()`：`SyncManager` 实例本身（`destroy()` 随它撤掉 `connected$` 自动回推订阅与远端事件监听）、`rx.syncManager` 槽位、`syncState.bindPullableRefresh()` 跳板。释放走逆拓扑序，本包先于历史插件撤销。

重新 `connect()` 装的是一个全新的管理器，而不是复活上一纪元那个——后者指向的事件总线已经拆了。

## 迁移

从 `syncManager` 直接挂在 core 里的版本升级，见[历史与同步拆包](../../migration/history-sync-plugins.md)。
