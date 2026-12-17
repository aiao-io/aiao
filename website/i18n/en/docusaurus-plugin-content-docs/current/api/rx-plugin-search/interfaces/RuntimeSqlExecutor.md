# RuntimeSqlExecutor

Defined in: [rx-plugin-search/src/core/fts5-runtime.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/fts5-runtime.ts#L42)

原子 SQL 执行接口。与 `@aiao/rx-adapter-sqlite-core` 的
`AiaoRxAdapterSqliteBase.rawQuery` 形状一致。

## Methods

### rawQuery() \{#rawquery\}

```ts
rawQuery(sql, params?): Promise<{
  columns: string[];
  rows: unknown[][];
  rowsAffected: number;
}>;
```

Defined in: [rx-plugin-search/src/core/fts5-runtime.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/fts5-runtime.ts#L43)

#### Parameters

| Parameter | Type                 |
| --------- | -------------------- |
| `sql`     | `string`             |
| `params?` | readonly `unknown`[] |

#### Returns

`Promise`&lt;\{
`columns`: `string`[];
`rows`: `unknown`[][];
`rowsAffected`: `number`;
\}&gt;
