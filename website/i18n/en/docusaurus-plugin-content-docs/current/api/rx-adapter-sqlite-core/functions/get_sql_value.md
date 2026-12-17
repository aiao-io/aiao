# get_sql_value()

```ts
function get_sql_value(value): string | number | bigint | boolean | number[] | Date | Uint8Array<ArrayBufferLike>;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.utils.ts:571](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.utils.ts#L571)

获取 SQL 值表示

## Parameters

| Parameter | Type      | Description |
| --------- | --------- | ----------- |
| `value`   | `unknown` | 要转换的值  |

## Returns

\| `string`
\| `number`
\| `bigint`
\| `boolean`
\| `number`[]
\| `Date`
\| `Uint8Array`&lt;`ArrayBufferLike`&gt;

SQL 字面量字符串；含 NUL 的字符串返回等值的 `char(0)` 拼接表达式
