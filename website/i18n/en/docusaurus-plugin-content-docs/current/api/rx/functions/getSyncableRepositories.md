# getSyncableRepositories()

```ts
function getSyncableRepositories(entities, globalSync?): Readonly<EntityMetadataType>[];
```

Defined in: [rx/src/sync-contract/sync-type-utils.ts:350](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/sync-type-utils.ts#L350)

获取需要同步的 repository 列表

## Parameters

| Parameter     | Type                                                                                                                        | Description                                                               |
| ------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `entities`    | `Readonly`&lt;[`EntityMetadataType`](/api/rx/interfaces/EntityMetadataType.md)&gt;[]                                        | 实体元数据数组                                                            |
| `globalSync?` | \| [`SyncOptions`](/api/rx/type-aliases/SyncOptions.md) \| [`EntitySyncResolver`](/api/rx/interfaces/EntitySyncResolver.md) | 全局同步配置（可选）；传实例解析器 `rx.entitySync` 时连同实例覆盖一起解析 |

## Returns

`Readonly`&lt;[`EntityMetadataType`](/api/rx/interfaces/EntityMetadataType.md)&gt;[]

需要同步的实体列表

## Example

```ts
const entities = [todoMetadata, userMetadata, systemMetadata];
const syncable = getSyncableRepositories(entities);
// 返回: [todoMetadata, userMetadata] (排除 systemMetadata)
```
