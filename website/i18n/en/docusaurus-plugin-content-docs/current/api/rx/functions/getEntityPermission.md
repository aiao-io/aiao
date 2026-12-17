# getEntityPermission()

```ts
function getEntityPermission(metadata, operation): EntityOperationPermission;
```

Defined in: [rx/src/entity/entity-permissions.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-permissions.ts#L46)

读取实体对某个写操作的权限

## Parameters

| Parameter   | Type                                                                                      | Description |
| ----------- | ----------------------------------------------------------------------------------------- | ----------- |
| `metadata`  | `Pick`&lt;[`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md), `"permissions"`&gt; | 实体元数据  |
| `operation` | [`EntityOperation`](/api/rx/type-aliases/EntityOperation.md)                              | 写操作      |

## Returns

[`EntityOperationPermission`](/api/rx/type-aliases/EntityOperationPermission.md)

声明值；整条原型链都没声明时为 `'both'`
