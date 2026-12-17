# transformValueSqliteToJs()

```ts
function transformValueSqliteToJs(value, property): unknown;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.utils.ts:233](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.utils.ts#L233)

将 SQLite 类型值转换为 JS 类型

## Parameters

| Parameter  | Type                                                                                                                                                            | Description     |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| `value`    | `unknown`                                                                                                                                                       | SQLite 类型的值 |
| `property` | \| [`EntityPropertyMetadata`](/api/rx/type-aliases/EntityPropertyMetadata.md) \| [`KeyValuePropertyMetadata`](/api/rx/type-aliases/KeyValuePropertyMetadata.md) | 实体属性元数据  |

## Returns

`unknown`

JS 类型的值
