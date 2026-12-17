# getSchemaName()

```ts
function getSchemaName(metadata, tableSet): string;
```

Defined in: [rx-adapter-pglite/src/table-name-resolver.ts:65](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/table-name-resolver.ts#L65)

实体在给定表集里所在的 schema。

## Parameters

| Parameter  | Type                                                       | Description |
| ---------- | ---------------------------------------------------------- | ----------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md) | 实体元数据  |
| `tableSet` | [`WorktreeTableSet`](/api/rx/classes/WorktreeTableSet.md)  | 表集        |

## Returns

`string`

未加引号的 schema 名：主表集或没有副本时就是命名空间，否则为保留完整表集后缀的影子 schema

## Remarks

超过 PostgreSQL 的 63 字节限制时，只截短命名空间并附上它的哈希：同前缀的命名空间仍能区分，
完整的 `$<后缀>` 则保留给目录删除与系统迁移。按 UTF-8 码点截短，中文不会被拆成无效字节。
