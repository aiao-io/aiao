# @aiao/rx-plugin-history

> Implements: [US-025 核心插件化外移](https://github.com/aiao-io/aiao/blob/main/requirements/stories/core/US-025-core-plugin-extraction.md)

历史、撤销重做与分支。装上它，`rx.versionManager` 才存在。

核心 `@aiao/rx` 保留的是**原语**：三张系统表（`AiaoRxBranch` / `AiaoRxChange` / `AiaoRxSync`）、变更编解码、冲突模型、同步资格判定，以及 `getCurrentBranch()`。这些东西并不专属历史子系统——变更日志触发器直接写 `branchId`，`AiaoRxChange.branch` 会生成真实的 `REFERENCES rx$rx_branch(id)` 外键，整条响应式增量链路都跑在 `rx_change` 上。搬进本包的是**消费者**：读历史、撤销重做、建/切/合/删分支。

推拉同步的调度**不在这里**，它住在 [@aiao/rx-plugin-sync](../rx-plugin-sync/README.md)：`rx.syncManager.push()` / `.pull()` / `.sync()`。那个插件 `inject: ['plugin:history']`，反向没有依赖——本包不认识同步包。

## 安装

```bash npm2yarn
npm install @aiao/rx @aiao/rx-plugin-history
```

## 使用

```typescript
import { AiaoRx, SyncType } from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';

const rx = new AiaoRx({
  dbName: 'notes',
  entities: [Note],
  sync: { type: SyncType.Full, local: { adapter: 'wa-sqlite' }, remote: { adapter: 'supabase' } }
});

// 传工厂函数本身，不要调用它；必须早于 connect()——connect() 内部就会调 init()
rx.use(aiaoRxPluginHistory).adapter('wa-sqlite' /* … */);

await rx.connect('wa-sqlite');

// 撤销重做
await rx.versionManager.history().undo();
await rx.versionManager.history(Note).redo(2);

// 分支：在 feature-a 上改完，切回 main，再把 feature-a 合进当前分支
await rx.versionManager.createBranch('feature-a');
await rx.versionManager.switchBranch('feature-a');
// …在 feature-a 上的改动…
await rx.versionManager.switchBranch('main');
await rx.versionManager.mergeBranch('feature-a');
```

`use()` 的时机是有意义的：`use()` 在 `init()` 之前调用则插件在 `init()` 时装上，之后调用则立即装上，而 `connect()` 内部会调 `init()`。写在 `connect()` 后面，第一批变更已经错过了历史订阅。

## 主要能力

| 分组 | 入口                                                                                                                                      |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 历史 | `history(scope?)` → `histories$` / `undoHistories$` / `redoHistories$` / `count$` / `undoBarrier$` / `redoBarrier$` / `undo()` / `redo()` |
| 分支 | `createBranch()` / `switchBranch()` / `mergeBranch()` / `removeBranch()`                                                                  |
| 对比 | `compareBranches()` / `previewMerge()`：不切换分支就对比两条分支、预览一次合并（含覆盖标注）                                              |
| 计数 | `pushableCount$` / `pullableCount$`                                                                                                       |
| 恢复 | `restoreEntity()`                                                                                                                         |

`pushableCount$` 按记录数计，与操作历史同一口径：同一事务的变更算一条（一次 `saveMany()` 批量添加 10 条是 1），不在事务里的变更各算一条。`pullableCount$` 目前按远端日志行数计。

`history()` 的作用域按入参解析：无参 = 整库，传实体类 = 该仓储，传实例 = 该行。撤销一个跨作用域事务时抛 `AiaoRxCrossScopeTransactionError`，而不是只撤一半——半个事务比失败难查得多。

**撤销 / 重做停在子分支的分叉点。** 当前分支上不晚于某条子分支分叉点的变更已被那条子分支继承：撤销或重做它们会让子分支记下的反向补丁过期，切回当前分支时读到错值，对比与合并预览也跟着失真。所以它们不进 `undoHistories$`，`undo()` / `redo()` 撤到那一步时什么也不做；`undoBarrier$` / `redoBarrier$` 给出原因（`{ reason: 'inherited_by_branch', branchIds }`），UI 拿它说明按钮为什么点不了。建分支之前的改动，建完分支就撤不了——与 git 分支所基于的历史不改写同一个道理；删掉继承它们的子分支之后限制解除。要改回去，就再改一次。

**重做停在推送已经越过的那一步。** 重做沿用变更原来的编号，推送只看上次推到的位置之后的改动。先改甲，再新建乙、又删掉乙，按单条记录撤销甲，然后推送：乙的新建和删除互相抵消，没有东西可发，推到的位置却越过了甲。这时重做甲，改动只会留在本机，也不算待推。所以 `redo()` 什么也不做，`redoBarrier$` 给出 `{ reason: 'passed_by_push' }`。要改回来，就再改一次。

- 推送有被接受或被拒的改动时，这个标签页的重做历史直接清空，不给原因。平常的推送都是这样。
- 这个标签页的推送还没收到结果时同样拦着，点一次重做之后给出原因；推送没成功，限制随之解除。
- 别的标签页的推送还没收到结果时拦不住：重做照常完成，改动仍算待推，下一次推送发出去。
- 有改动被拒时，这之前撤销的都不能再重做，不管被拒的是哪张表、哪一行。
- 别的标签页推送的：有改动被拒时，这边的重做历史也会清空；没有被拒的，这边点一次重做之后才显示原因。
- QueryCache 的离线补发也会越过撤销掉的改动：补发结束就给出原因，不清空重做历史。
- `redoBarrier$` 有两种原因，读 `branchIds` 之前先看 `reason`。

实例挂在可写检出位上时（工作树插件的 `checkouts.mount()`），当前分支是那套表持有的分支：`mergeBranch()` 合进它、落在那套表里，只合进得了这套表的实体，`previewMerge()` 与 `compareBranches()` 同一口径（只列这套表的成员：不进影子表集的实体在检出位里切分支时不动）；可推送计数是 0（只有主检出位同步）。被可写检出位持有的分支 `removeBranch()` 删不掉，抛 `WorktreeBranchHeldError`。

## 没装插件时

`rx.versionManager` **不存在**（读到 `undefined`），核心不给一个什么都不做的空壳。这对下游是可见的契约而非退化路径：

- **DevTools**：`DevToolsAiaoRx.versionManager` 是可选成员，连接器据实报「分支能力不可用」，不会把它谎报成「一个分支都没有」。
- **同步状态枢纽**：`SyncStateHub` 留在核心，但可推送计数由本插件经 `bindPushableCount()` 接上。没装插件，那个读数就是无人维护——这正是实情。待拉数归 `@aiao/rx-plugin-sync`：它接住远端适配器发出的 `requestPullableRefresh()`。
- **类型**：`versionManager` 由本包的 `declare module '@aiao/rx'` 声明。只消费、不负责安装的模块（框架组件、共享 UI）应写 `import type {} from '@aiao/rx-plugin-history';`——它把类型声明拉进编译单元，同时在 emit 时整句擦除，不产生运行时依赖。

## 连接纪元

插件声明 `lifecycle: 'scoped'`，三处宿主改动全部登记在 `install(scope)` 收到的作用域上，`disconnectAll()` 时逆序释放，宿主不调用 `destroy()`：`VersionManager` 实例本身（连同 `destroy()`）、`rx.versionManager` 槽位、`syncState.bindPushableCount()` 订阅。重新 `connect()` 装的是一个全新的管理器，而不是复活上一纪元那个——后者指向的事件总线已经拆了。

本包**不声明 `inject`**，所以它在 `init()` 里就装完；`@aiao/rx-plugin-sync` 声明了 `inject: ['plugin:history']`，要等本包装好才轮到它，那个槽位得 `await connect()` 之后才在。

插件**不声明 `inject`**：`VersionManager.init()` 只挂监听与订阅，一条适配器读写都不发。声明 `adapter:local` 会把安装推到引导链之后，而分支流必须在第一条 `rx_change` 事件到达之前就订阅上。

## 迁移

从 `versionManager` 直接挂在 core 里的版本升级，见[历史与同步拆包](../../migration/history-sync-plugins.md)。
