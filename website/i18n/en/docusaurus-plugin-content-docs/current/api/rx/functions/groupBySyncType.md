# groupBySyncType()

```ts
function groupBySyncType(entities, globalSync?): Record<RepositorySyncType, EntityMetadata[]>;
```

Defined in: [rx/src/sync-contract/sync-type-utils.ts:376](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/sync-type-utils.ts#L376)

按同步类型分组 repositories

## Parameters

| Parameter     | Type                                                                                                                        | Description                                                               |
| ------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `entities`    | `Readonly`&lt;[`EntityMetadataType`](/api/rx/interfaces/EntityMetadataType.md)&gt;[]                                        | 实体元数据数组                                                            |
| `globalSync?` | \| [`SyncOptions`](/api/rx/type-aliases/SyncOptions.md) \| [`EntitySyncResolver`](/api/rx/interfaces/EntitySyncResolver.md) | 全局同步配置（可选）；传实例解析器 `rx.entitySync` 时连同实例覆盖一起解析 |

## Returns

`Record`&lt;[`RepositorySyncType`](/api/rx/type-aliases/RepositorySyncType.md), [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md)[]&gt;

按同步类型分组的实体

## Example

```ts
const grouped = groupBySyncType(entities);
// 返回: {
//   full: [todoMetadata, commentMetadata],
//   filter: [orderMetadata],
//   remote: [userMetadata],
//   local: [draftMetadata],
//   none: [systemMetadata]
// }
```
