# sqliteGetTableNameByMetadata

```ts
const sqliteGetTableNameByMetadata: (metadata, tableSet) => string;
```

Defined in: packages/rx-adapter-sqlite-core/dist/table-name-resolver.d.ts:28

实体在给定表集里的物理表名。

## Parameters

| Parameter  | Type                                                       | Description |
| ---------- | ---------------------------------------------------------- | ----------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md) | 实体元数据  |
| `tableSet` | [`WorktreeTableSet`](/api/rx/classes/WorktreeTableSet.md)  | 表集        |

## Returns

`string`

未加引号的物理表名
