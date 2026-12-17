# isNoSync()

```ts
function isNoSync(metadata, globalSync?): boolean;
```

Defined in: [rx/src/sync-contract/sync-type-utils.ts:331](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/sync-type-utils.ts#L331)

检查 repository 是否完全不同步

## Parameters

| Parameter     | Type                                                                                                                        | Description                                                               |
| ------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `metadata`    | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md)                                                                  | 实体元数据                                                                |
| `globalSync?` | \| [`SyncOptions`](/api/rx/type-aliases/SyncOptions.md) \| [`EntitySyncResolver`](/api/rx/interfaces/EntitySyncResolver.md) | 全局同步配置（可选）；传实例解析器 `rx.entitySync` 时连同实例覆盖一起解析 |

## Returns

`boolean`

是否不同步

## Example

```ts
isNoSync(metadataFull); // false
isNoSync(metadataRemote); // false
isNoSync(metadataLocal); // false
isNoSync(metadataNone); // true (系统表)
```
