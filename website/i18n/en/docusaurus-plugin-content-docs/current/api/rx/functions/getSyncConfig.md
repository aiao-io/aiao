# getSyncConfig()

```ts
function getSyncConfig(metadata, globalSync?): SyncOptions | undefined;
```

Defined in: [rx/src/sync-contract/sync-type-utils.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/sync-type-utils.ts#L30)

获取实体的有效同步配置（支持全局配置回退）

## Parameters

| Parameter     | Type                                                                                                                        | Description                                                               |
| ------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `metadata`    | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md)                                                                  | 实体元数据                                                                |
| `globalSync?` | \| [`SyncOptions`](/api/rx/type-aliases/SyncOptions.md) \| [`EntitySyncResolver`](/api/rx/interfaces/EntitySyncResolver.md) | 全局同步配置（可选）；传实例解析器 `rx.entitySync` 时连同实例覆盖一起解析 |

## Returns

[`SyncOptions`](/api/rx/type-aliases/SyncOptions.md) \| `undefined`

实体的有效同步配置，如果没有任何配置则返回 undefined
