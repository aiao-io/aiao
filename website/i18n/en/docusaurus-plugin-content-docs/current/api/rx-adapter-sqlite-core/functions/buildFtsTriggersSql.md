# buildFtsTriggersSql()

```ts
function buildFtsTriggersSql(table, fields, options?): string;
```

Defined in: [rx-adapter-sqlite-core/src/fts5/build-fts-triggers.ts:69](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/fts5/build-fts-triggers.ts#L69)

生成 FTS5 同步 trigger 三件套（`_ai` / `_ad` / `_au`）。

通过 `AFTER INSERT/DELETE/UPDATE` trigger 把业务表变更同步到 `_fts_<table>`。
`StringArrayProperty` 字段使用 `json_each + group_concat(value, char(10))` 子查询
展开为换行分隔字符串，**不可**直接写 `NEW.<field>`；`NULL` / 空数组 → 空串。

UPDATE trigger 带 `WHEN OLD.<f> IS NOT NEW.<f> OR ...` 守卫：仅 searchable 字段变化
才同步，避免非 searchable 字段（如计数器）更新引发的全字段写放大。

## Parameters

| Parameter  | Type                                                                               | Description                                                                                                     |
| ---------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `table`    | `string`                                                                           | 业务表名                                                                                                        |
| `fields`   | readonly [`FtsField`](/api/rx-adapter-sqlite-core/interfaces/FtsField.md)[]        | 与 [buildCreateFtsTableSql](/api/rx-adapter-sqlite-core/functions/buildCreateFtsTableSql.md) 完全一致的字段集合 |
| `options?` | [`FtsTriggerOptions`](/api/rx-adapter-sqlite-core/interfaces/FtsTriggerOptions.md) | 可选的写入变换，见 [FtsTriggerOptions](/api/rx-adapter-sqlite-core/interfaces/FtsTriggerOptions.md)             |

## Returns

`string`

包含 3 条 `CREATE TRIGGER IF NOT EXISTS` 的 SQL 串

## Throws

当 `fields` 为空，或 `options.valueWrapper` 不是裸 SQL 标识符时
