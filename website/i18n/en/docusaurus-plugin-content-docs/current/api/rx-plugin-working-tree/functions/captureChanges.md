# captureChanges()

```ts
function captureChanges(executor, host, options): Promise<number>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/capture-runtime.ts:565](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/capture-runtime.ts#L565)

把一批变更日志捕获成工作树单元（**整批共享一个 `unitId`**）

## Parameters

| Parameter               | Type                                                                                                                                                                                                                                                                                                                                                                         | Description                                    |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `executor`              | [`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md)                                                                                                                                                                                                                                                                                                           | 业务写所在的那个事务                           |
| `host`                  | [`WorkingTreeCaptureHost`](/api/rx-plugin-working-tree/interfaces/WorkingTreeCaptureHost.md)                                                                                                                                                                                                                                                                                 | 造实例用的实体管理器宿主                       |
| `options`               | \{ `changes`: readonly [`ChangeCaptureSource`](/api/rx-plugin-working-tree/interfaces/ChangeCaptureSource.md)[]; `origin`: [`WriteEntryOrigin`](/api/rx-plugin-working-tree/type-aliases/WriteEntryOrigin.md); `shouldCapture`: (`change`) => `boolean`; `token`: [`ActiveBranchToken`](/api/rx-plugin-working-tree/interfaces/ActiveBranchToken.md); `unitId`: `string`; \} | 令牌、来源与变更列表                           |
| `options.changes`       | readonly [`ChangeCaptureSource`](/api/rx-plugin-working-tree/interfaces/ChangeCaptureSource.md)[]                                                                                                                                                                                                                                                                            | 待捕获的变更日志                               |
| `options.origin`        | [`WriteEntryOrigin`](/api/rx-plugin-working-tree/type-aliases/WriteEntryOrigin.md)                                                                                                                                                                                                                                                                                           | 单元来源                                       |
| `options.shouldCapture` | (`change`) => `boolean`                                                                                                                                                                                                                                                                                                                                                      | 该实体要不要进工作树；untracked 域在这里被挡掉 |
| `options.token`         | [`ActiveBranchToken`](/api/rx-plugin-working-tree/interfaces/ActiveBranchToken.md)                                                                                                                                                                                                                                                                                           | 本次写持有的 active 分支令牌                   |
| `options.unitId`        | `string`                                                                                                                                                                                                                                                                                                                                                                     | 整批共享的单元 id                              |

## Returns

`Promise`&lt;`number`&gt;

实际落成单元的条数（被 CaptureFilter 挡掉的不计）

## Remarks

一次写原语一个 `unitId`（adapter-contract.md §5「完整事务的全部实体共享同一个 unitId」）：
每行各发一个的话，部分恢复会把一个原子操作劈成两半。

逐行 `await`，不 `Promise.all`：折叠要读同一张表的既有行，并发跑会让两条写同一实体的变更
各自读到「还没有这一行」，然后双双 `create` 撞唯一索引。

整批共用一个 [WorkingTreeCaptureBatch](/api/rx-plugin-working-tree/interfaces/WorkingTreeCaptureBatch.md)：令牌与状态行于是各读一次，而不是每条变更各读一次。
一批 M 条变更的查询数因此从 `7M` 落到 `2M + 3`——这是整个插件里唯一按**用户写入频率**跑的一段，
一次批量导入 500 行时那个系数直接乘在 500 上。
