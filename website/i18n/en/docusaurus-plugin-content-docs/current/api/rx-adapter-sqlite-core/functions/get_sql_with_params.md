# get_sql_with_params()

```ts
function get_sql_with_params(sql, params?): string;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.utils.ts:608](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.utils.ts#L608)

将 SQL 模板和参数合并为完整 SQL

## Parameters

| Parameter | Type                 | Default value | Description    |
| --------- | -------------------- | ------------- | -------------- |
| `sql`     | `string`             | `undefined`   | SQL 模板字符串 |
| `params?` | readonly `unknown`[] | `[]`          | 参数数组       |

## Returns

`string`

完整的 SQL 字符串

## Throws

TypeError 参数里有数字数组（没有可内联的字面量形式）
