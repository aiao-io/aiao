# get_field_sql()

```ts
function get_field_sql(originalField, aliasField?, entityMetadata?, tableAlias?): string;
```

Defined in: [rx-adapter-sqlite-core/src/query/query\_sql.utils.ts:298](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/query/query_sql.utils.ts#L298)

获取字段的 SQL 表示

## Parameters

| Parameter         | Type                                                                               | Default value      | Description                                                |
| ----------------- | ---------------------------------------------------------------------------------- | ------------------ | ---------------------------------------------------------- |
| `originalField`   | `string`                                                                           | `undefined`        | -                                                          |
| `aliasField?`     | `string`                                                                           | `undefined`        | -                                                          |
| `entityMetadata?` | `Readonly`&lt;[`EntityMetadataType`](/api/rx/interfaces/EntityMetadataType.md)&gt; | `undefined`        | -                                                          |
| `tableAlias?`     | `string`                                                                           | `MAIN_TABLE_ALIAS` | 没有别名映射的本表字段挂在哪个表别名上，缺省是顶层主表 `_` |

## Returns

`string`
