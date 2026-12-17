# storageGeneratedExpressions()

```ts
function storageGeneratedExpressions(sql): ReadonlyMap<string, string>;
```

Defined in: [rx/src/entity/storage-catalog.ts:139](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/storage-catalog.ts#L139)

从 SQLite 建表目录读取托管生成列的真实表达式，不匹配字符串中的伪声明。

## Parameters

| Parameter | Type     |
| --------- | -------- |
| `sql`     | `string` |

## Returns

`ReadonlyMap`&lt;`string`, `string`&gt;
