# transformValueJsToSqlite()

```ts
function transformValueJsToSqlite(value, property): SQLiteCompatibleType | undefined;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.utils.ts:168](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.utils.ts#L168)

将 JS 类型值转换为 SQLite 兼容类型

## Parameters

| Parameter  | Type                                                                                                                                                            | Description |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `value`    | `unknown`                                                                                                                                                       | JS 值       |
| `property` | \| [`EntityPropertyMetadata`](/api/rx/type-aliases/EntityPropertyMetadata.md) \| [`KeyValuePropertyMetadata`](/api/rx/type-aliases/KeyValuePropertyMetadata.md) | 属性元数据  |

## Returns

\| [`SQLiteCompatibleType`](/api/rx-adapter-sqlite-core/type-aliases/SQLiteCompatibleType.md)
\| `undefined`

SQLite 兼容的值
