# FtsExecutor

```ts
type FtsExecutor = (sql, params) => Promise<readonly RawFtsRow[]>;
```

Defined in: [rx-plugin-search/src/core/search-engine.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/search-engine.ts#L32)

SQL 执行适配器：接受参数化 SQL 返回 FTS 行。

## Parameters

| Parameter | Type                 |
| --------- | -------------------- |
| `sql`     | `string`             |
| `params`  | readonly `unknown`[] |

## Returns

`Promise`&lt;readonly `RawFtsRow`[]&gt;
