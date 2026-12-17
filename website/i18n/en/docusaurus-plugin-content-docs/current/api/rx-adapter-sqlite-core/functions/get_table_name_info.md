# get_table_name_info()

```ts
function get_table_name_info(tableName): [string, string];
```

Defined in: [rx-adapter-sqlite-core/src/table-name-resolver.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/table-name-resolver.ts#L48)

把物理名拆回 `[命名空间, 其余部分]`：从第一个 `$` 处切开，没有 `$` 时命名空间为空串。

## Parameters

| Parameter   | Type     | Description |
| ----------- | -------- | ----------- |
| `tableName` | `string` | 物理名      |

## Returns

\[`string`, `string`\]

`[命名空间, 其余部分]`
