# isEntitySyncResolver()

```ts
function isEntitySyncResolver(source): source is EntitySyncResolver;
```

Defined in: [rx/src/sync-contract/entity-sync-resolver.ts:130](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/entity-sync-resolver.ts#L130)

判定入参是不是解析器（而不是一份数据库级 `SyncOptions`）。

## Parameters

| Parameter | Type                                                                                                                                       | Description          |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------ | -------------------- |
| `source`  | \| [`SyncOptions`](/api/rx/type-aliases/SyncOptions.md) \| [`EntitySyncResolver`](/api/rx/interfaces/EntitySyncResolver.md) \| `undefined` | 解析器或数据库级配置 |

## Returns

`source is EntitySyncResolver`
