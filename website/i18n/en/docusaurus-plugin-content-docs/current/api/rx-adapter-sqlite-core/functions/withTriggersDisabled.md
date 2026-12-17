# withTriggersDisabled()

```ts
function withTriggersDisabled<T>(adapter, tx, body, tableSet?): Promise<T>;
```

Defined in: [rx-adapter-sqlite-core/src/version/with\_triggers\_disabled.ts:93](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/version/with_triggers_disabled.ts#L93)

在触发器停用的窗口内执行一段写入：删触发器 → 跑 `body` → 重建触发器。

## Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

## Parameters

| Parameter   | Type                                                                                        | Default value      | Description                                                                   |
| ----------- | ------------------------------------------------------------------------------------------- | ------------------ | ----------------------------------------------------------------------------- |
| `adapter`   | [`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-core/classes/AiaoRxAdapterSqliteBase.md) | `undefined`        | SQLite 适配器                                                                 |
| `tx`        | [`SqlExecutor`](/api/rx-adapter-sqlite-core/type-aliases/SqlExecutor.md)                    | `undefined`        | **当前**事务的执行器；三明治的三步必须落在同一事务里                          |
| `body`      | () => `Promise`&lt;`T`&gt;                                                                  | `undefined`        | 窗口内要执行的写入，返回值原样透传                                            |
| `tableSet?` | [`WorktreeTableSet`](/api/rx/classes/WorktreeTableSet.md)                                   | `adapter.tableSet` | 摘、挂哪一套表的触发器，缺省是本实例挂的那套；QueryCache 写入传主表集（见下） |

## Returns

`Promise`&lt;`T`&gt;

`body` 的返回值

## Throws

原样重抛 `body` 的错误——`body` 抛错但触发器重建成功时

## Throws

[AiaoRxAdapterSqliteError](/api/rx-adapter-sqlite-core/classes/AiaoRxAdapterSqliteError.md) 触发器重建阶段读不到当前分支时抛出（不论 `body` 是否成功，见下）

## Throws

AggregateError `body` 与触发器重建**都**失败时抛出：`errors` 为
`[bodyError, restoreError]`，`cause` 为 `bodyError`

## Remarks

用于「把远端副本抄进本地表」的路径：拉取回填与 QueryCache 的缓存写入都不是本地变更，
不该进 `rx_change`。表上的 `AFTER INSERT/UPDATE/DELETE` 触发器不区分写入来源，
唯一的抑制手段就是在写入期间把它们摘掉。

**三步必须与写入同事务**：拆成两次 `runInTransaction` 会在 C2 嵌套事务下自死锁
（见 [readCurrentBranchId](/api/rx-adapter-sqlite-core/functions/readCurrentBranchId.md) 的说明），而且中间那个没有触发器的已提交窗口会对并发写敞开 ——
那些写入的历史将永久丢失。

删与重建都只动一套表（缺省是本实例挂的 `adapter.tableSet`），重建按那套表持有的分支烙，**不碰分支表**（US-314 B1.3）。
从前重建复用切分支的整段 SQL，每次拉取都捎带一条分支表的恒等 UPDATE；挂在可写检出位上时，那条 UPDATE
会把检出位持有的分支点亮。QueryCache 同步的实体只在主表集（不进影子表集）：挂在可写检出位上回填缓存时，
要摘的是主表集的触发器，摘本实例那套等于没摘，回填照样记进主分支的日志（US-314 B2.1）。

**重建触发器是「不论成功失败都必须跑」的收尾，且不用 `try/finally` 实现**：本函数的生产
调用点都在 `this.transaction()` 里，`body` 抛错时整个事务连带回滚，中间那个「触发器已删、
还没重建」的状态从未真正提交过；但本函数经 `src/index.ts` 公开导出，第三方在事务外调用、
`body` 抛错时，这个中间态是真实会提交的——库从此永久没有触发器，且没有任何报错提示。
若改用 `try { ... } finally { await restoreTriggers(); }`，`finally` 块里一旦再抛错
（重建本身失败），会按 `no-unsafe-finally` 描述的语义吞掉 `try` 块的完成状态，
`body` 的原始错误就此彻底消失、无迹可寻。这里改用「先捕获 `body` 的结果，再无条件跑一遍
收尾，最后按两者结果决定抛什么」的写法：与
`packages/rx-test/src/encrypted/temporary-value.ts` 的 `withTemporaryValue` 同构
——该函数解决的是结构相同的问题（跑主操作 → 无条件跑一个「必须执行」的收尾 →
两个都失败时用 `AggregateError` 保留两边），这里直接沿用同一套形状与措辞风格。

## Example

```typescript
await adapter.runInTransaction(tx => withTriggersDisabled(adapter, tx, () => writeRemoteRows(tx, rows)), false);
```
