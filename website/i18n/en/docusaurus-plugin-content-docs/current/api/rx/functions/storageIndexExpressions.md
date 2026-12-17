# storageIndexExpressions()

```ts
function storageIndexExpressions(sql): readonly string[];
```

Defined in: [rx/src/entity/storage-catalog.ts:130](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/storage-catalog.ts#L130)

从 SQLite 索引目录 DDL 读取索引项，表达式仍交由白名单结构解析。

## Parameters

| Parameter | Type     |
| --------- | -------- |
| `sql`     | `string` |

## Returns

readonly `string`[]
