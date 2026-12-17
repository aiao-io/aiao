# toEntitySyncResolver()

```ts
function toEntitySyncResolver(source): EntitySyncResolver;
```

Defined in: [rx/src/sync-contract/entity-sync-resolver.ts:150](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/entity-sync-resolver.ts#L150)

把历史签名里的 `databaseSync` 参数归一成解析器。

## Parameters

| Parameter | Type                                                                                                                                       | Description                             |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------- |
| `source`  | \| [`SyncOptions`](/api/rx/type-aliases/SyncOptions.md) \| [`EntitySyncResolver`](/api/rx/interfaces/EntitySyncResolver.md) \| `undefined` | 解析器，或旧调用点传入的数据库级 `sync` |

## Returns

[`EntitySyncResolver`](/api/rx/interfaces/EntitySyncResolver.md)

解析器；传入的是 `SyncOptions` 时构造一个没有实例覆盖的解析器

## Remarks

公开函数（`validateEntityMetadata`、`buildPushableRepositoryRules` 等）原来收
`databaseSync: SyncOptions`。参数类型放宽成两者之一，旧调用照常编译、行为逐字不变；
新调用传 `rx.entitySync` 就用上实例覆盖。
