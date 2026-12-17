# handle_rx_change()

```ts
function handle_rx_change<T>(adapter, event): Promise<void>;
```

Defined in: [rx-adapter-sqlite-core/src/handle\_rx\_change.ts:260](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/handle_rx_change.ts#L260)

处理 SQLite 变更事件，将 update_hook 触发的行变更转换为 AiaoRx 实体事件。

设计为 fire-and-forget：由 update_hook 同步调用，内部异步查询不阻塞调用方。
失败通过 [AiaoRxAdapterSqliteBase.emitChangeError](/api/rx-adapter-sqlite-core/classes/AiaoRxAdapterSqliteBase.md#emitchangeerror) 上报（无监听器时降级为
`console.error`）；这条路径没有调用方，抛出只会变成 unhandled rejection（SQLC-012）。
高频场景下事件处理可能堆积，但由于 SqliteClient 内部队列保证串行执行，不会产生并发问题。

## Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

## Parameters

| Parameter | Type                                                                                        |
| --------- | ------------------------------------------------------------------------------------------- |
| `adapter` | [`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-core/classes/AiaoRxAdapterSqliteBase.md) |
| `event`   | [`SqliteChangeEvent`](/api/rx-adapter-sqlite-core/interfaces/SqliteChangeEvent.md)          |

## Returns

`Promise`&lt;`void`&gt;
